// Factions are their people (docs/00, docs/02 §6.3). A faction has no will of
// its own: each year its leader and elders score the options from their own
// personality, grudges and situation, and the weighted council chooses. A new
// leader brings new scores, so a faction's course can change overnight.

import type { Decision, DecisionOption, Faction, Person, World } from './types.ts';
import { TICKS_PER_YEAR } from './types.ts';
import { cursor, div, clamp, rand } from './util.ts';
import { t, knobs, type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { age, alive, members, newPerson, fullName } from './people.ts';
import { record } from './chronicle.ts';
import { relation, foundFamily, remember, die, takenInBy, enrol, grievance } from './life.ts';
import { force, battle } from './conflict.ts';
import { believed, expertOf, type Estimate, type RivalExpert } from './intel.ts';
import { hasSteward } from './economy.ts';
import { isBlood, legitimacy, kinIn, closeKin } from './lineage.ts';
import { distanceToSeat, travelDays } from './reach.ts';
import { appointArchivist, raiseBeliefs, upbringing } from './knowledge.ts';
import { surname, orderName } from './names.ts';
import { acclaim, fadeRenown } from './standing.ts';
import { personPower } from './power.ts';
import type { Plot } from './types.ts';
import { hear } from './reports.ts';
import { absent, awayYears } from './seclusion.ts';
import { undergo } from './temper.ts';
import { feel, loyaltyTo, regard as regardOf, weigh } from './bonds.ts';
import { contended } from './masters.ts';
import { burnWealth, transferWealth } from './actions/index.ts';
import { knowledgeOf } from './projection.ts';
import { factionNews } from './news/index.ts';
import { getBelief, recordBelief } from './knowing/index.ts';
import { rules, isTrained, topRank } from './rules.ts';
import { yearPart } from './clock.ts';

// The numbers the council and the year read most, once per tuning (engine-notes R3).
const knob = knobs([
  'council.noise',
  'decision.edgeCap',
  'decision.kinInTarget',
  'duel.minRank',
  'decision.peril.away',
  'decision.peril.outmatched',
  'decision.peril.duel',
  'decision.peril.self',
  'duel.devastation',
  'decision.peril.doubt',
  'decision.peril.withdrawn',
  'decision.consolidate.base',
  'decision.consolidate.lossPerDeath',
  'decision.consolidate.unrest',
  'decision.expand.value',
  'decision.raid.lootCap',
  'decision.raid.loot',
  'decision.raid.base',
  'decision.raid.edge',
  'decision.raid.shortage',
  'decision.acceptRatio',
  'decision.war.ongoing',
  'decision.war.prize',
  'decision.war.base',
  'decision.war.edge',
  'decision.peace.base',
  'decision.peace.shortage',
  'decision.peace.perYearAtWar',
  'decision.peace.lossPerDeath',
  'decision.peace.edge',
  'decision.ally.base',
  'decision.ally.threat',
  'decision.recruit.base',
  'decision.recruit.understaffed',
  'decision.recruit.understaffedBelow',
  'recruit.cost',
  'recruit.youths',
  'decision.peril.unknown',
  'decision.peril.prudence',
  'decision.consolidate.prudence',
  'decision.expand.ambition',
  'decision.expand.greed',
  'decision.expand.prudence',
  'decision.raid.greed',
  'decision.raid.ruthlessness',
  'decision.raid.prudence',
  'decision.raid.grudge',
  'decision.raid.relation',
  'decision.war.ambition',
  'decision.war.ruthlessness',
  'decision.war.pride',
  'decision.war.prudence',
  'decision.war.grudge',
  'decision.war.relation',
  'decision.peace.prudence',
  'decision.peace.pride',
  'decision.peace.grudge',
  'decision.peace.ruthlessness',
  'decision.ally.prudence',
  'decision.ally.loyalty',
  'decision.ally.relation',
  'decision.ally.pride',
  'decision.recruit.ambition',
  'intel.unknownCaution',
  'intel.unknownCountyValue',
  'reach.freeDays',
  'schism.minRank',
  'dissent.unheard',
  'dissent.contempt',
  'dissent.decay',
  'relation.feudFloor',
  'relation.decay',
  'admire.aweYoungAge',
  'admire.aweMin',
  'admire.aweShare',
  'opinion.spouse',
  'opinion.parent',
  'opinion.sibling',
  'opinion.sameFaction',
  'opinion.alike',
  'opinion.unlikeStep',
  'family.bloodBond',
  'provision.regard',
  'legitimacy.regent',
  'legitimacy.marriedIn',
  'legitimacy.raisedElsewhere',
]);
const mineralWorth = knobs(['economy.mineralWorth']);

const living = (w: World, f: number) => members(w, f);
const ownCounties = (w: World, f: number) => w.counties.filter((c) => c.owner === f).map((c) => c.id);
/** What a county is worth: its fields, and what can be dug from it (`economy.mineralWorth` percent of its minerals). */
const countyValue = (w: World, T: Tuning, id: number) => w.geo.counties[id].fertility + div(w.geo.counties[id].minerals * mineralWorth(T)['economy.mineralWorth'], 100);

/**
 * Fix 1: What faction `f` believes a county is worth, strictly from what it owns, sees, or
 * remembers in `w.knowing`. Unseen counties never leak true fertility or what lies underground.
 */
export function believedCountyValue(
  w: World,
  T: Tuning,
  f: Faction,
  id: number,
  k?: number[],
): number {
  const c = w.counties[id];
  if (!c) return t(T, 'intel.unknownCountyValue');
  if (c.owner === f.id) return countyValue(w, T, id);
  const sight = k ? k[id] : knowledgeOf(w, f.id, T)[id];
  if (sight >= 3) {
    // Directly watched by our people: they see the fields and what is dug, and record it.
    const val = countyValue(w, T, id);
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'county',
      subjectId: id,
      aspect: 'county_value',
      value: val,
      source: 'direct',
      confidence: 90,
      year: w.year,
    });
    return val;
  }
  if (sight === 2) {
    // Border or ally land: the fields are plain to see; what lies underground is not, until surveyed.
    const surface = w.geo.counties[id].fertility;
    const existing = getBelief(w, 'faction', f.id, 'county', id, 'county_value');
    if (existing && existing.confidence >= 80 && w.year - existing.year <= 15) return Number(existing.value);
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'county',
      subjectId: id,
      aspect: 'county_value',
      value: surface,
      source: 'inference',
      confidence: 60,
      year: w.year,
    });
    return surface;
  }
  const b = getBelief(w, 'faction', f.id, 'county', id, 'county_value');
  if (b) return Number(b.value);
  return t(T, 'intel.unknownCountyValue');
}

// ------------------------------------------------------------------ people

/**
 * What one person thinks of another: kinship, likeness of character, and memories.
 * `T` is the world's tuning; the default is only for callers that have none.
 */
export function opinion(w: World, a: Person, b: Person, T: Tuning = DEFAULT_SIM_TUNING): number {
  // What one feels for another, weighed into one number (bonds.ts, docs/14 §3.4).
  return feel(w, a, b, 'opinion', T);
}

/** A councillor's grievance against another faction: what they personally remember. */
function grudge(T: Tuning, p: Person, faction: number): number {
  let g = 0;
  for (const m of p.memories) if (m.faction === faction && m.weight < 0) g -= m.weight;
  return Math.min(g, t(T, 'council.grudgeCap'));
}


const LEADER_TITLE: Record<string, string> = { family: 'the head', order: 'the order master', company: 'the captain' };

// --------------------------------------------------------------- decisions

/**
 * Who sits in the head's seat (owner's answers, doc 06 §8 Q10 and doc 99 Q26). The leader, even
 * from afar, unless they have been away for `council.awayYears` years or more, withdrawn or on the
 * road. Then the one who would inherit acts for them, if grown and at hand: the named heir where
 * the leader names one, else whom the custom would raise now (the eldest of the blood, the
 * strongest). Where the elders elect, no one is chosen before the vote. With no one to act, the
 * elders decide alone.
 */
export function actingHead(w: World, T: Tuning, f: Faction): Person | null {
  if (f.leader < 0) return null;
  const leader = w.people[f.leader];
  if (awayYears(w, leader) < t(T, 'council.awayYears')) return leader;
  let next: Person | null = null;
  if (f.succession === 'heir') next = (f.heir ?? -1) >= 0 ? w.people[f.heir!] : null;
  else if (f.succession !== 'council') next = chooseSuccessor(w, T, f, members(w, f.id).filter((p) => p.id !== leader.id));
  return next && alive(next) && next.faction === f.id && next.id !== leader.id && !absent(w, next) && age(w, next) >= t(T, 'life.adultAge') ? next : null;
}

export function council(w: World, T: Tuning, f: Faction, people: Person[]): { p: Person; weight: number }[] {
  const head = actingHead(w, T, f);
  const elders = people
    .filter((p) => p.id !== f.leader && p.id !== head?.id && isTrained(p) && age(w, p) >= t(T, 'council.minAge') && !absent(w, p))
    .sort((a, b) => b.rank - a.rank || b.level - a.level || a.born - b.born || a.id - b.id)
    .slice(0, t(T, 'council.size'));
  const out = elders.map((p) => ({ p, weight: 1 }));
  if (head) out.unshift({ p: head, weight: t(T, `council.leaderWeight.${f.kind}`) });
  return out;
}

interface Situation {
  own: number; // our power
  losses: number; // our people killed in battle in the last ten years
  shortage: boolean;
  best: number; // our greatest rank
  champion: number; // our strongest fighter
  fields: Map<number, number>; // where a fight with each neighbour would be
  powers: Map<number, number>;
  prizes: Map<number, number>; // the best county each neighbour holds within our reach, by believed value
  threat: number; // the worst power edge a hostile neighbour has over us, in tens of percent
  unrest: number; // the most restless county we hold
  intel: Map<number, Estimate>; // what we believe of each neighbour, looked up once per council
  experts: Map<number, RivalExpert>; // what we believe of the greatest expert of each faction we might strike
  prior: number; // of the factions we know of, the share we believe have an expert (percent)
  here: Set<number>; // counties our people are in now, and so see
  trained: number; // our trained members
  k: number[]; // what we can see of each county (cached for this council)
}

