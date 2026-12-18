// What a faction believes about other factions' strength and wealth (docs/03 §6,
// docs/13-fixes-brief.md §1: knowledge comes strictly from evidence, never hidden truth).
// Councils weigh war, raids, peace and marriages on these subjective beliefs; only the
// battle itself is decided by truth.
//
// Evidence, best first:
//   a battle:   both sides see what the other actually fielded (`source: 'battle'`);
//   watching:   counties we hold or where our people stand (`source: 'direct'`, via `impressionOf`);
//   knowing:    border counties and allies' lands (`source: 'inference'`);
//   rumour:     two hops away (`source: 'rumour'`, only when nothing fresher exists).
// With no evidence at all, a rival is genuinely unknown (`known: false`, `power: 0`, `wealth: 0`).
// Every estimate is stored in `w.knowing` with source, confidence, acquisition year and
// contradictory evidence, and mirrored onto `f.intel` for fast council reads.

import type { Faction, Person, World } from './types.ts';
import { clamp, div, rand } from './util.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from './tuning.ts';
import { alive } from './people.ts';
import { knowledgeOf } from './projection.ts';
import { personPower } from './power.ts';
import { absent } from './seclusion.ts';
import { rules, topRank, trainedRank } from './rules.ts';
import { factionHeardSecluded, factionKnowsExpert, factionNews, impressionOf } from './news/index.ts';
import {
  ensureKnowingSync,
  forgetHolder,
  forgetSubject,
  getBelief,
  recordBelief,
  type BeliefSource,
} from './knowing/index.ts';

export interface Estimate {
  known: boolean; // false when the faction has no evidence at all (Fix 1)
  power: number;
  wealth: number;
  year: number; // when it was last formed (-1 if unknown)
  confidence: number; // 0..100
  source: BeliefSource | 'none';
  // The greatest of their people we have seen or heard of, and remember:
  best?: number; // their rank; -1 if only known as far beyond us
  bestPerson?: number; // who, if named; -1 if not
  bestSure?: number; // how sure we were, 0..100
  bestYear?: number; // when we last saw them or heard of them
}

const standingOf = (rank: number, beyond: boolean) => (beyond ? 99 : rank);

/** What a faction believes of a rival's greatest expert. */
export interface RivalExpert {
  rank: number; // the rank believed, 0 if none is known
  beyond: boolean; // seen or heard to be far beyond us, rank unknown
  certainty: number; // how sure, 0..100
  withdrawn: number; // how sure we are that they are in seclusion, 0..100
  person: number; // who, if named; -1 if not
}

/**
 * Measurement/reporting helper only: every faction's true strength.
 * Never called by NPC decision-making (Fix 1).
 */
export function truePowers(w: World, T: Tuning): number[] {
  const s = w.factions.map(() => 0);
  for (const p of w.living) if (p.died < 0 && p.faction >= 0 && p.rank >= 1 && w.year - p.born >= t(T, 'life.adultAge')) s[p.faction] += personPower(w, T, p);
  for (const c of w.counties) if (c.owner >= 0) s[c.owner] += div(c.populace, t(T, 'combat.levyPerPopulace'));
  return s;
}

function blur(w: World, value: number, spread: number, ...key: number[]): number {
  const noise = (rand(w.seed, 'INTEL', w.year, ...key) % (2 * spread + 1)) - spread;
  return Math.max(0, div(value * (100 + noise), 100));
}

/**
 * Measurement/reporting helper only: every faction's greatest rank among its grown members.
 * Never called by NPC decision-making (Fix 1).
 */
export function trueBests(w: World, T: Tuning = DEFAULT_SIM_TUNING): number[] {
  const b = w.factions.map(() => 0);
  const grown = t(T, 'life.adultAge');
  for (const p of w.living) if (p.died < 0 && p.faction >= 0 && w.year - p.born >= grown && p.rank > b[p.faction]) b[p.faction] = p.rank;
  return b;
}

/** Estimate a sighted person's strength purely from how `observer` perceives them (`impressionOf`). */
function perceivedFighterPower(w: World, T: Tuning, observer: Person, target: Person): number {
  const imp = impressionOf(w, T, observer, target, w.tick);
  const rank = imp.farBeyond ? Math.min(topRank(), observer.rank + 2) : clamp(imp.apparentRank, 0, topRank());
  if (rank < 1) return 0;
  let pwr = rules().rankPower(T, rank);
  if (observer.county === target.county && (target.woundedUntil ?? -1) > w.year) {
    pwr = div(pwr, 2);
  }
  return pwr;
}

