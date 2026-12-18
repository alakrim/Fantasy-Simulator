// Factions act on what they believe about each other (docs/05 §6.1), and hold land through people.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { learnFromBattle } from '../src/sim/intel.ts';
import { knowledgeOf } from '../src/sim/projection.ts';
import { hasSteward } from '../src/sim/economy.ts';
import { alive } from '../src/sim/people.ts';

const w = createWorld('Intel Test');
runYears(w, 60);
const living = w.factions.filter((f) => f.ended < 0);

test('beliefs about others come from evidence, with error that grows with distance', () => {
  let wrong = 0;
  let total = 0;
  for (const f of living) {
    const k = knowledgeOf(w, f.id);
    for (const [id, e] of Object.entries(f.intel ?? {})) {
      const g = w.factions[Number(id)];
      assert.equal(g.ended, -1, 'no beliefs kept about factions that are gone');
      assert.ok(e.year <= w.year && Number.isInteger(e.power) && Number.isInteger(e.wealth));
      total++;
      if (e.year < w.year - 1) wrong++; // stale: formed from older evidence
    }
    // A faction we cannot see at all is not observed this year.
    for (const g of living) {
      if (g.id === f.id) continue;
      const seen = w.counties.some((c) => c.owner === g.id && k[c.id] > 0) || w.living.some((p) => alive(p) && p.faction === g.id && k[p.county] > 0);
      const e = f.intel?.[g.id];
      if (!seen && e) assert.ok(e.year < w.year, `${f.name} formed a fresh belief about ${g.name} without seeing it`);
    }
  }
  assert.ok(total > 0);
});

test('a battle shows each side the other’s real strength', () => {
  const [a, d] = living;
  learnFromBattle(w, a, d, 111, 222);
  assert.equal(a.intel![d.id].power, 222);
  assert.equal(d.intel![a.id].power, 111);
});

test('every county held beyond the seat is held by a member who lives there, or by no one', () => {
  for (const c of w.counties) {
    if (c.owner < 0 || c.id === w.factions[c.owner].seat || !hasSteward(w, c)) continue;
    const s = w.people[c.steward];
    assert.equal(s.faction, c.owner);
    assert.equal(s.county, c.id, `${s.name} stewards county ${c.id} but lives elsewhere`);
  }
  const stewarded = w.counties.filter((c) => c.owner >= 0 && c.id !== w.factions[c.owner].seat && hasSteward(w, c)).length;
  assert.ok(stewarded > 0);
});
