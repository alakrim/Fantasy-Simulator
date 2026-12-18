// Unsaved tuning values reach a run through SIM_TUNING_OVERRIDES, for the
// dashboard (docs/07 §4). The saved files are never touched.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const probe = `
  const { DEFAULT_SIM_TUNING } = await import('./src/sim/tuning.ts');
  const { DEFAULT_TUNING } = await import('./tools/breakthrough.mjs');
  console.log(JSON.stringify({ calm: DEFAULT_SIM_TUNING['seclusion.calm'], roots: DEFAULT_SIM_TUNING['roots.chance.rooted'], foundation: DEFAULT_TUNING['difficulty.foundation'] }));`;

function run(overrides) {
  const env = { ...process.env };
  delete env.SIM_TUNING_OVERRIDES;
  if (overrides) {
    const file = join(mkdtempSync(join(tmpdir(), 'tuning-')), 'overrides.json');
    writeFileSync(file, JSON.stringify(overrides));
    env.SIM_TUNING_OVERRIDES = file;
  }
  return spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: ROOT, env, encoding: 'utf8' });
}

test('overrides replace saved values for one run, and leave the files alone', () => {
  const before = readFileSync(join(ROOT, 'data/tuning/sim.json'), 'utf8');
  const saved = JSON.parse(run(null).stdout);
  const roots = JSON.parse(readFileSync(join(ROOT, 'data/tuning/roots.json'), 'utf8')).params;
  const rootId = Object.keys(roots)[0];
  const tuned = run({ sim: { 'seclusion.calm': saved.calm + 7 }, breakthrough: { 'difficulty.foundation': saved.adept + 1 }, roots: { [rootId]: roots[rootId].value } });
  assert.equal(tuned.status, 0, tuned.stderr);
  const got = JSON.parse(tuned.stdout);
  assert.equal(got.calm, saved.calm + 7);
  assert.equal(got.adept, saved.adept + 1);
  assert.equal(readFileSync(join(ROOT, 'data/tuning/sim.json'), 'utf8'), before);
});

test('a mistyped id, file or value fails loudly instead of running on saved values', () => {
  for (const bad of [{ sim: { 'seclusion.calmm': 3 } }, { simm: { 'seclusion.calm': 3 } }, { sim: { 'seclusion.calm': 2.5 } }]) {
    const r = run(bad);
    assert.notEqual(r.status, 0, JSON.stringify(bad));
    assert.match(r.stderr, /tuning override/);
  }
});

test('any experiment script runs with overrides', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tuning-')), 'overrides.json');
  writeFileSync(file, JSON.stringify({ breakthrough: { 'difficulty.foundation': 0 } }));
  const saved = execFileSync(process.execPath, ['tools/breakthrough.mjs'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SIM_TUNING_OVERRIDES: '' } });
  const easier = execFileSync(process.execPath, ['tools/breakthrough.mjs'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SIM_TUNING_OVERRIDES: file } });
  assert.notEqual(saved, easier);
});
