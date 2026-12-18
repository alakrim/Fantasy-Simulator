// The start of a game (docs/16): the world runs a while before the player arrives, the seed
// decides which family they belong to, and the family's own story is told from what it lived
// through. Pure apart from `prehistory`, which only steps the world like any other run.
//
// The story is what the house itself knows of its past: its heads, its wars, its battles and
// land, its great moments and where it stands today. Nothing from outside its own record.

import type { ChronicleEvent, World } from './types.ts';
import { rankName } from './rules.ts';
import type { HouseStory } from '../contracts/screens.ts';
import { below } from './util.ts';
import { t, type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { fullName, members } from './people.ts';
import { runYears } from './step.ts';
import { relationKind } from './projection.ts';
import story from '../../data/content/story.json' with { type: 'json' };

const KINDS: Record<string, string> = story.kinds;
const ROLES: Record<string, string> = story.roles;
const TEMPLATES: Record<string, string> = story.templates;
const NOUNS: Record<string, string[]> = story.nouns;

/** "1 county", "3 counties". */
const count = (n: number, noun: string) => `${n} ${NOUNS[noun][n === 1 ? 0 : 1]}`;

/** Years the world runs before the player arrives. */
export const startYears = (T: Tuning = DEFAULT_SIM_TUNING): number => t(T, 'start.years');

/** Runs the years before the player arrives, one at a time, yielding the year after each: a screen can show progress between them. */
export function* prehistory(w: World, T: Tuning = DEFAULT_SIM_TUNING): Generator<number> {
  const until = startYears(T);
  while (w.year < until) {
    runYears(w, 1, T);
    yield w.year;
  }
}

/**
 * The house the player starts in, decided by the seed: one of the living families with at least
 * `start.minMembers` people; failing that any living house that size; failing that the largest.
 * -1 only if no house is left.
 */
export function startingHouse(w: World, T: Tuning = DEFAULT_SIM_TUNING): number {
  const min = t(T, 'start.minMembers');
  const living = w.factions.filter((f) => f.ended < 0).map((f) => ({ id: f.id, kind: f.kind, n: members(w, f.id).length }));
  if (!living.length) return -1;
  let pool = living.filter((f) => f.kind === 'family' && f.n >= min);
  if (!pool.length) pool = living.filter((f) => f.n >= min);
  if (!pool.length) return living.reduce((a, b) => (b.n > a.n ? b : a)).id;
  return pool[below(pool.length, w.seed, 'START/house', w.year)].id;
}

const fill = (key: string, v: Record<string, string | number>): string => TEMPLATES[key].replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

/** "A", "A and B", "A, B and C". */
function listOf(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** An event's own sentence, to follow "In year N, ". */
function asClause(text: string): string {
  return /^(A|An|The) /.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

const SUMMED = /^(war\.declared|battle\.|county\.taken|death\.battle|succession|head\.|peace|marriage|joined|revolt|expand|recruit|archivist|policy|secluded|journey\.|enrolled|birth\.|turned\.out|left\.)/;

/** The story of `house` as it knows it, in a few lines; null if there is no such house. */
export function houseStory(w: World, house: number, T: Tuning = DEFAULT_SIM_TUNING): HouseStory | null {
  const f = w.factions[house];
  if (!f) return null;
  const name = (id: number) => (id >= 0 && w.factions[id] ? w.factions[id].name : '');
  const person = (id: number) => (id >= 0 && w.people[id] ? fullName(w.people[id]) : '');
  const own = members(w, house);
  const ours: ChronicleEvent[] = w.chronicle.filter((e) => e.factions.includes(house));
  const lines: string[] = [];

  // Who they are now.
  const held = w.counties.filter((c) => c.owner === house).length;
  const v = { house: f.name, kind: KINDS[f.kind] ?? KINDS.other, members: own.length, seat: f.seat >= 0 ? w.geo.counties[f.seat].name : '', year: w.year };
  lines.push(fill(f.seat >= 0 ? 'who' : 'who.landless', v));

  // How it began, if within the record.
  const born = ours.find((e) => (e.kind === 'founded' && e.factions[0] === house) || (e.kind === 'schism' && e.factions[0] === house));
  if (born?.kind === 'founded') lines.push(fill('founded', { year: born.year, person: person(born.people[0]) }));
  else if (born) lines.push(fill('split', { year: born.year, person: person(born.people[0]), from: name(born.factions[1]) }));

  // Its heads, in order.
  const role = ROLES[f.kind] ?? ROLES.other;
  const heads: number[] = [];
  for (const e of ours) {
    if (e.factions[0] !== house || !(e.kind.startsWith('succession') || e.kind === 'coup')) continue;
    const before = e.kind === 'succession' || e.kind === 'succession.heir' || e.kind === 'succession.elected' || e.kind === 'succession.yield' || e.kind === 'coup' ? e.people[1] : -1;
    if (!heads.length && before !== undefined && before >= 0) heads.push(before);
    if (heads[heads.length - 1] !== e.people[0]) heads.push(e.people[0]);
  }
  if (f.leader >= 0 && heads[heads.length - 1] !== f.leader) heads.push(f.leader);
  if (f.leader < 0) lines.push(fill('heads.none', { role }));
  else if (heads.length === 1) lines.push(fill('heads.one', { head: person(f.leader), role }));
  else if (heads.length === 2) lines.push(fill('heads.two', { first: person(heads[0]), head: person(f.leader), role }));
  else lines.push(fill('heads.many', { first: person(heads[0]), between: listOf(heads.slice(1, -1).map(person)), head: person(f.leader), role }));

  // Wars, battles and land.
  const foes = new Map<number, number>();
  let won = 0;
  let lost = 0;
  let fallen = 0;
  let gained = 0;
  let given = 0;
  for (const e of ours) {
    const [a, d] = e.factions;
    if (e.kind === 'war.declared') {
      const foe = a === house ? d : a;
      foes.set(foe, (foes.get(foe) ?? 0) + 1);
    } else if (e.kind === 'battle.won') {
      if (a === house) won++;
      else if (d === house) lost++;
    } else if (e.kind === 'battle.lost') {
      if (a === house) lost++;
      else if (d === house) won++;
    } else if (e.kind === 'death.battle' && a === house) fallen++;
    else if (e.kind === 'county.taken') {
      if (a === house) gained++;
      else if (d === house) given++;
    } else if (e.kind === 'revolt' && a === house) given++;
  }
  const wars = [...foes.values()].reduce((s, n) => s + n, 0);
  if (!wars) lines.push(fill('wars.none', {}));
  else {
    const foe = [...foes.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0];
    lines.push(fill(wars === 1 ? 'wars.once' : 'wars', { wars, foe: name(foe) }));
  }
  if (won + lost) lines.push(fill(fallen ? 'battles' : 'battles.noneFell', { won: count(won, 'battle'), lost, fallen }));
  const land = { gained: count(gained, 'county'), lost: count(given, 'county'), holds: held };
  if (gained && given) lines.push(fill('land', land));
  else if (gained) lines.push(fill('land.gained', land));
  else if (given) lines.push(fill(held ? 'land.lost' : 'land.lostAll', land));

  // Its great moments: the most notable of what befell it or its people, one of each kind.
  const mine = (e: ChronicleEvent) => e.factions.includes(house) || (e.people.length > 0 && e.factions.length === 0 && w.people[e.people[0]]?.faction === house);
  const candidates = w.chronicle.filter((e) => e.notability >= t(T, 'story.minNotability') && !SUMMED.test(e.kind) && mine(e));
  const seen = new Set<string>();
  const moments: ChronicleEvent[] = [];
  for (const e of [...candidates].sort((x, y) => y.notability - x.notability || y.year - x.year)) {
    const kind = e.kind.split('.')[0];
    if (seen.has(kind)) continue;
    seen.add(kind);
    moments.push(e);
    if (moments.length >= t(T, 'story.moments')) break;
  }
  for (const e of moments.sort((x, y) => x.year - y.year)) lines.push(fill('moment', { year: e.year, text: asClause(e.text) }));

  // Its strongest, as the house knows them.
  const best = own.reduce<(typeof own)[number] | null>((b, p) => (!b || p.rank > b.rank || (p.rank === b.rank && p.level > b.level) ? p : b), null);
  if (best && best.rank > 0) lines.push(fill('strongest', { person: fullName(best), rank: rankName(best.rank) }));

  // Where it stands today.
  const at: Record<string, string[]> = { war: [], alliance: [], feud: [] };
  for (const g of w.factions) {
    if (g.id === house || g.ended >= 0) continue;
    const k = relationKind(w, house, g.id, T);
    if (k && at[k]) at[k].push(g.name);
  }
  if (at.war.length) lines.push(fill('now.war', { list: listOf(at.war) }));
  if (at.alliance.length) lines.push(fill('now.alliance', { list: listOf(at.alliance) }));
  if (at.feud.length) lines.push(fill('now.feud', { list: listOf(at.feud) }));
  if (!at.war.length && !at.feud.length) lines.push(fill('now.calm', {}));

  return { house, name: f.name, year: w.year, lines };
}