function neighbours(w: World, f: Faction, people: Person[]): number[] {
  const mine = ownCounties(w, f.id);
  const near = new Set<number>(mine);
  if (!mine.length) for (const p of people) near.add(p.county);
  for (const c of [...near]) for (const nb of w.adjacency[c]) near.add(nb);
  const ids = new Set<number>();
  for (const c of near) {
    const o = w.counties[c].owner;
    if (o >= 0 && o !== f.id && w.factions[o].ended < 0) ids.add(o);
  }
  for (const [k, r] of Object.entries(f.relations)) if (r.war && w.factions[Number(k)].ended < 0) ids.add(Number(k));
  return [...ids].sort((a, b) => a - b);
}

function options(w: World, T: Tuning, f: Faction, people: Person[], near: number[], k: number[]): DecisionOption[] {
  const out: DecisionOption[] = [{ kind: 'consolidate', target: -1, label: 'keep to itself' }];
  const mine = ownCounties(w, f.id);
  const base = mine.length ? mine : [...new Set(people.map((p) => p.county))];
  const free = [...new Set(base.flatMap((c) => [c, ...w.adjacency[c]]))]
    .filter((c) => w.counties[c].owner < 0)
    .sort((a, b) => believedCountyValue(w, T, f, b, k) - believedCountyValue(w, T, f, a, k) || a - b);
  const fighters = people.filter((p) => isTrained(p)).length;
  if (free.length && fighters >= t(T, 'decision.expand.fightersPerCounty') * (mine.length + 1)) out.push({ kind: 'expand', target: free[0], label: `claim ${w.geo.counties[free[0]].name}` });
  for (const g of near) {
    const r = f.relations[g];
    const truce = r && r.truceUntil >= w.year;
    if (r?.war) {
      out.push({ kind: 'war', target: g, label: `press the war on ${w.factions[g].name}` });
      out.push({ kind: 'peace', target: g, label: `seek peace with ${w.factions[g].name}` });
      continue;
    }
    if (r?.alliance || truce) continue;
    out.push({ kind: 'raid', target: g, label: `raid ${w.factions[g].name}` });
    out.push({ kind: 'war', target: g, label: `make war on ${w.factions[g].name}` });
    if ((r?.value ?? 0) >= t(T, 'relation.allyThreshold')) out.push({ kind: 'ally', target: g, label: `seek an alliance with ${w.factions[g].name}` });
  }
  if (f.kind !== 'family') out.push({ kind: 'recruit', target: -1, label: 'take in disciples' });
  return out;
}

/** One councillor's scores: their personality and memories, the faction's situation. */
function score(w: World, T: Tuning, f: Faction, p: Person, o: DecisionOption, s: Situation, key: number): number {
  const K = knob(T);
  const q = p.personality;
  const pc = (trait: number, id: keyof typeof K) => div(trait * K[id], 100);
  const noise = (rand(w.seed, 'COUNCIL/noise', key, p.id, o.kind, o.target) % (2 * K['council.noise'] + 1)) - K['council.noise'];
  const est = o.target >= 0 && o.kind !== 'expand' ? s.intel.get(o.target) ?? believed(w, T, f, o.target) : undefined;
  // Unknown rival: estimate cautiously by temperament (never peaking at true strength).
  const theirs =
    o.target >= 0 && o.kind !== 'expand'
      ? est && !est.known
        ? Math.max(1, div(s.own * (K['intel.unknownCaution'] + div(q.prudence - 50, 2)), 100))
        : s.powers.get(o.target) ?? 0
      : 0;
  // Strength says whether a fight can be won, not whether it is worth having: its pull is capped, its warning is not.
  const edge = Math.min(K['decision.edgeCap'], theirs + s.own > 0 ? div(div(s.own * 1000, s.own + theirs) - 500, 100) : 0);
  const share = theirs + s.own > 0 ? div(s.own * 100, s.own + theirs) : 50;
  const rel = o.target >= 0 && o.kind !== 'expand' ? f.relations[o.target]?.value ?? 0 : 0;
  const g = o.target >= 0 && o.kind !== 'expand' ? grudge(T, p, o.target) : 0;
  // No one likes to send swords against their own parents, children, siblings or spouse.
  const kin = o.target >= 0 && o.kind !== 'expand' && o.kind !== 'consolidate' && o.kind !== 'recruit' ? kinIn(w, p, o.target) * K['decision.kinInTarget'] : 0;
  // Peril at the heights: a rival's greatest expert, as far as we have seen or heard of them.
  // Outmatched, we would be cut down; matched, our best must fight theirs, the land fought over is
  // laid waste, and even the winner may be wounded. The one who would have to fight weighs it most.
  // Experts keep to their training and defend where they live, known to be the seat: a blow
  // elsewhere may not bring them out, so it carries only part of the peril, and no ruin.
  // A rumour weighs less than a sighting; an expert heard to be in seclusion may not come out at all.
  // Knowing of no expert is not knowing there is none: if we do not see where theirs would live, each
  // councillor fears what may be there as their prudence bids, as often as they believe experts to be.
  let peril = 0;
  let ruin = 0;
  const ex = (o.kind === 'raid' || o.kind === 'war') && o.target >= 0 ? s.experts.get(o.target) : undefined;
  if (ex) {
    const theirBest = ex.beyond ? Math.max(s.best + 1, K['duel.minRank']) : ex.rank;
    // Their seat, only if we know where it is (we see or have heard of its county); else -1.
    const trueSeat = w.factions[o.target].seat;
    const seat = trueSeat >= 0 && s.k[trueSeat] >= 1 ? trueSeat : -1;
    const home = seat >= 0 && s.fields.get(o.target) === seat;
    if (theirBest < K['duel.minRank'] && !s.here.has(seat)) {
      peril = div(s.prior * pc(q.prudence, 'decision.peril.unknown'), 100);
      if (!home && peril > 0) peril = Math.max(K['decision.peril.away'] > 0 ? 1 : 0, div(peril * K['decision.peril.away'], 100));
    } else if (theirBest >= K['duel.minRank']) {
      if (s.best < theirBest) peril = K['decision.peril.outmatched'] + pc(q.prudence, 'decision.peril.prudence');
      else if (s.best === theirBest) {
        peril = K['decision.peril.duel'] + pc(q.prudence, 'decision.peril.prudence') + (p.id === s.champion ? K['decision.peril.self'] : 0);
        if (home) ruin = K['duel.devastation'];
      }
      if (!home) peril = div(peril * K['decision.peril.away'], 100);
      const doubt = K['decision.peril.doubt'];
      const sure = doubt + div((100 - doubt) * ex.certainty, 100);
      const open = 100 - div((100 - K['decision.peril.withdrawn']) * ex.withdrawn, 100);
      const weight = div(sure * open, 100);
      peril = div(peril * weight, 100);
      ruin = div(ruin * weight, 100);
    }
  }
  let u = -peril;
  switch (o.kind) {
    case 'consolidate':
      u = K['decision.consolidate.base'] + pc(q.prudence, 'decision.consolidate.prudence') + s.losses * K['decision.consolidate.lossPerDeath'] + div(s.unrest * K['decision.consolidate.unrest'], 100);
      break;
    case 'expand':
      u = pc(q.ambition, 'decision.expand.ambition') + pc(q.greed, 'decision.expand.greed') + pc(q.prudence, 'decision.expand.prudence') + div(believedCountyValue(w, T, f, o.target, s.k), 10) * K['decision.expand.value'];
      break;
    case 'raid': {
      // Loot within reach, as far as the raider actually has evidence of it (0 if rival is unknown).
      const loot = est && est.known ? div(Math.min(est.wealth, K['decision.raid.lootCap']) * K['decision.raid.loot'] * share, 100000) : 0;
      u += K['decision.raid.base'] + loot + pc(q.greed, 'decision.raid.greed') + pc(q.ruthlessness, 'decision.raid.ruthlessness') + pc(q.prudence, 'decision.raid.prudence') + pc(g, 'decision.raid.grudge') + edge * K['decision.raid.edge'] + pc(rel, 'decision.raid.relation') + (s.shortage ? K['decision.raid.shortage'] : 0);
      if (share < K['decision.acceptRatio']) u -= 1000;
      break;
    }
    case 'war': {
      const ongoing = f.relations[o.target]?.war ? K['decision.war.ongoing'] : 0;
      // What could be won, less what a fight between experts would leave of it.
      const prize = div(div((s.prizes.get(o.target) ?? 0) * (100 - ruin), 100) * K['decision.war.prize'] * share, 1000);
      u += K['decision.war.base'] + ongoing + prize + pc(q.ambition, 'decision.war.ambition') + pc(q.ruthlessness, 'decision.war.ruthlessness') + pc(q.pride, 'decision.war.pride') + pc(q.prudence, 'decision.war.prudence') + pc(g, 'decision.war.grudge') + edge * K['decision.war.edge'] + pc(rel, 'decision.war.relation');
      if (share < K['decision.acceptRatio'] && !ongoing) u -= 1000;
      break;
    }
    case 'peace':
      u = K['decision.peace.base'] + (s.shortage ? K['decision.peace.shortage'] : 0) + (w.year - (f.relations[o.target]?.warSince ?? w.year)) * K['decision.peace.perYearAtWar'] + pc(q.prudence, 'decision.peace.prudence') + s.losses * K['decision.peace.lossPerDeath'] + pc(q.pride, 'decision.peace.pride') + pc(g, 'decision.peace.grudge') + pc(q.ruthlessness, 'decision.peace.ruthlessness') + edge * K['decision.peace.edge'];
      break;
    case 'ally':
      u = K['decision.ally.base'] + pc(q.prudence, 'decision.ally.prudence') + pc(q.loyalty, 'decision.ally.loyalty') + pc(rel, 'decision.ally.relation') + pc(q.pride, 'decision.ally.pride') + s.threat * K['decision.ally.threat'];
      break;
    case 'recruit': {
      u = K['decision.recruit.base'] + pc(q.ambition, 'decision.recruit.ambition') + (s.trained < K['decision.recruit.understaffedBelow'] ? K['decision.recruit.understaffed'] : 0) + (f.wealth >= K['recruit.cost'] * K['recruit.youths'] ? 0 : -200);
      break;
    }
  }
  if (o.kind === 'raid' || o.kind === 'war') u -= kin;
  else if (o.kind === 'peace' || o.kind === 'ally') u += kin;
  return u + noise;
}

