// Masters and disciples, and sworn kin (docs/14 §3.2): ties people make with each other and keep.
//
// An elder takes a young member of their house (or a loner, a young loner) as a disciple when
// they wish to teach and think the young one worth it, and the young one accepts. While they are
// together the disciple trains faster, takes in the master's beliefs, and grows grateful; the
// master gives up some of their own time. It ends when the disciple catches up, when one of them
// dies or leaves the house, or when the master comes to dislike them. Two old friends of loyal
// temper may swear to be as kin. Nothing here says who must do it: temperament, feeling and
// circumstance decide.

import type { Ledger, Person, World } from './types.ts';
import { div, rand } from './util.ts';
import { knobs, t, type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { bondWith, feel, meet, tie, warmthOf } from './bonds.ts';
import { remember } from './life.ts';
import { record } from './chronicle.ts';
import { secluded } from './seclusion.ts';
import { absorb, add, answerOf, newLedger } from './laws.ts';

const knob = knobs([
  'master.minRank', 'master.rankGap', 'master.discipleMinAge', 'master.discipleMaxAge', 'master.max', 'master.chance',
  'master.will.loyalty', 'master.will.zeal', 'master.will.pride', 'master.will.ambition', 'master.will.perDisciple',
  'master.perGift', 'master.threshold', 'master.accept', 'master.speed', 'master.time',
  'master.dismiss', 'master.dismissedGrudge', 'master.absorb', 'master.lesson', 'master.notableRank',
  'memory.taughtPerYear', 'memory.taughtMax',
  'sworn.loyalty', 'sworn.years', 'sworn.chance', 'sworn.max', 'sworn.notableRank',
  'bond.friend.affection', 'bond.friend.trust', 'bond.fadePerYear', 'rule.max',
]);
type Knobs = ReturnType<typeof knob>;

// ------------------------------------------------------------------ reading

/** Free to spend time with others: alive, not on the road, not withdrawn. */
const free = (w: World, p: Person) => p.died < 0 && !p.journey && !secluded(w, p);

/** `p`'s master is teaching them now (whether or not they are together this year). */
export function taughtNow(w: World, p: Person): boolean {
  if (p.master === undefined) return false;
  const m = w.people[p.master];
  return m.died < 0 && !!m.disciples && m.disciples.includes(p.id);
}

/** `p`'s master, if they are teaching `p` now, are with them, and still above them; else null. */
export function teacherAtHand(w: World, p: Person): Person | null {
  if (p.master === undefined) return null;
  const m = w.people[p.master];
  if (m.died >= 0 || m.rank <= p.rank || !m.disciples || !m.disciples.includes(p.id)) return null;
  return m.county === p.county && free(w, m) && free(w, p) ? m : null;
}

/** Percent of `p`'s time taken by teaching the disciples who are with them. */
export function teachingTime(w: World, T: Tuning, p: Person): number {
  const list = p.disciples;
  if (!list || !list.length || !free(w, p)) return 0;
  const K = knob(T);
  let n = 0;
  for (const id of list) {
    const d = w.people[id];
    if (d.county === p.county && free(w, d)) n++;
  }
  return Math.min(K['rule.max'], n * K['master.time']);
}

/** `a` and `b` swore to be as kin. */
export const swornTo = (a: Person, b: Person): boolean => !!a.sworn && a.sworn.includes(b.id);

/**
 * Those closest to `p` by the ties they made, for grief and for revenge: their sworn kin, the
 * master teaching them, and the disciples they teach. The living only.
 */
export function closeTies(w: World, p: Person): number[] {
  const out: number[] = [];
  if (p.sworn) for (const id of p.sworn) if (w.people[id].died < 0) out.push(id);
  if (taughtNow(w, p)) out.push(p.master!);
  if (p.disciples) for (const id of p.disciples) if (w.people[id].died < 0) out.push(id);
  return out;
}

/** On death: the master stops teaching them, their disciples are left without one, sworn kin are free to swear again. */
export function forgetTies(w: World, p: Person): void {
  if (taughtNow(w, p)) {
    const m = w.people[p.master!];
    m.disciples = m.disciples!.filter((id) => id !== p.id);
    if (!m.disciples.length) m.disciples = undefined;
    w.stats['master.died'] = (w.stats['master.died'] ?? 0) + 1;
  }
  if (p.disciples) w.stats['master.died'] = (w.stats['master.died'] ?? 0) + p.disciples.length;
  p.disciples = undefined; // the disciples keep `master`: who taught them
  if (p.sworn) for (const id of p.sworn) {
    const o = w.people[id];
    if (o.sworn) o.sworn = o.sworn.filter((x) => x !== p.id);
  }
}

// ------------------------------------------------------------------ teaching

/** How much `m` wishes to teach at all: loyal to their house, sure of what they know, proud of their art, against their own climb. */
function willingness(K: Knobs, m: Person): number {
  const q = m.personality;
  const has = m.disciples ? m.disciples.length : 0;
  return div(q.loyalty * K['master.will.loyalty'] + q.zeal * K['master.will.zeal'] + q.pride * K['master.will.pride'] - q.ambition * K['master.will.ambition'], 100) - has * K['master.will.perDisciple'];
}

/** What `m` sees in a young one: what they feel for them, and the gift the young one has shown. */
function worth(w: World, T: Tuning, K: Knobs, m: Person, d: Person): number {
  return feel(w, m, d, 'teach', T) + (d.rank >= 1 ? d.gift : 0) * K['master.perGift'];
}

/** One ledger taught into another: a share of all the master's evidence, or the master's answer as a lesson. */
function pass(mine: Ledger, theirs: Ledger, share: number, lesson: number, zeal: number): void {
  if (share > 0) absorb(mine, theirs, share, 'taught');
  if (lesson > 0) add(mine, answerOf(theirs), lesson, 'taught', zeal);
}

/** What the master believes of each of the world's laws, passed to the disciple. */
function teachBeliefs(m: Person, d: Person, share: number, lesson: number): void {
  const zeal = d.personality.zeal;
  for (const id of Object.keys(m.beliefs).sort()) {
    const l = m.beliefs[id];
    if (!l) continue;
    d.beliefs[id] ??= newLedger(l.w.length, l.window);
    pass(d.beliefs[id], l, share, lesson, zeal);
  }
}

/** The disciple's gratitude for being taught: one memory of the master, growing each year they are taught. */
function thank(w: World, T: Tuning, K: Knobs, d: Person, m: Person): void {
  for (const x of d.memories) {
    if (x.kind !== 'taught' || x.person !== m.id) continue;
    x.weight = Math.min(K['memory.taughtMax'], x.weight + K['memory.taughtPerYear']);
    x.year = w.year;
    return;
  }
  remember(T, d, { year: w.year, kind: 'taught', person: m.id, faction: m.faction, weight: K['memory.taughtPerYear'] });
}

function take(w: World, T: Tuning, K: Knobs, m: Person, d: Person): void {
  (m.disciples ??= []).push(d.id);
  d.master = m.id;
  meet(w, T, m, d);
  teachBeliefs(m, d, K['master.absorb'], 0);
  thank(w, T, K, d, m);
  w.stats['master.taken'] = (w.stats['master.taken'] ?? 0) + 1;
  if (m.rank >= K['master.notableRank']) record(w, 'master.took', { people: [m.id, d.id], county: m.county, notability: 1 });
}

/** A year of teaching, for the disciples with their master: time together, a lesson, gratitude. */
function keep(w: World, T: Tuning, K: Knobs, m: Person): void {
  const list = m.disciples!;
  const kept: number[] = [];
  for (const id of list) {
    const d = w.people[id];
    let end: string | null = null;
    if (d.died >= 0 || d.master !== m.id) end = 'gone';
    else if (d.rank >= m.rank) end = 'surpassed';
    else if (d.faction !== m.faction) end = 'parted';
    else {
      const b = bondWith(m, d.id);
      if (b && warmthOf(b, w.year, T) < K['master.dismiss']) end = 'dismissed';
    }
    if (end) {
      w.stats[`master.${end}`] = (w.stats[`master.${end}`] ?? 0) + 1;
      if (end === 'dismissed') remember(T, d, { year: w.year, kind: 'turned_out', person: m.id, faction: m.faction, weight: -K['master.dismissedGrudge'] });
      continue;
    }
    kept.push(id);
    if (d.county !== m.county || !free(w, m) || !free(w, d)) continue; // apart this year
    meet(w, T, m, d);
    teachBeliefs(m, d, 0, K['master.lesson']);
    thank(w, T, K, d, m);
  }
  m.disciples = kept.length ? kept : undefined;
}

/** The young of one house (or the houseless) in one county, who could be taken. */
const placeKey = (faction: number, county: number) => (faction + 1) * 65536 + county;

function canTeach(w: World, K: Knobs, m: Person): boolean {
  return m.died < 0 && m.rank >= K['master.minRank'] && (m.disciples ? m.disciples.length : 0) < K['master.max'] && free(w, m);
}

function looksFor(w: World, T: Tuning, K: Knobs, m: Person, young: Map<number, Person[]>): void {
  if (rand(w.seed, 'MASTER', w.year, m.id) % 100 >= K['master.chance']) return;
  const will = willingness(K, m);
  const here = young.get(placeKey(m.faction, m.county));
  if (!here) return;
  let best: Person | null = null;
  let bestWorth = 0;
  for (const d of here) {
    if (d.id === m.id || d.rank > m.rank - K['master.rankGap'] || d.died >= 0 || taughtNow(w, d) || !free(w, d)) continue;
    const v = worth(w, T, K, m, d);
    if (!best || v > bestWorth) [best, bestWorth] = [d, v];
  }
  if (!best || will + bestWorth < K['master.threshold']) return;
  // The young one must be willing too.
  if (feel(w, best, m, 'learn', T) < K['master.accept']) {
    w.stats['master.refused'] = (w.stats['master.refused'] ?? 0) + 1;
    return;
  }
  take(w, T, K, m, best);
}

// ------------------------------------------------------------------ sworn kin

/** Two friends of long standing, both of loyal temper, may swear to be as kin. */
function mightSwear(w: World, T: Tuning, K: Knobs, p: Person): void {
  if (!p.bonds || p.personality.loyalty < K['sworn.loyalty'] || (p.sworn ? p.sworn.length : 0) >= K['sworn.max'] || !free(w, p)) return;
  for (const b of p.bonds) {
    if (w.year - b.since < K['sworn.years'] || warmthOf(b, w.year, T) < K['bond.friend.affection']) continue;
    const o = w.people[b.id];
    if (o.county !== p.county || !free(w, o) || o.personality.loyalty < K['sworn.loyalty'] || swornTo(p, o) || (o.sworn ? o.sworn.length : 0) >= K['sworn.max']) continue;
    if (tie(w, p, o, T) !== 'friend') continue;
    if (rand(w.seed, 'SWORN', w.year, p.id, o.id) % 100 >= K['sworn.chance']) continue;
    (p.sworn ??= []).push(o.id);
    (o.sworn ??= []).push(p.id);
    w.stats['sworn'] = (w.stats['sworn'] ?? 0) + 1;
    if (p.rank >= K['sworn.notableRank'] && o.rank >= K['sworn.notableRank']) record(w, 'sworn', { people: [p.id, o.id], county: p.county, notability: 1 });
    return;
  }
}

// ------------------------------------------------------------------ rivals

/**
 * Two who contended for the same place (an heir passed over for the other, an election lost to
 * them) remember it of each other: respect, and resentment (`rivalled`). Whether they become
 * rivals is read from what each then feels (bonds.ts `tie`).
 */
export function contended(w: World, T: Tuning, a: Person, b: Person): void {
  const weight = -t(T, 'memory.rivalled');
  if (!weight || a.id === b.id) return;
  remember(T, a, { year: w.year, kind: 'rivalled', person: b.id, faction: b.faction, weight });
  remember(T, b, { year: w.year, kind: 'rivalled', person: a.id, faction: a.faction, weight });
  w.stats['rivalled'] = (w.stats['rivalled'] ?? 0) + 1;
}

// ------------------------------------------------------------------ the yearly pass

/**
 * The ties people make, for the slice of people whose id falls to it (`id % of === slice`),
 * on the ticks that carry bonds (`BOND_TICKS`): masters teach and look for disciples, friends swear.
 */
export function mastersYear(w: World, T: Tuning = DEFAULT_SIM_TUNING, slice = 0, of = 1): void {
  const K = knob(T);
  let young: Map<number, Person[]> | null = null;
  for (const p of w.living) {
    if (p.died >= 0 || p.id % of !== slice) continue;
    if (p.disciples) keep(w, T, K, p);
    if (K['sworn.max'] > 0) mightSwear(w, T, K, p);
    if (K['master.max'] <= 0 || !canTeach(w, K, p)) continue;
    if (!young) {
      // Those who could be taken this year, by house and county, in the order of `w.living`.
      young = new Map();
      for (const d of w.living) {
        if (d.died >= 0 || d.rank < 1) continue; // a gift shown
        const a = w.year - d.born;
        if (a < K['master.discipleMinAge'] || a > K['master.discipleMaxAge']) continue;
        const key = placeKey(d.faction, d.county);
        const list = young.get(key);
        if (list) list.push(d);
        else young.set(key, [d]);
      }
    }
    looksFor(w, T, K, p, young);
  }
}
