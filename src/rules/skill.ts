// The default ruleset: one plain skill that grows with training and years (docs/17 §3).
// It is here so the core runs, and so its tests mean something, until a project brings its own.
// Replace it; do not build a project's flavour into it.
//
// - A gift (0 = none, 1..5 deep) is inborn. Children of gifted parents are likelier to have one;
//   a gifted child's depth often follows a gifted parent's.
// - The gifted start training young (`skill.startAge`) as novices. Each rank has a few levels;
//   training fills them, faster for a deeper gift, a quicker mind (hidden `comprehension`), a
//   teacher at hand and plenty; slower for ruling, teaching, hard times and the road.
// - At the top of a rank, a person may try to rise: a trial. It costs wealth (a fee held in
//   escrow, then spent: src/sim/actions), and they try only if what they believe of their chances
//   is good enough for their temper. Luck and the hidden mind decide; failing sets them back,
//   sometimes with a wound. From `skill.treasure.minRank` up, each level and each trial needs a
//   rare treasure (src/sim/treasures.ts), which people seek on journeys.
// - Strength in a fight grows fourfold or so a rank, and a little with each level.
//
// Every number is in data/tuning/skill.json (`skill.*`), a placeholder until the owner tunes it.

import type { Person, World } from '../sim/types.ts';
import type { Ruleset } from '../sim/rules.ts';
import { cursor, div, roll } from '../sim/util.ts';
import { t, perRank, knobs, type Tuning } from '../sim/tuning.ts';
import { age, alive, lifespanFor, members } from '../sim/people.ts';
import { record } from '../sim/chronicle.ts';
import { remember } from '../sim/life.ts';
import { heldTreasure, useTreasure } from '../sim/treasures.ts';
import { secluded } from '../sim/seclusion.ts';
import { undergo } from '../sim/temper.ts';
import { commitReservation, reserveWealth, startAction } from '../sim/actions/index.ts';
import { teacherAtHand, teachingTime } from '../sim/masters.ts';
import { rulingShare } from '../sim/duties.ts';
import { rankName } from '../sim/rules.ts';

const RANKS = [
  { key: 'common', name: 'Untrained' },
  { key: 'novice', name: 'Novice' },
  { key: 'trained', name: 'Trained' },
  { key: 'adept', name: 'Adept' },
  { key: 'expert', name: 'Expert' },
  { key: 'master', name: 'Master' },
  { key: 'grandmaster', name: 'Grandmaster' },
] as const;
const TOP = RANKS.length - 1;
const TRAINED = 2;

const LEVELS = perRank('skill.levels');
const YEARS_PER_LEVEL = perRank('skill.yearsPerLevel');
const POWER = perRank('skill.power');
const LEVEL_PERCENT = perRank('skill.power.levelPercent');
const FEE = perRank('skill.fee');
const CHANCE = perRank('skill.trial.chance');

const knob = knobs([
  'skill.shortage',
  'skill.perComprehension',
  'skill.minSpeed',
  'skill.treasure.minRank',
  'skill.trialFromAge',
  'skill.startAge',
  'seclusion.gains.speed',
  'journey.training',
  'master.speed',
  'skill.trial.retryYears',
  'skill.trial.lifeLeftOnRise',
  'skill.trial.setback.progress',
  'skill.trial.injured.levels',
  'skill.trial.injured.retryTimes',
  'skill.trial.injured.years',
  'skill.trial.injuredPercent',
]);

const giftSpeeds = new WeakMap<Tuning, number[]>();
const GIFT_SPEED = (T: Tuning, gift: number) => {
  let v = giftSpeeds.get(T);
  if (!v) giftSpeeds.set(T, (v = [1, 2, 3, 4, 5].map((d) => t(T, `skill.speed.gift${d}`))));
  return gift <= 0 ? 0 : v[Math.min(gift, 5) - 1];
};

/** A gift's depth for a gifted person: 1 is common, 5 rare (`skill.gift.depth.*`). */
function rollDepth(w: World, T: Tuning, ...key: (string | number)[]): number {
  return cursor(w.seed, 'GIFT/depth', ...key).weighted([1, 2, 3, 4, 5].map((d) => [d, t(T, `skill.gift.depth.${d}`)] as [number, number]));
}

