// N1 (Witnesses), N2 (Telling & Rumour), V0 (per-tick spread), and Fix 2 (real-time
// historical witnessing & subjective reports) — docs/08-news-brief.md, docs/13-fixes-brief.md §2.
//
// At the exact moment an event is recorded in `src/sim/chronicle.ts`, `captureEventAtMoment`
// freezes who was physically present (and who saw an omen from neighbouring counties) along
// with each witness's subjective perception (`impressionOf`) at that moment. Reporting and
// rumour propagation happen smoothly across quiet ticks later, always communicating what the
// witness actually perceived rather than objective chronicle text.
// Writes strictly to `w.news`, never mutating any other world state.

import type { ChronicleEvent, Faction, Person, World } from '../types.ts';
import { TICKS_PER_YEAR } from '../types.ts';
import { rankName } from '../rules.ts';
import { below, clamp, div, roll } from '../util.ts';
import { tell } from '../../text/lines.ts';
import { t, type Tuning } from '../tuning.ts';
import { age, alive, fullName, members } from '../people.ts';
import { secluded } from '../seclusion.ts';
import { opinion } from '../factions.ts';
import { renownRegard } from '../standing.ts';
import { NEWS_CONTENT, fillTemplate } from './templates.ts';
import { distortRank, impressionOf } from './perception.ts';
import type {
  DistortionKind,
  NewsItem,
  NewsState,
  NewsStats,
  WitnessObservation,
  WitnessRecord,
} from './types.ts';

// Quiet ticks (skipping the world passes at 0 lives, 9 marriages, 18 intel, 22 treasures,
// 27 economy, and 35 year-end stateDigest) so per-faction rumour spreading never stacks
// onto heavy ticks (docs/09 V0).
const QUIET_TICKS = [
  1, 2, 3, 4, 5, 6, 7, 8,
  10, 11, 12, 13, 14, 15, 16, 17,
  19, 20, 21,
  23, 24, 25, 26,
  28, 29, 30, 31, 32, 33, 34,
] as const;

const spreadTickOf = (factionId: number): number => QUIET_TICKS[(factionId * 7 + 3) % QUIET_TICKS.length];

// Fast in-memory index from eventIndex -> WitnessRecord (rebuilt automatically after load).
const WITNESS_INDEX = new WeakMap<NewsState, Map<number, WitnessRecord>>();

// Optional listeners notified when a faction receives a direct report or rumour (used by Fix 1 belief store).
export type NewsDeliveryListener = (w: World, factionId: number, item: NewsItem) => void;
const DELIVERY_LISTENERS: NewsDeliveryListener[] = [];

export function onNewsDelivered(fn: NewsDeliveryListener): void {
  if (!DELIVERY_LISTENERS.includes(fn)) DELIVERY_LISTENERS.push(fn);
}

// Optional listeners notified immediately when an event is captured at its real-time moment (used by Fix 1 & Relationships 14).
export type WitnessCaptureListener = (w: World, record: WitnessRecord, event: ChronicleEvent) => void;
const CAPTURE_LISTENERS: WitnessCaptureListener[] = [];

export function onWitnessCaptured(fn: WitnessCaptureListener): void {
  if (!CAPTURE_LISTENERS.includes(fn)) CAPTURE_LISTENERS.push(fn);
}

function getWitnessMap(state: NewsState): Map<number, WitnessRecord> {
  let map = WITNESS_INDEX.get(state);
  if (!map) {
    map = new Map();
    for (let i = 0; i < state.witnesses.length; i++) {
      map.set(state.witnesses[i].eventIndex, state.witnesses[i]);
    }
    WITNESS_INDEX.set(state, map);
  }
  return map;
}

function emptyStats(): NewsStats {
  return {
    eventsProcessed: 0,
    eventsSeen: 0,
    eventsUnseen: 0,
    witnessTotal: 0,
    directReports: 0,
    rumoursSpread: 0,
    rumoursDistorted: 0,
    distortedRank: 0,
    distortedCounty: 0,
    distortedPerson: 0,
    byKindSeen: {},
    byKindUnseen: {},
    byNotabilitySeen: {},
    byNotabilityUnseen: {},
    byKindHops: {},
  };
}

/** Initialize `w.news` if absent. */
export function ensureNewsState(w: World): NewsState {
  const existing = w.news as NewsState | undefined;
  if (existing && typeof existing.lastChronicleIndex === 'number' && existing.byFaction && existing.stats) {
    return existing;
  }
  const fresh: NewsState = {
    lastChronicleIndex: 0,
    nextId: 1,
    witnesses: [],
    byFaction: {},
    stats: emptyStats(),
  };
  w.news = fresh;
  return fresh;
}

/** Look up the real-time witness record captured for `eventIndex`, if still kept (Relationships §5 & tests). */
export function witnessesOf(w: World, eventIndex: number): WitnessRecord | undefined {
  const state = w.news as NewsState | undefined;
  if (!state) return undefined;
  return getWitnessMap(state).get(eventIndex);
}

function recordHop(stats: NewsStats, kind: string, hops: number, cap: number): void {
  const arr = (stats.byKindHops[kind] ??= new Array(cap + 1).fill(0));
  const bucket = Math.min(cap, Math.max(0, hops));
  arr[bucket]++;
}

function countyName(w: World, county: number): string {
  return county >= 0 && county < w.geo.counties.length ? w.geo.counties[county].name : 'the wilds';
}

function eventCounty(w: World, e: ChronicleEvent): number {
  if (e.county >= 0) return e.county;
  for (const pid of e.people) {
    if (pid >= 0 && pid < w.people.length) return w.people[pid].county;
  }
  for (const fid of e.factions) {
    if (fid >= 0 && fid < w.factions.length && w.factions[fid].seat >= 0) return w.factions[fid].seat;
  }
  return -1;
}

