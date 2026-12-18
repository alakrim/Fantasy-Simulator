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
  console.log(JSON.stringify({ plateau: DEFAULT_SIM_TUNING['seclusion.plateau.chance'], adept: DEFAULT_SIM_TUNING['skill.trial.chance.adept'], optional: DEFAULT_SIM_TUNING['laws.optional.max'] }));`;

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
  const tuned = run({ sim: { 'seclusion.plateau.chance': saved.plateau + 7 }, skill: { 'trial.chance.adept': saved.adept + 1 }, laws: { 'optional.max': saved.optional } });
  assert.equal(tuned.status, 0, tuned.stderr);
  const got = JSON.parse(tuned.stdout);
  assert.equal(got.plateau, saved.plateau + 7);
  assert.equal(got.adept, saved.adept + 1);
  assert.equal(got.optional, saved.optional);
  assert.equal(readFileSync(join(ROOT, 'data/tuning/sim.json'), 'utf8'), before);
});

test('a mistyped id, file or value fails loudly instead of running on saved values', () => {
  for (const bad of [{ sim: { 'seclusion.plateau.chancee': 3 } }, { simm: { 'seclusion.plateau.chance': 3 } }, { sim: { 'seclusion.plateau.chance': 2.5 } }]) {
    const r = run(bad);
    assert.notEqual(r.status, 0, JSON.stringify(bad));
    assert.match(r.stderr, /tuning override/);
  }
});

test('any experiment script runs with overrides', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tuning-')), 'overrides.json');
  writeFileSync(file, JSON.stringify({ laws: { 'optional.min': 1, 'optional.max': 1 } }));
  const args = ['tools/laws.ts', 'Moon Crane', '5'];
  const saved = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SIM_TUNING_OVERRIDES: '' } });
  const more = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SIM_TUNING_OVERRIDES: file } });
  assert.notEqual(saved, more);
});
