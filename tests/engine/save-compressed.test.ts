// E5: compressed saves, the yearly autosave rule, and the county raster in saves
// (docs/11-engine-brief.md §2 E5).

import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld } from '../../src/sim/world.ts';
import { runYears, step, TICKS_PER_YEAR } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../../src/sim/tuning.ts';
import { createMapWorld } from '../../src/map/adapter.ts';
import { autosaveDue, base64ToBytes, bytesToBase64, loadCompressed, loadWorld, saveCompressed, saveWorld } from '../../src/engine/save.ts';

test('a compressed save loads to the same world: 40 more years give the same yearly hashes', async () => {
  const uninterrupted = createWorld('Crimson Winter', { tuning: T });
  runYears(uninterrupted, 80, T);

  const w1 = createWorld('Crimson Winter', { tuning: T });
  runYears(w1, 40, T);
  const bytes = await saveCompressed(w1);
  assert.ok(bytes.length < saveWorld(w1).length / 4, `compressed ${bytes.length} bytes against ${saveWorld(w1).length} characters`);
  const w2 = await loadCompressed(bytes);
  runYears(w2, 40, T);
  assert.deepEqual(w2.hashes, uninterrupted.hashes);
});

test('the world is saved as it was when the save began, even if it runs on meanwhile', async () => {
  const w = createWorld('Jade Moon', { tuning: T });
  runYears(w, 10, T);
  const text = saveWorld(w);
  const pending = saveCompressed(w);
  runYears(w, 1, T);
  assert.equal(saveWorld(await loadCompressed(await pending)), text);
});

test('autosave is due on exactly one tick of each year: the turn of the year', () => {
  const w = createWorld('Moon Crane', { tuning: T });
  assert.equal(autosaveDue(w), false, 'not before the first year has run');
  const due: number[] = [];
  for (let i = 0; i < 3 * TICKS_PER_YEAR; i++) {
    step(w, T);
    if (autosaveDue(w)) due.push(w.tick);
  }
  assert.deepEqual(due, [TICKS_PER_YEAR, 2 * TICKS_PER_YEAR, 3 * TICKS_PER_YEAR]);
});

test('the county raster saves as a list and comes back as it was; older saves with numeric keys still load', () => {
  const w = createMapWorld('Ashen Peak', { tuning: T });
  const raster = w.geo.raster!;
  assert.ok(raster instanceof Int16Array);
  const text = saveWorld(w);
  assert.ok(Array.isArray(JSON.parse(text).world.geo.raster), 'a plain list in the file');
  assert.ok(w.geo.raster === raster, 'saving leaves the world untouched');
  const back = loadWorld(text);
  assert.ok(back.geo.raster instanceof Int16Array);
  assert.deepEqual(Array.from(back.geo.raster!), Array.from(raster));
  assert.equal(saveWorld(back), text, 'a loaded world saves to the same text');
  // How saves wrote it before: an object with numeric keys.
  const old = JSON.parse(text);
  old.world.geo.raster = Object.fromEntries(Array.from(raster, (v, i) => [String(i), v]));
  assert.deepEqual(Array.from(loadWorld(JSON.stringify(old)).geo.raster!), Array.from(raster));
});

test('bytes survive base64; bytes that are not a save are refused with a readable error', async () => {
  const bytes = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7919) % 256);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
  await assert.rejects(loadCompressed(Uint8Array.from([1, 2, 3, 4])), /not a compressed save/);
});
