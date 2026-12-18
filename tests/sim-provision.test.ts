// A household's ability to provide (owner's answer, docs/05 §2.2): lean years lower it,
// a reserve raises it; plenty makes people content, hard times send them elsewhere.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { economy } from '../src/sim/economy.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { provision } from '../tools/provision.ts';

test('a reserve raises how well a household provides; a short year lowers it', () => {
  const w = createWorld('Provision Test A');
  const f = w.factions.find((x) => x.kind === 'family' && x.ended < 0)!;
  f.wealth = 1_000_000;
  economy(w, T);
  assert.equal(f.provision, T['provision.rise']);
  f.wealth = 0;
  for (const c of w.counties) if (c.owner === f.id) w.geo.counties[c.id].minerals = 0;
  economy(w, T);
  if (f.shortage) assert.equal(f.provision, T['provision.rise'] - T['provision.fall']);
});

test('in hard times people think less of the head and leave more; prosperity keeps them', () => {
  const rows = [0, 1, 2, 3].map(() => ({ members: 0, left: 0, regard: 0, regardN: 0 }));
  for (const seed of ['Provision 1', 'Provision 2']) {
    const r = provision(seed, 120, T);
    r.rows.forEach((x, i) => {
      rows[i].members += x.members;
      rows[i].left += x.left;
      rows[i].regard += x.regard;
      rows[i].regardN += x.regardN;
    });
  }
  const [prosperous, , , hard] = rows;
  assert.ok(prosperous.members > 0 && hard.members > 0, 'both kinds of household occur');
  assert.ok(10 * hard.left * prosperous.members > 13 * prosperous.left * hard.members, `left: ${hard.left}/${hard.members} in hard times, ${prosperous.left}/${prosperous.members} prosperous`);
  assert.ok(prosperous.regard * hard.regardN > hard.regard * prosperous.regardN, 'the head is thought better of when the house provides');
});
