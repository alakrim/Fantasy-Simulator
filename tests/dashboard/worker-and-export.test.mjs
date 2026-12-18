// Tests for probability readouts, AI-worker file auto-discovery, input validator
// (`npm run dashboard:check`), and single-file standalone HTML export (`npm run dashboard:export`).

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TUNING_FILES,
  discoverTuningFiles,
  loadAllTuning,
  saveTuningChanges,
} from '../../src/dashboard/tuning-store.mjs';
import { normalizeOverrides } from '../../src/dashboard/runner.mjs';
import { validateDashboardInputs } from '../../src/dashboard/check-tuning.mjs';
import { buildStandaloneHtml } from '../../src/dashboard/export-static.mjs';
import {
  computeShareGroupSum,
  formatProbabilityReadout,
  isProbabilityParam,
} from '../../src/dashboard/public/probabilities.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REAL_TUNING_DIR = join(ROOT, 'data', 'tuning');

function copyTuningDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-worker-test-'));
  for (const name of TUNING_FILES) {
    copyFileSync(join(REAL_TUNING_DIR, `${name}.json`), join(dir, `${name}.json`));
  }
  return dir;
}

test('probabilities helper: formats %, permille, in-N ratios, multipliers, and share totals', () => {
  assert.equal(
    formatProbabilityReadout('death.trained', { label: 'Death per year: trained', unit: 'permille', min: 0, max: 200 }, 6),
    '0.6% · ~1 in 167',
  );
  assert.equal(
    formatProbabilityReadout('treasure.chance', { label: 'Chance a county holds a treasure', unit: '%', min: 0, max: 100 }, 12),
    '12% · ~1 in 8.3',
  );
  assert.equal(
    formatProbabilityReadout('trial.mishap', { label: 'A mishap at a trial (in 20)', min: 0, max: 20 }, 3),
    '15% · 3 in 20',
  );
  assert.equal(
    formatProbabilityReadout('speed.gift2', { label: 'Training speed, gift 2 (x100)', min: 10, max: 500 }, 160),
    '1.60×',
  );
  assert.equal(isProbabilityParam('death.trained', { label: 'Death per year', unit: 'permille', min: 0, max: 200 }), true);
  assert.equal(isProbabilityParam('world.orders', { label: 'Orders at the start', min: 0, max: 20 }), false);

  const loaded = loadAllTuning(REAL_TUNING_DIR);
  const depthGroup = loaded.files.skill.groups.find((g) => g.id === 'gift.depth');
  assert.ok(depthGroup);
  const balanced = computeShareGroupSum(loaded.files.skill, depthGroup.params, (id) => loaded.files.skill.params[id].value);
  assert.deepEqual(balanced, { savedSum: 100, currentSum: 100, balanced: true });
  const unbalanced = computeShareGroupSum(
    loaded.files.skill,
    depthGroup.params,
    (id) => loaded.files.skill.params[id].value + (id === 'gift.depth.1' ? 5 : 0),
  );
  assert.deepEqual(unbalanced, { savedSum: 100, currentSum: 105, balanced: false });
});

test('auto-discovery: a new JSON tuning file added by a worker appears, saves cleanly, and explains override wiring', () => {
  const dir = copyTuningDir();
  try {
    const newFile = join(dir, 'crafting.json');
    const raw =
      '{\n' +
      '  "system": "crafting",\n' +
      '  "title": "Crafting probabilities",\n' +
      '  "doc": "docs/17-building-on-the-core.md",\n' +
      '  "params": {\n' +
      '    "craft.successChance": { "label": "Chance a novice crafts an item cleanly", "hint": "Higher makes early items easier to supply", "group": "making", "value": 45, "min": 0, "max": 100, "unit": "%", "status": "placeholder" }\n' +
      '  }\n' +
      '}\n';
    writeFileSync(newFile, raw, 'utf8');

    const discovered = discoverTuningFiles(dir);
    assert.ok(discovered.includes('crafting'), 'new tuning file should be auto-discovered');

    const loaded = loadAllTuning(dir);
    assert.equal(loaded.files.crafting.supportsOverrides, false);
    assert.equal(loaded.files.crafting.groups[0].id, 'making');

    // In-place save works cleanly on the newly added file.
    const res = saveTuningChanges(dir, {
      changes: { crafting: { 'craft.successChance': 60 } },
      hashes: { crafting: loaded.files.crafting.hash },
    });
    assert.equal(res.savedCount, 1);
    assert.equal(JSON.parse(readFileSync(newFile, 'utf8')).params['craft.successChance'].value, 60);

    // Trying to run unsaved overrides for an unregistered file throws an actionable message.
    assert.throws(
      () => normalizeOverrides(dir, { crafting: { 'craft.successChance': 55 } }),
      /TUNING_FILES/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard:check validator passes on real tuning files and catches broken worker edits', () => {
  const okRes = validateDashboardInputs(ROOT, REAL_TUNING_DIR);
  assert.equal(okRes.ok, true, okRes.errors.join('; '));
  assert.ok(okRes.summary.params >= 460);
  assert.ok(okRes.summary.probabilities >= 100);
  assert.ok(okRes.summary.experiments >= 16);

  const dir = copyTuningDir();
  try {
    writeFileSync(
      join(dir, 'broken.json'),
      JSON.stringify({
        system: 'broken',
        params: {
          'bad.prob': { label: '', value: 150, min: 0, max: 100, unit: '%', status: 'placeholder' },
        },
      }),
      'utf8',
    );
    const badRes = validateDashboardInputs(ROOT, dir);
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e) => e.includes('missing non-empty "label"')));
    assert.ok(badRes.errors.some((e) => e.includes('outside [0, 100]')));
    assert.ok(badRes.warnings.some((w) => w.includes('TUNING_FILES')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard:export builds a valid self-contained offline HTML file with all tuning data embedded', () => {
  const html = buildStandaloneHtml({ rootDir: ROOT, tuningDir: REAL_TUNING_DIR });
  assert.match(html, /<!DOCTYPE html>/i);
  assert.match(html, /window\.__DASHBOARD_STATIC__/);
  assert.match(html, /seclusion\.calm/);
  assert.doesNotMatch(html, /<link rel="stylesheet" href="\/styles\.css">/);
  assert.doesNotMatch(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.doesNotMatch(html, /https?:\/\/[^\s"'<>]+(\.js|\.css)/i, 'must not depend on external scripts or stylesheets');

  // Extract the inline JS module and syntax-check it with Node to ensure zero bundling collisions.
  const match = /<script type="module">\n([\s\S]*?)\n<\/script>/.exec(html);
  assert.ok(match, 'inline module script must exist');
  const tmpDir = mkdtempSync(join(tmpdir(), 'dashboard-export-check-'));
  try {
    const jsPath = join(tmpDir, 'bundle.mjs');
    writeFileSync(jsPath, match[1], 'utf8');
    execFileSync(process.execPath, ['--check', jsPath], { encoding: 'utf8' });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
