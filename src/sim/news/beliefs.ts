// N4: Feeding beliefs (docs/08-news-brief.md §3 N4).
//
// Read-only functions offered to the simulation's councils (`factions.ts`, `intel.ts`)
// and player projection (`projection.ts`). Every faction — the player's included —
// learns only from its own household, direct sightings in counties where its people
// live, and reports/rumours recorded in `w.news`.

import type { World } from '../types.ts';
import { t, type Tuning, DEFAULT_SIM_TUNING } from '../tuning.ts';
import { age, alive, isCloseKin, members } from '../people.ts';
import { secluded } from '../seclusion.ts';
import { impressionOf } from './perception.ts';
import { topRank } from '../rules.ts';
import type { ExpertBelief, NewsItem, NewsState, SeclusionBelief } from './types.ts';

export interface NewsQueryOptions {
  minCertainty?: number;
  kind?: string;
  sinceYear?: number;
}

/** What `factionId` has heard and still remembers, newest first. Same rules for player and NPCs. */
export function factionNews(w: World, factionId: number, opts: NewsQueryOptions = {}): NewsItem[] {
  const state = w.news as NewsState | undefined;
  const list = state?.byFaction?.[factionId];
  if (!list || list.length === 0) return [];
  const minCert = opts.minCertainty ?? 0;
  const since = opts.sinceYear ?? -Infinity;
  return list
    .filter((it) => it.certainty >= minCert && it.heardYear >= since && (!opts.kind || it.kind === opts.kind))
    .slice()
    .sort((a, b) => b.heardYear - a.heardYear || b.notability - a.notability || b.id - a.id);
}

/** People known by name to `factionId` (own members, close kin of members, and subjects named in news). */
export function factionKnownPeople(w: World, factionId: number): Set<number> {
  const known = new Set<number>();
  const own = members(w, factionId);
  for (let i = 0; i < own.length; i++) {
    const p = own[i];
    known.add(p.id);
    if (p.spouse >= 0) known.add(p.spouse);
    if (p.father >= 0) known.add(p.father);
    if (p.mother >= 0) known.add(p.mother);
    for (const c of p.children) known.add(c);
    for (const m of p.memories) if (m.person >= 0) known.add(m.person);
  }
  for (const it of factionNews(w, factionId)) {
    if (it.subjectPerson >= 0) known.add(it.subjectPerson);
  }
  return known;
}

/**
 * What `viewerId` believes about `targetFactionId`'s strongest member, from evidence:
 * - For itself: knows its own strongest living grown member directly.
 * - For another faction: checks direct sightings by its own people sharing a county
 *   with `targetFactionId`'s members (subject to `impressionOf` rank limits & hiding!),
 *   and checks heard reports/rumours in `w.news.byFaction[viewerId]`.
 *
 * Offered to replace `intel.ts`'s assumption that a rival's greatest expert is always known.
 */
export function factionKnowsExpert(
  w: World,
  T: Tuning = DEFAULT_SIM_TUNING,
  viewerId: number,
  targetFactionId: number,
): ExpertBelief {
  const minAge = t(T, 'news.witness.minAge');

  // A faction knows its own people directly.
  if (viewerId === targetFactionId) {
    let bestRank = 0;
    let bestId = -1;
    const own = members(w, targetFactionId);
    for (let i = 0; i < own.length; i++) {
      const p = own[i];
      if (age(w, p) < minAge) continue;
      if (p.rank > bestRank || (p.rank === bestRank && bestId < 0)) {
        bestRank = p.rank;
        bestId = p.id;
      }
    }
    return {
      known: bestId >= 0,
      bestRank,
      farBeyond: false,
      certainty: bestId >= 0 ? 100 : 0,
      source: bestId >= 0 ? 'own' : 'none',
      year: w.year,
      personId: bestId,
    };
  }

  let best: ExpertBelief = {
    known: false,
    bestRank: 0,
    farBeyond: false,
    certainty: 0,
    source: 'none',
    year: -1,
    personId: -1,
  };

  // 1. Direct sightings: own living members in the same county as a target faction member.
  const rankGap = t(T, 'news.perception.rankGap');
  const watchedCounties = new Map<number, number>(); // county -> strongest observer person id
  const viewers = members(w, viewerId);
  let viewerBest = 0;
  for (let i = 0; i < viewers.length; i++) {
    const p = viewers[i];
    if (p.rank > viewerBest) viewerBest = p.rank;
    if (age(w, p) < minAge || secluded(w, p)) continue;
    const prevId = watchedCounties.get(p.county);
    if (prevId === undefined || p.rank > w.people[prevId].rank) {
      watchedCounties.set(p.county, p.id);
    }
  }
  const targets = members(w, targetFactionId);
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (age(w, target) < minAge) continue;
    const obsId = watchedCounties.get(target.county);
    if (obsId === undefined) continue;
    const obs = w.people[obsId];
    const imp = impressionOf(w, T, obs, target, w.year);
    const lowerBound = Math.min(topRank(), obs.rank + rankGap + 1);
    // An untrained or weak member seeing someone beyond them only proves `>= lowerBound`,
    // not that the target is far beyond the whole faction's strongest elders.
    const beyondFaction = imp.farBeyond && lowerBound > viewerBest;
    const effectiveRank = imp.farBeyond ? (beyondFaction ? -1 : lowerBound) : imp.apparentRank;
    const standing = beyondFaction ? 99 : effectiveRank;
    const curRank = best.farBeyond ? 99 : best.bestRank;
    if (!best.known || standing > curRank || (standing === curRank && best.source !== 'direct')) {
      best = {
        known: true,
        bestRank: effectiveRank,
        farBeyond: beyondFaction,
        certainty: t(T, 'news.rumour.certaintyStart'),
        source: 'direct',
        year: w.year,
        personId: imp.knownName ? target.id : -1,
      };
    }
  }

  // 2. Reports and rumours heard by `viewerId` involving `targetFactionId`.
  const items = factionNews(w, viewerId);
  for (const it of items) {
    if (it.subjectFaction !== targetFactionId) continue;
    if (it.kind.startsWith('death.')) continue; // a report of someone dying is never evidence of a living expert
    if (!it.farBeyond && it.perceivedRank < 0) continue;
    // Skip dead subjects only if the viewer has ALSO heard of their death.
    if (it.subjectPerson >= 0 && items.some((d) => d.kind.startsWith('death.') && d.subjectPerson === it.subjectPerson && d.year >= it.year)) {
      continue;
    }
    // If our own direct witness reported "far beyond me", weigh it against their own rank.
    let itemBeyond = it.farBeyond;
    let itemRank = it.perceivedRank;
    if (itemBeyond && it.hops === 0 && it.teller >= 0 && it.teller < w.people.length) {
      const teller = w.people[it.teller];
      if (teller && teller.faction === viewerId) {
        const lb = Math.min(topRank(), teller.rank + rankGap + 1);
        if (lb <= viewerBest) {
          itemBeyond = false;
          itemRank = lb;
        }
      }
    }
    const candidateRank = itemBeyond ? 99 : itemRank;
    const curRank = best.known ? (best.farBeyond ? 99 : best.bestRank) : -1;
    const better =
      !best.known ||
      candidateRank > curRank ||
      (candidateRank === curRank && it.certainty > best.certainty);
    if (better) {
      best = {
        known: true,
        bestRank: itemBeyond ? -1 : itemRank,
        farBeyond: itemBeyond,
        certainty: it.certainty,
        source: it.hops === 0 ? 'direct' : 'rumour',
        year: it.heardYear,
        personId: it.subjectPerson,
      };
    }
  }

  return best;
}