/** Drop ended factions and dead people from `w.knowing` so belief storage stays bounded across centuries. */
function pruneKnowing(w: World): void {
  const st = w.knowing;
  if (!st) return;
  for (const hKey of Object.keys(st.byHolder)) {
    if (hKey.startsWith('faction:')) {
      const id = Number(hKey.slice(8));
      const f = w.factions[id];
      if (!f || f.ended >= 0) delete st.byHolder[hKey];
    } else if (hKey.startsWith('person:')) {
      const id = Number(hKey.slice(7));
      const p = w.people[id];
      if (!p || !alive(p)) delete st.byHolder[hKey];
    }
  }
}

/**
 * Once a year: each faction forms beliefs about other factions strictly from what its people
 * and borders can see (`impressionOf` + visible counties/mines/levies + heard news), never
 * from true faction power or true treasury wealth.
 */
export function observeOthers(w: World, T: Tuning): void {
  ensureKnowingSync();
  pruneKnowing(w);

  const grown = t(T, 'life.adultAge');
  const levyDiv = Math.max(1, t(T, 'combat.levyPerPopulace'));
  const taxPct = t(T, 'economy.taxPercent');
  const perWealth = Math.max(1, t(T, 'economy.grainPerWealth'));
  const mineralRate = t(T, 'economy.mineralWealth');
  const escortPay = t(T, 'company.escortPay');
  const R = rules();
  const noviceRank = Math.min(1, topRank());
  const novicePower = R.rankPower(T, noviceRank);
  const trainedPower = R.rankPower(T, trainedRank());
  const rumourStale = t(T, 'intel.rumourStale');

  const activeFactions = w.factions.filter((f) => f.ended < 0);

  // One pass over the living: member presence per county, visible adult members, and representative observers.
  const homes = new Map<number, Set<number>>();
  const adults = new Map<number, Person[]>();
  const bestAt = new Map<string, Person>();
  const fallbackObs = new Map<number, Person>();

  for (let i = 0; i < w.living.length; i++) {
    const p = w.living[i];
    if (!alive(p) || p.faction < 0) continue;
    let h = homes.get(p.faction);
    if (!h) homes.set(p.faction, (h = new Set()));
    h.add(p.county);

    if (absent(w, p)) continue;
    const prevFall = fallbackObs.get(p.faction);
    if (!prevFall || p.rank > prevFall.rank || (p.rank === prevFall.rank && p.id < prevFall.id)) {
      fallbackObs.set(p.faction, p);
    }
    const atKey = `${p.faction}:${p.county}`;
    const prevAt = bestAt.get(atKey);
    if (!prevAt || p.rank > prevAt.rank || (p.rank === prevAt.rank && p.id < prevAt.id)) {
      bestAt.set(atKey, p);
    }
    if (p.rank >= 1 && w.year - p.born >= grown) {
      let list = adults.get(p.faction);
      if (!list) adults.set(p.faction, (list = []));
      list.push(p);
    }
  }

  // Group counties by owner once.
  const ownedCounties = new Map<number, World['counties'][number][]>();
  for (let i = 0; i < w.counties.length; i++) {
    const c = w.counties[i];
    if (c.owner < 0) continue;
    let list = ownedCounties.get(c.owner);
    if (!list) ownedCounties.set(c.owner, (list = []));
    list.push(c);
  }

  for (let fi = 0; fi < activeFactions.length; fi++) {
    const f = activeFactions[fi];
    const k = knowledgeOf(w, f.id, T, homes.get(f.id) ?? []);

    // Best sight level we have of any county each other faction owns or stands in.
    const sight = new Map<number, number>();
    const see = (g: number, level: number) => {
      if (level > (sight.get(g) ?? 0)) sight.set(g, level);
    };
    for (let ci = 0; ci < w.counties.length; ci++) {
      const c = w.counties[ci];
      if (c.owner >= 0 && c.owner !== f.id && k[c.id] > 0) see(c.owner, k[c.id]);
    }
    for (const [g, h] of homes) {
      if (g === f.id) continue;
      for (const cid of h) if (k[cid] > 0) see(g, k[cid]);
    }

    f.intel ??= {};
    const fObs = fallbackObs.get(f.id);

    for (let gi = 0; gi < activeFactions.length; gi++) {
      const g = activeFactions[gi];
      if (g.id === f.id) continue;
      const level = sight.get(g.id) ?? 0;
      if (level === 0) continue; // unseen: form no fresh belief

      const old = f.intel[g.id];
      if (level === 1 && old && w.year - old.year < rumourStale) continue;

      let seenPower = 0;
      let seenWealth = 0;
      let visibleLandCount = 0;
      let seenFighters = 0;

      // 1. Observable counties of `g` (only those within sight `k[c] >= 1`).
      const gLand = ownedCounties.get(g.id);
      if (gLand) {
        for (let ci = 0; ci < gLand.length; ci++) {
          const c = gLand[ci];
          const cl = k[c.id];
          if (cl < 1) continue;
          visibleLandCount++;
          seenPower += div(c.populace, levyDiv);
          const harvest = div(c.populace * w.geo.counties[c.id].fertility, 1000);
          seenWealth += div(div(harvest * taxPct, 100) * 3, perWealth);
          // What is dug there shows only to those who watch the land closely.
          if (cl >= 3) seenWealth += div(w.geo.counties[c.id].minerals * mineralRate * 3, 100);
        }
      }

      // 2. Observable members of `g` (strictly via `impressionOf` where seen, coarse hearsay at rumour range).
      const gAdults = adults.get(g.id);
      if (gAdults) {
        for (let pi = 0; pi < gAdults.length; pi++) {
          const p = gAdults[pi];
          const pl = k[p.county];
          if (pl < 1) continue;
          seenFighters++;
          if (pl >= 2) {
            const obs = bestAt.get(`${f.id}:${p.county}`) ?? fObs;
            seenPower += obs ? perceivedFighterPower(w, T, obs, p) : trainedPower;
          } else {
            // Rumour range: hear that they have fighters, never their hidden true rank.
            seenPower += novicePower;
          }
        }
      }

      // 3. At rumour range, fold in any expert heard of through news.
      if (level === 1) {
        const heardEx = factionKnowsExpert(w, T, f.id, g.id);
        if (heardEx.known) {
          const r = heardEx.farBeyond ? Math.min(topRank(), (fObs?.rank ?? trainedRank()) + 2) : clamp(heardEx.bestRank, 1, topRank());
          seenPower += R.rankPower(T, r);
        }
      }

      // 4. Landless bands: infer modest camp wealth from visible headcount, never reading `g.wealth`.
      if (visibleLandCount === 0 && seenFighters > 0) {
        seenWealth += seenFighters * escortPay * 5;
      }

      const spread = t(T, level >= 3 ? 'intel.watched' : level === 2 ? 'intel.known' : 'intel.rumoured');
      const estPower = blur(w, seenPower, spread, f.id, g.id, 0);
      const estWealth = blur(w, seenWealth, spread, f.id, g.id, 1);
      const source: BeliefSource = level >= 3 ? 'direct' : level === 2 ? 'inference' : 'rumour';
      const confidence = level >= 3 ? 80 : level === 2 ? 55 : 30;

      const pb = recordBelief(w, 'faction', f.id, {
        subjectKind: 'faction',
        subjectId: g.id,
        aspect: 'power',
        value: estPower,
        source,
        confidence,
        year: w.year,
      });
      const sb = recordBelief(w, 'faction', f.id, {
        subjectKind: 'faction',
        subjectId: g.id,
        aspect: 'wealth',
        value: estWealth,
        source,
        confidence,
        year: w.year,
      });

      const e: Estimate = {
        known: true,
        power: Number(pb.value),
        wealth: Number(sb.value),
        year: Math.max(pb.year, sb.year),
        confidence: pb.confidence,
        source: pb.source,
      };
      if (old?.best !== undefined) {
        Object.assign(e, {
          best: old.best,
          bestPerson: old.bestPerson,
          bestSure: old.bestSure,
          bestYear: old.bestYear,
        });
      }
      f.intel[g.id] = e;
    }

    // Forget factions that are gone.
    for (const id of Object.keys(f.intel)) {
      const fid = Number(id);
      if (w.factions[fid].ended >= 0) {
        delete f.intel[fid];
        forgetSubject(w, 'faction', fid);
        forgetHolder(w, 'faction', fid);
      }
    }
  }
}

