// People: creation, personality and the small facts everything else asks.

import type { Person, Personality, Rank, World } from './types.ts';
import { TRAITS, TICKS_PER_YEAR } from './types.ts';
import { cursor, clamp, div } from './util.ts';
import { givenName, nameOrder } from './names.ts';
import { t, perRank, type Tuning } from './tuning.ts';
import { isTrained } from './rules.ts';

export const age = (w: World, p: Person) => w.year - p.born;
export const alive = (p: Person) => p.died < 0;
/**
 * The tick of the year on which a person does their own yearly reckoning (docs/02 §4):
 * takes in the year, weighs wants and fears, withdraws or comes out, trains and tries to
 * rise (the ruleset's `personYear`). Spread by id, so no single tick does everyone's.
 */
export const ownTick = (p: Person) => p.id % TICKS_PER_YEAR;

/**
 * Those whose own tick it is, in the order of `w.living`: the same as filtering it by `ownTick`,
 * without looking at everyone on every tick. Kept per `w.living` array, which is only ever
 * appended to (births, newcomers) or replaced (the year's turn, a load), so each person is
 * sorted into their tick once.
 */
const buckets = new WeakMap<Person[], { seen: number; by: Person[][] }>();
export function dueOn(w: World, tick: number): readonly Person[] {
  let b = buckets.get(w.living);
  if (!b) {
    b = { seen: 0, by: Array.from({ length: TICKS_PER_YEAR }, () => []) };
    buckets.set(w.living, b);
  }
  for (; b.seen < w.living.length; b.seen++) b.by[ownTick(w.living[b.seen])].push(w.living[b.seen]);
  return b.by[tick];
}
/** Their name as people say it: given name first or family name first, as the name data says (data/content/names.json). */
export const fullName = (p: Person) => (nameOrder() === 'family-first' ? `${p.surname} ${p.name}` : `${p.name} ${p.surname}`);

/** Personality: each axis is the sum of two draws, so most people sit in the middle. */
export function rollPersonality(w: World, ...key: (string | number)[]): Personality {
  const c = cursor(w.seed, 'PERSONALITY', ...key);
  const out = {} as Personality;
  for (const trait of TRAITS) out[trait] = c.range(0, 50) + c.range(0, 50);
  return out;
}

/** A child's personality leans toward a parent's (upbringing and blood), with its own draw. */
export function inheritPersonality(w: World, T: Tuning, a: Personality | null, b: Personality | null, ...key: (string | number)[]): Personality {
  const own = rollPersonality(w, ...key);
  if (!a && !b) return own;
  const out = {} as Personality;
  for (const trait of TRAITS) {
    const parent = a && b ? div(a[trait] + b[trait], 2) : (a ?? b)![trait];
    out[trait] = clamp(div(own[trait] * t(T, 'temper.inherit.own') + parent * t(T, 'temper.inherit.parents'), Math.max(1, t(T, 'temper.inherit.own') + t(T, 'temper.inherit.parents'))), 0, 100);
  }
  return out;
}

const LIFESPAN = perRank('lifespan');

/** How long someone of this rank may live (`lifespan.<rank>`, give or take `lifespan.spread` percent). */
export function lifespanFor(w: World, T: Tuning, rank: Rank, ...key: (string | number)[]): number {
  const base = LIFESPAN(T)(rank);
  const spread = div(base * t(T, 'lifespan.spread'), 100);
  return base + cursor(w.seed, 'LIFESPAN', rank, ...key).range(-spread, spread);
}

export interface NewPerson {
  name?: string;
  surname: string;
  female: boolean;
  born: number;
  faction: number;
  county: number;
  father?: number;
  mother?: number;
  /** Their inborn gift (the ruleset's), 0 for none. */
  gift?: number;
  rank?: Rank;
  level?: number;
  personality?: Personality;
  bornInto?: number;
}