/**
 * Whether `viewerId` has evidence that `personId` is currently withdrawn in seclusion.
 * - Their own faction always knows directly.
 * - Close kin inside `viewerId` know directly if in the same county.
 * - Any other faction knows only if it witnessed or heard a recent `secluded` report/rumour
 *   (and has not seen them active in public since).
 */
export function factionHeardSecluded(
  w: World,
  T: Tuning = DEFAULT_SIM_TUNING,
  viewerId: number,
  personId: number,
): SeclusionBelief {
  if (personId < 0 || personId >= w.people.length) {
    return { believed: false, certainty: 0, year: -1, source: 'none' };
  }
  const target = w.people[personId];
  if (!alive(target)) {
    return { believed: false, certainty: 0, year: -1, source: 'none' };
  }

  // Own household knows directly.
  if (target.faction === viewerId) {
    const active = secluded(w, target);
    return {
      believed: active,
      certainty: active ? 100 : 0,
      year: active ? target.secluded!.since : -1,
      source: active ? 'own' : 'none',
    };
  }

  // Close kin in the same county notice directly.
  const viewers = members(w, viewerId);
  for (let i = 0; i < viewers.length; i++) {
    const p = viewers[i];
    if (p.county !== target.county) continue;
    if (isCloseKin(w, p, target) && secluded(w, target)) {
      return { believed: true, certainty: t(T, 'news.rumour.certaintyStart'), year: target.secluded!.since, source: 'direct' };
    }
  }

  // Otherwise, check heard reports and rumours of seclusion (within a plausible duration window).
  const items = factionNews(w, viewerId);
  let latestSeclusion: NewsItem | null = null;
  let latestActiveYear = -1;
  for (const it of items) {
    if (it.subjectPerson !== personId) continue;
    if (it.kind === 'secluded') {
      if (!latestSeclusion || it.year > latestSeclusion.year || (it.year === latestSeclusion.year && it.certainty > latestSeclusion.certainty)) {
        latestSeclusion = it;
      }
    } else if (it.year > latestActiveYear) {
      latestActiveYear = it.year;
    }
  }

  if (!latestSeclusion || latestActiveYear > latestSeclusion.year) {
    return { believed: false, certainty: 0, year: -1, source: 'none' };
  }

  // Assume a rumoured seclusion stays plausible for up to `rumour.years / 2` (or at least `rumour.seclusionMinStale` years).
  const maxStale = Math.max(t(T, 'news.rumour.seclusionMinStale'), Math.floor(t(T, 'news.rumour.years') / 2));
  if (w.year - latestSeclusion.year > maxStale) {
    return { believed: false, certainty: 0, year: -1, source: 'none' };
  }

  return {
    believed: true,
    certainty: latestSeclusion.certainty,
    year: latestSeclusion.heardYear,
    source: latestSeclusion.hops === 0 ? 'direct' : 'rumour',
  };
}