/**
 * After a battle each side knows what the other really fielded, and the greatest who fought.
 * Who did not come out is not seen: a lesser fighter does not replace a greater one remembered.
 * Never peeks at the enemy's true treasury (`g.wealth`).
 */
export function learnFromBattle(
  w: World,
  a: Faction,
  d: Faction,
  aPower: number,
  dPower: number,
  aBest = 0,
  dBest = 0,
  T: Tuning = DEFAULT_SIM_TUNING,
): void {
  ensureKnowingSync();
  for (const [f, g, power, best] of [
    [a, d, dPower, dBest],
    [d, a, aPower, aBest],
  ] as const) {
    const old = f.intel?.[g.id];
    const priorWealth = old?.wealth ?? Number(getBelief(w, 'faction', f.id, 'faction', g.id, 'wealth')?.value ?? 0);
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: g.id,
      aspect: 'power',
      value: power,
      source: 'battle',
      confidence: 95,
      year: w.year,
    });
    const e: Estimate = {
      known: true,
      power,
      wealth: priorWealth,
      year: w.year,
      confidence: 95,
      source: 'battle',
    };
    if (old?.best !== undefined) {
      Object.assign(e, {
        best: old.best,
        bestPerson: old.bestPerson,
        bestSure: old.bestSure,
        bestYear: old.bestYear,
      });
    }
    if (!remembered(w, T, f, g.id) || best >= standingOf(e.best ?? 0, e.best === -1)) {
      Object.assign(e, { best, bestPerson: -1, bestSure: 100, bestYear: w.year });
    }
    (f.intel ??= {})[g.id] = e;
  }
}

