// Unit tests for universal action lifecycle and conserved wealth accounting (src/sim/actions/, docs/13-fixes-brief.md §3).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/sim/world.ts';
import { DEFAULT_SIM_TUNING as T } from '../../src/sim/tuning.ts';
import {
  activeActionsOf,
  balanceOf,
  burnWealth,
  checkWealthConservation,
  commitReservation,
  ensureAccounting,
  interruptAction,
  isCommitted,
  mintWealth,
  registerActionKind,
  reserveWealth,
  startAction,
  stepActions,
  transferWealth,
} from '../../src/sim/actions/index.ts';

test('wealth accounting conserves wealth across mint, burn, transfer, reserve, commit and release', () => {
  const w = createWorld('Accounting Core Test');
  ensureAccounting(w);
  const f0 = w.factions[0];
  const f1 = w.factions[1];

  const c0 = checkWealthConservation(w);
  assert.equal(c0.balanced, true);

  mintWealth(w, { kind: 'county', id: 0 }, 120, 'local_produce');
  assert.equal(balanceOf(w, { kind: 'county', id: 0 }), 120);
  assert.equal(checkWealthConservation(w).balanced, true);

  // Zero-sum transfer from the county's people to faction 0.
  const paid = transferWealth(w, { kind: 'county', id: 0 }, { kind: 'faction', id: f0.id }, 50, 'work_pay');
  assert.equal(paid, 50);
  assert.equal(balanceOf(w, { kind: 'county', id: 0 }), 70);
  assert.equal(checkWealthConservation(w).balanced, true);

  // Reserve wealth in escrow -> free balance drops, total conserved stays exact.
  const beforeF0 = f0.wealth;
  const res = reserveWealth(w, { kind: 'faction', id: f0.id }, 40, 1, 'trial_fee');
  assert.ok(res);
  assert.equal(f0.wealth, beforeF0 - 40);
  assert.equal(w.ledger!.reservedTotal, 40);
  assert.equal(checkWealthConservation(w).balanced, true);

  // Commit reservation to burn sink.
  commitReservation(w, res!.id, 'burn', 'trial_fee');
  assert.equal(w.ledger!.reservedTotal, 0);
  assert.equal(checkWealthConservation(w).balanced, true);

  // Burn directly.
  burnWealth(w, { kind: 'faction', id: f1.id }, Math.min(10, f1.wealth), 'upkeep');
  assert.equal(checkWealthConservation(w).balanced, true);
});

test('declined and interrupted actions automatically release reserved wealth and record interruptReason', () => {
  const w = createWorld('Action Lifecycle Test');
  ensureAccounting(w);
  const f0 = w.factions[0];
  const f1 = w.factions[1];
  mintWealth(w, { kind: 'faction', id: f0.id }, 500, 'minerals');
  const startWealth = f0.wealth;

  // 1. Declined immediate action releases reservation intact.
  const declined = startAction(
    w,
    T,
    { kind: 'test_decline', actorKind: 'faction', actorId: f0.id, durationTicks: 0 },
    {
      reserve(world, _t, rec) {
        const r = reserveWealth(world, { kind: 'faction', id: f0.id }, 100, rec.id, 'test_escrow');
        if (!r) return false;
        rec.reservationIds.push(r.id);
        return true;
      },
      evaluate() {
        return false; // actor declines!
      },
    },
  );
  assert.equal(declined.phase, 'declined');
  assert.equal(declined.interruptReason, 'declined');
  assert.equal(f0.wealth, startWealth, 'declining must restore 100% of reserved wealth');
  assert.equal(w.ledger!.reservedTotal, 0);
  assert.equal(checkWealthConservation(w).balanced, true);

  // 2. Extensible multi-tick action: stays active, tracks commitment, releases escrow on interruption.
  let interruptedNotified = '';
  registerActionKind('test_campaign', {
    reserve(world, _t, rec) {
      const r = reserveWealth(world, { kind: 'faction', id: f0.id }, 120, rec.id, 'campaign');
      if (!r) return false;
      rec.reservationIds.push(r.id);
      return true;
    },
    onInterrupt(_world, _t, _rec, reason) {
      interruptedNotified = reason;
    },
  });

  const active = startAction(w, T, {
    kind: 'test_campaign',
    actorKind: 'faction',
    actorId: f0.id,
    durationTicks: 5,
  });
  assert.equal(active.phase, 'executing');
  assert.equal(isCommitted(w, 'faction', f0.id, 'test_campaign'), true);
  assert.equal(activeActionsOf(w, 'faction', f0.id).length, 1);
  assert.equal(f0.wealth, startWealth - 120);

  stepActions(w, T);
  assert.equal(active.elapsedTicks, 1);

  interruptAction(w, T, active.id, 'home_attacked');
  assert.equal(active.phase, 'interrupted');
  assert.equal(active.interruptReason, 'home_attacked');
  assert.equal(interruptedNotified, 'home_attacked');
  assert.equal(isCommitted(w, 'faction', f0.id, 'test_campaign'), false);
  assert.equal(f0.wealth, startWealth, 'interruption restores reserved wealth');
  assert.equal(checkWealthConservation(w).balanced, true);

  // 3. Built-in gift action moves wealth cleanly from f0 to f1.
  const f1Before = f1.wealth;
  const gift = startAction(w, T, {
    kind: 'gift',
    actorKind: 'faction',
    actorId: f0.id,
    targetKind: 'faction',
    targetId: f1.id,
    data: { amount: 75, reason: 'gift' },
  });
  assert.equal(gift.phase, 'completed');
  assert.equal(f0.wealth, startWealth - 75);
  assert.equal(f1.wealth, f1Before + 75);
  assert.equal(checkWealthConservation(w).balanced, true);
});
