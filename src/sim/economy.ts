// The yearly harvest, wealth from the ground, the common people and upkeep.
// Scarcity is a condition, not a script: a faction short of wealth trains
// slower, and its people feel it.
//
// Fix 3 accounting: every unit of wealth comes from a real physical source (what is dug from the
// land, grain trade, the untaxed harvest surplus), moves zero-sum between identifiable owners
// (work and escort pay come from the county's own surplus, never thin air), and leaves only
// through real sinks (upkeep, consumption).

import { acclaim } from './standing.ts';
import type { Person, World } from './types.ts';
import { div, clamp, rand } from './util.ts';
import { t, knobs, perRank, type Tuning } from './tuning.ts';
import { isTrained } from './rules.ts';

const UPKEEP = perRank('upkeep');
const WORK_PAY = perRank('work.pay');
import { alive } from './people.ts';
import { record } from './chronicle.ts';
import { distanceToSeat } from './reach.ts';
import { absent } from './seclusion.ts';
import {
  balanceOf,
  burnWealth,
  ensureAccounting,
  mintWealth,
  transferWealth,
} from './actions/index.ts';

// The numbers read most here, once per tuning (engine-notes R3).
const knob = knobs([
  'economy.carrying',
  'economy.raidLoss',
  'economy.populaceGrowth',
  'economy.localSurplusPercent',
  'economy.localReserveYears',
  'unrest.calm',
  'reach.freeDays',
  'unrest.raid',
  'unrest.perTenDays',
  'unrest.revoltAt',
  'unrest.revoltChance',
  'unrest.afterRevolt',
  'renown.revolt',
  'reach.minTax',
  'reach.taxLossPerDay',
  'economy.taxPercent',
  'unrest.taxLoss',
  'economy.mineralWealth',
  'economy.grainPerWealth',
  'life.adultAge',
  'upkeep.commonKin',
  'work.maxRank',
  'work.below',
  'work.populacePerJob',
  'company.populacePerJob',
  'company.escortPay',
  'upkeep.county',
  'upkeep.unrest',
  'upkeep.warsCap',
  'upkeep.warPercent',
  'provision.fall',
  'provision.reserveYears',
  'provision.rise',
  'provision.drift',
]);

/** Holding land takes a person: a steward calms a county, a county no one holds grows restless. */
function stewardEffect(w: World, T: Tuning, c: World['counties'][number]): number {
  if (c.id === w.factions[c.owner].seat) return 0;
  return hasSteward(w, c) ? -t(T, 'unrest.stewardCalm') : t(T, 'unrest.noSteward');
}

export const hasSteward = (w: World, c: World['counties'][number]) => c.steward >= 0 && alive(w.people[c.steward]) && w.people[c.steward].faction === c.owner;

/**
 * What each is paid from a purse that may not cover what all have earned: in full if it does,
 * else the same part of each one's due, rounded down, so the order they are paid in matters not.
 */
export function shareOut(earned: readonly number[], purse: number): number[] {
  const owed = earned.reduce((a, b) => a + b, 0);
  if (owed <= purse) return earned.slice();
  const left = Math.max(0, purse);
  return earned.map((e) => div(e * left, owed));
}