export function newPerson(w: World, T: Tuning, f: NewPerson): Person {
  const id = w.people.length;
  const rank: Rank = f.rank ?? 0;
  const c = cursor(w.seed, 'HIDDEN', id);
  const p: Person = {
    id,
    name: f.name ?? givenName(w.seed, id),
    surname: f.surname,
    female: f.female,
    born: f.born,
    died: -1,
    cause: '',
    faction: f.faction,
    // Born to known parents: born into their household. Otherwise, from outside.
    bornInto: f.bornInto ?? ((f.father ?? -1) >= 0 || (f.mother ?? -1) >= 0 ? f.faction : -1),
    raisedIn: -1,
    county: f.county,
    father: f.father ?? -1,
    mother: f.mother ?? -1,
    spouse: -1,
    children: [],
    gift: f.gift ?? 0,
    rank,
    level: f.level ?? (rank > 0 ? 1 : 0),
    progress: 0,
    lifespan: lifespanFor(w, T, rank, id),
    personality: f.personality ?? rollPersonality(w, id),
    comprehension: c.range(-3, 3),
    fortune: c.range(-3, 3),
    beliefs: {},
    memories: [],
    dissent: 0,
    nextTrial: 0,
  };
  if (w.year - p.born >= t(T, 'life.adultAge')) p.raisedIn = p.bornInto;
  p.nature = { ...p.personality }; // the predisposition they were born with; life moves the rest (temper.ts)
  w.people.push(p);
  w.living.push(p);
  if (p.father >= 0) w.people[p.father].children.push(id);
  if (p.mother >= 0) w.people[p.mother].children.push(id);
  return p;
}

export function marry(w: World, a: Person, b: Person): void {
  a.spouse = b.id;
  b.spouse = a.id;
}

/** Kin within two steps: parents, children, siblings, grandparents, grandchildren, spouse. */
export function isCloseKin(w: World, a: Person, b: Person): boolean {
  if (a.id === b.id || a.spouse === b.id) return true;
  const parents = (p: Person) => [p.father, p.mother].filter((x) => x >= 0);
  const pa = parents(a);
  const pb = parents(b);
  if (pa.includes(b.id) || pb.includes(a.id)) return true;
  if (pa.some((x) => pb.includes(x))) return true;
  const gpa = pa.flatMap((x) => parents(w.people[x]));
  const gpb = pb.flatMap((x) => parents(w.people[x]));
  if (gpa.includes(b.id) || gpb.includes(a.id)) return true;
  return gpa.some((x) => gpb.includes(x)); // first cousins
}

/** Put `p` in `list` (kept in id order) unless already there. */
export function insertById(list: Person[], p: Person): void {
  if (!list.length || list[list.length - 1].id < p.id) {
    list.push(p);
    return;
  }
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].id < p.id) lo = mid + 1;
    else hi = mid;
  }
  if (list[lo] !== p) list.splice(lo, 0, p);
}

/**
 * Who may be in each faction, so finding its members need not look at everyone. Kept per
 * `w.living` array (built when it is new, extended as people are added to it); a person
 * joins a faction only through `setFaction`, which keeps it whole. Leaving or dying needs
 * nothing: every answer is checked against `faction` and `died` as they are now.
 * (tests/sim-speed.test.ts fails if `faction` is set to a faction anywhere else.)
 */
interface Rolls {
  living: Person[];
  seen: number;
  by: Map<number, Person[]>;
}
const rollsOf = new WeakMap<World, Rolls>();
function rolls(w: World): Rolls {
  let r = rollsOf.get(w);
  if (!r || r.living !== w.living) {
    r = { living: w.living, seen: 0, by: new Map() };
    rollsOf.set(w, r);
  }
  for (; r.seen < w.living.length; r.seen++) {
    const p = w.living[r.seen];
    if (p.faction < 0) continue;
    let list = r.by.get(p.faction);
    if (!list) r.by.set(p.faction, (list = []));
    insertById(list, p);
  }
  return r;
}

/** `p` joins faction `f` (or none, -1). The one way to put someone in a faction. */
export function setFaction(w: World, p: Person, f: number): void {
  p.faction = f;
  if (f < 0) return;
  const r = rollsOf.get(w);
  if (!r || r.living !== w.living) return; // built afresh at the next look
  let list = r.by.get(f);
  if (!list) r.by.set(f, (list = []));
  insertById(list, p);
}

/** Living members of a faction, in id order (the order of `w.living`). A new list each time. */
export function members(w: World, faction: number): Person[] {
  if (faction < 0) return w.living.filter((p) => p.faction === faction && p.died < 0);
  const r = rolls(w);
  const list = r.by.get(faction);
  if (!list) return [];
  const out = list.filter((p) => p.faction === faction && p.died < 0);
  if (out.length !== list.length) r.by.set(faction, out.slice());
  return out;
}

/** Living members of a faction who are trained (the ruleset's `trainedRank` and up). */
export function trainedMembers(w: World, faction: number): Person[] {
  return members(w, faction).filter(isTrained);
}
