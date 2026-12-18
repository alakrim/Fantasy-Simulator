// Integration tests for the local dashboard HTTP server, experiment runner,
// overrides propagation, one-world runner determinism & sensitivity, and safe saving.
// Tests never open a browser, never modify real data/tuning/, and always close ports cleanly.

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDashboardServer } from '../../src/dashboard/server.mjs';
import { TUNING_FILES, patchTuningFileText } from '../../src/dashboard/tuning-store.mjs';
import { buildExperimentArgs, loadExperimentsManifest } from '../../src/dashboard/runner.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REAL_TUNING_DIR = join(ROOT, 'data', 'tuning');

function copyTuningDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-http-tuning-'));
  for (const name of TUNING_FILES) {
    copyFileSync(join(REAL_TUNING_DIR, `${name}.json`), join(dir, `${name}.json`));
  }
  return dir;
}

async function waitForRun(baseUrl, runId, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/runs/${encodeURIComponent(runId)}`);
    const data = await res.json();
    if (data.run && ['done', 'error', 'cancelled'].includes(data.run.status)) {
      return data.run;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for run ${runId}`);
}

test('server refuses to bind to any non-loopback host', () => {
  assert.throws(() => createDashboardServer({ host: '0.0.0.0', port: 0 }), /127\.0\.0\.1/);
});

test('buildExperimentArgs maps integer, text, text-list and flags cleanly', () => {
  const manifest = loadExperimentsManifest(ROOT);
  const list = { id: 'list', args: [{ name: 'seeds', kind: 'text-list', default: ['Crimson Winter'] }] };
  const listRes = buildExperimentArgs(list, { seeds: 'Seed One, Seed Two' });
  assert.deepEqual(listRes.argv, ['Seed One', 'Seed Two']);

  const laws = manifest.experiments.find((e) => e.id === 'laws');
  assert.deepEqual(buildExperimentArgs(laws, { seed: 'Moon Crane', years: 20 }).argv, ['Moon Crane', '20']);

  const world = manifest.experiments.find((e) => e.id === 'world');
  const worldRes = buildExperimentArgs(world, { seed: 'Moon Crane', years: 120 }, { '--why': true, '--level': 2 });
  assert.deepEqual(worldRes.argv, ['Moon Crane', '120', '--why', '--level', '2']);

  assert.throws(() => buildExperimentArgs(world, { seed: 'Moon Crane', years: 0 }), /at least/);
});

test('dashboard HTTP API: serves page, tuning files, experiments manifest, and safe temp save/stale checks', async () => {
  const tempTuning = copyTuningDir();
  const app = createDashboardServer({ rootDir: ROOT, tuningDir: tempTuning, port: 0, maxWorkers: 2 });
  const { url } = await app.start(0);

  try {
    // Page and static assets render cleanly.
    const indexRes = await fetch(`${url}/`);
    assert.equal(indexRes.status, 200);
    const indexHtml = await indexRes.text();
    assert.match(indexHtml, /Tuning Dashboard/);
    assert.match(indexHtml, /panel-numbers/);
    assert.match(indexHtml, /panel-experiments/);
    assert.match(indexHtml, /panel-world/);

    // Path traversal blocked.
    const badPath = await fetch(`${url}/../server.mjs`);
    assert.ok(badPath.status === 403 || badPath.status === 404);

    // Experiments list matches tools/experiments.json.
    const expRes = await fetch(`${url}/api/experiments`);
    assert.equal(expRes.status, 200);
    const expData = await expRes.json();
    const manifest = loadExperimentsManifest(ROOT);
    assert.equal(expData.experiments.length, manifest.experiments.length);
    assert.ok(expData.experiments.some((e) => e.id === 'seclusion'));
    assert.ok(expData.experiments.some((e) => e.id === 'lives'));

    // Tuning API returns all five files.
    const tuningRes = await fetch(`${url}/api/tuning`);
    const tuningData = await tuningRes.json();
    assert.deepEqual(tuningData.order, TUNING_FILES);
    const oldCalm = tuningData.files.sim.params['seclusion.plateau.chance'].value;
    const hashes = Object.fromEntries(TUNING_FILES.map((n) => [n, tuningData.files[n].hash]));

    // Diff preview works without writing.
    const diffRes = await fetch(`${url}/api/tuning/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: { sim: { 'seclusion.plateau.chance': oldCalm + 2 } }, hashes }),
    });
    const diffData = await diffRes.json();
    assert.equal(diffData.ok, true);
    assert.equal(diffData.diffs.length, 1);
    assert.equal(diffData.diffs[0].oldValue, oldCalm);
    assert.equal(diffData.diffs[0].newValue, oldCalm + 2);

    // Bad save (out of range) returns 400.
    const badSave = await fetch(`${url}/api/tuning/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: { sim: { 'seclusion.plateau.chance': 999999 } }, hashes }),
    });
    assert.equal(badSave.status, 400);

    // Valid save updates temp file cleanly.
    const saveRes = await fetch(`${url}/api/tuning/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: { sim: { 'seclusion.plateau.chance': oldCalm + 2 } }, hashes }),
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.savedCount, 1);

    // Stale save (using old hashes after file changed on disk) returns 409.
    const simPath = join(tempTuning, 'sim.json');
    const diskNow = patchTuningFileText(readFileSync(simPath, 'utf8'), { 'seclusion.plateau.chance': oldCalm + 3 }).text;
    writeFileSync(simPath, diskNow, 'utf8');

    const staleRes = await fetch(`${url}/api/tuning/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: { sim: { 'seclusion.plateau.chance': oldCalm + 4 } }, hashes }),
    });
    assert.equal(staleRes.status, 409);
    const staleData = await staleRes.json();
    assert.equal(staleData.code, 'STALE_FILE');
    assert.equal(readFileSync(simPath, 'utf8'), diskNow);
  } finally {
    await app.close();
    rmSync(tempTuning, { recursive: true, force: true });
  }
});

