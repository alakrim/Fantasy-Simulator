// Bonds between people (docs/14-relationships.md). What one person feels for another is
// theirs alone, has several sides, and comes from three places:
//
//   1. what happened between them: the memories they keep (life.ts `remember`), each kind of
//      episode moving certain feelings (`bond.ep.<kind>.<feeling>`);
//   2. living alongside each other: a short list of acquaintances per person (`p.bonds`), warmed
//      or soured each time they meet by how their temperaments fit, trusted a little more for
//      each year without betrayal, fading when they no longer meet;
//   3. what one sees of the other: their strength and, for one's own leader, their record.
//
// Temperament shapes how each lands: the proud resent more, the loyal are more grateful, the
// prudent fear more, the guileful trust more slowly. Nothing here names a kind of person.

import type { Bond, Memory, Person, World } from './types.ts';
import { clamp, div, rand } from './util.ts';
import { knobs, type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { alive, isCloseKin } from './people.ts';
import { isBlood } from './lineage.ts';
import { renownRegard } from './standing.ts';
import { veiledRank } from './news/perception.ts';

export const FEELINGS = ['affection', 'trust', 'respect', 'fear', 'resentment', 'gratitude'] as const;
export type Feeling = (typeof FEELINGS)[number];
/** What `a` feels for `b`: affection, trust and respect run from -100 to 100; the rest from 0 to 100. */
export type Regard = Record<Feeling, number>;

const knob = knobs([
  'opinion.spouse', 'opinion.parent', 'opinion.sibling', 'opinion.sameFaction', 'opinion.alike', 'opinion.unlikeStep',
  'family.bloodBond', 'provision.regard', 'legitimacy.regent', 'legitimacy.marriedIn', 'legitimacy.raisedElsewhere',
  'bond.kinTrust.spouse', 'bond.kinTrust.parent', 'bond.kinTrust.sibling',
  'bond.respectPerRank', 'bond.fearPerRank',
  'bond.minAge', 'bond.meetings', 'bond.keepPercent', 'bond.strangerPercent',
  'bond.fitBase', 'bond.fitStep', 'bond.trustPerMeeting', 'bond.cap', 'bond.fadePerYear', 'bond.max',
  'bond.friend.affection', 'bond.friend.trust', 'bond.enemy.resentment', 'bond.rival.respect', 'bond.rival.resentment',
  'bond.loyalty.seat', 'bond.loyalty.ambition', 'bond.sworn.affection', 'bond.sworn.trust',
  'news.perception.rankGap',
]);

// ------------------------------------------------------------------ episodes

type Vector = Int32Array; // percent of an episode's weight, one per feeling, in FEELINGS order
const episodeTables = new WeakMap<Tuning, Map<string, Vector>>();

/** How each kind of episode moves each feeling, from `bond.ep.<kind>.<feeling>` (percent of its weight). */
function episodes(T: Tuning): Map<string, Vector> {
  let tb = episodeTables.get(T);
  if (tb) return tb;
  tb = new Map();
  for (const [id, v] of Object.entries(T)) {
    if (!id.startsWith('bond.ep.')) continue;
    const parts = id.split('.');
    const feeling = FEELINGS.indexOf(parts[3] as Feeling);
    if (parts.length !== 4 || feeling < 0) continue;
    const vec = tb.get(parts[2]) ?? new Int32Array(FEELINGS.length);
    vec[feeling] = v;
    tb.set(parts[2], vec);
  }
  episodeTables.set(T, tb);
  return tb;
}

/** What one remembered episode does to each feeling. */
export function episodeRegard(T: Tuning, m: Memory): Regard {
  const r = zero();
  const vec = episodes(T).get(m.kind);
  if (!vec) return r;
  const mag = Math.abs(m.weight);
  FEELINGS.forEach((f, i) => (r[f] = div(mag * vec[i], 100)));
  return r;
}

const zero = (): Regard => ({ affection: 0, trust: 0, respect: 0, fear: 0, resentment: 0, gratitude: 0 });

// ------------------------------------------------------------------ reading

/** `a`'s acquaintance with `b`, if they have one, as last met (see `warmthOf` and `trustOf` for now). */
export const bondWith = (a: Person, b: number): Bond | undefined => a.bonds?.find((x) => x.id === b);

// An acquaintance fades for each year they do not meet, after the first. It is kept as it was when
// they last met and faded when read, so nothing need be done for it in the years between.
const fadeSince = (b: Bond, year: number, fade: number) => Math.max(0, year - b.seen - 1) * fade;
/** How warmly an acquaintance is felt in `year`. */
export function warmthOf(b: Bond, year: number, T: Tuning = DEFAULT_SIM_TUNING): number {
  const gone = fadeSince(b, year, knob(T)['bond.fadePerYear']);
  return b.warmth > 0 ? Math.max(0, b.warmth - gone) : Math.min(0, b.warmth + gone);
}
/** How far an acquaintance is trusted in `year`. */
export function trustOf(b: Bond, year: number, T: Tuning = DEFAULT_SIM_TUNING): number {
  return Math.max(0, b.trust - fadeSince(b, year, knob(T)['bond.fadePerYear']));
}
const kept = (w: World, b: Bond, T: Tuning) => alive(w.people[b.id]) && (warmthOf(b, w.year, T) !== 0 || trustOf(b, w.year, T) !== 0);

/** `p`'s acquaintances still felt: the living, not faded to nothing. */
export const acquaintances = (w: World, p: Person, T: Tuning = DEFAULT_SIM_TUNING): Bond[] => (p.bonds ?? []).filter((b) => kept(w, b, T));

const parentOf = (a: Person, b: Person) => a.father === b.id || a.mother === b.id || b.father === a.id || b.mother === a.id;
const siblings = (a: Person, b: Person) => (a.father >= 0 && a.father === b.father) || (a.mother >= 0 && a.mother === b.mother);

/** Sum of the differences between two temperaments, trait by trait (0..800). */
export function unlikeness(a: Person, b: Person): number {
  // Each trait by name, not in a loop over TRAITS: reading a field by a changing key is many
  // times slower, and this is read for every meeting and every regard.
  const x = a.personality;
  const y = b.personality;
  return (
    Math.abs(x.ambition - y.ambition) +
    Math.abs(x.pride - y.pride) +
    Math.abs(x.prudence - y.prudence) +
    Math.abs(x.ruthlessness - y.ruthlessness) +
    Math.abs(x.loyalty - y.loyalty) +
    Math.abs(x.greed - y.greed) +
    Math.abs(x.guile - y.guile) +
    Math.abs(x.zeal - y.zeal)
  );
}

/**
 * The rank `a` takes `b` to be when weighing them, from sight (news/perception.ts): the true
 * rank for one's own house and close kin, who live alongside them; for anyone else the rank
 * `b` shows, which is lower if they hide their strength, and no higher than one past what `a`
 * can read ("far beyond me"). One no stronger than `a` is weighed as they are: hiding only
 * lowers what shows, so it cannot change how they compare.
 */
function seenRank(w: World, T: Tuning, a: Person, b: Person, K: Readonly<Record<'news.perception.rankGap', number>>): number {
  if (b.rank <= a.rank) return b.rank;
  if (a.faction >= 0 && a.faction === b.faction) return b.rank;
  if (isCloseKin(w, a, b)) return b.rank;
  const shown = veiledRank(T, b);
  const most = a.rank + K['news.perception.rankGap'];
  return shown > most ? most + 1 : shown;
}

/**
 * What `a` feels for `b`. Read when needed from what is kept: kinship, the acquaintance, the
 * episodes `a` remembers of `b`, `b`'s strength as `a` sees it, and, if `b` leads `a`'s
 * faction, their record, whether the house provides, and whether they sit by right.
 * `dissent: false` leaves out `a`'s restlessness under the leader, for judgements that must
 * not feed on it.
 */
export function regard(w: World, a: Person, b: Person, T: Tuning = DEFAULT_SIM_TUNING, opts: { dissent?: boolean } = {}): Regard {
  const K = knob(T);
  const r = zero();
  // Kin: warmth and trust from the start.
  if (a.spouse === b.id) {
    r.affection += K['opinion.spouse'];
    r.trust += K['bond.kinTrust.spouse'];
  }
  if (parentOf(a, b)) {
    r.affection += K['opinion.parent'];
    r.trust += K['bond.kinTrust.parent'];
  } else if (siblings(a, b)) {
    r.affection += K['opinion.sibling'];
    r.trust += K['bond.kinTrust.sibling'];
  }
  // Sworn to be as kin (masters.ts).
  if (a.sworn && a.sworn.includes(b.id)) {
    r.affection += K['bond.sworn.affection'];
    r.trust += K['bond.sworn.trust'];
  }
  const f = a.faction >= 0 ? w.factions[a.faction] : null;
  if (f && a.faction === b.faction) r.affection += K['opinion.sameFaction'];
  // Of one blood: a family's own think better of each other from the start.
  if (f && f.kind === 'family' && b.faction === f.id && isBlood(w, a, f) && isBlood(w, b, f)) r.affection += K['family.bloodBond'];
  // Temperaments that fit draw people together a little even before they meet.
  r.affection += K['opinion.alike'] - div(unlikeness(a, b), K['opinion.unlikeStep']);
  // Living alongside each other.
  const bond = bondWith(a, b.id);
  if (bond) {
    r.affection += warmthOf(bond, w.year, T);
    r.trust += trustOf(bond, w.year, T);
  }
  // What happened between them.
  const table = episodes(T);
  let grievance = 0;
  let thanks = 0;
  for (const m of a.memories) {
    if (m.person !== b.id) continue;
    const vec = table.get(m.kind);
    if (!vec) continue;
    const mag = Math.abs(m.weight);
    r.affection += div(mag * vec[0], 100);
    r.trust += div(mag * vec[1], 100);
    r.respect += div(mag * vec[2], 100);
    r.fear += div(mag * vec[3], 100);
    grievance += div(mag * vec[4], 100);
    thanks += div(mag * vec[5], 100);
  }
  // Their strength, as `a` sees it.
  const gap = seenRank(w, T, a, b, K) - a.rank;
  if (gap > 0) {
    r.respect += gap * K['bond.respectPerRank'];
    r.fear += gap * K['bond.fearPerRank'];
  }
  // One's own leader: their record, whether the house provides, whether they sit by right.
  if (f && f.leader === b.id && a.id !== b.id) {
    if (opts.dissent !== false) grievance += a.dissent;
    // A rising name is admired: respected, and warmed to a little.
    const renown = renownRegard(w, T, a, f);
    r.respect += renown;
    r.affection += div(renown, 2);
    const provision = div((f.provision ?? 0) * K['provision.regard'], 100);
    if (provision >= 0) thanks += provision;
    else grievance -= provision;
    // One who does not sit by right is held cheaper, and liked a little less.
    if (f.kind === 'family' && isBlood(w, a, f)) {
      const legit = f.tenure?.legitimacy ?? 2;
      const cheaper = legit === 0 ? ((f.tenure?.regentFor ?? -1) >= 0 ? K['legitimacy.regent'] : K['legitimacy.marriedIn']) : legit === 1 ? K['legitimacy.raisedElsewhere'] : 0;
      r.respect -= cheaper;
      r.affection -= div(cheaper, 2);
    }
  }
  // Temperament: the proud resent more, the loyal are more grateful, the prudent fear more.
  r.resentment = div(grievance * (50 + a.personality.pride), 100);
  r.gratitude = div(thanks * (50 + a.personality.loyalty), 100);
  r.fear = div(r.fear * (50 + a.personality.prudence), 100);
  r.affection = clamp(r.affection, -100, 100);
  r.trust = clamp(r.trust, -100, 100);
  r.respect = clamp(r.respect, -100, 100);
  r.fear = clamp(r.fear, 0, 100);
  r.resentment = clamp(r.resentment, 0, 100);
  r.gratitude = clamp(r.gratitude, 0, 100);
  return r;
}

// ------------------------------------------------------------------ weighing

/**
 * What a feeling counts for in a choice (docs/14 §3.4). Each use weighs the feelings its own way,
 * by `bond.use.<use>.<feeling>` (percent): a steward is chosen on trust, a vote goes on respect
 * and liking, loyalty rests on gratitude and is broken by resentment. `opinion` is the summary
 * read where one number is wanted (news, voice, seats): for a person of middling temper it comes
 * to what the single opinion score was before feelings were told apart.
 */
export const USES = ['opinion', 'vote', 'heir', 'steward', 'loyalty', 'confide', 'teach', 'learn'] as const;
export type Use = (typeof USES)[number];

const useTables = new WeakMap<Tuning, Record<Use, Int32Array>>();
function uses(T: Tuning): Record<Use, Int32Array> {
  let tb = useTables.get(T);
  if (tb) return tb;
  tb = Object.fromEntries(USES.map((u) => [u, new Int32Array(FEELINGS.map((f) => T[`bond.use.${u}.${f}`] ?? 0))])) as Record<Use, Int32Array>;
  useTables.set(T, tb);
  return tb;
}

/** A regard weighed for one use. */
export function weigh(r: Regard, use: Use, T: Tuning = DEFAULT_SIM_TUNING): number {
  const v = uses(T)[use];
  return div(r.affection * v[0] + r.trust * v[1] + r.respect * v[2] + r.fear * v[3] + r.resentment * v[4] + r.gratitude * v[5], 100);
}

/** What `a` feels for `b`, weighed for one use. */
export const feel = (w: World, a: Person, b: Person, use: Use, T: Tuning = DEFAULT_SIM_TUNING): number => weigh(regard(w, a, b, T), use, T);

/**
 * What `a` gives the one they follow: what they feel for the person, and what they give the
 * seat itself: as far as they are loyal by temper (`bond.loyalty.seat` percent), less as far as
 * they want such a seat for themself (`bond.loyalty.ambition` percent of ambition). Few members
 * of a large house know its head; they are loyal, or not, to the head's place.
 */
export function loyaltyTo(w: World, a: Person, leader: Person, T: Tuning = DEFAULT_SIM_TUNING): number {
  const K = knob(T);
  const q = a.personality;
  return feel(w, a, leader, 'loyalty', T) + div((q.loyalty - div(q.ambition * K['bond.loyalty.ambition'], 100)) * K['bond.loyalty.seat'], 100);
}

export type Tie = 'kin' | 'friend' | 'rival' | 'enemy' | null;

const isKin = (a: Person, b: Person) => a.spouse === b.id || parentOf(a, b) || siblings(a, b) || (!!a.sworn && a.sworn.includes(b.id));

/**
 * What `a` and `b` are to each other, read from what each feels: not stored, so it changes as
 * they do. Rivals: both respect and resent each other. Enemies: otherwise, one bears the other a
 * heavy grudge. Friends: warm and trusting both ways.
 */
export function tie(w: World, a: Person, b: Person, T: Tuning = DEFAULT_SIM_TUNING): Tie {
  if (isKin(a, b)) return 'kin';
  const K = knob(T);
  const ab = regard(w, a, b, T);
  const ba = regard(w, b, a, T);
  const rival = (x: Regard) => x.respect >= K['bond.rival.respect'] && x.resentment >= K['bond.rival.resentment'];
  if (rival(ab) && rival(ba)) return 'rival';
  if (ab.resentment >= K['bond.enemy.resentment'] || ba.resentment >= K['bond.enemy.resentment']) return 'enemy';
  const friend = (x: Regard) => x.affection >= K['bond.friend.affection'] && x.trust >= K['bond.friend.trust'];
  if (friend(ab) && friend(ba)) return 'friend';
  return null;
}

/** Those `p` calls a friend, from their own acquaintances, strongest first. */
export function friendsOf(w: World, p: Person, T: Tuning = DEFAULT_SIM_TUNING): Person[] {
  return acquaintances(w, p, T)
    .sort((x, y) => strength(w, y, knob(T)['bond.fadePerYear']) - strength(w, x, knob(T)['bond.fadePerYear']) || x.id - y.id)
    .map((b) => w.people[b.id])
    .filter((q) => tie(w, p, q, T) === 'friend');
}

// ------------------------------------------------------------------ meeting

type Knobs = ReturnType<typeof knob>;

/** How much an acquaintance counts, for letting the least go: nothing for the dead. */
function strength(w: World, b: Bond, fade: number): number {
  if (w.people[b.id].died >= 0) return -1;
  const gone = fadeSince(b, w.year, fade);
  return Math.max(0, Math.abs(b.warmth) - gone) + Math.max(0, b.trust - gone);
}

function grow(w: World, K: Knobs, a: Person, b: Person, fit: number): void {
  const list = (a.bonds ??= []);
  let bond: Bond | undefined;
  for (const x of list) if (x.id === b.id) bond = x;
  if (bond) {
    // Bring it up to now first: what faded while they were apart.
    const gone = fadeSince(bond, w.year, K['bond.fadePerYear']);
    if (gone > 0) {
      bond.warmth = bond.warmth > 0 ? Math.max(0, bond.warmth - gone) : Math.min(0, bond.warmth + gone);
      bond.trust = Math.max(0, bond.trust - gone);
    }
  } else {
    bond = { id: b.id, warmth: 0, trust: 0, since: w.year, seen: w.year };
    list.push(bond);
  }
  const cap = K['bond.cap'];
  bond.warmth = clamp(bond.warmth + fit, -cap, cap);
  // Trust grows with each meeting that is not betrayed; the guileful give it more slowly.
  bond.trust = clamp(bond.trust + div(K['bond.trustPerMeeting'] * (200 - a.personality.guile), 200), 0, cap);
  bond.seen = w.year;
  if (list.length > K['bond.max']) letGoWeakest(w, K, list);
}

/** Let go of the acquaintance that counts least: the dead and the faded first, then the newest, then the highest id. */
function letGoWeakest(w: World, K: Knobs, list: Bond[]): void {
  let worst = 0;
  let least = strength(w, list[0], K['bond.fadePerYear']);
  for (let i = 1; i < list.length; i++) {
    const s = strength(w, list[i], K['bond.fadePerYear']);
    const x = list[i];
    const y = list[worst];
    if (s < least || (s === least && (x.since > y.since || (x.since === y.since && x.id > y.id)))) {
      worst = i;
      least = s;
    }
  }
  list.splice(worst, 1);
}

function meetK(w: World, K: Knobs, a: Person, b: Person): void {
  const fit = K['bond.fitBase'] - div(unlikeness(a, b), K['bond.fitStep']);
  grow(w, K, a, b, fit);
  grow(w, K, b, a, fit);
}

/** Two people meet and spend time together: each warms or cools to the other by how their temperaments fit. */
export function meet(w: World, T: Tuning, a: Person, b: Person): void {
  meetK(w, knob(T), a, b);
}

/**
 * One of `p`'s acquaintances who is at hand (in the county, not away, grown), sought out by how
 * warmly `p` feels: those they like most are seen most, those they dislike hardly at all.
 * `roll` is a uint32. Null if none is at hand.
 */
function knownAtHand(w: World, K: Knobs, p: Person, roll: number): Person | null {
  const year = w.year;
  const minAge = K['bond.minAge'];
  const fade = K['bond.fadePerYear'];
  const list = p.bonds!;
  // Weights by position in the list, 0 for those not at hand: kept in one reused array.
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const x = w.people[b.id];
    let warm = 0;
    if (x.county === p.county && x.died < 0 && !x.journey && year - x.born >= minAge && !(x.secluded && x.secluded.until > year)) {
      const gone = fadeSince(b, year, fade);
      warm = b.warmth > 0 ? Math.max(1, b.warmth - gone) : 1;
    }
    WEIGHTS[i] = warm;
    total += warm;
  }
  if (total === 0) return null;
  let r = Math.floor((roll * total) / 4294967296);
  for (let i = 0; i < list.length; i++) {
    r -= WEIGHTS[i];
    if (WEIGHTS[i] > 0 && r < 0) return w.people[list[i].id];
  }
  return null;
}
const WEIGHTS: number[] = [];

