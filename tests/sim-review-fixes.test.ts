// Fixes from the independent review of 16 Dec: each test pins one bug that was found and fixed.
//
// - The AI client loaded its settings with a Node file read, which threw in the app.
// - `opinion` and `devoted` read the default tuning, not the world's.
// - `regard` weighed a stranger's true rank, not the rank they show.
// - Work pay went first to whoever came first in the list.
// - The screens labelled wants the simulation does not have.
// - Save slots past the sixteenth left their saves in storage, unseen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../src/sim/world.ts';
import { alive, members } from '../src/sim/people.ts';
import { devoted, opinion } from '../src/sim/factions.ts';
import { loyaltyTo, regard } from '../src/sim/bonds.ts';
import { shareOut } from '../src/sim/economy.ts';
import { WANTS } from '../src/sim/wants.ts';
import { loadAiConfig } from '../src/ai/client.ts';
import { WANT_LABELS } from '../src/ui/format.ts';
import { createMemoryStorage, listSaveSlots, putSaveSlot, type StorageLike } from '../src/ui/storage.ts';
import { TRAITS, type Person, type World } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T, t } from '../src/sim/tuning.ts';

test('the AI client loads its settings without reading files, so it runs in the app', () => {
  const src = readFileSync(new URL('../src/ai/client.ts', import.meta.url), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(src), 'client.ts imports nothing from Node');
  const a = loadAiConfig();
  assert.ok(a.model && a.order.length > 0);
  a.order.length = 0;
  assert.ok(loadAiConfig().order.length > 0, 'each call gets its own copy');
});

test('opinion and devotion read the tuning they are given', () => {
  const w = createWorld('Review Tuning');
  const f = w.factions.find((g) => g.leader >= 0 && members(w, g.id).length >= 3)!;
  const leader = w.people[f.leader];
  const q = members(w, f.id).find((p) => p.id !== f.leader)!;
  const warmer = { ...T, 'opinion.alike': t(T, 'opinion.alike') + 30 };
  assert.ok(opinion(w, q, leader, warmer) > opinion(w, q, leader, T), 'a warmer tuning warms opinion');
  const loyalty = loyaltyTo(w, q, leader, T);
  assert.equal(devoted(w, q, f, { ...T, 'devotion.threshold': loyalty }), true);
  assert.equal(devoted(w, q, f, { ...T, 'devotion.threshold': loyalty + 1 }), false);
});

/** Two grown strangers of no house, with no memories of each other. */
function strangers(seed: string): { w: World; x: Person; y: Person } {
  const w = createWorld(seed);
  const [x, y] = w.living.filter((p) => alive(p) && w.year - p.born >= 20 && p.spouse < 0 && p.father < 0 && p.mother < 0).slice(0, 2);
  for (const p of [x, y]) {
    p.faction = -1;
    p.memories = [];
    p.bonds = undefined;
    for (const k of TRAITS) p.personality[k] = 50;
  }
  return { w, x, y };
}

/** Make `p` hide their strength, or show it. */
function hiding(p: Person, hide: boolean): void {
  p.personality.prudence = hide ? 100 : 0;
  p.personality.guile = hide ? 100 : 0;
  p.personality.pride = hide ? 0 : 100;
}

test("a stranger's strength is weighed as seen: veiled if hidden, 'far beyond' past one's reading", () => {
  const { w, x, y } = strangers('Review Regard');
  const per = t(T, 'bond.respectPerRank');
  const readable = t(T, 'news.perception.rankGap');
  const respect = () => regard(w, x, y, T).respect;
  x.rank = 1;
  // Far beyond: seen as one past what x can read, not as they are.
  y.rank = x.rank + readable + 3;
  hiding(y, false);
  assert.equal(respect(), Math.min(100, (readable + 1) * per));
  // Hidden within reach: the veiled rank.
  y.rank = x.rank + readable + 1;
  hiding(y, true);
  const veiled = Math.max(1, y.rank - t(T, 'news.hide.levelsDown'));
  assert.ok(veiled <= x.rank + readable, 'the test needs the veil to bring them within reach');
  assert.equal(respect(), Math.max(0, veiled - x.rank) * per);
  // One's own house knows them as they are.
  const f = w.factions.find((g) => g.ended < 0 && g.leader >= 0)!;
  x.faction = f.id;
  y.faction = f.id;
  assert.equal(respect(), Math.min(100, (y.rank - x.rank) * per));
});

test('a short purse pays each worker the same part of their due, whatever the order', () => {
  assert.deepEqual(shareOut([10, 20, 30], 100), [10, 20, 30]);
  assert.deepEqual(shareOut([10, 20, 30], 30), [5, 10, 15]);
  assert.deepEqual(shareOut([30, 20, 10], 30), [15, 10, 5]);
  assert.deepEqual(shareOut([10, 10], 0), [0, 0]);
  const paid = shareOut([7, 11, 13], 20);
  assert.ok(paid.reduce((a, b) => a + b, 0) <= 20, 'never more than the purse');
});

test('every want the simulation holds has a label on screen', () => {
  for (const kind of WANTS) assert.ok(WANT_LABELS[kind], `no label for ${kind}`);
  for (const kind of Object.keys(WANT_LABELS)) assert.ok((WANTS as readonly string[]).includes(kind), `label for a want that does not exist: ${kind}`);
});

const meta = (i: number) => ({ label: `s${i}`, seedLabel: 'seed', year: i, term: 0, houseId: 0, houseName: 'House', savedAt: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z` });

test('a save slot that falls off the list takes its save with it', () => {
  const all = new Map<string, string>();
  const store: StorageLike = { getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) };
  for (let i = 0; i < 20; i++) putSaveSlot(`slot-${i}`, meta(i), `payload ${i}`, store);
  assert.equal(listSaveSlots(store).length, 16);
  assert.equal([...all.keys()].filter((k) => k.includes('.slot.')).length, 16, 'no save is kept that no slot points to');
});

test('a save that cannot be stored throws and changes nothing', () => {
  const base = createMemoryStorage();
  putSaveSlot('slot-a', meta(1), 'old', base);
  const full: StorageLike = { ...base, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.throws(() => putSaveSlot('slot-b', meta(2), 'new', full));
  assert.deepEqual(listSaveSlots(base).map((s) => s.id), ['slot-a']);
  assert.equal(base.getItem('fcg.ui.saves.slot.v1.slot-b'), null);
  // The save fits but the list does not: the save is taken back out.
  let writes = 0;
  const half: StorageLike = { ...base, setItem: (k, v) => { if (++writes > 1) throw new Error('QuotaExceededError'); base.setItem(k, v); } };
  assert.throws(() => putSaveSlot('slot-c', meta(3), 'new', half));
  assert.equal(base.getItem('fcg.ui.saves.slot.v1.slot-c'), null);
});