/** `targets`: the factions we might strike, whose greatest expert we weigh. `people`: our living members. */
function situation(w: World, T: Tuning, f: Faction, near: number[], targets: number[], people: Person[], k?: number[]): Situation {
  const sight = k ?? knowledgeOf(w, f.id, T, people.map((p) => p.county));
  const mineForce = force(w, T, f.id);
  const own = mineForce.total;
  const unknownCaution = t(T, 'intel.unknownCaution');
  const powers = new Map<number, number>();
  const intel = new Map<number, Estimate>();
  // Others' strength as we believe it; our own we know.
  for (const g of near) {
    const e = believed(w, T, f, g);
    intel.set(g, e);
    powers.set(g, e.known ? e.power : div(own * unknownCaution, 100));
  }
  const experts = new Map<number, RivalExpert>();
  const heard = {}; // what we have heard, read once for every target
  for (const g of targets) if (!experts.has(g)) experts.set(g, expertOf(w, T, f, g, true, heard));
  // How common we believe experts to be: of the factions we know of, those we remember one in.
  let known = 0;
  let great = 0;
  for (const [id, e] of Object.entries(f.intel ?? {})) {
    if (w.factions[Number(id)].ended >= 0) continue;
    known++;
    if (e.best !== undefined && (e.best === -1 || e.best >= t(T, 'duel.minRank')) && w.year - (e.bestYear ?? (e.year >= 0 ? e.year : w.year)) <= t(T, 'intel.expertYears')) great++;
  }
  const here = new Set<number>();
  for (const p of people) if (!absent(w, p)) here.add(p.county);
  let threat = 0;
  for (const g of near) if ((f.relations[g]?.value ?? 0) < 0) threat = Math.max(threat, div(((powers.get(g) ?? 0) - own) * 10, Math.max(1, own)));
  const losses = (f.fallen ?? []).filter((y) => y > w.year - t(T, 'council.lossYears')).length;
  const unrest = w.counties.reduce((m, c) => (c.owner === f.id ? Math.max(m, c.unrest) : m), 0);
  const mine = new Set(ownCounties(w, f.id));
  const prizes = new Map<number, number>();
  for (const c of w.counties) {
    if (c.owner < 0 || c.owner === f.id || !near.includes(c.owner)) continue;
    if (mine.size && !w.adjacency[c.id].some((nb) => mine.has(nb))) continue;
    prizes.set(c.owner, Math.max(prizes.get(c.owner) ?? 0, believedCountyValue(w, T, f, c.id, sight)));
  }
  const champ = mineForce.fighters.slice().sort((x, y) => personPower(w, T, y) - personPower(w, T, x) || x.id - y.id)[0];
  const fields = new Map<number, number>();
  for (const g of near) fields.set(g, battlefield(w, T, f, w.factions[g], sight));
  let trained = 0;
  for (const x of people) if (isTrained(x)) trained++;
  return { own, losses, shortage: !!f.shortage, powers, prizes, threat: clamp(threat, 0, 10), unrest, best: mineForce.best, champion: champ ? champ.id : -1, fields, intel, experts, prior: known ? div(great * 100, known) : 0, here, trained, k: sight };
}

/** Run a council: every voice scores every option; the weighted sum decides. */
export function decide(w: World, T: Tuning, f: Faction): Decision | null {
  const people = living(w, f.id);
  if (!people.length) return null;
  const sight = knowledgeOf(w, f.id, T, people.map((p) => p.county));
  const near = neighbours(w, f, people);
  const opts = options(w, T, f, people, near, sight);
  const s = situation(w, T, f, near, opts.filter((o) => o.kind === 'raid' || o.kind === 'war').map((o) => o.target), people, sight);
  const key = rand(w.seed, 'COUNCIL', w.year, f.id);
  const seats = council(w, T, f, people);
  const head = actingHead(w, T, f);
  const totals = opts.map(() => 0);
  const votes: Decision['votes'] = [];
  for (const { p, weight } of seats) {
    const scores: Record<string, number> = {};
    let top = 0;
    let topScore = -Infinity;
    opts.forEach((o, i) => {
      const u = score(w, T, f, p, o, s, key);
      scores[o.label] = u;
      totals[i] += u * weight;
      if (u > topScore) {
        topScore = u;
        top = i;
      }
    });
    votes.push({ person: p.id, weight, choice: opts[top].label, scores });
  }
  let chosen = 0;
  for (let i = 1; i < opts.length; i++) if (totals[i] > totals[chosen]) chosen = i;
  const d: Decision = { year: w.year, term: yearPart(w.tick), chosen: opts[chosen], votes, head: head ? head.id : -1 };
  // Those overruled by a wide margin hold it against the leader.
  for (const v of votes) {
    if (v.person === f.leader || v.person === d.head) continue;
    const gap = v.scores[v.choice] - v.scores[opts[chosen].label];
    if (gap >= t(T, 'dissent.minGap')) w.people[v.person].dissent += div(gap * t(T, 'dissent.perGap'), 100);
  }
  f.lastDecision = d;
  if (f.leader >= 0 && d.head !== f.leader) w.stats[d.head! >= 0 ? 'decision.byHeir' : 'decision.byElders'] = (w.stats[d.head! >= 0 ? 'decision.byHeir' : 'decision.byElders'] ?? 0) + 1;
  w.stats['decision.all'] = (w.stats['decision.all'] ?? 0) + 1;
  return d;
}

/** A short "why", in the chronicle's words. */
function why(w: World, f: Faction, d: Decision): string {
  const head = d.head ?? f.leader;
  const leaderVote = head >= 0 ? d.votes.find((v) => v.person === head) : undefined;
  const against = d.votes.filter((v) => v.person !== head && v.choice !== d.chosen.label).length;
  const elders = d.votes.length - (leaderVote ? 1 : 0);
  // The council sums everyone's scores, so a choice can win without being anyone's first wish.
  const who = () => (head === f.leader ? `${LEADER_TITLE[f.kind]}, ${fullName(w.people[f.leader])}` : `${fullName(w.people[head])}, acting for ${LEADER_TITLE[f.kind]}`);
  const lead = leaderVote ? `${who()}, ${leaderVote.choice === d.chosen.label ? 'wanted it' : `would rather ${leaderVote.choice}`}` : f.leader >= 0 ? `${LEADER_TITLE[f.kind]} being away, the elders decided` : 'no leader';
  if (!elders) return lead;
  return `${lead}; ${against ? `${against} of ${elders} elders would rather have done something else` : 'the elders agreed'}`;
}

function recruit(w: World, T: Tuning, f: Faction): number {
  const counties = ownCounties(w, f.id);
  const n = t(T, 'recruit.youths') + t(T, 'recruit.perCounty') * counties.length;
  const afford = Math.min(n, div(f.wealth, Math.max(1, t(T, 'recruit.cost'))));
  const home = f.seat >= 0 ? f.seat : w.people[f.leader]?.county ?? 0;
  for (let i = 0; i < afford; i++) {
    const c = cursor(w.seed, 'RECRUIT', w.year, f.id, i);
    // A house tests many and keeps the best gift it finds.
    const gift = Math.max(1, rules().rollGift(w, T, 'recruit', w.year, f.id, i, 0), rules().rollGift(w, T, 'recruit', w.year, f.id, i, 1));
    const p = newPerson(w, T, { surname: surname(w.seed, 'recruit', w.year, f.id, i), female: c.chance(t(T, 'recruit.femalePercent')), born: w.year - c.range(t(T, 'recruit.ageMin'), t(T, 'recruit.ageMax')), faction: f.id, county: c.pick(counties.length ? counties : [home]), gift, rank: 1, level: c.range(t(T, 'recruit.levelMin'), t(T, 'recruit.levelMax')) });
    upbringing(w, T, p);
  }
  burnWealth(w, { kind: 'faction', id: f.id }, afford * t(T, 'recruit.cost'), 'recruit');
  return afford;
}

/** What the weaker side offers for peace: the county the other wants most, or else a share of its wealth. */
function offerTerms(w: World, T: Tuning, f: Faction, g: Faction): { county: number; tribute: number } {
  const own = force(w, T, f.id).total;
  const est = believed(w, T, f, g.id);
  const theirs = est.known ? est.power : div(own * t(T, 'intel.unknownCaution'), 100);
  if (own >= theirs) return { county: -1, tribute: 0 };
  const theirsLand = new Set(ownCounties(w, g.id));
  const border = ownCounties(w, f.id).filter((c) => c !== f.seat && w.adjacency[c].some((nb) => theirsLand.has(nb)));
  if (border.length) return { county: border.sort((a, b) => countyValue(w, T, a) - countyValue(w, T, b) || a - b)[0], tribute: 0 };
  return { county: -1, tribute: div(f.wealth * t(T, 'peace.tributePercent'), 100) };
}

