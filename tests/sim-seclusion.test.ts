// Seclusion (owner's answer, docs/06 §3.6): people withdraw for what they are going
// through, and while withdrawn their people are without them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { seclusion, secluded } from '../src/sim/seclusion.ts';
import { force } from '../src/sim/conflict.ts';
import { council } from '../src/sim/factions.ts';
import { personPower } from '../src/sim/power.ts';
import { alive } from '../src/sim/people.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';

function setup() {
  const w = createWorld('Seclusion Test');
  runYears(w, 10);
  const f = w.factions.find((x) => x.ended < 0 && w.living.filter((p) => p.faction === x.id && alive(p) && p.rank >= 2 && p.id !== x.leader && w.year - p.born >= 18).length >= 2)!;
  const posts = new Set(w.counties.map((c) => c.steward));
  const p = w.living.find((q) => q.faction === f.id && alive(q) && q.rank >= 2 && q.id !== f.leader && !posts.has(q.id) && w.year - q.born >= 18 && !q.secluded)!;
  return { w, f, p };
}

test('a wounded cultivator withdraws to heal, and heals sooner', () => {
  const { w, p } = setup();
  p.woundedUntil = w.year + 10;
  seclusion(w, { ...T, 'seclusion.wounds.chance': 100 });
  assert.equal(p.secluded?.why, 'wounds');
  assert.ok(p.woundedUntil < w.year + 10);
});

test('the withdrawn sit in no council and fight in no battle', () => {
  const { w, f, p } = setup();
  p.secluded = { why: 'gains', since: w.year, until: w.year + 3 };
  assert.ok(secluded(w, p));
  assert.ok(!council(w, T, f, w.living.filter((q) => q.faction === f.id && alive(q))).some((s) => s.p.id === p.id));
  assert.ok(!force(w, T, f.id).fighters.some((q) => q.id === p.id));
  // And they come out when the time is up.
  w.year += 3;
  seclusion(w, { ...T, 'seclusion.chance.trained': 0, 'seclusion.chance.adept': 0, 'seclusion.chance.expert': 0 });
  assert.ok(!secluded(w, p));
});

test('an art honed in seclusion makes one stronger in a fight', () => {
  const { w, p } = setup();
  p.rank = 4; // strength is counted in whole units: an expert's is large enough to show a few percent
  p.level = 1;
  p.arts = 0;
  const before = personPower(w, T, p);
  p.secluded = { why: 'art', since: w.year - 2, until: w.year };
  seclusion(w, { ...T, 'seclusion.chance.trained': 0, 'seclusion.chance.adept': 0, 'seclusion.chance.expert': 0 });
  // At least the base gain; a keen perception hones an art faster (news level, perceptionLearningBonus).
  assert.ok(p.arts! >= T['seclusion.art.power'] && p.arts! <= T['seclusion.art.max'], `arts ${p.arts}`);
  assert.ok(personPower(w, T, p) > before);
});
