// Seclusion (owner's answer, docs/06 §3.6). A trained person withdraws for a while, for what
// they are going through: to heal a wound, to get past a plateau (at the ruleset's limit and not
// yet ready to rise), to hone an art, or for small gains. While withdrawn they sit in no council,
// fight in no battle, hold no county, do no work and seek no treasure: their people and their
// land are without them. Those who hold a post (leaders and stewards) withdraw only when they
// must: for a wound or a plateau.
//
// Every number is a placeholder for the owner to tune on the dashboard.

import type { Person, World } from './types.ts';
import { below, div, rand } from './util.ts';
import { t, perRank, knobs, type Tuning } from './tuning.ts';
import { age, alive } from './people.ts';
import { record } from './chronicle.ts';
import { perceptionLearningBonus } from './news/index.ts';
import { rules, isTrained, topRank, trainedRank } from './rules.ts';

// The numbers read most here, once per tuning (engine-notes R3).
const knob = knobs([
  'seclusion.wounds.chance',
  'seclusion.plateau.chance',
  'seclusion.atWar',
  'seclusion.art.max',
  'life.adultAge',
  'seclusion.wounds.heal',
  'seclusion.recordRank',
]);

export type SeclusionWhy = 'wounds' | 'plateau' | 'art' | 'gains';

export const secluded = (w: World, p: Person): boolean => !!p.secluded && p.secluded.until > w.year;

/** Away: withdrawn, or on the road (journeys.ts). Their people are without them. */
export const absent = (w: World, p: Person): boolean => secluded(w, p) || !!p.journey;

/** How many years `p` has been away: withdrawn or on the road. 0 if at hand. */
export function awayYears(w: World, p: Person): number {
  if (secluded(w, p)) return w.year - p.secluded!.since;
  if (p.journey) return w.year - p.journey.since;
  return 0;
}

const CHANCE = perRank('seclusion.chance');

/** Leaders and stewards: those whose people need them at hand. */
function posts(w: World): Set<number> {
  const out = new Set<number>();
  for (const f of w.factions) if (f.ended < 0 && f.leader >= 0) out.add(f.leader);
  for (const c of w.counties) if (c.steward >= 0) out.add(c.steward);
  return out;
}

/** Why `p` would withdraw this year, if they would. */
function reason(w: World, T: Tuning, p: Person, holdsPost: boolean): SeclusionWhy | null {
  const K = knob(T);
  const roll = (k: string) => rand(w.seed, 'SECLUSION', k, w.year, p.id) % 100;
  const q = p.personality;
  if ((p.woundedUntil ?? -1) > w.year && roll('wounds') < K['seclusion.wounds.chance']) return 'wounds';
  // At their limit and not ready to try to rise: the prudent withdraw to prepare. Those who wait
  // on a treasure go and look for one instead (journeys.ts).
  const R = rules();
  if (R.atLimit(w, T, p) && p.nextTrial > w.year && !R.needsTreasure(w, T, p) && roll('plateau') < div(K['seclusion.plateau.chance'] * (50 + div(q.prudence, 2)), 100)) return 'plateau';
  if (holdsPost) return null;
  // Otherwise, to grow: the more ambitious and the higher the rank, the likelier; less in war.
  let chance = div(CHANCE(T)(p.rank) * (50 + div(q.ambition, 2)), 100);
  const f = p.faction >= 0 ? w.factions[p.faction] : null;
  if (f && Object.values(f.relations).some((r) => r.war)) chance = div(chance * K['seclusion.atWar'], 100);
  if (roll('grow') >= chance) return null;
  // Honing an art draws the proud and the hard; small gains draw the ambitious and the careful.
  const art = (p.arts ?? 0) < K['seclusion.art.max'] ? q.pride + q.ruthlessness : 0;
  const gains = q.ambition + q.prudence;
  return rand(w.seed, 'SECLUSION/which', w.year, p.id) % Math.max(1, art + gains) < art ? 'art' : 'gains';
}

function years(w: World, T: Tuning, p: Person, why: SeclusionWhy): number {
  const base = t(T, `seclusion.years.${why}`) + (p.rank - trainedRank()) * t(T, 'seclusion.years.perRank');
  const spread = t(T, 'seclusion.years.spread');
  return Math.max(1, base + (rand(w.seed, 'SECLUSION/years', w.year, p.id) % (2 * spread + 1)) - spread);
}

const PHRASE: Record<SeclusionWhy, string> = { wounds: 'to heal their wounds', plateau: 'at a plateau', art: 'to hone their arts', gains: 'to train' };

/**
 * Each year, on a person's own tick, before they train: some come out, some go in.
 * `who`: those whose own tick it is (docs/02 §4); everyone by default.
 */
export function seclusion(w: World, T: Tuning, who: readonly Person[] = w.living): void {
  const K = knob(T);
  const held = posts(w);
  for (const p of who) {
    if (!alive(p)) continue;
    const s = p.secluded;
    if (s) {
      const done = s.until <= w.year || (s.why === 'wounds' && !((p.woundedUntil ?? -1) > w.year)) || (s.why === 'plateau' && !rules().atLimit(w, T, p));
      if (done) {
        if (s.why === 'art' && s.until <= w.year) p.arts = Math.min(K['seclusion.art.max'], (p.arts ?? 0) + artGain(w, T, p));
        delete p.secluded;
      } else {
        w.stats['seclusion.years'] = (w.stats['seclusion.years'] ?? 0) + 1;
        continue;
      }
    }
    if (p.journey || !isTrained(p) || p.rank >= topRank() || age(w, p) < K['life.adultAge']) continue;
    const why = reason(w, T, p, held.has(p.id));
    if (!why) continue;
    const until = w.year + years(w, T, p, why);
    p.secluded = { why, since: w.year, until };
    // A wound heals faster in seclusion.
    if (why === 'wounds') p.woundedUntil = Math.min(p.woundedUntil!, w.year + Math.max(1, div((p.woundedUntil! - w.year) * (100 - K['seclusion.wounds.heal']), 100)));
    w.stats[`seclusion.${why}`] = (w.stats[`seclusion.${why}`] ?? 0) + 1;
    w.stats['seclusion.years'] = (w.stats['seclusion.years'] ?? 0) + 1;
    if (p.rank >= K['seclusion.recordRank']) record(w, 'secluded', { people: [p.id], factions: [p.faction], county: p.county, x: PHRASE[why], notability: p.rank >= t(T, 'chronicle.greatRank') ? 1 : 0 });
  }
}

/**
 * What honing an art in seclusion adds, in percent of strength in a fight. The hidden
 * perception gift makes it more or less (docs/08, news lane: `perceptionLearningBonus`).
 * The fraction of a point is kept by chance.
 */
function artGain(w: World, T: Tuning, p: Person): number {
  const raw = t(T, 'seclusion.art.power') * Math.max(0, 100 + perceptionLearningBonus(w, T, p).artSpeedPct);
  return div(raw, 100) + (below(100, w.seed, 'SECLUSION/art', p.id, w.year) < raw % 100 ? 1 : 0);
}
