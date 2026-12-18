// N3: Perception, hiding strength, and impressions of another person
// (docs/08-news-brief.md §3 N3 & §5; owner's answer on hidden perception gift).
//
// Every person carries a hidden perception gift (0 dull .. 4 rare) rolled
// deterministically from the tunable population distribution in data/tuning/news.json.
// Strong people whose temperament leans cautious/guarded hide their strength;
// ordinary observers only read ranks up to `perception.rankGap` above their own
// ("far beyond me" beyond that), while observers with strong perception catch glimpses
// of hidden strength.

import type { Person, World } from '../types.ts';
import { rankName, topRank } from '../rules.ts';
import { below, clamp, roll } from '../util.ts';
import { t, type Tuning } from '../tuning.ts';
import { fullName, isCloseKin } from '../people.ts';
import type { Impression, PerceptionLearningBonus } from './types.ts';
import { NEWS_CONTENT, fillTemplate } from './templates.ts';

export const PERCEPTION_TIERS = ['Dull', 'Ordinary', 'Sharp', 'Keen', 'Rare'] as const;

/**
 * Deterministic hidden perception gift (0..4) for any person, drawn from the
 * tunable population distribution `news.perception.dist.0..4`.
 */
export function perceptionOf(w: World, T: Tuning, p: Person): number {
  const w0 = Math.max(0, t(T, 'news.perception.dist.0'));
  const w1 = Math.max(0, t(T, 'news.perception.dist.1'));
  const w2 = Math.max(0, t(T, 'news.perception.dist.2'));
  const w3 = Math.max(0, t(T, 'news.perception.dist.3'));
  const w4 = Math.max(0, t(T, 'news.perception.dist.4'));
  const total = w0 + w1 + w2 + w3 + w4;
  if (total <= 0) return 1;
  let r = below(total, w.seed, 'NEWS/perception', p.id);
  if ((r -= w0) < 0) return 0;
  if ((r -= w1) < 0) return 1;
  if ((r -= w2) < 0) return 2;
  if ((r -= w3) < 0) return 3;
  return 4;
}

/**
 * How much a person's hidden perception gift speeds up (or slows down) learning
 * new arts and methods. Offered for the simulation side to wire into seclusion
 * and training (docs/news-notes.md).
 */
export function perceptionLearningBonus(w: World, T: Tuning, p: Person): PerceptionLearningBonus {
  const tier = perceptionOf(w, T, p);
  if (tier === 0) {
    const pen = -t(T, 'news.perception.learnPenalty.dull');
    return { tier, artSpeedPct: pen, methodSpeedPct: pen };
  }
  const above = tier - 1;
  return {
    tier,
    artSpeedPct: above * t(T, 'news.perception.learnArt.perTier'),
    methodSpeedPct: above * t(T, 'news.perception.learnMethod.perTier'),
  };
}

/**
 * Whether `p` keeps their true strength hidden by habit: a mechanism from rank
 * and temperament (prudence + guile - pride), never a special case by faction type.
 */
export function hidesStrength(T: Tuning, p: Person): boolean {
  if (p.rank < t(T, 'news.hide.minRank')) return false;
  const q = p.personality;
  return q.prudence + q.guile - q.pride >= t(T, 'news.hide.threshold');
}

/** The rank `p` presents to an ordinary eye when hiding their strength. */
export function veiledRank(T: Tuning, p: Person): number {
  if (!hidesStrength(T, p)) return p.rank;
  return Math.max(1, p.rank - t(T, 'news.hide.levelsDown'));
}

/** Whether `observer` already knows `target` by name from faction, kin, memory, or news. */
export function knowsPerson(w: World, observer: Person, target: Person): boolean {
  if (observer.id === target.id) return true;
  if (observer.faction >= 0 && observer.faction === target.faction) return true;
  if (observer.spouse === target.id || isCloseKin(w, observer, target)) return true;
  for (const m of observer.memories) if (m.person === target.id) return true;
  if (observer.faction >= 0 && w.news?.byFaction) {
    const items = w.news.byFaction[observer.faction];
    if (items) {
      for (const item of items) if (item.subjectPerson === target.id) return true;
    }
  }
  return false;
}

/** Chance (0..100) that `observer` catches a glimpse of `target`'s hidden strength. */
export function glimpseChance(w: World, T: Tuning, observer: Person, target: Person): number {
  if (observer.id === target.id) return 0;
  if (!hidesStrength(T, target)) return 0;
  const tier = perceptionOf(w, T, observer);
  const minTier = t(T, 'news.perception.glimpseMinTier');
  if (tier < minTier) return 0;
  const base = t(T, 'news.perception.glimpseBase') + (tier >= 4 ? t(T, 'news.perception.glimpseRareBonus') : 0);
  const gap = Math.max(0, target.rank - observer.rank);
  const penalty = gap * t(T, 'news.perception.glimpsePerGap');
  return clamp(base - penalty, t(T, 'news.perception.glimpseMin'), 100);
}

/**
 * What `observer` makes of `target` on meeting or seeing them:
 * - Name only if already known (faction, kin, memory, or heard news).
 * - Rank readable up to `observer.rank + news.perception.rankGap`; beyond that: "far beyond me".
 * - If `target` hides their strength, an ordinary observer sees the veiled rank;
 *   an observer with strong perception may catch a glimpse of hidden depth.
 */
export function impressionOf(
  w: World,
  T: Tuning,
  observer: Person,
  target: Person,
  contextKey: string | number = w.year,
): Impression {
  const knownName = knowsPerson(w, observer, target);
  const who = knownName ? fullName(target) : NEWS_CONTENT.impressions.stranger;

  if (observer.id === target.id) {
    return {
      knownName: true,
      apparentRank: target.rank,
      farBeyond: false,
      glimpsedHidden: false,
      summary: fillTemplate(NEWS_CONTENT.impressions.knownRank, { who, rank: rankName(target.rank) }),
    };
  }

  const hiding = hidesStrength(T, target);
  const shownRank = hiding ? veiledRank(T, target) : target.rank;
  const maxReadable = observer.rank + t(T, 'news.perception.rankGap');
  const farBeyond = shownRank > maxReadable;
  const apparentRank = farBeyond ? -1 : shownRank;

  let glimpsedHidden = false;
  if (hiding) {
    const chance = glimpseChance(w, T, observer, target);
    if (chance > 0) {
      glimpsedHidden = roll(chance, w.seed, 'NEWS/glimpse', contextKey, observer.id, target.id);
    }
  }

  let summary: string;
  if (glimpsedHidden && farBeyond) {
    summary = fillTemplate(NEWS_CONTENT.impressions.glimpseBeyond, { who });
  } else if (glimpsedHidden) {
    summary = fillTemplate(NEWS_CONTENT.impressions.glimpse, { who, rank: rankName(apparentRank) });
  } else if (farBeyond) {
    summary = fillTemplate(NEWS_CONTENT.impressions.farBeyond, { who });
  } else {
    summary = fillTemplate(NEWS_CONTENT.impressions.knownRank, { who, rank: rankName(apparentRank) });
  }

  return { knownName, apparentRank, farBeyond, glimpsedHidden, summary };
}

/** Deterministic helper used when distorting a perceived rank in a rumour. */
export function distortRank(w: World, rank: number, eventIndex: number, targetFaction: number): number {
  const dir = below(2, w.seed, 'NEWS/distort/rank', w.year, eventIndex, targetFaction) === 0 ? -1 : 1;
  const next = clamp(rank + dir, 1, topRank());
  return next === rank ? clamp(rank - dir, 1, topRank()) : next;
}