/** This year's training pace in percent: gift, a quick mind, plenty, time left from ruling and teaching, a teacher, seclusion, the road. */
export function speed(w: World, T: Tuning, p: Person, ruling = 0): number {
  const K = knob(T);
  let s = GIFT_SPEED(T, p.gift);
  if (s <= 0) return 0;
  const short = p.faction < 0 || w.factions[p.faction].shortage;
  if (short) s = div(s * K['skill.shortage'], 100);
  s = div(s * (100 - ruling), 100);
  if (p.disciples) s = div(s * (100 - teachingTime(w, T, p)), 100);
  if (p.master !== undefined && teacherAtHand(w, p)) s = div(s * (100 + K['master.speed']), 100);
  if (secluded(w, p) && p.secluded!.why === 'gains') s = div(s * (100 + K['seclusion.gains.speed']), 100);
  if (p.journey) s = div(s * K['journey.training'], 100);
  return Math.max(K['skill.minSpeed'], div(s * (100 + p.comprehension * K['skill.perComprehension']), 100));
}

/** What is left of the rank, in thousandths of a level. */
const remainingPermille = (T: Tuning, p: Person) => Math.max(0, (LEVELS(T)(p.rank) - p.level) * 1000 + (1000 - p.progress));

const atLimit = (T: Tuning, p: Person) => p.level >= LEVELS(T)(p.rank) && p.progress >= 1000;

/** A year of training, on each person's own tick. */
function train(w: World, T: Tuning, who: readonly Person[]): void {
  const K = knob(T);
  for (const p of who) {
    if (!alive(p) || p.rank < 1 || p.gift <= 0 || p.rank >= TOP) continue;
    const levels = LEVELS(T)(p.rank);
    if (atLimit(T, p)) continue; // at the top of the rank: waiting to rise
    p.progress += div(1000 * speed(w, T, p, rulingShare(w, T, p)), 100 * YEARS_PER_LEVEL(T)(p.rank));
    while (p.progress >= 1000 && p.level < levels) {
      // From `skill.treasure.minRank` up, each level needs a rare treasure.
      if (p.rank >= K['skill.treasure.minRank'] && !useTreasure(w, p)) {
        p.progress = 1000;
        break;
      }
      p.level++;
      p.progress -= 1000;
    }
    if (p.level >= levels) p.progress = Math.min(p.progress, 1000);
  }
}

// ------------------------------------------------------------------ trials

/** Hold the fee for a trial in escrow: the full fee if the house can pay it, else a lesser one, else none. */
function reserveFee(w: World, T: Tuning, p: Person, target: number, actionId: number, reservationIds: number[]): 'proper' | 'lesser' | 'none' {
  const cost = FEE(T)(target);
  if (cost <= 0) return 'proper';
  if (p.faction >= 0) {
    const proper = reserveWealth(w, { kind: 'faction', id: p.faction }, cost, actionId, 'trial_fee');
    if (proper) {
      reservationIds.push(proper.id);
      return 'proper';
    }
    const partial = reserveWealth(w, { kind: 'faction', id: p.faction }, div(cost, Math.max(1, t(T, 'skill.fee.lesserShare'))), actionId, 'trial_fee');
    if (partial) {
      reservationIds.push(partial.id);
      return 'lesser';
    }
    return 'none';
  }
  return cursor(w.seed, 'TRIAL/wanderer', p.id, w.year).chance(t(T, 'skill.fee.wandererLesserPercent')) ? 'lesser' : 'none';
}

/** The chance of rising, in percent, from what anyone could know: the rank sought, the gift, the fee paid. */
function knownChance(T: Tuning, p: Person, target: number, fee: string): number {
  return CHANCE(T)(target) + p.gift * t(T, 'skill.trial.perGift') + (fee === 'proper' ? t(T, 'skill.trial.fee.proper') : fee === 'lesser' ? t(T, 'skill.trial.fee.lesser') : 0);
}

