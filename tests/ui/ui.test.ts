// Tests for the Screens (`ui`) lane (docs/16-screens-brief.md, AGENTS.md).
// Verifies strict read-only view compliance, zero omniscience leakage, deterministic
// stepping, live voice integration without world mutation, save/load round-trips,
// formatting helpers, and zero-Node-import browser builds.
// Never opens a browser or leaves any network port open.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GameSession, PRESET_SEEDS } from '../../src/ui/session.ts';
import {
  AUTOSAVE_SLOT_ID,
  createMemoryStorage,
  deleteSaveSlot,
  getSaveSlotPayload,
  listSaveSlots,
  loadSettings,
  putSaveSlot,
  saveSettings,
} from '../../src/ui/storage.ts';
import {
  describeFeelings,
  escapeHtml,
  formatHeardMeta,
  formatProvision,
  formatRank,
  formatStanding,
  houseInitials,
  seasonName,
} from '../../src/ui/format.ts';
import { buildUiApp } from '../../src/ui/build.mjs';
import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { saveWorld } from '../../src/engine/save.ts';
import { TICKS_PER_YEAR } from '../../src/sim/clock.ts';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('UI source enforces Screens lane boundaries (no direct truth reads, no Math.random, no bundled keys)', () => {
  const uiDir = join(ROOT, 'src/ui');
  const files = readdirSync(uiDir).filter((f) => f.endsWith('.ts') || f.endsWith('.mjs'));
  assert.ok(files.length >= 6);

  for (const file of files) {
    const raw = readFileSync(join(uiDir, file), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.equal(src.includes('Math.random'), false, `${file} must never use Math.random`);
    assert.equal(/\bsk-or-v1-/.test(raw), false, `${file} must never bundle API keys`);
    assert.equal(/\bw\.factions\b|\bworld\.factions\b/.test(src), false, `${file} must never read world.factions directly`);
    assert.equal(/\bw\.chronicle\b|\bworld\.chronicle\b/.test(src), false, `${file} must never read world.chronicle directly`);
    assert.equal(/\bw\.laws\b|\bworld\.laws\b/.test(src), false, `${file} must never read world.laws directly`);
    assert.equal(/\bw\.treasures\b|\bworld\.treasures\b/.test(src), false, `${file} must never read world.treasures directly`);
    if (file !== 'session.ts') {
      assert.equal(/\bw\.people\b|\bworld\.people\b/.test(src), false, `${file} must never read world.people directly`);
    }
  }
});

test('GameSession previews seeds, follows a house passively, and steps deterministically', () => {
  const s1 = new GameSession();
  const s2 = new GameSession();

  const preview = s1.previewSeed(PRESET_SEEDS[0]);
  assert.ok(preview.houses.length >= 3, 'seed preview should list starting houses');
  assert.ok(preview.countyCount > 0);

  const chosenId = preview.houses[0].id;
  const start1 = s1.newWorld(PRESET_SEEDS[0], chosenId);
  const start2 = s2.newWorld(PRESET_SEEDS[0], chosenId);

  assert.equal(start1.ownHouse?.id, chosenId);
  assert.equal(start1.ownHouse?.ours, true);
  assert.equal(start1.projection.factions.find((f) => f.id === chosenId)?.isPlayer, false, 'isPlayer stays false until acts exist');
  assert.equal(start1.roster.length, start2.roster.length);

  const adv1 = s1.advanceUntil('year');
  const adv2 = s2.advanceUntil('year');
  assert.equal(adv1.matched, true);
  assert.equal(adv1.ticksAdvanced, TICKS_PER_YEAR);
  assert.equal(adv2.ticksAdvanced, TICKS_PER_YEAR);

  const after1 = s1.snapshot()!;
  const after2 = s2.snapshot()!;
  assert.equal(after1.year, 1);
  assert.equal(after1.year, after2.year);
  assert.equal(after1.tick, after2.tick);
  assert.deepEqual(after1.roster.map((p) => p.id), after2.roster.map((p) => p.id));
  assert.deepEqual(after1.heard.map((h) => h.id), after2.heard.map((h) => h.id));
});

test('GameSession enforces subjective views and refuses unknown people', () => {
  const s = new GameSession();
  const snap = s.newWorld('Jade Moon', 0);
  s.advanceUntil('year');
  const after = s.snapshot()!;

  // Our own people show temperament & wants.
  const ownId = after.roster[0].id;
  const ownView = s.getPersonView(ownId)!;
  assert.equal(ownView.ours, true);
  assert.ok(ownView.temperament !== null);
  assert.ok(Array.isArray(ownView.wants));

  // Outsiders never leak temperament, wants, role, or away status.
  for (const outsider of after.knownPeople.slice(0, 15)) {
    const pv = s.getPersonView(outsider.id)!;
    assert.equal(pv.ours, false);
    assert.equal(pv.temperament, null);
    assert.equal(pv.wants, null);
    assert.equal(pv.role, null);
    assert.equal(pv.away, null);
  }

  // Non-existent / unknown person ids return null.
  assert.equal(s.getPersonView(999999), null);
  assert.equal(s.getHouseView(999999), null);
  assert.ok(snap.projection.knowledge.length > 0);
});

test('GameSession speaks via offline template voice without mutating world state', async () => {
  const s = new GameSession();
  s.newWorld('Crimson Winter', 0);
  s.advanceUntil('year');

  const beforeSave = s.exportSave('check');
  const snap = s.snapshot()!;
  const speakerId = snap.roster[0].id;

  const res = await s.speakWith(speakerId, { kind: 'self' }, { mode: 'template' });
  assert.ok(res !== null);
  assert.equal(res.reply.source, 'template');
  assert.ok(res.reply.line.length > 5);

  // Unknown speaker is refused cleanly.
  const denied = await s.speakWith(999999, { kind: 'self' }, { mode: 'template' });
  assert.equal(denied, null);

  // Speaking must write zero world state (identical serialized sim save).
  const afterSave = s.exportSave('check');
  assert.equal(JSON.parse(beforeSave).simSave, JSON.parse(afterSave).simSave);
});

test('Save/load round-trip works for both UI envelopes and raw engine saveWorld files', () => {
  const s1 = new GameSession();
  s1.newWorld('Ashen Peak', 0);
  s1.advanceUntil('year');
  const snapBefore = s1.snapshot()!;
  const envelope = s1.exportSave('Year 1 Checkpoint');

  const s2 = new GameSession();
  const snapLoaded = s2.importSave(envelope);
  assert.equal(snapLoaded.year, snapBefore.year);
  assert.equal(snapLoaded.tick, snapBefore.tick);
  assert.equal(snapLoaded.houseId, snapBefore.houseId);
  assert.equal(snapLoaded.ownHouse?.name, snapBefore.ownHouse?.name);
  assert.deepEqual(snapLoaded.roster.map((p) => p.id), snapBefore.roster.map((p) => p.id));

  // Also load a raw `saveWorld(w)` directly without a UI envelope.
  const rawWorld = createWorld('Silent Pine');
  runYears(rawWorld, 1);
  const rawText = saveWorld(rawWorld);
  const s3 = new GameSession();
  const snapRaw = s3.importSave(rawText);
  assert.equal(snapRaw.year, 1);
  assert.equal(snapRaw.seedLabel, 'Silent Pine');
});

test('Storage persists settings and save slots cleanly via injected memory store', () => {
  const store = createMemoryStorage();
  assert.deepEqual(loadSettings(store), { theme: 'day', reducedMotion: false, voiceMode: 'template' });

  saveSettings({ theme: 'night', reducedMotion: true, voiceMode: 'model' }, store);
  assert.deepEqual(loadSettings(store), { theme: 'night', reducedMotion: true, voiceMode: 'model' });

  putSaveSlot(
    AUTOSAVE_SLOT_ID,
    { label: 'Autosave', seedLabel: 'Jade Moon', year: 3, term: 4, houseId: 0, houseName: 'Sable Family', savedAt: '2026-12-15T00:00:00Z', isAuto: true },
    '{"dummy":1}',
    store,
  );
  putSaveSlot(
    'slot-1',
    { label: 'Manual 1', seedLabel: 'Jade Moon', year: 4, term: 8, houseId: 0, houseName: 'Sable Family', savedAt: '2026-12-15T01:00:00Z' },
    '{"dummy":2}',
    store,
  );
  const slots = listSaveSlots(store);
  assert.equal(slots.length, 2);
  assert.equal(slots[0].id, AUTOSAVE_SLOT_ID, 'autosave sorts first');
  assert.equal(getSaveSlotPayload('slot-1', store), '{"dummy":2}');

  deleteSaveSlot('slot-1', store);
  assert.equal(listSaveSlots(store).length, 1);
});

test('Pure formatters handle all rank knowledge states, feelings, provisions, and HTML escaping', () => {
  assert.equal(formatRank({ rank: 3, level: 5, farBeyond: false, certainty: 100, source: 'own', year: 12 }).badgeClass, 'rank-own');
  assert.equal(formatRank({ rank: 4, level: null, farBeyond: false, certainty: 80, source: 'seen', year: 11 }).badgeClass, 'rank-seen');
  assert.equal(formatRank({ rank: 2, level: null, farBeyond: false, certainty: 55, source: 'heard', year: 10 }).badgeClass, 'rank-heard');
  assert.equal(formatRank({ rank: null, level: null, farBeyond: true, certainty: 65, source: 'seen', year: 12 }).badgeClass, 'rank-beyond');
  assert.equal(formatRank({ rank: null, level: null, farBeyond: false, certainty: 0, source: 'unknown', year: null }).badgeClass, 'rank-unknown');

  const chips = describeFeelings({ affection: 60, trust: 50, respect: 30, fear: 0, resentment: 0, gratitude: 0 });
  assert.ok(chips.some((c) => c.label === 'Deeply fond'));

  assert.equal(formatProvision(60).tone, 'good');
  assert.equal(formatProvision(-50).tone, 'bad');
  assert.equal(formatStanding(55).tone, 'good');
  assert.equal(formatStanding(-60).tone, 'bad');
  assert.equal(seasonName(0), 'early spring');
  assert.equal(seasonName(24), 'early spring');
  assert.equal(seasonName(23), 'late winter');
  assert.equal(houseInitials('Moon Hall'), 'MH');
  assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');

  const hm = formatHeardMeta({
    id: 1,
    kind: 'rise',
    year: 20,
    heard: 21,
    county: 3,
    person: 5,
    faction: 1,
    rank: 5,
    farBeyond: true,
    certainty: 60,
    hops: 2,
    text: 'Word of a great rise.',
  });
  assert.equal(hm.isHearsay, true);
  assert.equal(hm.isOmen, true);
  assert.equal(hm.category, 'Rank');
});

test('Browser build emits complete offline bundle with zero node:* imports', () => {
  const tempOut = mkdtempSync(join(tmpdir(), 'sim-ui-build-'));
  try {
    const res = buildUiApp(tempOut);
    assert.ok(res.tsFiles >= 50);
    assert.ok(existsSync(join(tempOut, 'index.html')));
    assert.ok(existsSync(join(tempOut, 'styles.css')));
    assert.ok(existsSync(join(tempOut, 'src/ui/main.js')));

    assert.ok(existsSync(join(tempOut, 'src/map/map-view.js')));
    assert.ok(existsSync(join(tempOut, 'vendor/atlas/src/renderer/webgl-renderer.js')));
    assert.ok(!existsSync(join(tempOut, 'src/ui/map-view.js')));
    assert.ok(existsSync(join(tempOut, 'src/rules/skill.js')), 'the default ruleset is bundled');
    assert.match(readFileSync(join(tempOut, 'src/ui/app.js'), 'utf8'), /from ['"]\.\.\/map\/map-view\.js['"]/);
    assert.match(readFileSync(join(tempOut, 'src/ui/session.js'), 'utf8'), /from ['"]\.\.\/map\/adapter\.js['"]/);

    // Verify zero `node:` imports anywhere inside built browser JS files.
    const checkDir = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) checkDir(full);
        else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
          const text = readFileSync(full, 'utf8');
          assert.equal(/from\s*['"]node:/.test(text), false, `built browser file must not import node:*: ${full}`);
        }
      }
    };
    checkDir(join(tempOut, 'src'));
    checkDir(join(tempOut, 'tools'));
  } finally {
    rmSync(tempOut, { recursive: true, force: true });
  }
});
