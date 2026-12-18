// Universal action lifecycle and conserved resource accounting (docs/13-fixes-brief.md §3).

export {
  ensureAccounting,
  totalHeldWealth,
  balanceOf,
  mintWealth,
  burnWealth,
  transferWealth,
  reserveWealth,
  commitReservation,
  releaseReservation,
  checkWealthConservation,
} from './accounting.ts';
export type { ConservationCheck } from './accounting.ts';

export {
  registerActionKind,
  getActionHandler,
  ensureActions,
  activeActionsOf,
  isCommitted,
  startAction,
  interruptAction,
  finishAction,
  stepActions,
  actionsDigest,
} from './lifecycle.ts';
export type { ActionDraft, ActionHandler } from './lifecycle.ts';

export type {
  ActionPhase,
  ActionRecord,
  ActionState,
  OwnerKind,
  OwnerRef,
  Reservation,
  WealthAccounting,
} from './types.ts';
