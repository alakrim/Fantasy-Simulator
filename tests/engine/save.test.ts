// E3: Save and load tests (docs/11-engine-brief.md §2 E3).

import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld } from '../../src/sim/world.ts';
import { runYears, step, TICKS_PER_YEAR } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../../src/sim/tuning.ts';
import { travelDays } from '../../src/sim/reach.ts';
import { loadWorld, SAVE_VERSION, saveWorld } from '../../src/engine/save.ts';

test('40y -> save -> load -> 40y matches uninterrupted 80y run bit-for-bit', () => {
  const uninterrupted = createWorld('Crimson Winter', { tuning: T });
  runYears(uninterrupted, 80, T);

  const w1 = createWorld('Crimson Winter', { tuning: T });
  runYears(w1, 40, T);
  const saved = saveWorld(w1);
  const w2 = loadWorld(saved);
  runYears(w2, 40, T);

  assert.equal(w2.hashes.length, 80);
  assert.deepEqual(w2.hashes, uninterrupted.hashes);
  assert.equal(w2.year, uninterrupted.year);
  assert.equal(w2.tick, uninterrupted.tick);
  assert.equal(w2.people.length, uninterrupted.people.length);
  assert.equal(w2.chronicle.length, uninterrupted.chronicle.length);
  assert.equal(w2.news?.lastChronicleIndex, uninterrupted.news?.lastChronicleIndex);
});

test('mid-year save -> load continues identically to an uninterrupted run', () => {
  const uninterrupted = createWorld('Jade Moon', { tuning: T });
  runYears(uninterrupted, 60, T);

  const w1 = createWorld('Jade Moon', { tuning: T });
  const splitTicks = 25 * TICKS_PER_YEAR + 17;
  for (let i = 0; i < splitTicks; i++) step(w1, T);

  const saved = saveWorld(w1);
  const w2 = loadWorld(saved);
  assert.equal(saveWorld(w2), saved, 'mid-year round-trip save text must match identically');

  const remainingTicks = 60 * TICKS_PER_YEAR - splitTicks;
  for (let i = 0; i < remainingTicks; i++) step(w2, T);

  assert.deepEqual(w2.hashes, uninterrupted.hashes);
});

test('w.living holds exact object references into w.people (not copies)', () => {
  const w = createWorld('Crimson Winter', { tuning: T });
  runYears(w, 40, T);
  const loaded = loadWorld(saveWorld(w));

  assert.ok(loaded.living.length > 0);
  for (const p of loaded.living) {
    assert.strictEqual(p, loaded.people[p.id], `living person ${p.id} must be === people[${p.id}]`);
  }

  // Verify shared reference by mutating through people[] and reading from living[].
  const sample = loaded.living[0];
  const prevDissent = sample.dissent;
  loaded.people[sample.id].dissent = prevDissent + 7;
  assert.equal(sample.dissent, prevDissent + 7);
});

test('save -> load -> save produces the exact same string', () => {
  const w = createWorld('Crimson Winter', { tuning: T });
  runYears(w, 40, T);
  const first = saveWorld(w);
  const loaded = loadWorld(first);
  const second = saveWorld(loaded);
  assert.equal(second, first);
});

test('saved geography is preserved and reach.ts caches rebuild cleanly on load', () => {
  const w = createWorld('Ashen Peak', { tuning: T });
  runYears(w, 10, T);

  // Customize geography to simulate a map-agent geography that does not come from the seed.
  w.geo.counties[0].name = 'Custom Jade Valley';
  if (w.geo.edges.length > 0) w.geo.edges[0].days = 99;

  const loaded = loadWorld(saveWorld(w));
  assert.equal(loaded.geo.counties[0].name, 'Custom Jade Valley');
  if (w.geo.edges.length > 0) assert.equal(loaded.geo.edges[0].days, 99);

  // reach.ts WeakMap cache rebuilds from loaded.geo automatically.
  const days = travelDays(loaded, 0);
  assert.equal(days.length, loaded.geo.counties.length);
  assert.equal(days[0], 0);
});

test('loadWorld rejects malformed JSON, wrong version, and corrupt livingIds', () => {
  assert.throws(() => loadWorld('{not json'), /malformed JSON/i);
  assert.throws(() => loadWorld('[]'), /expected a JSON object/i);
  assert.throws(() => loadWorld(JSON.stringify({ version: SAVE_VERSION + 1, livingIds: [], world: {} })), /Unsupported save version/i);
  assert.throws(() => loadWorld(JSON.stringify({ version: SAVE_VERSION, livingIds: 'nope', world: {} })), /livingIds/i);

  const w = createWorld('Crimson Winter', { tuning: T });
  const env = JSON.parse(saveWorld(w));
  env.livingIds.push(999999);
  assert.throws(() => loadWorld(JSON.stringify(env)), /out of range/i);
});