function accepts(w: World, T: Tuning, g: Faction, kind: 'peace' | 'ally', other: number, terms = { county: -1, tribute: 0 }): boolean {
  const people = living(w, g.id);
  if (!people.length) return false;
  const near = neighbours(w, g, people);
  const s = situation(w, T, g, near, kind === 'peace' ? [other] : [], people);
  const est = believed(w, T, g, other);
  s.intel.set(other, est);
  s.powers.set(other, est.known ? est.power : div(s.own * t(T, 'intel.unknownCaution'), 100));
  const key = rand(w.seed, 'ANSWER', w.year, g.id, other, kind);
  let yes = 0;
  let no = 0;
  for (const { p, weight } of council(w, T, g, people)) {
    const gain = terms.county >= 0 ? t(T, 'decision.peace.termsCounty') : terms.tribute > 0 ? t(T, 'decision.peace.termsTribute') : 0;
    const u = score(w, T, g, p, { kind, target: other, label: kind }, s, key) + gain;
    const alt = kind === 'peace' ? score(w, T, g, p, { kind: 'war', target: other, label: 'war' }, s, key) : 0;
    if (u > alt) yes += weight;
    else no += weight;
  }
  return yes > no;
}

/**
 * Where a raid or war on `g` would be fought: its most valuable county (as `f` believes it) next
 * to ours, preferring those our people can march to. A landless enemy is fought only where `f`
 * has seen or heard its people to be (Fix 1: never omnisciently located across the map).
 */
export function battlefield(w: World, T: Tuning, f: Faction, g: Faction, k?: number[]): number {
  const sight = k ?? knowledgeOf(w, f.id, T, living(w, f.id).map((p) => p.county));
  const theirs = w.counties.filter((c) => c.owner === g.id).map((c) => c.id);
  if (!theirs.length) {
    const where = new Map<number, number>();
    for (const p of living(w, g.id)) {
      if (!absent(w, p) && sight[p.county] >= 2) {
        where.set(p.county, (where.get(p.county) ?? 0) + 1);
      }
    }
    if (where.size) return [...where].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const loc = getBelief(w, 'faction', f.id, 'faction', g.id, 'location');
    if (loc) return Number(loc.value);
    const reports = factionNews(w, f.id);
    for (let i = reports.length - 1; i >= 0; i--) {
      const n = reports[i];
      if (n.subjectFaction === g.id && n.county >= 0) return n.county;
    }
    return -1;
  }
  const mine = new Set(ownCounties(w, f.id));
  const reach = theirs.filter((c) => mine.has(c) || w.adjacency[c].some((nb) => mine.has(nb)));
  const from = f.seat >= 0 ? travelDays(w, f.seat) : null;
  const marchable = from ? reach.filter((c) => from[c] <= t(T, 'muster.marchDays')) : reach;
  const pool = marchable.length ? marchable : reach.length ? reach : theirs;
  return pool.sort((a, b) => believedCountyValue(w, T, f, b, sight) - believedCountyValue(w, T, f, a, sight) || a - b)[0];
}

export function act(w: World, T: Tuning, f: Faction, d: Decision): void {
  const o = d.chosen;
  const reason = why(w, f, d);
  w.stats[`decision.${o.kind}`] = (w.stats[`decision.${o.kind}`] ?? 0) + 1;
  const ten = f.tenure;
  if (ten && ten.leader === f.leader && (d.head ?? f.leader) === f.leader) {
    ten.decisions++;
    if (o.kind === 'raid' || o.kind === 'war') ten.aggressive++;
  }
  switch (o.kind) {
    case 'consolidate':
      for (const c of w.counties) if (c.owner === f.id) c.unrest = Math.max(0, c.unrest - t(T, 'unrest.consolidate'));
      break;
    case 'expand':
      if (w.counties[o.target].owner < 0) {
        w.counties[o.target].owner = f.id;
        if (f.seat < 0) {
          f.seat = o.target;
          for (const p of living(w, f.id)) p.county = o.target;
        }
        record(w, 'expand', { factions: [f.id], county: o.target, notability: 1 });
      }
      break;
    case 'recruit': {
      const n = recruit(w, T, f);
      if (n) record(w, 'recruit', { factions: [f.id], x: n, notability: 1 });
      break;
    }
    case 'raid':
    case 'war': {
      const g = w.factions[o.target];
      const target = battlefield(w, T, f, g);
      if (target < 0) break;
      if (o.kind === 'war') {
        const r1 = relation(w, f.id, g.id);
        const r2 = relation(w, g.id, f.id);
        if (!r1.war) {
          r1.war = r2.war = true;
          r1.warSince = r2.warSince = w.year;
          r1.value = clamp(r1.value + t(T, 'relation.war'), -100, 100);
          r2.value = clamp(r2.value + t(T, 'relation.war'), -100, 100);
          record(w, 'war.declared', { factions: [f.id, g.id], why: reason, notability: 2 });
        }
      }
      // An expert marches only to a fight they wanted themselves.
      const willing = new Set(d.votes.filter((v) => v.choice === o.label && w.people[v.person].rank >= t(T, 'duel.minRank')).map((v) => v.person));
      battle(w, T, f, g, target, o.kind, reason, willing);
      break;
    }
    case 'peace': {
      const g = w.factions[o.target];
      const terms = offerTerms(w, T, f, g);
      if (accepts(w, T, g, 'peace', f.id, terms)) {
        for (const [x, y] of [
          [f.id, g.id],
          [g.id, f.id],
        ]) {
          const r = relation(w, x, y);
          r.war = false;
          r.truceUntil = w.year + t(T, 'relation.truceYears');
          r.value = clamp(r.value + t(T, 'relation.peace'), -100, 100);
        }
        if (terms.county >= 0 || terms.tribute > 0) {
          acclaim(T, f, -t(T, 'renown.peacePaid'));
          acclaim(T, g, t(T, 'renown.peaceGained'));
        }
        if (terms.county >= 0) {
          w.counties[terms.county].owner = g.id;
          record(w, 'peace.county', { factions: [f.id, g.id], county: terms.county, why: reason, notability: 2 });
        } else if (terms.tribute > 0) {
          const paid = transferWealth(w, { kind: 'faction', id: f.id }, { kind: 'faction', id: g.id }, terms.tribute, 'peace_tribute');
          record(w, 'peace.tribute', { factions: [f.id, g.id], x: paid, why: reason, notability: 2 });
        } else record(w, 'peace', { factions: [f.id, g.id], why: reason, notability: 2 });
      } else record(w, 'peace.refused', { factions: [f.id, g.id], notability: 1 });
      break;
    }
    case 'ally': {
      const g = w.factions[o.target];
      if (accepts(w, T, g, 'ally', f.id)) {
        for (const [x, y] of [
          [f.id, g.id],
          [g.id, f.id],
        ]) {
          const r = relation(w, x, y);
          r.alliance = true;
          r.value = clamp(r.value + t(T, 'relation.alliance'), -100, 100);
        }
        record(w, 'alliance', { factions: [f.id, g.id], why: reason, notability: 2 });
      }
      break;
    }
  }
}

/** Each faction settles its year and decides once a year, on its own tick, so the work is spread out (docs/02 §4). */
export const decisionTick = (f: Faction) => (f.id * 7 + 3) % TICKS_PER_YEAR;

export function factionDecisions(w: World, T: Tuning, tick: number): void {
  for (const f of w.factions) {
    if (f.ended >= 0 || decisionTick(f) !== tick || f.isPlayer) continue;
    const d = decide(w, T, f);
    if (d) act(w, T, f, d);
  }
}

// ------------------------------------------------------------ the year

function chooseSuccessor(w: World, T: Tuning, f: Faction, people: Person[]): Person | null {
  const pool = people.filter((p) => p.rank >= 1);
  const candidates = pool.length ? pool : people;
  if (!candidates.length) return null;
  const old = f.leader >= 0 ? w.people[f.leader] : null;
  const strongest = (list: Person[]) => list.slice().sort((a, b) => b.rank - a.rank || b.level - a.level || a.born - b.born || a.id - b.id)[0];
  if (f.kind === 'family') {
    // Blood raised under the roof first, then blood raised elsewhere; one who married in only when no blood is left.
    // An untrained one of the blood comes before a trained one who married in.
    const grown = people.filter((p) => age(w, p) >= t(T, 'life.adultAge'));
    for (const legit of [2, 1]) {
      const all = grown.filter((p) => legitimacy(w, p, f) === legit);
      const tier = all.some((p) => p.rank >= 1) ? all.filter((p) => p.rank >= 1) : all;
      if (!tier.length) continue;
      if (f.succession === 'eldest' && old) {
        // The old head's children, then grandchildren, siblings and their children.
        const kids = old.children;
        const grandkids = kids.flatMap((c) => w.people[c].children);
        const parents = [old.father, old.mother].filter((x) => x >= 0);
        const siblings = parents.flatMap((x) => w.people[x].children).filter((x) => x !== old.id);
        const nephews = siblings.flatMap((s) => w.people[s].children);
        for (const ring of [kids, grandkids, siblings, nephews]) {
          const heirs = tier.filter((p) => ring.includes(p.id)).sort((a, b) => a.born - b.born || a.id - b.id);
          if (heirs.length) return heirs[0];
        }
      }
      return strongest(tier);
    }
  }
  if (f.succession === 'heir' && f.heir !== undefined && f.heir >= 0) {
    const heir = people.find((p) => p.id === f.heir);
    if (heir && age(w, heir) >= t(T, 'life.adultAge')) return heir;
  }
  return strongest(candidates);
}

/**
 * The elders choose: the strongest grown trained members each vote for whom they think
 * best: their own opinion of each, and each one's strength. Those whose ambition
 * outruns their loyalty vote for themselves. The most votes win; a tie goes to the stronger.
 */
