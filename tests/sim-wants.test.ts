// Wants and fears (docs/06 §3.3–3.4): weighed once a year from temperament,
// situation and what a person knows; nothing acts on them yet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { wantsYear } from '../src/sim/wants.ts';
import { remember } from '../src/sim/life.ts';
import { alive } from '../src/sim/people.ts';
import { TRAITS, type Person, type Rank } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';

function setup() {
  const w = createWorld('Wants Test');
  runYears(w, 10);
  const grown = (q: Person) => alive(q) && w.year - q.born >= 30 && w.year - q.born < 80;
  const p = w.living.find((q) => grown(q) && q.rooted && q.rank >= 2 && q.faction >= 0)!;
  for (const k of TRAITS) p.personality[k] = 50;
  p.memories = [];
  p.heartDemons = 0;
  return { w, p, grown };
}
const has = (list: { kind: string; target: number }[] | undefined, kind: string, target?: number) => !!list?.some((a) => a.kind === kind && (target === undefined || a.target === target));

test('the grown hold a few wants and fears; children hold none', () => {
  const w = createWorld('Wants Test');
  runYears(w, 29);
  const before = w.people.length; // everyone here when the year began has their own tick in it
  runYears(w, 1);
  const weighed = w.year - 1; // the year just run, in which each was weighed on their own tick
  const there = w.living.filter((p) => alive(p) && p.id < before);
  const grown = there.filter((p) => weighed - p.born >= T['want.age']);
  const young = there.filter((p) => weighed - p.born < T['want.age']);
  assert.ok(grown.length && young.length);
  assert.ok(grown.every((p) => p.wants && p.wants.length <= T['want.held'] && p.fears && p.fears.length <= T['fear.held']));
  assert.ok(young.every((p) => !p.wants && !p.fears));
  // Strongest first.
  for (const p of grown) for (let i = 1; i < p.wants!.length; i++) assert.ok(p.wants![i - 1].weight >= p.wants![i].weight);
});

test('cultivators want the next rank, the ambitious more; mortals do not', () => {
  const { w, p, grown } = setup();
  const mortal = w.living.find((q) => grown(q) && q.rank === 0)!;
  wantsYear(w, T);
  const before = p.wants!.find((a) => a.kind === 'rank')!.weight;
  assert.ok(!has(mortal.wants, 'rank'));
  p.personality.ambition = 90;
  wantsYear(w, T);
  assert.ok(p.wants!.find((a) => a.kind === 'rank')!.weight > before);
});

test('a grudge against someone within reach becomes a want of revenge on them', () => {
  const { w, p } = setup();
  p.personality.ruthlessness = 80;
  const weaker = w.living.find((q) => alive(q) && q.id !== p.id && q.rank < p.rank && q.faction !== p.faction)!;
  remember(T, p, { year: w.year, kind: 'killed_kin', person: weaker.id, faction: weaker.faction, weight: -60 });
  wantsYear(w, T);
  assert.ok(has(p.wants, 'revenge', weaker.id), JSON.stringify(p.wants));
  // The same grudge against someone two ranks above is not worth holding.
  const far = { ...weaker };
  weaker.rank = Math.min(6, p.rank + 2) as Rank;
  wantsYear(w, T);
  assert.ok(!has(p.wants, 'revenge', far.id));
});

test('one who wronged someone stronger and near fears them, and wants safety from them', () => {
  const { w, p } = setup();
  p.personality.prudence = 80;
  const enemy = w.living.find((q) => alive(q) && q.id !== p.id && q.rank > p.rank && (q.county === p.county || w.adjacency[p.county].includes(q.county)))
    ?? w.living.find((q) => alive(q) && q.id !== p.id && q.rank > p.rank)!;
  enemy.county = p.county;
  remember(T, enemy, { year: w.year, kind: 'humiliated', person: p.id, faction: p.faction, weight: -80 });
  wantsYear(w, T);
  assert.ok(has(p.fears, 'enemy', enemy.id), JSON.stringify(p.fears));
  assert.ok(has(p.wants, 'safety', enemy.id), JSON.stringify(p.wants));
});

test('hard times sharpen the greedy\'s want of wealth', () => {
  const { w, p } = setup();
  p.personality.greed = 90;
  const f = w.factions[p.faction];
  f.provision = 0;
  wantsYear(w, T);
  const easy = p.wants!.find((a) => a.kind === 'wealth')?.weight ?? 0;
  f.provision = -80;
  wantsYear(w, T);
  assert.ok((p.wants!.find((a) => a.kind === 'wealth')?.weight ?? 0) > easy);
});

test('heart demons are feared by cultivators, who face them at a breakthrough; not by mortals', () => {
  const { w, p, grown } = setup();
  const mortal = w.living.find((q) => grown(q) && q.rank === 0)!;
  p.heartDemons = 40;
  mortal.heartDemons = 40;
  wantsYear(w, T);
  assert.ok(has(p.fears, 'heart'));
  assert.ok(!has(mortal.fears, 'heart'));
});
