// E2: Dependency-free browser build (docs/11-engine-brief.md §2 E2).
//
// Strips TypeScript types using Node 22's built-in `stripTypeScriptTypes`,
// rewrites relative `.ts` import/export specifiers to `.js`, and emits
// `src/`, `tools/*.mjs` and `data/` into the git-ignored `build/` directory.
//
//   node tools/engine/build.mjs

import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_BUILD_DIR = join(ROOT, 'build');

const SRC_SUBDIRS = ['src/sim', 'src/rules', 'src/contracts', 'src/engine', 'src/text'];

/** Rewrite relative `.ts` module specifiers to `.js` in stripped ESM output. */
export function rewriteTsImports(code) {
  return code
    .replace(/(from\s*['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\s*['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\s*\(\s*['"])(\.\.?\/[^'"]+)\.ts(['"]\s*\))/g, '$1$2.js$3');
}

/**
 * Guard bare `process.argv` checks in shared `tools/*.mjs` modules so importing them
 * in a browser (where `process` is undefined) does not throw ReferenceError.
 */
function guardBrowserProcessCheck(code) {
  return code.replace(
    /const isMain = process\.argv\[1\]/g,
    'const isMain = typeof process !== \'undefined\' && process.argv?.[1]',
  );
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

/**
 * Build the simulation and engine for a browser into `outDir` (default: `<repo>/build`).
 * Pure Node built-ins; zero external dependencies.
 */
export function buildForBrowser(outDir = DEFAULT_BUILD_DIR) {
  const t0 = performance.now();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  let tsFiles = 0;
  let mjsFiles = 0;
  let dataFiles = 0;

  // 1. Strip TypeScript from src/sim, src/rules, src/contracts, src/engine, src/text -> build/src/**
  for (const sub of SRC_SUBDIRS) {
    const absSub = join(ROOT, sub);
    for (const srcPath of walkFiles(absSub)) {
      const rel = relative(ROOT, srcPath);
      if (srcPath.endsWith('.ts') && !srcPath.endsWith('.d.ts')) {
        const raw = readFileSync(srcPath, 'utf8');
        const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
        const js = rewriteTsImports(stripped);
        const dest = join(outDir, rel.replace(/\.ts$/, '.js'));
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, js, 'utf8');
        tsFiles++;
      } else {
        const dest = join(outDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(srcPath, dest);
      }
    }
  }

  // 2. Copy top-level tools/*.mjs -> build/tools/*.mjs (with browser-safe isMain guard)
  const toolsDir = join(ROOT, 'tools');
  for (const entry of readdirSync(toolsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    if (entry.name === 'check-lanes.mjs') continue;
    const srcPath = join(toolsDir, entry.name);
    const dest = join(outDir, 'tools', entry.name);
    mkdirSync(dirname(dest), { recursive: true });
    const raw = readFileSync(srcPath, 'utf8');
    writeFileSync(dest, guardBrowserProcessCheck(raw), 'utf8');
    mjsFiles++;
  }

  // 3. Copy data/** -> build/data/**
  const dataDir = join(ROOT, 'data');
  for (const srcPath of walkFiles(dataDir)) {
    const rel = relative(ROOT, srcPath);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(srcPath, dest);
    dataFiles++;
  }

  // Write a tiny package.json so Node treats build/**/*.js as ES modules when imported directly.
  writeFileSync(join(outDir, 'package.json'), '{"type":"module"}\n', 'utf8');

  const elapsedMs = performance.now() - t0;
  return { outDir, tsFiles, mjsFiles, dataFiles, elapsedMs };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const res = buildForBrowser();
  console.log(
    `Built browser bundle in ${res.elapsedMs.toFixed(0)} ms -> ${relative(ROOT, res.outDir)}/ ` +
      `(${res.tsFiles} .ts -> .js, ${res.mjsFiles} tools/*.mjs, ${res.dataFiles} data files)`,
  );
}
