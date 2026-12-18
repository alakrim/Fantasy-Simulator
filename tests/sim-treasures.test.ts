// What the heights need (owner's answer 1, docs/05 §6.3): rare treasures. Under the default
// ruleset (src/rules/skill.ts), from `skill.treasure.minRank` up each level needs one. The same
// rules hold for everyone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { rules } from '../src/sim/rules.ts';
import { treasureYear } from '../src/sim/treasures.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import type { Person, World } from '../src/sim/types.ts';

const give = (w: World, p: Person, holder = p.id) => {
  const list = (w.treasures ??= []);
  const tr = { id: list.length, county: p.county, appeared: w.year, holder, keeper: -1, used: false };
  list.push(tr);
  return tr;
};

/** At the treasure rank, at the end of a level, with more levels to go. */
const expert = (p: Person) => {
  p.rank = T['skill.treasure.minRank'];
  p.level = 1;
  p.progress = 1000;
  p.gift = Math.max(1, p.gift);
};

test('from the treasure rank up, a level needs a rare treasure', () => {
  const w = createWorld('Treasure Test A');
  const p = w.living.find((x) => x.died < 0 && x.faction >= 0)!;
  expert(p);
  rules().personYear(w, T, [p]);
  assert.equal(p.level, 1, 'no treasure: the level does not open');
  assert.equal(p.progress, 1000, 'they wait at the wall');
  const tr = give(w, p);
  rules().personYear(w, T, [p]);
  assert.equal(p.level, 2);
  assert.ok(tr.used, 'the treasure is used up');
});

test('below the treasure rank, a level needs none', () => {
  const w = createWorld('Treasure Test A');
  const p = w.living.find((x) => x.died < 0 && x.faction >= 0)!;
  expert(p);
  p.rank = T['skill.treasure.minRank'] - 1;
  rules().personYear(w, T, [p]);
  assert.equal(p.level, 2);
});

test('a treasure lying unclaimed is not handed to anyone: it must be gone for (journeys.ts)', () => {
  const w = createWorld('Treasure Test B');
  runYears(w, 5);
  const p = w.living.find((x) => x.died < 0 && x.faction >= 0 && w.year - x.born >= 20)!;
  expert(p);
  const tr = give(w, p, -1);
  treasureYear(w, T);
  assert.equal(tr.holder, -1, 'it lies where it is');
  assert.ok(!w.chronicle.some((e) => e.kind === 'treasure.found'));
});