export function elect(w: World, T: Tuning, f: Faction, people: Person[]): { winner: Person; votes: number; of: number; runnerUp: Person | null } | null {
  const electors = people
    .filter((p) => p.id !== f.leader && isTrained(p) && age(w, p) >= t(T, 'council.minAge'))
    .sort((a, b) => b.rank - a.rank || b.level - a.level || a.born - b.born || a.id - b.id)
    .slice(0, t(T, 'council.size') + 1);
  if (!electors.length) return null;
  const votes = new Map<number, number>();
  for (const v of electors) {
    let best = electors[0];
    let bestScore = -Infinity;
    for (const c of electors) {
      const s = (c.id === v.id ? v.personality.ambition - v.personality.loyalty : feel(w, v, c, 'vote', T)) + c.rank * t(T, 'council.electRankWeight');
      if (s > bestScore) [best, bestScore] = [c, s];
    }
    votes.set(best.id, (votes.get(best.id) ?? 0) + 1);
  }
  const ranked = electors.slice().sort((a, b) => (votes.get(b.id) ?? 0) - (votes.get(a.id) ?? 0) || b.rank - a.rank || b.level - a.level || a.id - b.id);
  const second = ranked.length > 1 && (votes.get(ranked[1].id) ?? 0) > 0 ? ranked[1] : null;
  return { winner: ranked[0], votes: votes.get(ranked[0].id) ?? 0, of: electors.length, runnerUp: second };
}

/**
 * Under the 'heir' custom the leader names an heir each year: whom they think best,
 * from their own opinion (kin, like minds, debts) and the candidate's strength and youth.
 * The strong who are passed over resent the leader for it, as far as their ambition
 * outruns their loyalty.
 */
function nameHeir(w: World, T: Tuning, f: Faction, people: Person[]): void {
  if (f.succession !== 'heir' || f.leader < 0) return;
  const leader = w.people[f.leader];
  const pool = people.filter((p) => p.id !== leader.id && p.rank >= 1 && age(w, p) >= t(T, 'life.adultAge'));
  if (!pool.length) {
    f.heir = -1;
    return;
  }
  const worth = (p: Person) => feel(w, leader, p, 'heir', T) + p.rank * t(T, 'heir.rankWeight') + div(Math.max(0, 100 - age(w, p)) * t(T, 'heir.youthWeight'), 100);
  let heir = pool.slice().sort((a, b) => worth(b) - worth(a) || a.id - b.id)[0];
  // Naming an heir is a promise: the leader changes it only for someone clearly better.
  const current = pool.find((p) => p.id === f.heir);
  if (current && worth(heir) - worth(current) < t(T, 'heir.changeMargin')) heir = current;
  const changed = heir.id !== f.heir;
  if (changed) record(w, 'heir.named', { people: [heir.id, leader.id], factions: [f.id], notability: f.kind === 'order' ? 2 : 1 });
  f.heir = heir.id;
  for (const p of people) {
    if (p.id === heir.id || p.id === leader.id || p.rank <= heir.rank) continue;
    const slight = Math.max(0, p.personality.ambition - p.personality.loyalty);
    p.dissent += div(slight * t(T, 'heir.passedOver'), 100);
    // Passed over for a weaker one, and they mind: the two contend from now on (docs/14 §3.2).
    if (changed && slight > 0) contended(w, T, p, heir);
  }
}

function endFaction(w: World, f: Faction, reason: string): void {
  f.ended = w.year;
  f.endReason = reason;
  if (f.wealth > 0) {
    if (f.seat >= 0) transferWealth(w, { kind: 'faction', id: f.id }, { kind: 'county', id: f.seat }, f.wealth, 'faction_dissolved');
    else burnWealth(w, { kind: 'faction', id: f.id }, f.wealth, 'faction_dissolved');
  }
  for (const c of w.counties) if (c.owner === f.id) c.owner = -1;
  for (const p of w.living) if (alive(p) && p.faction === f.id) p.faction = -1;
  for (const other of w.factions) {
    const r = other.relations[f.id];
    if (r) r.war = r.alliance = false;
  }
  record(w, 'ended', { factions: [f.id], x: reason, notability: 2 });
}

/** A new leader: grievances against the old one lapse, and the old course is noted to compare with. */
function setLeader(w: World, f: Faction, next: Person, people: Person[]): void {
  const before = f.tenure && f.tenure.decisions >= 3 ? div(f.tenure.aggressive * 100, f.tenure.decisions) : null;
  f.leader = next.id;
  delete f.standIn; // a new leader is at hand
  if (f.heir === next.id) f.heir = -1;
  f.tenure = { leader: next.id, since: w.year, aggressive: 0, decisions: 0, before, legitimacy: legitimacy(w, next, f) };
  for (const p of people) p.dissent = 0;
}

function succession(w: World, T: Tuning, f: Faction, people: Person[]): void {
  const old = f.leader;
  const elected = f.succession === 'council' ? elect(w, T, f, people) : null;
  const next = elected?.winner ?? chooseSuccessor(w, T, f, people);
  if (!next) {
    endFaction(w, f, 'no one was left to lead it');
    return;
  }
  const named = f.succession === 'heir' && f.heir === next.id;
  setLeader(w, f, next, people);
  // The one who came second in the vote, and the winner, contend from now on (docs/14 §3.2).
  if (elected && elected.runnerUp) contended(w, T, elected.winner, elected.runnerUp);
  if (old >= 0) {
    if (named) record(w, 'succession.heir', { people: [next.id, old], factions: [f.id], notability: f.kind === 'order' ? 3 : 2 });
    else if (elected) record(w, 'succession.elected', { people: [next.id, old], factions: [f.id], x: `${elected.votes} of ${elected.of}`, notability: f.kind === 'order' ? 3 : 2 });
    else record(w, 'succession', { people: [next.id, old], factions: [f.id], x: { family: 'head', order: 'master', company: 'captain' }[f.kind], notability: f.kind === 'order' ? 3 : 2 });
  }
  // Rule by one who married in is taboo: the family's blood read it as their birth family swallowing them.
  const legit = f.tenure!.legitimacy;
  // A child of the blood at home: the one who married in holds the family for them, as regent.
  const ward = legit === 0 ? people.filter((p) => p.id !== next.id && age(w, p) < t(T, 'life.adultAge') && legitimacy(w, p, f) === 2).sort((a, b) => a.born - b.born || a.id - b.id)[0] : undefined;
  if (ward) {
    f.tenure!.regentFor = ward.id;
    record(w, 'succession.regent', { people: [next.id, ward.id], factions: [f.id], notability: 2 });
  } else if (legit === 0) {
    const from = next.bornInto >= 0 && w.factions[next.bornInto].ended < 0 && next.bornInto !== f.id ? next.bornInto : -1;
    record(w, from >= 0 ? 'succession.annexation' : 'succession.inlaw', { people: [next.id], factions: [f.id, from], notability: 3 });
  } else if (legit === 1) record(w, 'succession.outsider', { people: [next.id], factions: [f.id], notability: 2 });
}

/**
 * Where the strongest leads, someone who has grown stronger than the leader may
 * say so. Whether they do comes from who they are: ambitious, not loyal, and not
 * fond of the leader. The duel is decided by strength, with luck.
 */
function challenge(w: World, T: Tuning, f: Faction, people: Person[]): void {
  if (f.succession !== 'strongest' || f.leader < 0) return;
  const leader = w.people[f.leader];
  const rivals = people
    .filter((p) => p.id !== leader.id && p.rank > leader.rank && age(w, p) >= t(T, 'challenge.minAge') && p.personality.ambition >= t(T, 'challenge.ambition') && p.personality.loyalty < t(T, 'challenge.loyalty') && opinion(w, p, leader, T) < 0)
    .sort((a, b) => b.rank - a.rank || b.personality.ambition - a.personality.ambition || a.id - b.id);
  if (!rivals.length) return;
  const rival = rivals[0];
  const pa = Math.max(1, personPower(w, T, rival));
  const pd = Math.max(1, personPower(w, T, leader));
  const key = rand(w.seed, 'CHALLENGE', w.year, f.id, rival.id);
  const won = key % 1000 < div(pa * 1000, pa + pd);
  const loser = won ? leader : rival;
  const fatal = rand(w.seed, 'CHALLENGE/fatal', key) % 100 < t(T, 'challenge.deathPercent');
  if (won) setLeader(w, f, rival, people);
  record(w, won ? 'challenge.won' : 'challenge.lost', { people: [rival.id, leader.id], factions: [f.id], x: fatal ? ', and did not survive it' : '', notability: 2 });
  if (fatal) die(w, T, loser, 'duel', { killer: (won ? rival : leader).id, county: loser.county });
  else {
    loser.faction = -1; // the loser leaves
    remember(T, loser, { year: w.year, kind: 'humiliated', person: (won ? rival : leader).id, faction: f.id, weight: -t(T, 'memory.lostChallenge') });
  }
}

/**
 * How many grown untrained kin the head keeps in the household, per county held: their own
 * choice. A merciful head (little ruthlessness, little greed) keeps many and pays their
 * upkeep; a hard one keeps few and turns the rest out. When the stores run short, a
 * prudent head keeps fewer. A standing policy (the player's) overrides all of that.
 */
export function kinRoom(w: World, T: Tuning, f: Faction): number {
  const set = f.policy?.commonersPerCounty;
  if (set !== undefined) return set;
  const head = w.people[f.leader];
  const mercy = div(200 - head.personality.ruthlessness - head.personality.greed, 2);
  const room = div(t(T, 'family.commonersPerCountyMax') * mercy, 100);
  // Short of wealth, a prudent head feeds fewer: they see the cost.
  return f.shortage ? div(room * (100 - head.personality.prudence), 100) : room;
}