export function economy(w: World, T: Tuning): void {
  ensureAccounting(w);
  const K = knob(T);
  const heldBy = (w: World, c: World['counties'][number]) => stewardEffect(w, T, c);
  const perWealth = Math.max(1, K['economy.grainPerWealth']);

  // Income: taxes, what is dug from the land, and each county's untaxed surplus (which funds local work and escorts).
  for (const c of w.counties) {
    const g = w.geo.counties[c.id];
    const cap = g.area * g.fertility * K['economy.carrying'];
    const raided = c.lastRaided === w.year;
    if (raided) c.populace = c.populace - div(c.populace * K['economy.raidLoss'], 1000);
    else c.populace = Math.min(cap, c.populace + div(c.populace * K['economy.populaceGrowth'], 1000));

    const harvest = div(c.populace * g.fertility, 1000);
    let taxedGrain = 0;

    if (c.owner < 0) {
      c.unrest = clamp(c.unrest - K['unrest.calm'], 0, 100);
    } else {
      // Rule thins with distance from the seat: far counties pay less and grow restless.
      const far = Math.max(0, distanceToSeat(w, c.id) - K['reach.freeDays']);
      c.unrest = clamp(c.unrest + (raided ? K['unrest.raid'] : 0) - K['unrest.calm'] + div(far * K['unrest.perTenDays'], 10) + heldBy(w, c), 0, 100);
      const f = w.factions[c.owner];
      if (c.unrest >= K['unrest.revoltAt'] && c.id !== f.seat && rand(w.seed, 'REVOLT', w.year, c.id) % 100 < K['unrest.revoltChance']) {
        c.owner = -1;
        c.unrest = div(c.unrest * K['unrest.afterRevolt'], 100);
        record(w, 'revolt', { factions: [f.id], county: c.id, notability: 2 });
        acclaim(T, f, -K['renown.revolt']);
      } else {
        const reach = Math.max(K['reach.minTax'], 100 - far * K['reach.taxLossPerDay']);
        taxedGrain = div(div(harvest * K['economy.taxPercent'], 100) * reach * (10000 - c.unrest * K['unrest.taxLoss']), 1000000);
        f.grain += taxedGrain;
        // Ore and stone: `economy.mineralWealth` a year for a county of 100 minerals, less with distance.
        const dug = div(g.minerals * K['economy.mineralWealth'] * reach, 10000);
        if (dug > 0) mintWealth(w, { kind: 'faction', id: f.id }, dug, 'minerals');
      }
    }

    // The untaxed harvest becomes tradeable wealth in the county's own economy.
    // A county with no people generates nothing and keeps no reserve.
    const untaxedGrain = Math.max(0, harvest - taxedGrain);
    const localSurplus = div(div(untaxedGrain * K['economy.localSurplusPercent'], 100), perWealth);
    if (localSurplus > 0) {
      mintWealth(w, { kind: 'county', id: c.id }, localSurplus, 'local_produce');
    }
    const maxReserve = c.populace > 0 ? localSurplus * K['economy.localReserveYears'] : 0;
    const heldLocal = balanceOf(w, { kind: 'county', id: c.id });
    if (heldLocal > maxReserve) {
      burnWealth(w, { kind: 'county', id: c.id }, heldLocal - maxReserve, 'local_consumption');
    }
  }

  // Grain is traded for wealth.
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const traded = div(f.grain, perWealth);
    if (traded > 0) mintWealth(w, { kind: 'faction', id: f.id }, traded, 'grain_trade');
    f.grain %= perWealth;
  }

  // Upkeep: every trained member draws wealth; when there is not enough, everyone trains slower.
  const upkeep = new Map<number, number>();
  const band = new Map<number, number>();
  for (const p of w.living) {
    if (!alive(p) || p.faction < 0) continue;
    if (isTrained(p)) upkeep.set(p.faction, (upkeep.get(p.faction) ?? 0) + UPKEEP(T)(p.rank));
    // A household's grown untrained kin are fed and kept from its stores: mercy has a price.
    else if (p.rank === 0 && w.year - p.born >= K['life.adultAge'] && w.factions[p.faction].kind === 'family') upkeep.set(p.faction, (upkeep.get(p.faction) ?? 0) + K['upkeep.commonKin']);
    band.set(p.faction, (band.get(p.faction) ?? 0) + 1);
  }

  // Making a living (docs/05 §4, Fix 3): while a household is not prosperous, its people up to
  // `work.maxRank` work for wealth where they live. Pay comes directly from the county's own
  // surplus: a county with no people or no surplus pays nothing.
  const holding = new Set(w.counties.filter((c) => c.steward >= 0).map((c) => c.steward));
  const workers = new Map<number, Person[]>();
  for (const p of w.living) {
    p.working = false;
    if (!alive(p) || p.faction < 0 || w.year - p.born < K['life.adultAge'] || p.rank > K['work.maxRank'] || absent(w, p)) continue;
    const f = w.factions[p.faction];
    if (f.kind === 'company' || f.leader === p.id || holding.has(p.id) || (f.provision ?? 0) >= K['work.below']) continue;
    (workers.get(p.county) ?? workers.set(p.county, []).get(p.county)!).push(p);
  }
  for (const county of [...workers.keys()].sort((a, b) => a - b)) {
    const ps = workers.get(county)!;
    const c = w.counties[county];
    if (c.populace <= 0) continue;
    const jobs = div(c.populace, K['work.populacePerJob']);
    if (jobs <= 0) continue;
    const share = Math.min(100, div(jobs * 100, ps.length));
    // When the county cannot pay everyone in full, each is paid the same part of what they earned,
    // so no one is paid first for being early in the list.
    const pay = shareOut(ps.map((p) => div(WORK_PAY(T)(p.rank) * share, 100)), balanceOf(w, { kind: 'county', id: county }));
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const requested = pay[i];
      if (requested <= 0) continue;
      const paid = transferWealth(w, { kind: 'county', id: county }, { kind: 'faction', id: p.faction }, requested, 'work_pay');
      if (paid > 0) p.working = p.rank >= 1;
    }
  }

  // Escort work (Fix 3): paid directly out of the economy of the counties where the company operates.
  // Counties with no people or no remaining surplus pay nothing.
  const works = new Map<number, Set<number>>();
  for (const c of w.counties) if (c.owner >= 0 && w.factions[c.owner].kind === 'company') (works.get(c.owner) ?? works.set(c.owner, new Set()).get(c.owner)!).add(c.id);
  for (const p of w.living) if (alive(p) && p.faction >= 0 && w.factions[p.faction].kind === 'company' && !absent(w, p)) (works.get(p.faction) ?? works.set(p.faction, new Set()).get(p.faction)!).add(p.county);
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    if (f.kind === 'company') {
      let remainingSwords = band.get(f.id) ?? 0;
      const counties = [...(works.get(f.id) ?? [])].sort((a, b) => a - b);
      for (const cid of counties) {
        if (remainingSwords <= 0) break;
        const c = w.counties[cid];
        if (c.populace <= 0) continue;
        const jobs = Math.min(remainingSwords, div(c.populace, K['company.populacePerJob']));
        if (jobs <= 0) continue;
        const fee = jobs * K['company.escortPay'];
        const paid = transferWealth(w, { kind: 'county', id: cid }, { kind: 'faction', id: f.id }, fee, 'escort_pay');
        if (paid > 0) remainingSwords -= jobs;
      }
    }
    const wars = Object.values(f.relations).filter((r) => r.war).length;
    // Every county beyond the seat must be kept, and a restless one costs more to keep.
    let land = 0;
    for (const c of w.counties) if (c.owner === f.id && c.id !== f.seat) land += K['upkeep.county'] + div(c.unrest * K['upkeep.unrest'], 100);
    const need = div((upkeep.get(f.id) ?? 0) * (100 + Math.min(wars, K['upkeep.warsCap']) * K['upkeep.warPercent']), 100) + land;
    f.shortage = f.wealth < need;
    burnWealth(w, { kind: 'faction', id: f.id }, need, 'upkeep');
    // How well the house provides, as its people feel it over the years (docs/05 §2.2).
    const prov = f.provision ?? 0;
    if (f.shortage) f.provision = Math.max(-100, prov - K['provision.fall']);
    else if (f.wealth >= need * K['provision.reserveYears']) f.provision = Math.min(100, prov + K['provision.rise']);
    else f.provision = prov > 0 ? Math.max(0, prov - K['provision.drift']) : Math.min(0, prov + K['provision.drift']);
  }
}
