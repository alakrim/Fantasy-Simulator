// Universal action lifecycle (docs/13-fixes-brief.md §3 & §5).
//
// Lifecycle phases:
//   evaluate -> verify -> reserve -> execute (0..N tick) -> interrupt? -> resolve -> consequences
//
// Extensible via `registerActionKind(kind, handler)` so other modules (relationships gifts/
// favours/disciples, minds plans) can plug in new actions, check active commitments, and
// observe interruptions with reasons.

import type { World } from '../types.ts';
import type { Tuning } from '../tuning.ts';
import { alive } from '../people.ts';
import { commitReservation, releaseReservation, reserveWealth } from './accounting.ts';
import type { ActionRecord, ActionState, OwnerRef } from './types.ts';

const MAX_RECENT_ACTIONS = 64;

export interface ActionDraft {
  kind: string;
  actorKind: 'person' | 'faction';
  actorId: number;
  targetKind?: 'person' | 'faction' | 'county' | 'treasure';
  targetId?: number;
  durationTicks?: number;
  data?: Record<string, number | string | boolean>;
}

export interface ActionHandler {
  /** Optional prerequisite verification (availability, distance, living, means). Return null if ok, else reason string. */
  verify?(w: World, T: Tuning, record: ActionRecord): string | null;
  /** Optional resource reservation before evaluation/execution. Return false if means unavailable. */
  reserve?(w: World, T: Tuning, record: ActionRecord): boolean;
  /** Optional evaluation after prerequisites & tentative reservations (return false to decline and release reservations). */
  evaluate?(w: World, T: Tuning, record: ActionRecord): boolean;
  /** Optional interruption check run every tick while executing. Return reason string to interrupt, else null. */
  checkInterrupt?(w: World, T: Tuning, record: ActionRecord): string | null;
  /** Optional per-tick execution step for multi-tick actions. */
  tick?(w: World, T: Tuning, record: ActionRecord): void;
  /** Resolution when execution finishes (commits reservations, applies direct effect). Return outcome label. */
  resolve?(w: World, T: Tuning, record: ActionRecord): string | void;
  /** Consequences after resolution (chronicle, memories, reputation). */
  consequences?(w: World, T: Tuning, record: ActionRecord): void;
  /** Optional cleanup when interrupted or declined (after reservations are automatically released). */
  onInterrupt?(w: World, T: Tuning, record: ActionRecord, reason: string): void;
}

const REGISTRY = new Map<string, ActionHandler>();

/** Register a custom action kind (for fixes, relationships, minds/plans). */
export function registerActionKind(kind: string, handler: ActionHandler): void {
  REGISTRY.set(kind, handler);
}

/** Retrieve a registered handler by kind. */
export function getActionHandler(kind: string): ActionHandler | undefined {
  return REGISTRY.get(kind);
}

/** Initialize or fetch `w.actions`. */
export function ensureActions(w: World): ActionState {
  if (w.actions) return w.actions;
  const st: ActionState = { nextId: 1, active: [], recent: [] };
  w.actions = st;
  return st;
}

function archiveAction(st: ActionState, rec: ActionRecord, tick: number): void {
  rec.endedTick = tick;
  const idx = st.active.findIndex((a) => a.id === rec.id);
  if (idx >= 0) st.active.splice(idx, 1);
  st.recent.push(rec);
  if (st.recent.length > MAX_RECENT_ACTIONS) st.recent.splice(0, st.recent.length - MAX_RECENT_ACTIONS);
}

function releaseAllReservations(w: World, rec: ActionRecord): void {
  for (let i = 0; i < rec.reservationIds.length; i++) {
    releaseReservation(w, rec.reservationIds[i]);
  }
  rec.reservationIds.length = 0;
}

/** Active actions currently committing `actorKind:actorId`. */
export function activeActionsOf(w: World, actorKind: 'person' | 'faction', actorId: number, kind?: string): ActionRecord[] {
  const st = w.actions;
  if (!st) return [];
  return st.active.filter((a) => a.actorKind === actorKind && a.actorId === actorId && (!kind || a.kind === kind));
}

