// Lists files changed outside an agent's lane (AGENTS.md).
//
//   node tools/check-lanes.mjs <lane>[,<lane>...] [base]
//
// lane: map | dashboard | news | voice | engine | fixes | sim, or several joined by commas for an agent that
// owns more than one (the news agent: news,voice,engine). base: the git ref to compare with (default: the
// merge-base with origin/claude/cool-franklin-askk9k). Exits 1 if anything is outside.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const LANES = {
  map: [/^src\/map\//, /^tests\/map\//, /^demo\/map\//, /^vendor\/atlas\//, /^docs\/map-notes\.md$/, /^package\.json$/],
  ui: [/^src\/ui\//, /^tests\/ui\//, /^app\//, /^android\//, /^ios\//, /^capacitor\.config\.(json|ts|js|mjs)$/, /^docs\/ui-notes\.md$/, /^package\.json$/, /^package-lock\.json$/],
  dashboard: [/^src\/dashboard\//, /^tests\/dashboard\//, /^docs\/dashboard-notes\.md$/, /^package\.json$/],
  news: [/^src\/sim\/news\//, /^tests\/news\//, /^tools\/news\//, /^data\/tuning\/news\.json$/, /^data\/content\/news\.json$/, /^docs\/news-notes\.md$/, /^package\.json$/, /^tools\/experiments\.json$/],
  voice: [/^src\/voice\//, /^src\/text\//, /^tests\/voice\//, /^tests\/text\//, /^data\/content\/lines\.json$/, /^tools\/voice\//, /^data\/tuning\/voice\.json$/, /^data\/content\/voice\.json$/, /^docs\/voice-notes\.md$/, /^package\.json$/, /^tools\/experiments\.json$/],
  engine: [/^src\/engine\//, /^tests\/engine\//, /^tools\/engine\//, /^docs\/engine-notes\.md$/, /^package\.json$/, /^tools\/experiments\.json$/],
  fixes: [/^src\/sim\/actions\//, /^src\/sim\/knowing\//, /^tests\/fixes\//, /^tools\/fixes\//, /^docs\/fixes-notes\.md$/, /^package\.json$/, /^tools\/experiments\.json$/, /^src\/sim\/(intel|economy|conflict|treasures)\.ts$/, /^src\/sim\/(factions|life|wants|journeys|chronicle|types|step)\.ts$/, /^data\/tuning\/sim\.json$/, /^data\/content\/chronicle\.json$/, /^tools\/engine\/golden\.json$/],
  sim: [/^src\/sim\/(?!news\/|actions\/|knowing\/)/, /^src\/rules\//, /^src\/ai\//, /^src\/contracts\//, /^tools\/(?!news\/|voice\/|engine\/|fixes\/)/, /^data\/(?!tuning\/(news|voice)\.json$|content\/(news|voice|lines)\.json$)/, /^tests\/[^/]+$/, /^docs\/[0-9][0-9]-/, /^README\.md$/, /^CLAUDE\.md$/, /^AGENTS\.md$/, /^package\.json$/, /^package-lock\.json$/, /^\.gitignore$/, /^tools\/engine\/golden\.json$/],
};

/** Files outside `lane`; several lanes may be given joined by commas ("news,voice"). */
export function outsideLane(lane, files) {
  const allowed = lane.split(',').flatMap((l) => {
    if (!LANES[l]) throw new Error(`unknown lane "${l}" (use: ${Object.keys(LANES).join(', ')})`);
    return LANES[l];
  });
  return files.filter((f) => !allowed.some((re) => re.test(f)));
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const [lane, baseArg] = process.argv.slice(2);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const base = baseArg ?? git('merge-base', 'HEAD', 'origin/claude/cool-franklin-askk9k');
  const files = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  const status = execFileSync('git', ['status', '--porcelain', '-uall'], { encoding: 'utf8' });
  const uncommitted = status.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, ''));
  const all = [...new Set([...files, ...uncommitted])].sort();
  const bad = outsideLane(lane, all);
  const lanes = lane.split(',');
  // package.json: other lanes may only add, change or remove their own scripts ("map:...", "news:...").
  // The screens lane also has "app:..." scripts and the dependencies (the owner approves each).
  if (!lanes.includes('sim') && all.includes('package.json')) {
    const strip = (text) => {
      const j = JSON.parse(text);
      const prefixes = lanes.flatMap((l) => (l === 'ui' ? ['ui', 'app'] : [l]));
      for (const k of Object.keys(j.scripts ?? {})) if (prefixes.some((l) => k === l || k.startsWith(`${l}:`))) delete j.scripts[k];
      if (lanes.includes('ui')) {
        delete j.dependencies;
        delete j.devDependencies;
      }
      return JSON.stringify(j);
    };
    let before = '{}';
    try {
      before = git('show', `${base}:package.json`);
    } catch {}
    if (strip(before) !== strip(readFileSync('package.json', 'utf8'))) bad.push(`package.json (changes other than ${lanes.map((l) => `"${l}:"`).join(', ')} scripts)`);
  }
  // tools/experiments.json: the news, voice, engine and fixes lanes may only add, change or remove entries for their own scripts (tools/news/, tools/voice/, tools/engine/, tools/fixes/).
  const own = lanes.filter((l) => l === 'news' || l === 'voice' || l === 'engine' || l === 'fixes');
  if (!lanes.includes('sim') && own.length && all.includes('tools/experiments.json')) {
    const strip = (text) => JSON.stringify(JSON.parse(text).experiments.filter((e) => !own.some((l) => e.file.startsWith(`tools/${l}/`))));
    let before = '{"experiments":[]}';
    try {
      before = git('show', `${base}:tools/experiments.json`);
    } catch {}
    if (strip(before) !== strip(readFileSync('tools/experiments.json', 'utf8'))) bad.push(`tools/experiments.json (changes other than entries for ${own.map((l) => `tools/${l}/`).join(', ')})`);
  }
  if (bad.length) {
    console.log(`Outside the ${lane} lane (AGENTS.md):\n${bad.map((f) => `  ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`All ${all.length} changed files are inside the ${lane} lane.`);
}
