// Conserved resource accounting (docs/13-fixes-brief.md §3).
//
// Every unit of wealth has an identifiable owner (faction, a county's own economy, or person)
// or sits in an active reservation escrow. Wealth is created only by real physical sources
// (what is dug from the land, grain trade, local produce) and destroyed only by real sinks (upkeep, trial fees,
// recruiting, local consumption, ended landless factions). Transfers between owners are
// strictly zero-sum.

import type { World } from '../types.ts';
import type { OwnerRef, Reservation, WealthAccounting } from './types.ts';

function sumRecord(rec: Record<string, number>): number {
  let total = 0;
  for (const k in rec) total += rec[k];
  return total;
}

/** Sum all free (unreserved) wealth currently held by factions, counties and people. */
export function totalHeldWealth(w: World): number {
  let total = 0;
  for (let i = 0; i < w.factions.length; i++) total += w.factions[i].wealth;
  for (let i = 0; i < w.counties.length; i++) total += w.counties[i].localWealth ?? 0;
  const ps = w.ledger?.personWealth;
  if (ps) {
    for (const k in ps) total += ps[Number(k)];
  }
  return total;
}

/** Initialize or fetch the world's wealth accounting state. */
export function ensureAccounting(w: World): WealthAccounting {
  if (w.ledger) return w.ledger;
  const ledger: WealthAccounting = {
    initial: totalHeldWealth(w),
    minted: {},
    burned: {},
    transferred: {},
    reservedTotal: 0,
    nextReservationId: 1,
    reservations: [],
    personWealth: {},
  };
  w.ledger = ledger;
  return ledger;
}

/** Current free balance of an owner (integer >= 0). */
export function balanceOf(w: World, owner: OwnerRef): number {
  if (owner.kind === 'faction') return w.factions[owner.id]?.wealth ?? 0;
  if (owner.kind === 'county') return w.counties[owner.id]?.localWealth ?? 0;
  return w.ledger?.personWealth[owner.id] ?? 0;
}

function addBalance(w: World, owner: OwnerRef, delta: number): void {
  if (owner.kind === 'faction') {
    const f = w.factions[owner.id];
    if (!f) throw new Error(`accounting: unknown faction ${owner.id}`);
    f.wealth += delta;
    return;
  }
  if (owner.kind === 'county') {
    const c = w.counties[owner.id];
    if (!c) throw new Error(`accounting: unknown county ${owner.id}`);
    c.localWealth = (c.localWealth ?? 0) + delta;
    return;
  }
  const ledger = ensureAccounting(w);
  const next = (ledger.personWealth[owner.id] ?? 0) + delta;
  if (next === 0) delete ledger.personWealth[owner.id];
  else ledger.personWealth[owner.id] = next;
}

/** Mint wealth from a real physical source (minerals, grain trade, local produce). */
export function mintWealth(w: World, dest: OwnerRef, amount: number, reason: string): number {
  const n = Math.floor(amount);
  if (n <= 0) return 0;
  const ledger = ensureAccounting(w);
  addBalance(w, dest, n);
  ledger.minted[reason] = (ledger.minted[reason] ?? 0) + n;
  return n;
}

/** Burn wealth into a real physical sink (upkeep, trial fee, recruit, consumption). Returns actual burned. */
export function burnWealth(w: World, source: OwnerRef, amount: number, reason: string): number {
  const n = Math.floor(amount);
  if (n <= 0) return 0;
  const ledger = ensureAccounting(w);
  const avail = balanceOf(w, source);
  const actual = Math.min(n, Math.max(0, avail));
  if (actual <= 0) return 0;
  addBalance(w, source, -actual);
  ledger.burned[reason] = (ledger.burned[reason] ?? 0) + actual;
  return actual;
}

/** Zero-sum transfer between two identifiable owners. Never creates wealth out of thin air. */
export function transferWealth(w: World, from: OwnerRef, to: OwnerRef, amount: number, reason: string): number {
  const n = Math.floor(amount);
  if (n <= 0) return 0;
  const ledger = ensureAccounting(w);
  const avail = balanceOf(w, from);
  const actual = Math.min(n, Math.max(0, avail));
  if (actual <= 0) return 0;
  if (from.kind === to.kind && from.id === to.id) return actual;
  addBalance(w, from, -actual);
  addBalance(w, to, actual);
  ledger.transferred[reason] = (ledger.transferred[reason] ?? 0) + actual;
  return actual;
}

/**
 * Reserve wealth from `owner` into escrow for an in-flight action.
 * Returns the reservation record if the owner had enough free wealth, else null.
 */
export function reserveWealth(
  w: World,
  owner: OwnerRef,
  amount: number,
  actionId: number,
  reason: string,
): Reservation | null {
  const n = Math.floor(amount);
  if (n <= 0) return null;
  const ledger = ensureAccounting(w);
  if (balanceOf(w, owner) < n) return null;
  addBalance(w, owner, -n);
  ledger.reservedTotal += n;
  const res: Reservation = {
    id: ledger.nextReservationId++,
    owner: { kind: owner.kind, id: owner.id },
    resource: 'wealth',
    amount: n,
    actionId,
    reason,
  };
  ledger.reservations.push(res);
  return res;
}

/**
 * Commit a held reservation: either consume it into a real sink (`'burn'`) or deliver it
 * to a recipient `OwnerRef`. Returns the committed amount (0 if reservation not found).
 */
export function commitReservation(
  w: World,
  reservationId: number,
  dest: OwnerRef | 'burn',
  reason?: string,
): number {
  const ledger = ensureAccounting(w);
  const idx = ledger.reservations.findIndex((r) => r.id === reservationId);
  if (idx < 0) return 0;
  const [res] = ledger.reservations.splice(idx, 1);
  ledger.reservedTotal -= res.amount;
  const tag = reason ?? res.reason;
  if (dest === 'burn') {
    ledger.burned[tag] = (ledger.burned[tag] ?? 0) + res.amount;
  } else {
    addBalance(w, dest, res.amount);
    ledger.transferred[tag] = (ledger.transferred[tag] ?? 0) + res.amount;
  }
  return res.amount;
}

/** Release a held reservation straight back to its owner (e.g. declined or interrupted action). */
export function releaseReservation(w: World, reservationId: number): number {
  const ledger = ensureAccounting(w);
  const idx = ledger.reservations.findIndex((r) => r.id === reservationId);
  if (idx < 0) return 0;
  const [res] = ledger.reservations.splice(idx, 1);
  ledger.reservedTotal -= res.amount;
  addBalance(w, res.owner, res.amount);
  return res.amount;
}

export interface ConservationCheck {
  balanced: boolean;
  initial: number;
  minted: number;
  burned: number;
  expected: number;
  held: number;
  reserved: number;
  actual: number;
  delta: number;
}

/** Verify global wealth conservation: held + reserved === initial + minted - burned. */
export function checkWealthConservation(w: World): ConservationCheck {
  const ledger = ensureAccounting(w);
  const minted = sumRecord(ledger.minted);
  const burned = sumRecord(ledger.burned);
  const expected = ledger.initial + minted - burned;
  const held = totalHeldWealth(w);
  const reserved = ledger.reservedTotal;
  const actual = held + reserved;
  return {
    balanced: actual === expected,
    initial: ledger.initial,
    minted,
    burned,
    expected,
    held,
    reserved,
    actual,
    delta: actual - expected,
  };
}