/** Whether `actor` is currently committed to any active action (optionally of a given kind). */
export function isCommitted(w: World, actorKind: 'person' | 'faction', actorId: number, kind?: string): boolean {
  const st = w.actions;
  if (!st) return false;
  for (let i = 0; i < st.active.length; i++) {
    const a = st.active[i];
    if (a.actorKind === actorKind && a.actorId === actorId && (!kind || a.kind === kind)) return true;
  }
  return false;
}

/** Default availability check: actor must still exist and be alive/active. */
function defaultActorAlive(w: World, rec: ActionRecord): string | null {
  if (rec.actorKind === 'person') {
    const p = w.people[rec.actorId];
    if (!p || !alive(p)) return 'actor_dead';
  } else {
    const f = w.factions[rec.actorId];
    if (!f || f.ended >= 0) return 'faction_ended';
  }
  return null;
}

/**
 * Start an action through the universal lifecycle:
 *   verify -> reserve -> evaluate -> execute (immediate if durationTicks === 0, else tracked in `w.actions.active`).
 * Returns the ActionRecord with its current/final phase, reservations, and any interruptReason.
 */
export function startAction(
  w: World,
  T: Tuning,
  draft: ActionDraft,
  inlineHandler?: ActionHandler,
): ActionRecord {
  const st = ensureActions(w);
  const handler = inlineHandler ?? REGISTRY.get(draft.kind);
  const rec: ActionRecord = {
    id: st.nextId++,
    kind: draft.kind,
    actorKind: draft.actorKind,
    actorId: draft.actorId,
    targetKind: draft.targetKind,
    targetId: draft.targetId,
    phase: 'evaluating',
    startedTick: w.tick,
    startedYear: w.year,
    durationTicks: draft.durationTicks !== undefined ? Math.floor(draft.durationTicks) : 0,
    elapsedTicks: 0,
    reservationIds: [],
    data: draft.data ? { ...draft.data } : undefined,
  };

  // 1. Prerequisite verification
  const aliveErr = defaultActorAlive(w, rec);
  if (aliveErr) {
    rec.phase = 'failed';
    rec.interruptReason = aliveErr;
    archiveAction(st, rec, w.tick);
    return rec;
  }
  if (handler?.verify) {
    const err = handler.verify(w, T, rec);
    if (err) {
      rec.phase = 'failed';
      rec.interruptReason = err;
      archiveAction(st, rec, w.tick);
      return rec;
    }
  }
  rec.phase = 'verified';

  // 2. Resource reservation (before evaluation if evaluation depends on reserved means, e.g. the fee a trial can pay)
  if (handler?.reserve) {
    const ok = handler.reserve(w, T, rec);
    if (!ok) {
      releaseAllReservations(w, rec);
      rec.phase = 'failed';
      rec.interruptReason = 'insufficient_means';
      archiveAction(st, rec, w.tick);
      return rec;
    }
  }
  rec.phase = 'reserved';

  // 3. Evaluation (actor may decline — all reservations are returned intact!)
  if (handler?.evaluate) {
    const proceed = handler.evaluate(w, T, rec);
    if (!proceed) {
      releaseAllReservations(w, rec);
      rec.phase = 'declined';
      rec.interruptReason = 'declined';
      handler.onInterrupt?.(w, T, rec, 'declined');
      archiveAction(st, rec, w.tick);
      return rec;
    }
  }

  // 4. Execution
  rec.phase = 'executing';
  if (rec.durationTicks === 0) {
    // Immediate execution: check interruption, resolve, consequences.
    const intr = handler?.checkInterrupt?.(w, T, rec);
    if (intr) {
      releaseAllReservations(w, rec);
      rec.phase = 'interrupted';
      rec.interruptReason = intr;
      handler?.onInterrupt?.(w, T, rec, intr);
      archiveAction(st, rec, w.tick);
      return rec;
    }
    const outcome = handler?.resolve?.(w, T, rec);
    if (typeof outcome === 'string') rec.outcome = outcome;
    rec.phase = 'completed';
    handler?.consequences?.(w, T, rec);
    // Safety: release any leftover uncommitted reservations.
    releaseAllReservations(w, rec);
    archiveAction(st, rec, w.tick);
    return rec;
  }

  // Multi-tick action: stays active until elapsedTicks >= durationTicks or interrupted.
  st.active.push(rec);
  return rec;
}

