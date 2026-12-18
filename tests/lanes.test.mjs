import test from 'node:test';
import assert from 'node:assert/strict';
import { outsideLane } from '../tools/check-lanes.mjs';

test('lanes: the map agent stays in its lane, the simulation agent in its own', () => {
  assert.deepEqual(outsideLane('map', ['src/map/render.ts', 'tests/map/geo.test.mjs', 'vendor/atlas/atlas-sdk.js', 'docs/map-notes.md']), []);
  assert.deepEqual(outsideLane('map', ['src/contracts/map.ts', 'src/sim/world.ts', 'tests/laws.test.mjs', 'docs/04-map-requirements.md']), ['src/contracts/map.ts', 'src/sim/world.ts', 'tests/laws.test.mjs', 'docs/04-map-requirements.md']);
  assert.deepEqual(outsideLane('sim', ['src/map/render.ts', 'tests/map/x.test.mjs', 'docs/map-notes.md']), ['src/map/render.ts', 'tests/map/x.test.mjs', 'docs/map-notes.md']);
  assert.deepEqual(outsideLane('sim', ['src/sim/world.ts', 'src/contracts/map.ts', 'tests/sim.test.ts', 'src/ai/client.ts', 'data/ai.json']), []);
  assert.deepEqual(outsideLane('news,voice', ['src/ai/client.ts', 'data/ai.json']), ['src/ai/client.ts', 'data/ai.json']);
  assert.deepEqual(outsideLane('sim', ['src/dashboard/server.mjs', 'tests/dashboard/save.test.mjs', 'docs/dashboard-notes.md']), ['src/dashboard/server.mjs', 'tests/dashboard/save.test.mjs', 'docs/dashboard-notes.md']);
});

test('lanes: the news agent stays in its own lane, and the simulation agent out of it', () => {
  const news = ['src/sim/news/index.ts', 'tests/news/seen.test.ts', 'tools/news/spread.ts', 'data/tuning/news.json', 'data/content/news.json', 'docs/news-notes.md', 'tools/experiments.json'];
  assert.deepEqual(outsideLane('news', news), []);
  assert.deepEqual(outsideLane('news', ['src/sim/step.ts', 'src/sim/types.ts', 'data/tuning/sim.json', 'tests/sim-world.test.ts', 'docs/08-news-brief.md', 'tools/temper.ts']), ['src/sim/step.ts', 'src/sim/types.ts', 'data/tuning/sim.json', 'tests/sim-world.test.ts', 'docs/08-news-brief.md', 'tools/temper.ts']);
  assert.deepEqual(outsideLane('sim', news), news.filter((f) => f !== 'tools/experiments.json'));
  assert.deepEqual(outsideLane('sim', ['src/sim/newsletter.ts', 'data/tuning/sim.json', 'tools/temper.ts']), []);
});

test('lanes: the engine lane is the news agent\'s too, and the simulation agent stays out of it', () => {
  const engine = ['src/engine/save.ts', 'tests/engine/save.test.ts', 'tools/engine/golden.ts', 'tools/engine/golden.json', 'docs/engine-notes.md', 'tools/experiments.json'];
  assert.deepEqual(outsideLane('engine', engine), []);
  assert.deepEqual(outsideLane('news,voice,engine', [...engine, 'src/voice/frame.ts', 'src/sim/news/index.ts']), []);
  assert.deepEqual(outsideLane('engine', ['src/sim/step.ts', 'src/sim/tuning.ts', 'tools/rng.mjs', 'docs/11-engine-brief.md', '.gitignore']), ['src/sim/step.ts', 'src/sim/tuning.ts', 'tools/rng.mjs', 'docs/11-engine-brief.md', '.gitignore']);
  // The golden hashes are re-recorded by script (`npm run engine:golden -- --update`) by whoever changes the world on purpose.
  assert.deepEqual(outsideLane('sim', engine), engine.filter((f) => f !== 'tools/experiments.json' && f !== 'tools/engine/golden.json'));
});

