// Exports a single self-contained offline HTML file of the Tuning Dashboard
// (`npm run dashboard:export`) with all current data/tuning/*.json parameters
// and tools/experiments.json embedded inside.
//
// Zero dependencies, zero external network requests. Opens with one click in
// any desktop or mobile browser, and exports changed numbers for AI workers.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAllTuning } from './tuning-store.mjs';
import { loadExperimentsManifest } from './runner.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_ROOT = resolve(HERE, '..', '..');

function safeInlineJson(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e');
}

function stripLocalImportsAndExports(source) {
  return source
    .replace(/^import\s+[^;]+from\s+['"]\.\/[^'"]+['"];\s*$/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gm, '');
}

/**
 * Builds a single self-contained HTML string bundling the dashboard UI and
 * current tuning/experiments data.
 */
export function buildStandaloneHtml({
  rootDir = DEFAULT_ROOT,
  tuningDir = join(rootDir, 'data', 'tuning'),
  publicDir = join(HERE, 'public'),
} = {}) {
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const css = readFileSync(join(publicDir, 'styles.css'), 'utf8');
  const markdownJs = stripLocalImportsAndExports(readFileSync(join(publicDir, 'markdown.js'), 'utf8'));
  const chartsJs = stripLocalImportsAndExports(readFileSync(join(publicDir, 'charts.js'), 'utf8'));
  const probabilitiesJs = stripLocalImportsAndExports(readFileSync(join(publicDir, 'probabilities.js'), 'utf8'));
  const appJs = stripLocalImportsAndExports(readFileSync(join(publicDir, 'app.js'), 'utf8'));

  const bundle = {
    generatedAt: new Date().toISOString(),
    tuning: loadAllTuning(tuningDir),
    experiments: loadExperimentsManifest(rootDir),
  };

  const inlineScript = [
    `window.__DASHBOARD_STATIC__ = ${safeInlineJson(bundle)};`,
    markdownJs,
    chartsJs,
    probabilitiesJs,
    appJs,
  ].join('\n\n');

  const safeCss = css.replace(/<\/style>/gi, '<\\/style>');
  const safeJs = inlineScript.replace(/<\/script>/gi, '<\\/script>');

  return html
    .replace('<link rel="stylesheet" href="/styles.css">', `<style>\n${safeCss}\n</style>`)
    .replace('<script type="module" src="/app.js"></script>', `<script type="module">\n${safeJs}\n</script>`);
}

function parseOutPath(argv) {
  const idx = argv.indexOf('--out');
  if (idx >= 0 && argv[idx + 1]) return resolve(argv[idx + 1]);
  return join(tmpdir(), 'fantasy-simulator-tuning-dashboard.html');
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const outPath = parseOutPath(process.argv.slice(2));
  const output = buildStandaloneHtml();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, output, 'utf8');
  console.log(`Exported standalone Tuning Dashboard (${Math.round(Buffer.byteLength(output, 'utf8') / 1024)} KB) to:`);
  console.log(`  ${outPath}`);
}