/**
 * A household keeps only the untrained kin its head chooses to feed. Those furthest
 * from the head's line move out to live among the commoners; their own children
 * are no longer followed. Their close kin who stay remember it against the head.
 */
function movesOut(w: World, T: Tuning, f: Faction, people: Person[]): void {
  const room = kinRoom(w, T, f) * Math.max(1, ownCounties(w, f.id).length);
  const grown = people.filter((p) => p.rank === 0 && age(w, p) >= t(T, 'life.adultAge') && p.id !== f.leader);
  if (grown.length <= room) return;
  const head = w.people[f.leader];
  const close = new Set<number>([head.spouse, head.father, head.mother, ...head.children]);
  const distance = (p: Person) => (close.has(p.id) ? 0 : close.has(p.father) || close.has(p.mother) ? 1 : 2);
  const order = grown.sort((a, b) => distance(b) - distance(a) || a.born - b.born || a.id - b.id);
  const out = order.slice(0, grown.length - room);
  for (const p of out) {
    const leaving = [p];
    if (p.spouse >= 0 && w.people[p.spouse].faction === f.id && w.people[p.spouse].rank === 0) leaving.push(w.people[p.spouse]);
    for (const q of leaving) q.faction = -1;
    for (const q of leaving) remember(T, q, { year: w.year, kind: 'turned_out', person: head.id, faction: f.id, weight: -t(T, 'family.turnedOutGrudge') });
    for (const kin of closeKin(w, p)) {
      if (kin.faction === f.id && kin.id !== head.id) remember(T, kin, { year: w.year, kind: 'turned_out', person: head.id, faction: f.id, weight: -t(T, 'family.turnedOutGrudge') });
    }
  }
  if (out.length >= 3) record(w, 'turned.out', { people: [head.id], factions: [f.id], x: `${out.length}`, notability: 1 });
}

/**
 * Every county a faction holds, other than its seat, needs someone to hold it.
 * The leader appoints whom they trust most (their own opinion: kin, like minds,
 * old debts), stronger candidates first among equals. The steward lives there.
 */
function appointStewards(w: World, T: Tuning, f: Faction, people: Person[]): void {
  // Whoever acts for the head appoints; with no one acting, the first of the elders.
  const leader = actingHead(w, T, f) ?? council(w, T, f, people)[0]?.p ?? w.people[f.leader];
  const held = w.counties.filter((c) => c.owner === f.id && c.id !== f.seat);
  const busy = new Set<number>();
  // Experts keep to their training: they hold no county, and one who did comes home.
  const expert = t(T, 'duel.minRank');
  for (const c of held) {
    if (!hasSteward(w, c) || w.people[c.steward].rank < expert) continue;
    if (f.seat >= 0) w.people[c.steward].county = f.seat;
    c.steward = -1;
  }
  for (const c of held) if (hasSteward(w, c)) busy.add(c.steward);
  const pool = people
    .filter((p) => p.id !== f.leader && isTrained(p) && p.rank < expert && age(w, p) >= t(T, 'steward.minAge') && !busy.has(p.id) && p.id !== f.archivist && !absent(w, p))
    .map((p) => ({ p, trust: feel(w, leader, p, 'steward', T) + p.rank * t(T, 'steward.perRank') }))
    .sort((a, b) => b.trust - a.trust || a.p.id - b.p.id);
  for (const c of held) {
    if (hasSteward(w, c)) {
      w.people[c.steward].county = c.id;
      continue;
    }
    const next = pool.shift();
    c.steward = next ? next.p.id : -1;
    if (next) next.p.county = c.id;
  }
  for (const c of w.counties) if (c.owner !== f.id && c.steward >= 0 && w.people[c.steward].faction === f.id) c.steward = -1;
}

/** Note when someone begins to act for a leader long away, and when the leader is back. */
function standIn(w: World, T: Tuning, f: Faction): void {
  if (f.leader < 0) return;
  const head = actingHead(w, T, f);
  const now = head && head.id === f.leader ? undefined : head ? head.id : -1;
  if (now === f.standIn) return;
  if (now === undefined) record(w, 'head.back', { people: [f.leader], factions: [f.id], notability: 1 });
  else if (now >= 0) record(w, 'head.heir', { people: [now, f.leader], factions: [f.id], notability: 1 });
  else record(w, 'head.elders', { people: [f.leader], factions: [f.id], notability: 1 });
  if (now === undefined) delete f.standIn;
  else f.standIn = now;
}

/** Factions that fight the same enemy warm to each other: the beginning of a coalition. Once a year, for all. */
export function commonEnemies(w: World, T: Tuning): void {
  for (const h of w.factions) {
    if (h.ended >= 0) continue;
    const foes = Object.entries(h.relations)
      .filter(([k, r]) => r.war && w.factions[Number(k)].ended < 0)
      .map(([k]) => Number(k))
      .sort((a, b) => a - b);
    for (let i = 0; i < foes.length; i++)
      for (let j = i + 1; j < foes.length; j++)
        for (const [x, y] of [
          [foes[i], foes[j]],
          [foes[j], foes[i]],
        ]) {
          const r = relation(w, x, y);
          if (!r.war) r.value = clamp(r.value + t(T, 'relation.commonEnemy'), -100, 100);
        }
  }
}

/** Devoted: so loyal to the leader that they will not betray them, and tell them of anyone who would. */
export const devoted = (w: World, q: Person, f: Faction, T: Tuning = DEFAULT_SIM_TUNING): boolean =>
  f.leader >= 0 && q.id !== f.leader && loyaltyTo(w, q, w.people[f.leader], T) >= t(T, 'devotion.threshold');

const strength = (w: World, T: Tuning, list: Person[]) => list.reduce((s, p) => s + personPower(w, T, p), 0);

/**
 * Plots (owner's answer, docs/05 §5.6). Discontent does not break out at once: an
 * ambitious, restless member starts a plot and wins others over in secret, by what
 * each of them thinks of the plotter and of the leader. The devoted refuse and tell;
 * the loyal may tell. The devoted who see the plotters meet may tell the leader of it
 * (owner: only what spies and devoted members report); the leader may see through it,
 * as far as they are cunning and as much as they have heard.
 */
function plots(w: World, T: Tuning, f: Faction, people: Person[]): void {
  const leader = w.people[f.leader];
  const here = (id: number) => alive(w.people[id]) && w.people[id].faction === f.id;
  f.plots = (f.plots ?? []).filter((pl) => pl.against === f.leader && here(pl.by));
  const inPlot = new Set<number>();
  for (const pl of f.plots) {
    pl.members = pl.members.filter(here);
    for (const id of pl.members) inPlot.add(id);
  }
  // A new plot, at most one a year.
  for (const p of people) {
    if (p.id === f.leader || inPlot.has(p.id) || p.dissent < t(T, 'schism.dissent') || p.personality.ambition < t(T, 'schism.ambition') || p.rank < t(T, 'schism.minRank')) continue;
    if (rand(w.seed, 'PLOT', w.year, p.id) % 100 >= t(T, 'schism.chance') || devoted(w, p, f, T)) continue;
    // One who could lead in the leader's place means to take it; one who could not means to leave with followers.
    const couldLead = f.kind !== 'family' || legitimacy(w, p, f) === 2;
    f.plots.push({ by: p.id, against: f.leader, since: w.year, members: [p.id], aim: couldLead && p.personality.ruthlessness >= t(T, 'plot.coupRuthlessness') ? 'coup' : 'breakaway' });
    inPlot.add(p.id);
    undergo(p, 'plotted');
    break;
  }
  for (const pl of [...f.plots]) {
    const by = w.people[pl.by];
    // Win others over, one quiet word at a time: by what each feels for the plotter against
    // their loyalty to the leader. The plotter sounds out only those they judge to favour them,
    // and judges as well as they are cunning: the less guile, the wider the error.
    const lean = (q: Person) => feel(w, q, by, 'confide', T) - loyaltyTo(w, q, leader, T);
    const err = 100 - by.personality.guile;
    const judged = (q: Person, l: number) => l + (rand(w.seed, 'PLOT/judge', pl.by, q.id, w.year) % (2 * err + 1)) - err;
    const asked = people
      .filter((q) => q.id !== f.leader && !inPlot.has(q.id) && q.rank >= 1 && age(w, q) >= t(T, 'life.adultAge'))
      .map((q) => {
        const l = lean(q);
        return { q, l, guess: judged(q, l) };
      })
      .filter((x) => x.guess > 0)
      .sort((a, b) => b.guess - a.guess || a.q.id - b.q.id)
      .slice(0, t(T, 'plot.approaches'));
    let teller: Person | null = null;
    for (const { q, l } of asked) {
      const faithful = devoted(w, q, f, T);
      if (l > 0 && !faithful) {
        pl.members.push(q.id);
        inPlot.add(q.id);
        undergo(q, 'plotted');
        const witness = seenBy(w, T, f, pl, q, people, inPlot);
        if (witness) {
          pl.heard = (pl.heard ?? 0) + 1;
          hear(w, T, f, { kind: 'whisper', people: [pl.by, q.id, witness.id], faction: f.id });
          record(w, 'plot.whisper', { people: [pl.by, q.id, witness.id, f.leader], factions: [f.id], notability: 0 });
        }
      } else if (tellsOfPlot(w, T, f, q, [by]) || rand(w.seed, 'PLOT/tell', w.year, pl.by, q.id) % 100 < div(q.personality.loyalty * t(T, 'plot.tellPercent'), 100)) {
        teller = q;
        break;
      }
    }
    // The leader's own eye: the more who know, the likelier a cunning leader notices; each
    // whisper heard makes it likelier, as far as the leader is cunning enough to read it.
    const eye = div(leader.personality.guile * pl.members.length * t(T, 'plot.noticePer'), 100) + div((pl.heard ?? 0) * t(T, 'plot.heardNotice') * (50 + div(leader.personality.guile, 2)), 100);
    if (!teller && rand(w.seed, 'PLOT/notice', w.year, pl.by) % 100 < eye) teller = leader;
    if (teller) {
      if (teller === leader && pl.heard) w.stats['plot.foundOnWhispers'] = (w.stats['plot.foundOnWhispers'] ?? 0) + 1;
      exposePlot(w, T, f, pl, teller);
      continue;
    }
    const waited = w.year - pl.since >= t(T, 'plot.patience');
    if (pl.aim === 'coup') {
      // Only the leader and the devoted stand in the way of a blade; the rest wait to see who wins.
      const guard = strength(w, T, [leader, ...people.filter((q) => !inPlot.has(q.id) && q.rank >= 1 && devoted(w, q, f, T))]);
      const mine = strength(w, T, pl.members.map((id) => w.people[id]));
      if (pl.members.length >= t(T, 'plot.minMembers') && (mine * 100 >= guard * t(T, 'plot.coupRatio') || waited)) {
        if (!pl.heard) w.stats['plot.struckUnheard'] = (w.stats['plot.struckUnheard'] ?? 0) + 1;
        coup(w, T, f, pl, people, inPlot);
        return;
      }
      continue;
    }
    // A breakaway needs less secrecy: once a few are won over, they go.
    if (pl.members.length >= t(T, 'plot.minMembers') && w.year - pl.since >= t(T, 'plot.breakawayDelay')) {
      if (!pl.heard) w.stats['plot.struckUnheard'] = (w.stats['plot.struckUnheard'] ?? 0) + 1;
      f.plots = f.plots.filter((x) => x !== pl);
      // When the banner is raised, those who favour the rebel go too, with the rebel's household.
      const followers = people.filter((q) => q.id !== by.id && q.id !== f.leader && (pl.members.includes(q.id) || (lean(q) > 0 && !devoted(w, q, f, T)) || q.spouse === by.id || q.father === by.id || q.mother === by.id));
      breakAway(w, T, f, by, followers);
      return; // one break a year is plenty
    }
  }
}