/**
 * What `f` believes about `g`. With no evidence at all, `g` is genuinely unknown (`known: false`,
 * `power: 0`, `wealth: 0`): never reads true strength or true wealth (Fix 1).
 */
export function believed(w: World, _T: Tuning, f: Faction, g: number): Estimate {
  const e = f.intel?.[g];
  const pb = getBelief(w, 'faction', f.id, 'faction', g, 'power');
  const sb = getBelief(w, 'faction', f.id, 'faction', g, 'wealth');
  if (e) {
    const isKnown = e.known ?? (e.year >= 0 || !!pb || !!sb);
    return {
      ...e,
      known: isKnown,
      confidence: e.confidence ?? pb?.confidence ?? sb?.confidence ?? (isKnown ? 60 : 0),
      source: e.source ?? pb?.source ?? sb?.source ?? (isKnown ? 'inference' : 'none'),
    };
  }
  if (pb || sb) {
    return {
      known: true,
      power: Number(pb?.value ?? 0),
      wealth: Number(sb?.value ?? 0),
      year: Math.max(pb?.year ?? -1, sb?.year ?? -1),
      confidence: pb?.confidence ?? sb?.confidence ?? 50,
      source: pb?.source ?? sb?.source ?? 'inference',
    };
  }
  return { known: false, power: 0, wealth: 0, year: -1, confidence: 0, source: 'none' };
}

/** What a faction has heard, read once for several questions asked together (no news comes between). */
export interface Heard {
  dead?: Set<number>;
}

/** The greatest of `g`'s people `f` remembers, unless it was long ago or `f` has heard they died. */
function remembered(w: World, T: Tuning, f: Faction, g: number, heard: Heard = {}): RivalExpert | null {
  const e = f.intel?.[g];
  if (e?.best === undefined) return null;
  const bestYear = e.bestYear ?? (e.year >= 0 ? e.year : w.year);
  if (w.year - bestYear > t(T, 'intel.expertYears')) return null;
  const person = e.bestPerson ?? -1;
  if (person >= 0) {
    if (!heard.dead) {
      heard.dead = new Set();
      for (const n of factionNews(w, f.id)) if (n.subjectPerson >= 0 && n.kind.startsWith('death.')) heard.dead.add(n.subjectPerson);
    }
    if (heard.dead.has(person)) return null;
  }
  return { rank: Math.max(0, e.best), beyond: e.best === -1, certainty: e.bestSure ?? 100, withdrawn: 0, person };
}

/**
 * What `f` believes of `g`'s greatest expert (docs/05 §6.1, docs/08 N4): the greatest its
 * own people see or have heard of (`factionKnowsExpert`), or the greatest it remembers seeing,
 * hearing of or fighting within `intel.expertYears`. Nothing is known otherwise, however famous
 * the truth. If the one believed greatest is heard to be in seclusion, they may not come out.
 * With `remember`, what is seen or heard now is kept in memory (councils do this; a reader
 * such as a measurement script does not). `news`: share it between questions asked together.
 */
export function expertOf(w: World, T: Tuning, f: Faction, g: number, remember = false, news: Heard = {}): RivalExpert {
  const b = factionKnowsExpert(w, T, f.id, g);
  const heard: RivalExpert = {
    rank: b.known && !b.farBeyond ? b.bestRank : 0,
    beyond: b.known && b.farBeyond,
    certainty: b.known ? b.certainty : 0,
    withdrawn: 0,
    person: b.known ? b.personId : -1,
  };
  const m = remembered(w, T, f, g, news);
  const e = f.intel?.[g];
  if (
    remember &&
    b.known &&
    e &&
    (!m || (m.person >= 0 && m.person === heard.person) || standingOf(heard.rank, heard.beyond) >= standingOf(m.rank, m.beyond))
  ) {
    Object.assign(e, {
      best: heard.beyond ? -1 : heard.rank,
      bestPerson: heard.person,
      bestSure: heard.certainty,
      bestYear: b.year,
    });
  }
  const out = m && standingOf(m.rank, m.beyond) > standingOf(heard.rank, heard.beyond) ? m : heard;
  if (out.person >= 0) {
    const s = factionHeardSecluded(w, T, f.id, out.person);
    if (s.believed) out.withdrawn = s.certainty;
  }
  return out;
}