/** Collect counties at exact hop distances 1..maxRange using BFS over w.adjacency. */
function countiesInRange(w: World, start: number, maxRange: number): { dist1: number[]; distFar: number[] } {
  if (start < 0 || maxRange < 1) return { dist1: [], distFar: [] };
  const visited = new Set<number>([start]);
  let frontier = [start];
  const dist1: number[] = [];
  const distFar: number[] = [];

  for (let d = 1; d <= maxRange; d++) {
    const next: number[] = [];
    for (const c of frontier) {
      for (const nb of w.adjacency[c] ?? []) {
        if (visited.has(nb)) continue;
        visited.add(nb);
        next.push(nb);
        if (d === 1) dist1.push(nb);
        else distFar.push(nb);
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  dist1.sort((a, b) => a - b);
  distFar.sort((a, b) => a - b);
  return { dist1, distFar };
}

/**
 * Events visible from neighbouring counties as omens:
 * - Great events (notability 3), treasure omens, duels between experts;
 * - Rises to a high rank (notability >= 2; owner's answer, docs/news-notes.md §12).
 */
function isOmenEvent(e: ChronicleEvent): boolean {
  return (
    e.notability >= 3 ||
    e.kind === 'treasure.omen' ||
    e.kind === 'duel.high' ||
    e.kind === 'duel.treasure' ||
    (e.notability >= 2 && e.kind === 'rise')
  );
}

interface TellParams {
  baseChance: number;
  notabilityBonus: number;
  loyaltyWeight: number;
  guilePenalty: number;
  opinionWeight: number;
  seclusionLeak: number;
  seclusionLoyaltyDiv: number;
}

function readTellParams(T: Tuning): TellParams {
  return {
    baseChance: t(T, 'news.tell.baseChance'),
    notabilityBonus: t(T, 'news.tell.notabilityBonus'),
    loyaltyWeight: t(T, 'news.tell.loyaltyWeight'),
    guilePenalty: t(T, 'news.tell.guilePenalty'),
    opinionWeight: t(T, 'news.tell.opinionWeight'),
    seclusionLeak: t(T, 'news.tell.seclusionLeak'),
    seclusionLoyaltyDiv: t(T, 'news.tell.seclusionLoyaltyDiv'),
  };
}

function perceptionTierOf(w: World, T: Tuning, pid: number): number {
  const pw0 = Math.max(0, t(T, 'news.perception.dist.0'));
  const pw1 = Math.max(0, t(T, 'news.perception.dist.1'));
  const pw2 = Math.max(0, t(T, 'news.perception.dist.2'));
  const pw3 = Math.max(0, t(T, 'news.perception.dist.3'));
  const pw4 = Math.max(0, t(T, 'news.perception.dist.4'));
  const total = pw0 + pw1 + pw2 + pw3 + pw4;
  if (total <= 0) return 1;
  let r = below(total, w.seed, 'NEWS/perception', pid);
  if ((r -= pw0) < 0) return 0;
  if ((r -= pw1) < 0) return 1;
  if ((r -= pw2) < 0) return 2;
  if ((r -= pw3) < 0) return 3;
  return 4;
}

/** Chance (0..100) a witness chooses to report what they saw to their faction's leader. */
function tellLeaderChance(
  w: World,
  T: Tuning,
  tp: TellParams,
  witness: Person,
  f: Faction,
  notability: number,
  isSeclusionEvent: boolean,
): number {
  if (f.leader < 0) return 0;
  if (witness.id === f.leader) return 100;
  const leader = w.people[f.leader];
  const op = clamp(opinion(w, witness, leader) + renownRegard(w, T, witness, f), -100, 100);
  const q = witness.personality;
  let chance =
    tp.baseChance +
    Math.max(0, notability - 1) * tp.notabilityBonus +
    div(q.loyalty * tp.loyaltyWeight, 100) -
    div(q.guile * tp.guilePenalty, 100) +
    div(op * tp.opinionWeight, 100);
  if (isSeclusionEvent) chance = Math.min(chance, tp.seclusionLeak + div(q.loyalty, Math.max(1, tp.seclusionLoyaltyDiv)));
  return clamp(chance, 0, 100);
}

/** Reconstruct a witness's subjective label for the subject purely from their frozen observation. */
function formatObservedWho(w: World, obs: WitnessObservation): string {
  const whoName =
    obs.person >= 0 && obs.person < w.people.length
      ? fullName(w.people[obs.person])
      : NEWS_CONTENT.impressions.stranger;
  if (obs.farBeyond) {
    return fillTemplate(
      obs.glimpsed ? NEWS_CONTENT.impressions.glimpseBeyond : NEWS_CONTENT.impressions.farBeyond,
      { who: whoName },
    );
  }
  if (obs.rank >= 0) {
    const rank = rankName(obs.rank);
    return fillTemplate(
      obs.glimpsed ? NEWS_CONTENT.impressions.glimpse : NEWS_CONTENT.impressions.knownRank,
      { who: whoName, rank },
    );
  }
  return whoName;
}

/**
 * Render a report detail strictly from what the witness perceived (`obs`) and the event kind/county.
 * Never copies objective chronicle text (`e.text`), so hidden ranks, veiled identities and
 * unseen details cannot leak through reports (Fix 2).
 */
function formatSubjectiveDetail(w: World, rec: WitnessRecord, obs: WitnessObservation): string {
  const cName = countyName(w, rec.county);
  const who = formatObservedWho(w, obs);
  const factionName =
    rec.subjectFaction >= 0 && rec.subjectFaction < w.factions.length
      ? w.factions[rec.subjectFaction].name
      : 'an unknown house';
  const TPL = NEWS_CONTENT.observations;

  if (rec.kind === 'rise') {
    return fillTemplate(obs.omen ? TPL.riseOmen : TPL.rise, { who, county: cName });
  }
  if (rec.kind === 'rise.failed' || rec.kind === 'rise.injured') {
    return fillTemplate(TPL.riseFailed, { who, county: cName });
  }
  if (rec.kind === 'duel.high' || rec.kind === 'duel.treasure') {
    return fillTemplate(TPL.duel, { who, county: cName });
  }
  if (rec.kind === 'battle.won' || rec.kind === 'battle.lost') {
    return fillTemplate(TPL.battle, { faction: factionName, county: cName });
  }
  if (rec.kind === 'raid' || rec.kind === 'raid.repelled') {
    return fillTemplate(TPL.raid, { faction: factionName, county: cName });
  }
  if (rec.kind.startsWith('death.')) {
    return fillTemplate(TPL.death, { who, county: cName });
  }
  if (rec.kind === 'treasure.omen') {
    return fillTemplate(TPL.treasureOmen, { county: cName });
  }
  if (rec.kind === 'treasure.found') {
    return fillTemplate(TPL.treasureFound, { who, county: cName });
  }
  if (rec.kind.startsWith('journey.')) {
    return fillTemplate(TPL.journey, { who, county: cName });
  }
  if (rec.kind === 'marriage') {
    return fillTemplate(TPL.marriage, { who, county: cName });
  }
  // Every other kind is told from the line bank (docs/19), from what the witness perceived only.
  const told = tell(
    'news.what',
    { kind: rec.kind, named: obs.person >= 0, rank: obs.farBeyond ? 'beyond' : obs.rank >= 0 ? 'known' : 'unknown' },
    { who, house: factionName, county: cName, rank: obs.rank >= 0 ? rankName(obs.rank) : 'an unknown rank' },
    { keys: [w.seed, rec.eventIndex, obs.witness], capital: false },
  );
  if (told.line) return told.text;
  if (rec.subjectPerson >= 0) return fillTemplate(TPL.generic, { who, county: cName });
  return fillTemplate(TPL.genericFaction, { faction: factionName, county: cName });
}

function buildFactionEventMap(state: NewsState, factionId: number): Map<number, number> {
  const map = new Map<number, number>();
  const items = state.byFaction[factionId];
  if (items) {
    for (let i = 0; i < items.length; i++) map.set(items[i].eventIndex, i);
  }
  return map;
}

function addFactionItem(
  w: World,
  state: NewsState,
  factionId: number,
  heardIdx: (Map<number, number> | undefined)[],
  item: NewsItem,
): boolean {
  let byEvent = heardIdx[factionId];
  if (!byEvent) {
    byEvent = buildFactionEventMap(state, factionId);
    heardIdx[factionId] = byEvent;
  }
  const prevIdx = byEvent.get(item.eventIndex);
  if (prevIdx !== undefined) {
    const list = state.byFaction[factionId];
    const prev = list?.[prevIdx];
    // Keep whichever report has higher certainty (e.g. a direct witness replaces an omen).
    if (prev && item.certainty <= prev.certainty) return false;
    if (list && prevIdx < list.length) list[prevIdx] = item;
    for (let i = 0; i < DELIVERY_LISTENERS.length; i++) DELIVERY_LISTENERS[i](w, factionId, item);
    return true;
  }
  let list = state.byFaction[factionId];
  if (!list) {
    list = [];
    state.byFaction[factionId] = list;
  }
  byEvent.set(item.eventIndex, list.length);
  list.push(item);
  for (let i = 0; i < DELIVERY_LISTENERS.length; i++) DELIVERY_LISTENERS[i](w, factionId, item);
  return true;
}

/** Strip a prior rumour wrapper prefix so multi-hop rumours stay readable and concise. */
function coreDetail(item: NewsItem): string {
  if (item.hops === 0) return item.text;
  const sep = item.text.indexOf('): ');
  return sep >= 0 ? item.text.slice(sep + 3) : item.text;
}

/**
 * Fix 2: Capture who witnessed `event` and what each witness perceived AT THE EXACT MOMENT
 * `record()` is called. Someone arriving on a later tick will not become a witness; someone
 * present now who leaves on the next tick remains a witness with their frozen perception.
 */
export function captureEventAtMoment(
  w: World,
  T: Tuning,
  eventIndex: number,
  e: ChronicleEvent,
): WitnessRecord | null {
  if (e.kind === 'plot.whisper') return null;

  const state = ensureNewsState(w);
  const wMap = getWitnessMap(state);
  const existing = wMap.get(eventIndex);
  if (existing) return existing;

  const minAge = t(T, 'news.witness.minAge');
  const maxPerEvent = t(T, 'news.witness.maxPerEvent');
  const percBonus = t(T, 'news.witness.perceptionBonus');
  const secPenalty = t(T, 'news.witness.secludedPenalty');
  const localCh = t(T, 'news.witness.localChance');
  const regionalCh = t(T, 'news.witness.regionalChance');
  const greatCh = t(T, 'news.witness.greatChance');
  const nbCh = t(T, 'news.witness.neighbourChance');
  const omenRange = t(T, 'news.witness.omenRange');
  const omenFarCh = t(T, 'news.witness.omenFarChance');
  const seclusionLeakCh = t(T, 'news.tell.seclusionLeak');

  const county = eventCounty(w, e);
  const countyCount = w.counties.length;
  const directWitnesses: number[] = [];
  const omenWitnesses: number[] = [];
  const seenIds = new Set<number>();

  // Participants who are alive right now witnessed what they took part in.
  for (let pi = 0; pi < e.people.length; pi++) {
    const pid = e.people[pi];
    if (pid < 0 || pid >= w.people.length) continue;
    const p = w.people[pid];
    if (!alive(p) || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    directWitnesses.push(p.id);
  }

  const baseSameCounty = e.notability >= 3 ? greatCh : e.notability === 2 ? regionalCh : localCh;
  const isSeclusion = e.kind === 'secluded';
  const subjectId = e.people.length > 0 && e.people[0] >= 0 && e.people[0] < w.people.length ? e.people[0] : -1;
  const subject = subjectId >= 0 ? w.people[subjectId] : null;
  const subjectFaction =
    e.factions.length > 0 && e.factions[0] >= 0
      ? e.factions[0]
      : subject
        ? subject.faction
        : county >= 0 && county < countyCount
          ? w.counties[county].owner
          : -1;

  const omen = county >= 0 && county < countyCount && isOmenEvent(e);
  let dist1Set: Set<number> | null = null;
  let distFarSet: Set<number> | null = null;
  if (omen) {
    const { dist1, distFar } = countiesInRange(w, county, omenRange);
    if (dist1.length > 0) dist1Set = new Set(dist1);
    if (distFar.length > 0) distFarSet = new Set(distFar);
  }

  // Single linear pass over `w.living` at this exact moment: captures who is physically
  // in `county` (or in omen-range counties) right now, in stable id order.
  if (county >= 0 && county < countyCount) {
    const farCandidates: Person[] = [];
    for (let i = 0; i < w.living.length; i++) {
      const p = w.living[i];
      const pc = p.county;
      if (pc !== county && !(dist1Set && dist1Set.has(pc)) && !(distFarSet && distFarSet.has(pc))) continue;
      if (!alive(p) || age(w, p) < minAge || seenIds.has(p.id)) continue;
      const isSec = secluded(w, p);
      if (isSec && secPenalty === 0) continue;

      if (pc === county) {
        if (directWitnesses.length >= maxPerEvent) continue;
        const tier = perceptionTierOf(w, T, p.id);
        let chance = baseSameCounty + Math.max(0, tier - 1) * percBonus;
        if (isSeclusion && p.faction !== subjectFaction) {
          chance = seclusionLeakCh + Math.max(0, tier - 1) * percBonus;
        }
        if (isSec) chance = div(chance * secPenalty, 100);
        chance = clamp(chance, 0, 100);
        if (chance > 0 && roll(chance, w.seed, 'NEWS/witness/local', eventIndex, p.id)) {
          seenIds.add(p.id);
          directWitnesses.push(p.id);
        }
      } else if (dist1Set && dist1Set.has(pc)) {
        if (omenWitnesses.length >= maxPerEvent) continue;
        const tier = perceptionTierOf(w, T, p.id);
        let chance = nbCh + Math.max(0, tier - 1) * percBonus;
        if (isSec) chance = div(chance * secPenalty, 100);
        if (chance > 0 && roll(clamp(chance, 0, 100), w.seed, 'NEWS/witness/nb', eventIndex, p.id)) {
          seenIds.add(p.id);
          omenWitnesses.push(p.id);
        }
      } else if (distFarSet && distFarSet.has(pc)) {
        farCandidates.push(p);
      }
    }

    for (let i = 0; i < farCandidates.length; i++) {
      if (omenWitnesses.length >= maxPerEvent) break;
      const p = farCandidates[i];
      if (seenIds.has(p.id)) continue;
      const isSec = secluded(w, p);
      const tier = perceptionTierOf(w, T, p.id);
      let chance = omenFarCh + Math.max(0, tier - 1) * percBonus;
      if (isSec) chance = div(chance * secPenalty, 100);
      if (chance > 0 && roll(clamp(chance, 0, 100), w.seed, 'NEWS/witness/far', eventIndex, p.id)) {
        seenIds.add(p.id);
        omenWitnesses.push(p.id);
      }
    }
  }

  if (directWitnesses.length > 1) directWitnesses.sort((a, b) => a - b);
  if (omenWitnesses.length > 1) omenWitnesses.sort((a, b) => a - b);

  // Freeze each witness's subjective perception (`impressionOf`) AT THIS EXACT MOMENT.
  const observations: WitnessObservation[] = [];
  const observeOne = (pid: number, isOmen: boolean) => {
    const witness = w.people[pid];
    if (!witness) return;
    let person = -1;
    let rank = -1;
    let farBeyond = false;
    let glimpsed = false;
    if (subject) {
      const imp = impressionOf(w, T, witness, subject, eventIndex);
      // An omen seen from another county shows the power/aura, not a stranger's face.
      person = imp.knownName && (!isOmen || witness.faction === subjectFaction) ? subject.id : -1;
      rank = imp.apparentRank;
      farBeyond = imp.farBeyond;
      glimpsed = imp.glimpsedHidden;
    }
    observations.push({
      witness: pid,
      faction: witness.faction,
      omen: isOmen,
      person,
      rank,
      farBeyond,
      glimpsed,
    });
  };

  for (let i = 0; i < directWitnesses.length; i++) observeOne(directWitnesses[i], false);
  for (let i = 0; i < omenWitnesses.length; i++) observeOne(omenWitnesses[i], true);

  const rec: WitnessRecord = {
    eventIndex,
    year: e.year,
    tick: w.tick,
    kind: e.kind,
    notability: e.notability,
    county,
    subjectPerson: subjectId,
    subjectFaction,
    directWitnesses,
    omenWitnesses,
    observations,
    toldFactions: [],
    reported: false,
  };

  state.witnesses.push(rec);
  wMap.set(eventIndex, rec);

  for (let i = 0; i < CAPTURE_LISTENERS.length; i++) CAPTURE_LISTENERS[i](w, rec, e);
  return rec;
}

/** Find outside factions connected to `f` (in-laws, county neighbours, or sharing `county`) for seclusion leaks (§13). */
function connectedOutsideFactions(w: World, f: Faction, county: number): number[] {
  const out = new Set<number>();
  for (const otherStr in f.relations) {
    const gid = Number(otherStr);
    if (gid === f.id || !w.factions[gid] || w.factions[gid].ended >= 0) continue;
    if (f.relations[gid].marriages > 0) out.add(gid);
  }
  if (county >= 0 && county < w.counties.length) {
    for (const nb of w.adjacency[county] ?? []) {
      const owner = w.counties[nb]?.owner ?? -1;
      if (owner >= 0 && owner !== f.id && w.factions[owner]?.ended < 0) out.add(owner);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Process telling & reporting for chronicle events `[startIdx, endIdx)`.
 * Reads the historical `WitnessRecord` captured at the moment each event occurred
 * (falling back to on-the-fly capture only if `w.news` was reset retroactively in a test).
 */
function processEvents(
  w: World,
  T: Tuning,
  state: NewsState,
  heardIdx: (Map<number, number> | undefined)[],
  startIdx: number,
  endIdx: number,
): void {
  if (startIdx >= endIdx) return;

  const hopCap = t(T, 'news.rumour.hopBucketCap');
  const certStart = t(T, 'news.rumour.certaintyStart');
  const certOmen = t(T, 'news.rumour.certaintyOmen');
  const certDrop = t(T, 'news.rumour.certaintyDrop');
  const certMin = t(T, 'news.rumour.certaintyMin');
  const tellParams = readTellParams(T);
  const wMap = getWitnessMap(state);

  for (let ei = startIdx; ei < endIdx; ei++) {
    const e = w.chronicle[ei];
    if (e.kind === 'plot.whisper') continue;

    let rec = wMap.get(ei);
    if (!rec) {
      rec = captureEventAtMoment(w, T, ei, e) ?? undefined;
      if (!rec) continue;
    }
    if (rec.reported) continue;
    rec.reported = true;

    state.stats.eventsProcessed++;
    const totalWitnesses = rec.directWitnesses.length + rec.omenWitnesses.length;
    if (totalWitnesses > 0) {
      state.stats.eventsSeen++;
      state.stats.witnessTotal += totalWitnesses;
      state.stats.byKindSeen[e.kind] = (state.stats.byKindSeen[e.kind] ?? 0) + 1;
      state.stats.byNotabilitySeen[e.notability] = (state.stats.byNotabilitySeen[e.notability] ?? 0) + 1;
    } else {
      state.stats.eventsUnseen++;
      state.stats.byKindUnseen[e.kind] = (state.stats.byKindUnseen[e.kind] ?? 0) + 1;
      state.stats.byNotabilityUnseen[e.notability] = (state.stats.byNotabilityUnseen[e.notability] ?? 0) + 1;
    }

    const isSeclusion = rec.kind === 'secluded';
    const cName = countyName(w, rec.county);
    const toldFactions = rec.toldFactions;
    const obsList = rec.observations ?? [];

    // 1. Direct reporting from each witness to their faction's leader, using their FROZEN perception.
    for (let oi = 0; oi < obsList.length; oi++) {
      const obs = obsList[oi];
      const witness = w.people[obs.witness];
      if (!witness || !alive(witness)) continue;
      const wfId = obs.faction;
      if (wfId < 0 || wfId >= w.factions.length) continue;
      const f = w.factions[wfId];
      if (!f || f.ended >= 0 || f.leader < 0) continue;
      if (toldFactions.includes(f.id)) continue;

      const ownSeclusion = isSeclusion && rec.subjectFaction === f.id;
      const chance = ownSeclusion ? 100 : tellLeaderChance(w, T, tellParams, witness, f, rec.notability, isSeclusion);
      if (chance <= 0) continue;
      if (chance < 100 && !roll(chance, w.seed, 'NEWS/tell', ei, witness.id, f.id)) continue;

      const whoLabel = formatObservedWho(w, obs);
      const detail = formatSubjectiveDetail(w, rec, obs);
      let text: string;
      if (isSeclusion && rec.subjectPerson >= 0) {
        text = fillTemplate(NEWS_CONTENT.reports.secluded, {
          teller: fullName(witness),
          who: whoLabel,
          county: cName,
        });
      } else if (obs.omen) {
        text = fillTemplate(NEWS_CONTENT.reports.omen, {
          teller: fullName(witness),
          county: cName,
          detail,
        });
      } else if (witness.id === f.leader) {
        text = fillTemplate(NEWS_CONTENT.reports.witnessSelf, {
          county: cName,
          detail,
        });
      } else {
        text = fillTemplate(NEWS_CONTENT.reports.witness, {
          teller: fullName(witness),
          county: cName,
          detail,
        });
      }

      const item: NewsItem = {
        id: state.nextId++,
        eventIndex: ei,
        year: rec.year,
        heardYear: w.year,
        kind: rec.kind,
        notability: rec.notability,
        subjectPerson: obs.person,
        subjectFaction: rec.subjectFaction,
        perceivedRank: obs.rank,
        farBeyond: obs.farBeyond,
        glimpsedHidden: obs.glimpsed,
        county: rec.county,
        sourceFaction: -1,
        teller: witness.id,
        hops: 0,
        certainty: obs.omen ? certOmen : certStart,
        distortion: 'none',
        text,
      };

      if (addFactionItem(w, state, f.id, heardIdx, item)) {
        toldFactions.push(f.id);
        state.stats.directReports++;
        recordHop(state.stats, rec.kind, 0, hopCap);
      }
    }

    // 2. Seclusion leaks through household witnesses (owner's answer, docs/news-notes.md §13):
    //    Larger factions have more household witnesses; each non-subject witness may let it slip
    //    to connected outsiders (in-laws, neighbouring counties) based on low loyalty and guile.
    if (isSeclusion && rec.subjectFaction >= 0 && rec.subjectFaction < w.factions.length) {
      const sf = w.factions[rec.subjectFaction];
      if (sf && sf.ended < 0) {
        const outsiders = connectedOutsideFactions(w, sf, rec.county);
        if (outsiders.length > 0) {
          const leakCert = Math.max(certMin, certStart - certDrop);
          for (let oi = 0; oi < obsList.length; oi++) {
            const obs = obsList[oi];
            if (obs.omen || obs.faction !== sf.id || obs.witness === rec.subjectPerson) continue;
            const witness = w.people[obs.witness];
            if (!witness || !alive(witness)) continue;
            const q = witness.personality;
            // Small loyal household keeps it tight; large house with looser loyalty leaks more.
            const looseness = Math.max(0, 100 - q.loyalty + div(q.guile, 3));
            const leakChance = clamp(div(tellParams.seclusionLeak * looseness, 200), 0, 100);
            if (leakChance <= 0) continue;
            for (let ri = 0; ri < outsiders.length; ri++) {
              const gId = outsiders[ri];
              if (toldFactions.includes(gId)) continue;
              if (!roll(leakChance, w.seed, 'NEWS/seclusionLeak', ei, witness.id, gId)) continue;
              const whoLabel = formatObservedWho(w, obs);
              const text = fillTemplate(NEWS_CONTENT.reports.seclusionLeak, {
                source: sf.name,
                certainty: leakCert,
                teller: fullName(witness),
                who: whoLabel,
                county: cName,
              });
              const item: NewsItem = {
                id: state.nextId++,
                eventIndex: ei,
                year: rec.year,
                heardYear: w.year,
                kind: rec.kind,
                notability: rec.notability,
                subjectPerson: obs.person,
                subjectFaction: rec.subjectFaction,
                perceivedRank: obs.rank,
                farBeyond: obs.farBeyond,
                glimpsedHidden: obs.glimpsed,
                county: rec.county,
                sourceFaction: sf.id,
                teller: witness.id,
                hops: 1,
                certainty: leakCert,
                distortion: 'none',
                text,
              };
              if (addFactionItem(w, state, gId, heardIdx, item)) {
                toldFactions.push(gId);
                state.stats.rumoursSpread++;
                recordHop(state.stats, rec.kind, 1, hopCap);
              }
            }
          }
        }
      }
    }

    if (toldFactions.length > 1) toldFactions.sort((a, b) => a - b);
  }
}

/** Spread recent rumours from `senders` to their allies, in-laws and neighbours (N2b). */
function spreadFromFactions(
  w: World,
  T: Tuning,
  state: NewsState,
  heardIdx: (Map<number, number> | undefined)[],
  senders: Faction[],
  preventSameYearRelay: boolean,
): void {
  if (senders.length === 0) return;

  const minAge = t(T, 'news.witness.minAge');
  const maxHops = t(T, 'news.rumour.maxHops');
  const certDrop = t(T, 'news.rumour.certaintyDrop');
  const certMin = t(T, 'news.rumour.certaintyMin');
  const allySpread = t(T, 'news.rumour.allySpread');
  const nbSpread = t(T, 'news.rumour.neighbourSpread');
  const hostilePen = t(T, 'news.rumour.hostilePenalty');
  const distortCh = t(T, 'news.rumour.distortChance');
  const minNotability = t(T, 'news.rumour.minNotabilitySpread');
  const spreadWindow = t(T, 'news.rumour.spreadWindow');
  const feudFloor = t(T, 'relation.feudFloor');
  const hopCap = t(T, 'news.rumour.hopBucketCap');

  const senderSet = new Set(senders.map((f) => f.id));
  const neighboursOf: (Set<number> | undefined)[] = new Array(w.factions.length);
  for (let ci = 0; ci < w.counties.length; ci++) {
    const owner = w.counties[ci].owner;
    if (owner < 0 || !senderSet.has(owner)) continue;
    let set = neighboursOf[owner];
    if (!set) {
      set = new Set();
      neighboursOf[owner] = set;
    }
    const adj = w.adjacency[ci];
    if (!adj) continue;
    for (let ai = 0; ai < adj.length; ai++) {
      const other = w.counties[adj[ai]]?.owner ?? -1;
      if (other >= 0 && other !== owner && w.factions[other]?.ended < 0) set.add(other);
    }
  }

  // Indexed faction-member lookup (`members(w, fid)`, docs/news-notes.md §14).
  const memberCache = new Map<number, Person[]>();
  const getFactionMembers = (fid: number): Person[] => {
    let list = memberCache.get(fid);
    if (!list) {
      list = members(w, fid).filter((p) => age(w, p) >= minAge);
      memberCache.set(fid, list);
    }
    return list;
  };

  const pending: { targetFaction: number; item: NewsItem }[] = [];

  for (let fi = 0; fi < senders.length; fi++) {
    const f = senders[fi];
    if (f.ended >= 0) continue;
    const items = state.byFaction[f.id];
    if (!items || items.length === 0) continue;

    const recipients = new Set<number>(neighboursOf[f.id] ?? []);
    for (const otherStr in f.relations) {
      const otherId = Number(otherStr);
      if (otherId === f.id || !w.factions[otherId] || w.factions[otherId].ended >= 0) continue;
      const rel = f.relations[otherId];
      if (rel.alliance || rel.marriages > 0) recipients.add(otherId);
    }
    if (recipients.size === 0) continue;
    const sortedRecipients = [...recipients].sort((a, b) => a - b);

    const recChances = sortedRecipients.map((gId) => {
      const rel = f.relations[gId];
      const friendly = Boolean(rel && (rel.alliance || rel.marriages > 0));
      let chance = friendly ? allySpread : nbSpread;
      if (rel && (rel.war || rel.value <= feudFloor)) {
        chance = div(chance * hostilePen, 100);
      }
      return clamp(chance, 0, 100);
    });

    for (let ii = 0; ii < items.length; ii++) {
      const item = items[ii];
      if (item.hops >= maxHops) continue;
      if (preventSameYearRelay && item.hops > 0 && item.heardYear >= w.year) continue;
      if (w.year - item.heardYear > spreadWindow) continue;
      if (item.notability < minNotability && item.kind !== 'secluded' && item.kind !== 'treasure.omen') continue;
      const nextCert = item.certainty - certDrop;
      if (nextCert < certMin) continue;
      // Don't spread a faction's own internal seclusion secret on its own initiative.
      if (item.kind === 'secluded' && item.subjectFaction === f.id && item.hops === 0) continue;

      const baseDetail = coreDetail(item);

      for (let ri = 0; ri < sortedRecipients.length; ri++) {
        const chance = recChances[ri];
        if (chance <= 0) continue;
        const gId = sortedRecipients[ri];
        let gMap = heardIdx[gId];
        if (!gMap) {
          gMap = buildFactionEventMap(state, gId);
          heardIdx[gId] = gMap;
        }
        if (gMap.has(item.eventIndex)) continue;
        if (!roll(chance, w.seed, 'NEWS/spread', w.year, item.id, gId)) continue;

        let nextRank = item.perceivedRank;
        let nextCounty = item.county;
        let nextPerson = item.subjectPerson;
        let distortion: DistortionKind = item.distortion;
        let stepDistorted: DistortionKind = 'none';

        if (distortCh > 0 && roll(distortCh, w.seed, 'NEWS/distort', w.year, item.id, gId)) {
          const options: DistortionKind[] = [];
          if (nextRank >= 1 && !item.farBeyond) options.push('rank');
          if (nextCounty >= 0 && (w.adjacency[nextCounty]?.length ?? 0) > 0) options.push('county');
          if (nextPerson >= 0) options.push('person');

          if (options.length > 0) {
            const pick = options[below(options.length, w.seed, 'NEWS/distort/pick', w.year, item.id, gId)];
            stepDistorted = pick;
            distortion = pick;
            if (pick === 'rank') {
              nextRank = distortRank(w, nextRank, item.eventIndex, gId);
              state.stats.distortedRank++;
            } else if (pick === 'county') {
              const adj = w.adjacency[nextCounty];
              nextCounty = adj[below(adj.length, w.seed, 'NEWS/distort/county', w.year, item.id, gId)];
              state.stats.distortedCounty++;
            } else if (pick === 'person') {
              const peers = item.subjectFaction >= 0 ? getFactionMembers(item.subjectFaction) : [];
              const otherPeers = peers.filter((p) => p.id !== nextPerson);
              if (otherPeers.length > 0 && below(2, w.seed, 'NEWS/distort/who', w.year, item.id, gId) === 0) {
                nextPerson = otherPeers[below(otherPeers.length, w.seed, 'NEWS/distort/peer', w.year, item.id, gId)].id;
              } else {
                nextPerson = -1;
              }
              state.stats.distortedPerson++;
            }
            state.stats.rumoursDistorted++;
          }
        }

        let text: string;
        if (stepDistorted === 'rank') {
          const whoStr =
            nextPerson >= 0 && nextPerson < w.people.length
              ? fullName(w.people[nextPerson])
              : NEWS_CONTENT.impressions.stranger;
          text = fillTemplate(NEWS_CONTENT.reports.rumourDistortedRank, {
            source: f.name,
            certainty: nextCert,
            who: whoStr,
            rank: rankName(nextRank),
            county: countyName(w, nextCounty),
            kind: item.kind,
          });
        } else if (stepDistorted === 'county') {
          text = fillTemplate(NEWS_CONTENT.reports.rumourDistortedCounty, {
            source: f.name,
            certainty: nextCert,
            detail: baseDetail,
            county: countyName(w, nextCounty),
          });
        } else if (stepDistorted === 'person') {
          const whoStr =
            nextPerson >= 0 && nextPerson < w.people.length
              ? fullName(w.people[nextPerson])
              : NEWS_CONTENT.impressions.stranger;
          text = fillTemplate(NEWS_CONTENT.reports.rumourDistortedPerson, {
            source: f.name,
            certainty: nextCert,
            who: whoStr,
            county: countyName(w, nextCounty),
            kind: item.kind,
          });
        } else {
          text = fillTemplate(NEWS_CONTENT.reports.rumour, {
            source: f.name,
            certainty: nextCert,
            detail: baseDetail,
          });
        }

        pending.push({
          targetFaction: gId,
          item: {
            id: state.nextId++,
            eventIndex: item.eventIndex,
            year: item.year,
            heardYear: w.year,
            kind: item.kind,
            notability: item.notability,
            subjectPerson: nextPerson,
            subjectFaction: item.subjectFaction,
            perceivedRank: nextRank,
            farBeyond: item.farBeyond,
            glimpsedHidden: item.glimpsedHidden,
            county: nextCounty,
            sourceFaction: f.id,
            teller: -1,
            hops: item.hops + 1,
            certainty: nextCert,
            distortion,
            text,
          },
        });
      }
    }
  }

  for (let i = 0; i < pending.length; i++) {
    const entry = pending[i];
    if (addFactionItem(w, state, entry.targetFaction, heardIdx, entry.item)) {
      state.stats.rumoursSpread++;
      recordHop(state.stats, entry.item.kind, entry.item.hops, hopCap);
    }
  }
}

function pruneFactionList(state: NewsState, fid: number, keepAfter: number, certMin: number, maxItems: number): void {
  let list = state.byFaction[fid];
  if (!list || list.length === 0) return;
  let hasExpired = false;
  for (let i = 0; i < list.length; i++) {
    if (list[i].heardYear <= keepAfter || list[i].certainty < certMin) {
      hasExpired = true;
      break;
    }
  }
  if (hasExpired) {
    list = list.filter((item) => item.heardYear > keepAfter && item.certainty >= certMin);
  }
  if (list.length > maxItems) {
    list.sort((a, b) => b.notability - a.notability || b.heardYear - a.heardYear || b.certainty - a.certainty || b.id - a.id);
    list.length = maxItems;
    list.sort((a, b) => a.id - b.id);
  }
  state.byFaction[fid] = list;
}

function pruneWitnessesAndEnded(w: World, T: Tuning, state: NewsState): void {
  const keepAfter = w.year - t(T, 'news.rumour.years');
  const certMin = t(T, 'news.rumour.certaintyMin');
  const maxItems = t(T, 'news.rumour.maxPerFaction');

  if (state.witnesses.length > 0 && state.witnesses[0].year <= keepAfter) {
    const wMap = getWitnessMap(state);
    let firstValid = 0;
    while (firstValid < state.witnesses.length && state.witnesses[firstValid].year <= keepAfter) {
      wMap.delete(state.witnesses[firstValid].eventIndex);
      firstValid++;
    }
    state.witnesses = state.witnesses.slice(firstValid);
  }

  for (const fidStr in state.byFaction) {
    const fid = Number(fidStr);
    const f = w.factions[fid];
    if (!f || f.ended >= 0) {
      delete state.byFaction[fid];
      continue;
    }
    pruneFactionList(state, fid, keepAfter, certMin, maxItems);
  }
}

/**
 * Full single-shot yearly pass (kept for direct callers and tests).
 * Normal ticks use `newsStepTick` via `newsTick` so no single tick spikes.
 */
export function newsStepYear(w: World, T: Tuning): void {
  const state = ensureNewsState(w);
  const startIdx = state.lastChronicleIndex;
  const endIdx = w.chronicle.length;
  state.lastChronicleIndex = endIdx;

  const heardIdx: (Map<number, number> | undefined)[] = new Array(w.factions.length);
  processEvents(w, T, state, heardIdx, startIdx, endIdx);

  const aliveFactions = w.factions.filter((f) => f.ended < 0);
  spreadFromFactions(w, T, state, heardIdx, aliveFactions, false);
  pruneWitnessesAndEnded(w, T, state);
}

// Ten evenly spaced quiet ticks for reporting batches (none on 0, 9, 18, 22, 27, or 35).
const WITNESS_TICKS = new Set([2, 5, 8, 12, 15, 20, 24, 28, 31, 34]);

/**
 * Per-tick news pass (docs/09 V0): spreads reporting, rumour relay, and pruning evenly
 * across the 36 ticks of the year while witnessing itself already froze at event time (Fix 2).
 */
export function newsStepTick(w: World, T: Tuning, tick: number): void {
  const state = ensureNewsState(w);
  const heardIdx: (Map<number, number> | undefined)[] = new Array(w.factions.length);

  // 1. Turn real-time witness captures into faction reports in small batches across 10 quiet ticks.
  if (WITNESS_TICKS.has(tick)) {
    const startIdx = state.lastChronicleIndex;
    const totalLen = w.chronicle.length;
    const pending = totalLen - startIdx;
    if (pending > 0) {
      const endIdx = tick === TICKS_PER_YEAR - 2 ? totalLen : startIdx + Math.min(pending, Math.max(4, Math.ceil(pending / 2)));
      state.lastChronicleIndex = endIdx;
      processEvents(w, T, state, heardIdx, startIdx, endIdx);
    }
  }

  // 2. Spread rumours for the faction(s) whose quiet tick this is, at most 1 hop per year.
  const dueFactions: Faction[] = [];
  for (let i = 0; i < w.factions.length; i++) {
    const f = w.factions[i];
    if (f.ended < 0 && spreadTickOf(f.id) === tick) dueFactions.push(f);
  }
  if (dueFactions.length > 0) {
    spreadFromFactions(w, T, state, heardIdx, dueFactions, true);
    const keepAfter = w.year - t(T, 'news.rumour.years');
    const certMin = t(T, 'news.rumour.certaintyMin');
    const maxItems = t(T, 'news.rumour.maxPerFaction');
    for (let i = 0; i < dueFactions.length; i++) {
      pruneFactionList(state, dueFactions[i].id, keepAfter, certMin, maxItems);
    }
  }

  // 3. Final lightweight housekeeping on tick 34 (and O(factions) ended cleanup on 35).
  if (tick === TICKS_PER_YEAR - 2) {
    pruneWitnessesAndEnded(w, T, state);
  } else if (tick === TICKS_PER_YEAR - 1) {
    for (const fidStr in state.byFaction) {
      const fid = Number(fidStr);
      const f = w.factions[fid];
      if (!f || f.ended >= 0) delete state.byFaction[fid];
    }
  }
}

function fnvInt(h: number, n: number): number {
  const v = n | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 24) & 0xff;
  return Math.imul(h, 0x01000193);
}

function distortionCode(d: DistortionKind): number {
  return d === 'none' ? 0 : d === 'rank' ? 1 : d === 'county' ? 2 : 3;
}

/** Stable, compact integer FNV-1a digest of everything in `w.news`, added to the yearly state hash. */
export function buildNewsDigest(w: World): string {
  const state = w.news as NewsState | undefined;
  if (!state || typeof state.lastChronicleIndex !== 'number') return '';
  let h = 0x811c9dc5;
  h = fnvInt(h, state.lastChronicleIndex);
  h = fnvInt(h, state.nextId);
  h = fnvInt(h, state.witnesses.length);

  const wStart = Math.max(0, state.witnesses.length - 16);
  for (let i = wStart; i < state.witnesses.length; i++) {
    const r = state.witnesses[i];
    h = fnvInt(h, r.eventIndex);
    h = fnvInt(h, r.directWitnesses.length);
    h = fnvInt(h, r.omenWitnesses.length);
    h = fnvInt(h, r.toldFactions.length);
  }

  const fids = Object.keys(state.byFaction)
    .map(Number)
    .sort((a, b) => a - b);
  for (let fi = 0; fi < fids.length; fi++) {
    const fid = fids[fi];
    const items = state.byFaction[fid];
    if (!items) continue;
    h = fnvInt(h, fid);
    h = fnvInt(h, items.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      h = fnvInt(h, it.id);
      h = fnvInt(h, it.eventIndex);
      h = fnvInt(h, it.heardYear);
      h = fnvInt(h, it.hops);
      h = fnvInt(h, it.certainty);
      h = fnvInt(h, distortionCode(it.distortion));
      h = fnvInt(h, it.perceivedRank);
      h = fnvInt(h, it.county);
      h = fnvInt(h, it.subjectPerson);
      h = fnvInt(h, (it.farBeyond ? 2 : 0) | (it.glimpsedHidden ? 1 : 0));
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