/**
 * Did someone see the plotter win `q` over, and tell the leader? One of the faction's
 * grown people where the two met may see it, less often if the plotter is cunning.
 * They tell the leader in private only if they think well enough of the leader (owner:
 * an opinion of 80 is enough); otherwise they keep it to themself.
 */
export function seenBy(w: World, T: Tuning, f: Faction, pl: Plot, q: Person, people: Person[], inPlot: Set<number>): Person | null {
  const by = w.people[pl.by];
  const leader = w.people[f.leader];
  const there = people.filter((s) => s.id !== f.leader && s.id !== q.id && !inPlot.has(s.id) && age(w, s) >= t(T, 'life.adultAge') && (s.county === by.county || s.county === q.county));
  if (!there.length) return null;
  if (rand(w.seed, 'PLOT/seen', w.year, pl.by, q.id) % 100 >= div(t(T, 'plot.seenPercent') * (100 - div(by.personality.guile, 2)), 100)) return null;
  const s = there[rand(w.seed, 'PLOT/witness', w.year, pl.by, q.id) % there.length];
  if (loyaltyTo(w, s, leader, T) <= feel(w, s, by, 'confide', T)) return null;
  return tellsOfPlot(w, T, f, s, [by, q]) ? s : null;
}

/**
 * One who learns of a plot and thinks well enough of the leader tells them, in private.
 * One who thinks the world of the leader is livid: the plotters they know of become
 * their personal enemies (owner, docs/05 §5.6).
 */
export function tellsOfPlot(w: World, T: Tuning, f: Faction, s: Person, plotters: Person[]): boolean {
  const regard = loyaltyTo(w, s, w.people[f.leader], T);
  if (regard < t(T, 'plot.tellOpinion')) return false;
  w.stats['plot.toldInPrivate'] = (w.stats['plot.toldInPrivate'] ?? 0) + 1;
  if (regard >= t(T, 'plot.enmityOpinion'))
    for (const x of plotters) if (grievance(s, x.id) < t(T, 'plot.enmity')) {
        remember(T, s, { year: w.year, kind: 'conspired', person: x.id, faction: f.id, weight: -t(T, 'plot.enmity') });
        w.stats['plot.enemiesMade'] = (w.stats['plot.enemiesMade'] ?? 0) + 1;
      }
  return true;
}

/** A plot comes to light. The leader has the plotter put to death or cast out, as ruthless as they are. */
function exposePlot(w: World, T: Tuning, f: Faction, pl: Plot, teller: Person): void {
  const leader = w.people[f.leader];
  const by = w.people[pl.by];
  const harsh = leader.personality.ruthlessness >= t(T, 'plot.executeRuthlessness');
  f.plots = (f.plots ?? []).filter((x) => x !== pl);
  record(w, teller.id === leader.id ? 'plot.found' : 'plot.told', { people: [by.id, leader.id, teller.id], factions: [f.id], x: harsh ? 'put to death' : 'cast out', y: pl.members.length > 1 ? ` and ${pl.members.length - 1} others` : '', notability: 2 });
  if (teller.id !== leader.id) remember(T, leader, { year: w.year, kind: 'helped', person: teller.id, faction: f.id, weight: t(T, 'memory.toldOfPlot') });
  remember(T, leader, { year: w.year, kind: 'betrayed', person: by.id, faction: f.id, weight: -t(T, 'memory.plotter') });
  if (harsh) die(w, T, by, 'executed', { killer: leader.id, county: by.county });
  else {
    by.faction = -1;
    remember(T, by, { year: w.year, kind: 'humiliated', person: leader.id, faction: f.id, weight: -t(T, 'memory.castOut') });
  }
}

/** The plotters strike at the leader. The leader and the devoted fight back; strength decides, with luck. */
function coup(w: World, T: Tuning, f: Faction, pl: Plot, people: Person[], inPlot: Set<number>): void {
  const leader = w.people[f.leader];
  const by = w.people[pl.by];
  const rebels = pl.members.map((id) => w.people[id]);
  const guard = [leader, ...people.filter((q) => !inPlot.has(q.id) && q.rank >= 1 && devoted(w, q, f, T))];
  const a = Math.max(1, strength(w, T, rebels));
  const d = Math.max(1, strength(w, T, guard));
  const won = rand(w.seed, 'PLOT/coup', w.year, pl.by) % 1000 < div(a * 1000, a + d);
  f.plots = [];
  if (won) {
    record(w, 'coup', { people: [by.id, leader.id], factions: [f.id], x: rebels.length > 1 ? ` with ${rebels.length - 1} others` : '', notability: 3 });
    die(w, T, leader, 'coup', { killer: by.id, county: leader.county });
    setLeader(w, f, by, people);
  } else {
    record(w, 'coup.failed', { people: [by.id, leader.id], factions: [f.id], x: rebels.length > 1 ? ` with ${rebels.length - 1} others` : '', notability: 3 });
    die(w, T, by, 'coup', { killer: leader.id, county: by.county });
    for (const q of rebels) if (alive(q)) remember(T, leader, { year: w.year, kind: 'betrayed', person: q.id, faction: f.id, weight: -t(T, 'memory.coupRebel') });
  }
}

/** The rebel leaves with their followers, the counties they hold, a share of the wealth and a copy of the records. */
function breakAway(w: World, T: Tuning, f: Faction, p: Person, followers: Person[]): void {
  const leader = w.people[f.leader];
  {
    // The rebels take the counties they hold as stewards; the rebel's own becomes the new seat.
    const rebels = new Set([p.id, ...followers.map((q) => q.id)]);
    const taken = w.counties.filter((c) => c.owner === f.id && c.id !== f.seat && hasSteward(w, c) && rebels.has(c.steward)).map((c) => c.id);
    let county = taken.find((c) => w.counties[c].steward === p.id) ?? taken[0] ?? -1;
    if (county < 0) county = [p.county, ...w.adjacency[p.county]].find((c) => w.counties[c].owner < 0) ?? -1;
    let g: Faction;
    if (f.kind === 'family') g = foundFamily(w, T, p, county, f.id, 'schism', followers);
    else {
      g = foundFamily(w, T, p, county, f.id, 'schism', followers);
      g.kind = f.kind;
      g.succession = f.succession;
      g.name = f.kind === 'order' ? orderName(w.seed, 'schism', g.id) : `${p.surname}'s Company`;
    }
    for (const c of taken) {
      w.counties[c].owner = g.id;
      if (c !== g.seat) w.people[w.counties[c].steward].county = c;
    }
    if (g.seat >= 0) w.counties[g.seat].steward = -1;
    for (const q of [p, ...followers]) raiseBeliefs(w, T, q, []);
    // The breakaway starts with the parent's records, copied or stolen.
    g.archive = JSON.parse(JSON.stringify(f.archive));
    const share = div(f.wealth * t(T, 'schism.wealthPercent'), 100);
    if (share > 0) transferWealth(w, { kind: 'faction', id: f.id }, { kind: 'faction', id: g.id }, share, 'schism_share');
    for (const [x, y] of [
      [f.id, g.id],
      [g.id, f.id],
    ]) relation(w, x, y).value = t(T, 'schism.relation');
    for (const q of [p, ...followers]) remember(T, q, { year: w.year, kind: 'betrayed', person: f.leader, faction: f.id, weight: -t(T, 'memory.leftBehind') });
    remember(T, leader, { year: w.year, kind: 'betrayed', person: p.id, faction: g.id, weight: -t(T, 'memory.brokeAway') });
    record(w, 'schism', { people: [p.id], factions: [g.id, f.id], county, x: taken.length > 1 ? `${followers.length} followers and ${taken.length} counties` : `${followers.length} followers`, notability: 3 });
  }
}