/** Interrupt an active action by id, releasing all held reservations and recording why. */
export function interruptAction(w: World, T: Tuning, actionId: number, reason: string): ActionRecord | null {
  const st = w.actions;
  if (!st) return null;
  const rec = st.active.find((a) => a.id === actionId);
  if (!rec) return null;
  releaseAllReservations(w, rec);
  rec.phase = 'interrupted';
  rec.interruptReason = reason;
  REGISTRY.get(rec.kind)?.onInterrupt?.(w, T, rec, reason);
  archiveAction(st, rec, w.tick);
  return rec;
}

/** Complete an externally driven active action (such as a journey finishing when reaching home). */
export function finishAction(w: World, actionId: number, outcome = 'done'): ActionRecord | null {
  const st = w.actions;
  if (!st) return null;
  const rec = st.active.find((a) => a.id === actionId);
  if (!rec) return null;
  releaseAllReservations(w, rec);
  rec.phase = 'completed';
  rec.outcome = outcome;
  archiveAction(st, rec, w.tick);
  return rec;
}

/** Advance all active multi-tick actions by one tick (called from `step()`). */
export function stepActions(w: World, T: Tuning): void {
  const st = w.actions;
  if (!st || st.active.length === 0) return;

  // Iterate over a snapshot of ids in stable id order so completions/interruptions never skip items.
  const snapshot = st.active.slice();
  for (let i = 0; i < snapshot.length; i++) {
    const rec = snapshot[i];
    if (rec.phase !== 'executing') continue;
    const handler = REGISTRY.get(rec.kind);

    const aliveErr = defaultActorAlive(w, rec);
    if (aliveErr) {
      interruptAction(w, T, rec.id, aliveErr);
      continue;
    }

    const intr = handler?.checkInterrupt?.(w, T, rec);
    if (intr) {
      interruptAction(w, T, rec.id, intr);
      continue;
    }

    handler?.tick?.(w, T, rec);
    rec.elapsedTicks++;

    if (rec.durationTicks > 0 && rec.elapsedTicks >= rec.durationTicks) {
      const outcome = handler?.resolve?.(w, T, rec);
      if (typeof outcome === 'string') rec.outcome = outcome;
      rec.phase = 'completed';
      handler?.consequences?.(w, T, rec);
      releaseAllReservations(w, rec);
      archiveAction(st, rec, w.tick);
    }
  }
}

/** Built-in gift/transfer action kind: moves wealth cleanly between owners through escrow (for Relationships §5). */
registerActionKind('gift', {
  verify(w, _T, rec) {
    const amount = Number(rec.data?.amount ?? 0);
    if (!Number.isInteger(amount) || amount <= 0) return 'invalid_amount';
    if (!rec.targetKind || rec.targetId === undefined || rec.targetId < 0) return 'missing_target';
    return null;
  },
  reserve(w, _T, rec) {
    const amount = Number(rec.data?.amount ?? 0);
    const owner: OwnerRef = { kind: rec.actorKind, id: rec.actorId };
    const res = reserveWealth(w, owner, amount, rec.id, 'gift');
    if (!res) return false;
    rec.reservationIds.push(res.id);
    return true;
  },
  resolve(w, _T, rec) {
    if (rec.reservationIds.length === 0) return 'empty';
    const dest: OwnerRef = { kind: rec.targetKind as OwnerRef['kind'], id: rec.targetId! };
    const reason = typeof rec.data?.reason === 'string' ? rec.data.reason : 'gift';
    for (const rid of rec.reservationIds) commitReservation(w, rid, dest, reason);
    rec.reservationIds.length = 0;
    return 'delivered';
  },
});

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

/** Compact deterministic digest of active actions & wealth reservations for `stateDigest`. */
export function actionsDigest(w: World): string {
  const st = w.actions;
  const lg = w.ledger;
  if (!st && !lg) return '';
  let h = 0x811c9dc5;
  if (st) {
    h = fnvInt(h, st.nextId);
    h = fnvInt(h, st.active.length);
    for (let i = 0; i < st.active.length; i++) {
      const a = st.active[i];
      h = fnvInt(h, a.id);
      h = fnvInt(h, a.actorId);
      h = fnvInt(h, a.elapsedTicks);
      h = fnvInt(h, a.durationTicks);
    }
  }
  if (lg) {
    h = fnvInt(h, lg.reservedTotal);
    h = fnvInt(h, lg.reservations.length);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