/** Whether the odds they believe are good enough for their temper; or time is running out. */
function wantsToTry(w: World, T: Tuning, p: Person, chance: number): boolean {
  const left = p.lifespan - age(w, p);
  if (left * 100 <= p.lifespan * t(T, 'skill.trial.desperate')) return true;
  const need = t(T, 'skill.trial.need') + div(p.personality.prudence * t(T, 'skill.trial.prudence'), 100) - div(p.personality.ambition * t(T, 'skill.trial.ambition'), 100);
  return chance >= need;
}

/** Those at the top of their rank try to rise, on their own tick, after training. */
function trials(w: World, T: Tuning, who: readonly Person[]): void {
  const K = knob(T);
  for (const p of who) {
    if (!alive(p) || p.gift <= 0 || p.rank < 1 || p.rank >= TOP || p.journey) continue; // no trial on the road
    if (!atLimit(T, p) || w.year < p.nextTrial) continue;
    const target = p.rank + 1;
    if (target === TRAINED && age(w, p) < K['skill.trialFromAge']) continue; // too young to be trained
    const needsItem = p.rank >= K['skill.treasure.minRank'];
    if (needsItem && !heldTreasure(w, p)) continue;
    let fee: 'proper' | 'lesser' | 'none' = 'none';
    startAction(
      w,
      T,
      { kind: 'trial', actorKind: 'person', actorId: p.id, targetKind: 'county', targetId: p.county, durationTicks: 0, data: { targetRank: target } },
      {
        reserve(world, tuning, rec) {
          fee = reserveFee(world, tuning, p, target, rec.id, rec.reservationIds);
          return true;
        },
        evaluate(world, tuning) {
          if (!wantsToTry(world, tuning, p, knownChance(tuning, p, target, fee))) {
            p.nextTrial = world.year + 1;
            return false;
          }
          return true;
        },
        resolve(world, tuning, rec) {
          // The fee is spent only now that the trial goes ahead.
          for (const id of rec.reservationIds) commitReservation(world, id, 'burn', 'trial_fee');
          rec.reservationIds.length = 0;
          if (needsItem) useTreasure(world, p); // spent, whatever comes of it
          // One's teacher stands by if they are there; otherwise a stronger housemate who is.
          const guard = teacherAtHand(world, p) ?? (p.faction >= 0 ? members(world, p.faction).find((q) => q.rank > p.rank && q.county === p.county && q.id !== p.id) : undefined);
          const chance = knownChance(tuning, p, target, fee) + p.comprehension * t(tuning, 'skill.trial.perComprehension') + p.fortune * t(tuning, 'skill.trial.perFortune') + (guard ? t(tuning, 'skill.trial.guard') : 0);
          const d = cursor(world.seed, 'TRIAL', p.id, world.year);
          const rolled = d.below(100);
          const notability = target >= 5 ? 3 : target === 4 ? 2 : target === 3 ? 1 : 0;
          world.stats[`trial.${target}`] = (world.stats[`trial.${target}`] ?? 0) + 1;
          if (rolled < chance) {
            p.rank = target;
            p.level = 1;
            p.progress = 0;
            p.lifespan = Math.max(p.lifespan, age(world, p) + K['skill.trial.lifeLeftOnRise'], lifespanFor(world, tuning, target, p.id, 'rise'));
            undergo(p, 'trial.passed');
            // A stronger housemate stood by: remembered with gratitude (docs/14 §4).
            if (guard) remember(tuning, p, { year: world.year, kind: 'helped', person: guard.id, faction: guard.faction, weight: t(tuning, 'memory.guarded') });
            world.stats[`trial.${target}.passed`] = (world.stats[`trial.${target}.passed`] ?? 0) + 1;
            if (notability) record(world, 'rise', { people: [p.id], county: p.county, x: rankName(target), notability });
            return 'passed';
          }
          world.stats[`trial.${target}.failed`] = (world.stats[`trial.${target}.failed`] ?? 0) + 1;
          if (d.below(100) < K['skill.trial.injuredPercent']) {
            p.level = Math.max(1, p.level - K['skill.trial.injured.levels']);
            p.progress = 0;
            p.woundedUntil = Math.max(p.woundedUntil ?? -1, world.year + K['skill.trial.injured.years']);
            p.nextTrial = world.year + K['skill.trial.injured.retryTimes'] * K['skill.trial.retryYears'];
            undergo(p, 'trial.injured');
            if (notability) record(world, 'rise.injured', { people: [p.id], county: p.county, x: rankName(target), notability });
            return 'injured';
          }
          p.progress = K['skill.trial.setback.progress'];
          p.nextTrial = world.year + K['skill.trial.retryYears'];
          undergo(p, 'trial.failed');
          if (notability > 1) record(world, 'rise.failed', { people: [p.id], county: p.county, x: rankName(target), notability: notability - 1 });
          return 'failed';
        },
      },
    );
  }
}