/** One other from `list` (which holds `p`), chosen by `roll` (a uint32), or null if `p` is alone there. */
function other(list: readonly Person[], p: Person, roll: number): Person | null {
  if (list.length < 2) return null;
  const k = Math.floor((roll * (list.length - 1)) / 4294967296);
  return list[k] === p ? list[list.length - 1] : list[k];
}

/**
 * The year among others. Each person meets a few people once a year: most often someone they
 * already know who is at hand, otherwise someone of their own house in the same county, now and
 * then anyone from the county. Those away (withdrawn, on the road) meet no one, and the young
 * are not counted yet. The work is split into `of` slices of the year (`BOND_TICKS`): this one
 * takes those whose id leaves `slice` over when divided by `of`; anyone at hand may be met. Who
 * is where is read here, from the state as it is, so a world saved and loaded mid-year meets the
 * same people.
 */
export function bondsYear(w: World, T: Tuning, slice = 0, of = 1): void {
  const K = knob(T);
  const minAge = K['bond.minAge'];
  const year = w.year;
  const here = new Map<number, Person[]>();
  const house = new Map<number, Person[]>();
  for (const p of w.living) {
    if (p.died >= 0 || p.journey || year - p.born < minAge || (p.secluded && p.secluded.until > year)) continue;
    const c = here.get(p.county);
    if (c) c.push(p);
    else here.set(p.county, [p]);
    const key = (p.faction + 1) * 65536 + p.county;
    const h = house.get(key);
    if (h) h.push(p);
    else house.set(key, [p]);
  }
  const meetings = K['bond.meetings'];
  const keep = K['bond.keepPercent'];
  const strangers = keep + K['bond.strangerPercent'];
  for (const county of here.values()) {
    if (county.length < 2) continue;
    for (const p of county) {
      if (p.id % of !== slice) continue;
      for (let i = 0; i < meetings; i++) {
        // One draw says whom to seek; the next chooses among them.
        const r = Math.floor((rand(w.seed, 'MEET', year, p.id, i) * 100) / 4294967296);
        const roll = rand(w.seed, 'MEET.WHO', year, p.id, i);
        let q: Person | null = null;
        if (r < keep && p.bonds) q = knownAtHand(w, K, p, roll);
        if (!q && (r < keep || r >= strangers)) q = other(house.get((p.faction + 1) * 65536 + p.county)!, p, roll);
        q ??= other(county, p, roll)!;
        meetK(w, K, p, q);
      }
    }
  }
}

/** Let the dead keep nothing: their acquaintances are not needed once they are gone. */
export function forgetBonds(p: Person): void {
  if (p.bonds) p.bonds = undefined;
}