/**
 * Unpaid, people drift away (docs/05 §6.2). A order or company that could not pay its people last
 * year loses those who serve for a share: each grown trained member not devoted to the leader leaves
 * as far as greed outruns loyalty, with spouse and young children, to wander and join
 * whoever can pay. A family's people stay: it is their house, and its hunger is weighed elsewhere.
 */
/**
 * Hard times in a family (owner's answer, docs/05 §2.2). When the house cannot provide, its people
 * find it easier to go: as far as hunger pushes them and ambition outweighs loyalty, less if they
 * are of the blood, never if devoted to the head. An unwed trained member seeks an order that will enrol
 * them; others unwed mean to marry into another household; a married couple, if both are pushed
 * hard enough, simply leave with their young children. The head, the heir and the head's spouse stay.
 */
function hardTimes(w: World, T: Tuning, f: Faction, people: Person[]): boolean {
  const push = div(-(f.provision ?? 0) * t(T, 'leave.hardship'), 100);
  const leanOf = (p: Person) => push + div((p.personality.ambition - p.personality.loyalty) * t(T, 'leave.temperPercent'), 100) - (isBlood(w, p, f) ? t(T, 'leave.bloodTie') : 0);
  const going = new Set<number>();
  let enrolled = 0;
  for (const p of people) {
    if (p.id === f.leader || p.id === f.heir || p.spouse === f.leader || age(w, p) < t(T, 'life.adultAge') || going.has(p.id) || p.marryOut) continue;
    const lean = leanOf(p);
    if (lean <= 0 || rand(w.seed, 'LEAVE', w.year, p.id) % 100 >= div(lean * t(T, 'leave.percent'), 100) || devoted(w, p, f, T)) continue;
    const single = p.spouse < 0 || !alive(w.people[p.spouse]);
    if (single && isTrained(p)) {
      const order = takenInBy(w, T, p);
      if (order) {
        enrol(w, T, p, order, 'enrolled');
        enrolled++;
        continue;
      }
    }
    if (single) {
      p.marryOut = true;
      w.stats['leave.marryOut'] = (w.stats['leave.marryOut'] ?? 0) + 1;
      continue;
    }
    // To leave with a household for nothing better takes a hard push, on both of the couple.
    const spouse = w.people[p.spouse];
    if (lean < t(T, 'leave.alone') || spouse.faction !== f.id || spouse.id === f.heir || leanOf(spouse) < t(T, 'leave.alone')) continue;
    going.add(p.id);
    for (const q of people) {
      if (q.id === f.leader || q.id === f.heir) continue;
      if (q.id === p.spouse || ((q.father === p.id || q.mother === p.id) && age(w, q) < t(T, 'life.adultAge'))) going.add(q.id);
    }
  }
  for (const id of going) {
    w.people[id].faction = -1;
    if (f.heir === id) f.heir = -1;
  }
  if (going.size >= 2) record(w, 'left.hard', { factions: [f.id], x: going.size, notability: 1 });
  w.stats['leave.gone'] = (w.stats['leave.gone'] ?? 0) + going.size;
  return enrolled + going.size > 0;
}

function desert(w: World, T: Tuning, f: Faction, people: Person[]): boolean {
  const going = new Set<number>();
  for (const p of people) {
    if (p.id === f.leader || !isTrained(p) || age(w, p) < t(T, 'life.adultAge') || going.has(p.id) || devoted(w, p, f, T)) continue;
    const lean = p.personality.greed - p.personality.loyalty + t(T, 'desert.base');
    if (lean <= 0 || rand(w.seed, 'DESERT', w.year, p.id) % 100 >= div(lean * t(T, 'desert.percent'), 100)) continue;
    going.add(p.id);
    for (const q of people) {
      if (q.id === f.leader) continue;
      if (q.id === p.spouse || ((q.father === p.id || q.mother === p.id) && age(w, q) < t(T, 'life.adultAge'))) going.add(q.id);
    }
  }
  if (!going.size) return false;
  let grown = 0;
  for (const id of going) {
    const q = w.people[id];
    q.faction = -1;
    if (isTrained(q)) grown++;
    if (f.heir === id) f.heir = -1;
  }
  if (grown >= 2) record(w, 'deserted', { factions: [f.id], x: grown, notability: grown >= 5 ? 2 : 1 });
  return true;
}

/**
 * A faction's year, settled on its own tick before it decides (docs/02 §4): its house
 * (succession, archivist, stewards, who moves out or deserts), dissent, heirs and
 * challenges, plots, renown. With `tick`, only the factions whose tick it is; without, all
 * of them, after the shared-foe pass that `commonEnemies` does once a year.
 */
export function factionYear(w: World, T: Tuning, tick?: number): void {
  const K = knob(T);
  if (tick === undefined) commonEnemies(w, T);
  for (const f of w.factions) {
    if (f.ended >= 0 || (tick !== undefined && decisionTick(f) !== tick)) continue;
    let people = living(w, f.id);
    if (!people.length) {
      endFaction(w, f, 'its last member died');
      continue;
    }
    if (!people.some((p) => p.rank >= 1 || p.gift > 0)) {
      endFaction(w, f, 'no one was left who could train');
      continue;
    }
    if (f.leader < 0 || !alive(w.people[f.leader]) || w.people[f.leader].faction !== f.id) succession(w, T, f, people);
    if (f.ended >= 0) continue;
    f.tenure ??= { leader: f.leader, since: w.year, aggressive: 0, decisions: 0, before: null };
    f.tenure.legitimacy ??= legitimacy(w, w.people[f.leader], f);
    if (f.kind === 'family' && f.tenure.legitimacy < 2) {
      // A head not of the blood, or raised elsewhere, may hand the family to a better heir now grown,
      // if their loyalty outweighs their ambition. Otherwise they keep it, and the blood remember.
      const head = w.people[f.leader];
      const heir = chooseSuccessor(w, T, f, people.filter((p) => p.id !== head.id));
      if (heir && legitimacy(w, heir, f) > f.tenure.legitimacy) {
        if (head.personality.loyalty >= head.personality.ambition) {
          setLeader(w, f, heir, people);
          record(w, 'succession.yield', { people: [heir.id, head.id], factions: [f.id], notability: 2 });
        } else if ((f.tenure.regentFor ?? -1) >= 0) {
          // A regent who will not hand over is a regent no longer: the full taboo falls on them.
          record(w, 'regent.refused', { people: [head.id, heir.id], factions: [f.id], notability: 3 });
          f.tenure.regentFor = -1;
        }
      }
    }
    const keeper = f.archivist;
    appointArchivist(w, T, f, people);
    if (f.archivist >= 0 && f.archivist !== keeper) record(w, 'archivist', { people: [f.archivist], factions: [f.id], notability: 1 });
    if (f.kind === 'family') {
      movesOut(w, T, f, people);
      if ((f.provision ?? 0) < 0 && hardTimes(w, T, f, people)) people = living(w, f.id);
    }
    else if (f.shortage && desert(w, T, f, people)) people = living(w, f.id);
    // The strong who are not heard grow restless, as far as their ambition outruns their loyalty.
    // A steward far from the seat feels it doubly: they rule in all but name.
    standIn(w, T, f);
    appointStewards(w, T, f, people);
    const heard = new Set(council(w, T, f, people).map((s) => s.p.id));
    const farAway = new Set(w.counties.filter((c) => c.owner === f.id && hasSteward(w, c) && distanceToSeat(w, c.id) > K['reach.freeDays']).map((c) => c.steward));
    const head = w.people[f.leader];
    for (const p of people) {
      if (!heard.has(p.id) && p.rank >= K['schism.minRank']) p.dissent += div(Math.max(0, p.personality.ambition - p.personality.loyalty) * K['dissent.unheard'] * (farAway.has(p.id) ? 2 : 1), 100);
      // Contempt: thinking poorly of the leader (defeats, the dead, old wrongs) breeds restlessness.
      // Dissent itself is left out of that judgement, so it cannot feed on itself.
      if (p.id !== head.id) {
        const regard = weigh(regardOf(w, p, head, T, { dissent: false }), 'opinion', T);
        if (regard < 0) p.dissent += div(-regard * K['dissent.contempt'], 100);
      }
      p.dissent = Math.max(0, p.dissent - K['dissent.decay']);
    }
    nameHeir(w, T, f, people);
    challenge(w, T, f, people);
    people = living(w, f.id);
    for (const r of Object.values(f.relations)) {
      if (r.value > K['relation.feudFloor'] && !r.war) r.value += r.value > 0 ? -Math.min(r.value, K['relation.decay']) : Math.min(-r.value, K['relation.decay']);
    }
    plots(w, T, f, people);
    if (f.ended >= 0 || !alive(w.people[f.leader])) continue;
    fadeRenown(T, f);
    // When most of the young hold the leader in awe, the chronicle notes it, once a leader.
    const young = living(w, f.id).filter((p) => p.rank >= 1 && age(w, p) < K['admire.aweYoungAge']);
    const rapt = young.filter((p) => devoted(w, p, f, T)).length;
    if (!f.tenure.revered && rapt >= K['admire.aweMin'] && rapt * 100 >= young.length * K['admire.aweShare']) {
      f.tenure.revered = true;
      record(w, 'awe', { people: [f.leader], factions: [f.id], notability: 2 });
    }
    // Did a new leader change the faction's course?
    const ten = f.tenure;
    if (ten.before !== null && w.year - ten.since >= 10 && ten.decisions >= 5) {
      const now = div(ten.aggressive * 100, ten.decisions);
      if (ten.before >= 40 && now <= 10) record(w, 'policy', { people: [f.leader], factions: [f.id], x: 'peace', y: 'war', notability: 3 });
      else if (ten.before <= 10 && now >= 40) record(w, 'policy', { people: [f.leader], factions: [f.id], x: 'war', y: 'peace', notability: 3 });
      ten.before = null;
    }
  }
}