// ------------------------------------------------------------------ the ruleset

export const SKILL: Ruleset = {
  id: 'skill',
  ranks: RANKS,
  trainedRank: TRAINED,
  laws: [],

  rollGift(w, T, ...key) {
    return rollDepth(w, T, 'none', ...key);
  },

  childGift(w, T, father, mother, key) {
    const gifted = (p: Person) => p.gift > 0;
    const chance = gifted(father) && gifted(mother) ? t(T, 'skill.gift.chance.twoParents') : gifted(father) || gifted(mother) ? t(T, 'skill.gift.chance.oneParent') : t(T, 'skill.gift.chance.commoner');
    if (!roll(chance, w.seed, 'BIRTH/gifted', key)) return 0;
    // Often the depth of a gifted parent's (either, by the seed); otherwise drawn afresh.
    const parents = [father, mother].filter(gifted);
    const c = cursor(w.seed, 'BIRTH/gift', key);
    if (parents.length && c.chance(t(T, 'skill.gift.inherit'))) return c.pick(parents).gift;
    return rollDepth(w, T, 'child', key);
  },

  power(w, T, p) {
    if (p.rank < 1) return 0;
    return div(POWER(T)(p.rank) * (100 + (p.level - 1) * LEVEL_PERCENT(T)(p.rank)), 100);
  },

  rankPower(T, rank) {
    return rank < 1 ? 0 : POWER(T)(rank);
  },

  growUp(w, T, p, years) {
    // The gifted start training as children: the household sees it, and a deep gift is talked of.
    if (p.gift <= 0 || p.rank !== 0 || years !== t(T, 'skill.startAge')) return;
    p.rank = 1;
    p.level = 1;
    p.progress = 0;
    if (p.gift >= 4) record(w, 'gift.shown', { people: [p.id], county: p.county, x: p.gift, notability: p.gift >= 5 ? 2 : 1 });
  },

  personYear(w, T, who) {
    train(w, T, who);
    trials(w, T, who);
  },

  atLimit(w, T, p) {
    return p.gift > 0 && p.rank >= 1 && p.rank < TOP && atLimit(T, p);
  },

  nearRise(T, p) {
    if (p.gift <= 0 || p.rank < 1 || p.rank >= TOP) return -1;
    const levels = LEVELS(T)(p.rank);
    return Math.max(0, Math.min(100, div(((p.level - 1) * 1000 + p.progress) * 100, levels * 1000)));
  },

  yearsToRise(w, T, p) {
    if (p.gift <= 0 || p.rank < 1 || p.rank >= TOP) return -1;
    // As they reckon it: at their usual pace, not counting the time their duties take.
    return div(remainingPermille(T, p) * 100 * YEARS_PER_LEVEL(T)(p.rank), 1000 * Math.max(1, speed(w, T, p, 0)));
  },

  mostYearsToRise(T, p) {
    if (p.gift <= 0 || p.rank < 1 || p.rank >= TOP) return -1;
    // No one trains slower than `skill.minSpeed`.
    return div(remainingPermille(T, p) * 100 * YEARS_PER_LEVEL(T)(p.rank), 1000 * Math.max(1, knob(T)['skill.minSpeed']));
  },

  needsTreasure(w, T, p) {
    if (!alive(p) || p.gift <= 0 || p.rank < t(T, 'skill.treasure.minRank') || p.rank >= TOP || p.progress < 1000) return false;
    return !heldTreasure(w, p);
  },
};

