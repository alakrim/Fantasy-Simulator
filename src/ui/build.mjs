// Dependency-free browser & Capacitor web bundle builder for the Screens lane (docs/16-screens-brief.md §4).
//
// Strips TypeScript using Node 22's built-in `stripTypeScriptTypes`, rewrites relative `.ts`
// imports to `.js`, copies `app/`, `tools/*.mjs`, and `data/` into the git-ignored `build/app/`
// directory (matching `capacitor.config.json`'s `webDir`).
//
// Also adapts the two Node-only JSON `readFileSync` loaders in the emitted build output
// (`src/voice/content.js` and `src/ai/client.js`) without modifying read-only source files.

import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_UI_BUILD_DIR = join(ROOT, 'build', 'app');

const SRC_SUBDIRS = ['src/sim', 'src/rules', 'src/contracts', 'src/engine', 'src/voice', 'src/text', 'src/ui', 'src/map', 'vendor/atlas'];

function rewriteTsImports(code) {
  return code
    .replace(/(from\s*['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\s*['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\s*\(\s*['"])(\.\.?\/[^'"]+)\.ts(['"]\s*\))/g, '$1$2.js$3');
}

function guardBrowserProcessCheck(code) {
  return code.replace(
    /const isMain = process\.argv\[1\]/g,
    "const isMain = typeof process !== 'undefined' && process.argv?.[1]",
  );
}

/**
 * In the emitted browser build ONLY, replace Node `readFileSync` JSON loading in
 * `src/voice/content.js` and `src/ai/client.js` with inline JSON constants so the
 * voice layer and optional AI client run cleanly in browsers and Capacitor WebViews.
 */
function adaptBrowserShim(relPath, js) {
  if (relPath === 'src/voice/content.ts') {
    const voiceJson = readFileSync(join(ROOT, 'data/content/voice.json'), 'utf8').trim();
    return `// Browser-adapted build output of src/voice/content.ts\nexport const VOICE_CONTENT = ${voiceJson};\n`;
  }
  if (relPath === 'src/ai/client.ts') {
    const aiJson = readFileSync(join(ROOT, 'data/ai.json'), 'utf8').trim();
    return js
      .replace(/import\s*\{\s*readFileSync\s*\}\s*from\s*['"]node:fs['"];?\s*/g, '')
      .replace(
        /JSON\.parse\(\s*readFileSync\(\s*new URL\([^)]+data\/ai\.json[^)]*\)\s*,\s*['"]utf8['"]\s*\)\s*\)/g,
        `(${aiJson})`,
      )
      .replace(/process\.env/g, "(typeof process !== 'undefined' && process.env ? process.env : {})");
  }
  return js;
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

export function buildUiApp(outDir = DEFAULT_UI_BUILD_DIR) {
  const t0 = performance.now();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  let tsFiles = 0;
  let assetFiles = 0;
  let dataFiles = 0;

  const compileTsFile = (srcPath) => {
    const rel = relative(ROOT, srcPath).replace(/\\/g, '/');
    const raw = readFileSync(srcPath, 'utf8');
    const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
    const js = adaptBrowserShim(rel, rewriteTsImports(stripped));
    const dest = join(outDir, rel.replace(/\.ts$/, '.js'));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, js, 'utf8');
    tsFiles++;
  };

  // 1. Compile TypeScript modules from the game and copy the pinned ATLAS modules
  for (const sub of SRC_SUBDIRS) {
    for (const srcPath of walkFiles(join(ROOT, sub))) {
      const rel = relative(ROOT, srcPath).replace(/\\/g, '/');
      if (rel === 'src/ui/build.mjs' || rel === 'src/ui/dev-server.mjs') continue;
      if (srcPath.endsWith('.ts') && !srcPath.endsWith('.d.ts')) {
        compileTsFile(srcPath);
      } else {
        const dest = join(outDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(srcPath, dest);
      }
    }
  }

  // Also compile src/ai/client.ts (needed by src/voice/speak.ts)
  compileTsFile(join(ROOT, 'src/ai/client.ts'));

  // 2. Copy top-level tools/*.mjs (with browser-safe process guard)
  for (const entry of readdirSync(join(ROOT, 'tools'), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs') || entry.name === 'check-lanes.mjs') continue;
    const raw = readFileSync(join(ROOT, 'tools', entry.name), 'utf8');
    const dest = join(outDir, 'tools', entry.name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, guardBrowserProcessCheck(raw), 'utf8');
  }

  // 3. Copy data/** (tuning & content JSON)
  for (const srcPath of walkFiles(join(ROOT, 'data'))) {
    const rel = relative(ROOT, srcPath);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(srcPath, dest);
    dataFiles++;
  }

  // 4. Copy app/** into root of build/app/ (index.html, styles.css, and any assets a project adds)
  for (const srcPath of walkFiles(join(ROOT, 'app'))) {
    const rel = relative(join(ROOT, 'app'), srcPath);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(srcPath, dest);
    assetFiles++;
  }

  writeFileSync(join(outDir, 'package.json'), '{"type":"module"}\n', 'utf8');

  const elapsedMs = performance.now() - t0;
  return { outDir, tsFiles, dataFiles, assetFiles, elapsedMs };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const res = buildUiApp();
  console.log(
    `Built Screens app in ${res.elapsedMs.toFixed(0)} ms -> ${relative(ROOT, res.outDir)}/ ` +
      `(${res.tsFiles} .ts -> .js, ${res.assetFiles} app files, ${res.dataFiles} data files)`,
  );
}
