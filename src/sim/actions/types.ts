// Universal action lifecycle and resource accounting types (docs/13-fixes-brief.md §3 & §5).
//
// Plain JSON structures only (no Map/Set) so E3 save/load preserves everything verbatim.
// Extensible: other modules (e.g. docs/14-relationships.md, docs/15-minds.md) may register
// new action kinds via `registerActionKind` and read interruption reasons from completed/
// interrupted action records.

export type OwnerKind = 'faction' | 'county' | 'person';

export interface OwnerRef {
  kind: OwnerKind;
  id: number;
}

export type ActionPhase =
  | 'evaluating'
  | 'verified'
  | 'reserved'
  | 'executing'
  | 'completed'
  | 'interrupted'
  | 'declined'
  | 'failed';

export interface Reservation {
  id: number;
  owner: OwnerRef;
  resource: 'wealth';
  amount: number;
  actionId: number;
  reason: string;
}

export interface WealthAccounting {
  initial: number;
  minted: Record<string, number>;
  burned: Record<string, number>;
  transferred: Record<string, number>;
  reservedTotal: number;
  nextReservationId: number;
  reservations: Reservation[];
  personWealth: Record<number, number>;
}

export interface ActionRecord {
  id: number;
  kind: string;
  actorKind: 'person' | 'faction';
  actorId: number;
  targetKind?: 'person' | 'faction' | 'county' | 'treasure';
  targetId?: number;
  phase: ActionPhase;
  startedTick: number;
  startedYear: number;
  endedTick?: number;
  durationTicks: number;
  elapsedTicks: number;
  reservationIds: number[];
  interruptReason?: string;
  outcome?: string;
  data?: Record<string, number | string | boolean>;
}

export interface ActionState {
  nextId: number;
  active: ActionRecord[];
  /** Bounded ring of recently ended/interrupted actions (for minds/plans and diagnostics). */
  recent: ActionRecord[];
}
