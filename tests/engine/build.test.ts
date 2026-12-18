// E2: Verify the dependency-free browser build produces bit-identical yearly hashes
// when imported in Node, with no Node-only imports in the simulation graph and no browser launched.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING } from '../../src/sim/tuning.ts';
// @ts-ignore: plain JavaScript build module
import { buildForBrowser } from '../../tools/engine/build.mjs';

function walkJs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) out.push(full);
  }
  return out;
}

test('browser build emits clean JS with no .ts or node:* imports and matches source hashes over 30 years', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'sim-build-test-'));
  try {
    const info = buildForBrowser(outDir);
    assert.ok(info.tsFiles >= 20, `expected >= 20 stripped .ts files, got ${info.tsFiles}`);
    // src imports two shared tools modules: the random numbers and the tuning overrides.
    assert.ok(info.mjsFiles >= 2, `expected >= 2 copied tools/*.mjs files, got ${info.mjsFiles}`);
    for (const name of ['rng.mjs', 'tuning-overrides.mjs']) assert.ok(existsSync(join(outDir, 'tools', name)), `tools/${name} copied`);
    assert.ok(info.dataFiles >= 5, `expected >= 5 copied data files, got ${info.dataFiles}`);

    // Verify no stripped module still imports `.ts` or `node:*`.
    for (const file of walkJs(join(outDir, 'src'))) {
      const text = readFileSync(file, 'utf8');
      assert.doesNotMatch(text, /from\s*['"][^'"]+\.ts['"]/, `unrewritten .ts import in ${file}`);
      assert.doesNotMatch(text, /from\s*['"]node:/, `node:* import left in ${file}`);
    }

    // Import the built browser entry point in Node and run 30 years.
    const entryUrl = pathToFileURL(join(outDir, 'src/engine/browser.js')).href;
    const built = await import(entryUrl);
    const builtResult = built.runWorldInBrowser('Crimson Winter', 30);

    // Compare against TypeScript source run.
    const w = createWorld('Crimson Winter', { tuning: DEFAULT_SIM_TUNING });
    runYears(w, 30, DEFAULT_SIM_TUNING);

    assert.equal(builtResult.hashes.length, 30);
    assert.deepEqual(builtResult.hashes, w.hashes);
    assert.equal(builtResult.finalHash, w.hashes[w.hashes.length - 1]);
    assert.ok(builtResult.totalMs > 0);
    assert.ok(builtResult.msPerYear > 0);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