test('lanes: the voice level has its own lane; the news agent, who owns it too, may check both at once', () => {
  const voice = ['src/voice/frame.ts', 'tests/voice/frame.test.ts', 'tools/voice/ask.ts', 'data/tuning/voice.json', 'data/content/voice.json', 'docs/voice-notes.md', 'tools/experiments.json'];
  assert.deepEqual(outsideLane('voice', voice), []);
  assert.deepEqual(outsideLane('voice', ['src/sim/news/index.ts', 'src/sim/step.ts', 'docs/09-voice-brief.md']), ['src/sim/news/index.ts', 'src/sim/step.ts', 'docs/09-voice-brief.md']);
  assert.deepEqual(outsideLane('news,voice', [...voice, 'src/sim/news/index.ts', 'tests/news/seen.test.ts']), []);
  assert.deepEqual(outsideLane('news,voice', ['src/sim/factions.ts', 'data/tuning/sim.json']), ['src/sim/factions.ts', 'data/tuning/sim.json']);
  assert.deepEqual(outsideLane('sim', voice), voice.filter((f) => f !== 'tools/experiments.json'));
  assert.throws(() => outsideLane('news,nowhere', []));
});

test('lanes: the dashboard agent stays in its own lane, and never commits tuning values', () => {
  assert.deepEqual(outsideLane('dashboard', ['src/dashboard/server.mjs', 'src/dashboard/page/index.html', 'tests/dashboard/save.test.mjs', 'docs/dashboard-notes.md']), []);
  assert.deepEqual(outsideLane('dashboard', ['data/tuning/sim.json', 'src/sim/tuning.ts', 'tools/experiments.json', 'src/map/render.ts', 'docs/07-dashboard-brief.md']), ['data/tuning/sim.json', 'src/sim/tuning.ts', 'tools/experiments.json', 'src/map/render.ts', 'docs/07-dashboard-brief.md']);
});

test('lanes: the fixes lane (the news agent\'s) has its own files, files on loan and files shared with the simulation agent', () => {
  const own = ['src/sim/actions/action.ts', 'src/sim/knowing/store.ts', 'tests/fixes/elixir.test.ts', 'tools/fixes/wealth.ts', 'docs/fixes-notes.md', 'tools/experiments.json'];
  const lent = ['src/sim/intel.ts', 'src/sim/economy.ts', 'src/sim/conflict.ts', 'src/sim/treasures.ts'];
  const shared = ['src/sim/factions.ts', 'src/sim/cultivation.ts', 'src/sim/life.ts', 'src/sim/wants.ts', 'src/sim/journeys.ts', 'src/sim/chronicle.ts', 'src/sim/types.ts', 'src/sim/step.ts', 'data/tuning/sim.json', 'data/content/chronicle.json', 'tools/engine/golden.json'];
  assert.deepEqual(outsideLane('fixes', [...own, ...lent, ...shared]), []);
  assert.deepEqual(outsideLane('news,voice,engine,fixes', [...own, 'src/sim/news/index.ts', 'src/voice/frame.ts', 'src/engine/save.ts']), []);
  // Not the rest of the simulation, nor its docs.
  const not = ['src/sim/people.ts', 'src/sim/grudges.ts', 'src/sim/tuning.ts', 'tools/rng.mjs', 'tests/sim-speed.test.ts', 'docs/14-relationships.md', 'AGENTS.md'];
  assert.deepEqual(outsideLane('fixes', not), not);
  // The simulation agent may still change the shared files (the functions it has named).
  assert.deepEqual(outsideLane('sim', shared), []);
  assert.deepEqual(outsideLane('sim', own), own.filter((f) => f !== 'tools/experiments.json'));
});

test('lanes: the screens agent has the screens and the app shell, and reads the simulation only', () => {
  const own = ['src/ui/roster.ts', 'tests/ui/roster.test.ts', 'app/index.html', 'android/app/build.gradle', 'ios/App/Podfile', 'capacitor.config.json', 'capacitor.config.ts', 'docs/ui-notes.md', 'package.json', 'package-lock.json'];
  assert.deepEqual(outsideLane('ui', own), []);
  const not = ['src/sim/views.ts', 'src/contracts/screens.ts', 'src/map/render.ts', 'src/engine/save.ts', 'src/voice/frame.ts', 'data/tuning/sim.json', 'docs/16-screens-brief.md', 'AGENTS.md', 'tools/experiments.json'];
  assert.deepEqual(outsideLane('ui', not), not);
  assert.deepEqual(outsideLane('sim', ['src/ui/roster.ts', 'tests/ui/a.test.ts', 'app/index.html', 'docs/ui-notes.md']), ['src/ui/roster.ts', 'tests/ui/a.test.ts', 'app/index.html', 'docs/ui-notes.md']);
});