test('dashboard runner: experiment overrides reach the child process and leave disk files untouched', async () => {
  const realBefore = readFileSync(join(REAL_TUNING_DIR, 'laws.json'), 'utf8');
  const app = createDashboardServer({ rootDir: ROOT, port: 0, maxWorkers: 2 });
  const { url } = await app.start(0);

  try {
    const startRes = await fetch(`${url}/api/experiments/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        experimentId: 'laws',
        args: { seed: 'Moon Crane', years: 5 },
        overrides: { laws: { 'optional.min': 1, 'optional.max': 1 } },
      }),
    });
    assert.equal(startRes.status, 202);
    const { run } = await startRes.json();

    const finished = await waitForRun(url, run.id);
    assert.equal(finished.status, 'done');
    assert.equal(finished.saved.status, 'done');
    assert.equal(finished.changed.status, 'done');
    assert.match(finished.saved.stdout, /under ruleset/);
    assert.notEqual(finished.saved.stdout, finished.changed.stdout, 'override must change child output');
    assert.equal(readFileSync(join(REAL_TUNING_DIR, 'laws.json'), 'utf8'), realBefore);
  } finally {
    await app.close();
  }
});

test('dashboard runner: one world is deterministic on same seed, moves when death.trained rises, and cancels cleanly', async () => {
  const app = createDashboardServer({ rootDir: ROOT, port: 0, maxWorkers: 2 });
  const { url } = await app.start(0);

  try {
    // Two identical runs produce the exact same state hash.
    const r1Start = await (
      await fetch(`${url}/api/world/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: 'Crimson Winter', years: 30, stepYears: 10, mode: 'saved' }),
      })
    ).json();
    const r2Start = await (
      await fetch(`${url}/api/world/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: 'Crimson Winter', years: 30, stepYears: 10, mode: 'saved' }),
      })
    ).json();

    const [r1, r2] = await Promise.all([waitForRun(url, r1Start.run.id), waitForRun(url, r2Start.run.id)]);
    assert.equal(r1.status, 'done');
    assert.equal(r2.status, 'done');
    assert.ok(r1.saved.summary.finalHash);
    assert.equal(r1.saved.summary.finalHash, r2.saved.summary.finalHash, 'same seed and numbers must produce same hash');
    assert.equal(r1.saved.samples.length, 4, 'year 0, 10, 20, 30');
    assert.equal(r1.saved.samples[0].ranks.length, 7);
    assert.ok(Array.isArray(r1.saved.summary.chronicle) && r1.saved.summary.chronicle.length > 0);

    // Raising death.trained strongly lowers the Trained survivors compared with saved.
    const cmpStart = await (
      await fetch(`${url}/api/world/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'Crimson Winter',
          years: 60,
          stepYears: 10,
          mode: 'compare',
          overrides: { sim: { 'death.trained': 80 } },
        }),
      })
    ).json();
    const cmp = await waitForRun(url, cmpStart.run.id);
    assert.equal(cmp.status, 'done');
    assert.notEqual(cmp.saved.summary.finalHash, cmp.changed.summary.finalHash);
    const savedTrainedEnd = cmp.saved.samples[cmp.saved.samples.length - 1].ranks[2];
    const changedTrainedEnd = cmp.changed.samples[cmp.changed.samples.length - 1].ranks[2];
    assert.ok(changedTrainedEnd < savedTrainedEnd, `expected Trained (${changedTrainedEnd}) to fall below saved (${savedTrainedEnd})`);

    // Cancellation stops a running child process promptly.
    const longStart = await (
      await fetch(`${url}/api/world/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: 'Moon Crane', years: 400, stepYears: 10, mode: 'saved' }),
      })
    ).json();
    const cancelRes = await fetch(`${url}/api/runs/${encodeURIComponent(longStart.run.id)}/cancel`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.run.status, 'cancelled');
  } finally {
    await app.close();
  }
});
