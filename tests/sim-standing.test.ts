// A leader's standing comes from their record and is felt by each member as
// themself (docs/05 §5.6). The same rules hold for every leader.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { opinion } from '../src/sim/factions.ts';
import { admiration } from '../src/sim/standing.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { standing } from '../tools/standing.ts';

test('the young feel a leader\'s renown more than the old', () => {
  const w = createWorld('Standing Test A');
  runYears(w, 20);
  const f = w.factions.find((x) => x.ended < 0 && x.kind === 'order')!;
  const leader = w.people[f.leader];
  const members = w.living.filter((p) => p.faction === f.id && p.died < 0 && p.id !== leader.id && p.rank >= 1);
  const young = members.reduce((a, b) => (b.born > a.born ? b : a));
  const old = members.reduce((a, b) => (b.born < a.born ? b : a));
  young.personality.zeal = old.personality.zeal = 50;
  assert.ok(admiration(w, T, young) > admiration(w, T, old));
  f.tenure!.renown = 0;
  const [y0, o0] = [opinion(w, young, leader), opinion(w, old, leader)];
  f.tenure!.renown = 100;
  assert.ok(opinion(w, young, leader) - y0 > opinion(w, old, leader) - o0);
});

test('defeats breed plots and betrayal; victories breed devotion', () => {
  const sum = (renown: number) => {
    const out: Record<string, number> = {};
    for (const seed of ['Standing 1', 'Standing 2', 'Standing 3', 'Standing 4']) for (const [k, v] of Object.entries(standing(seed, 20, renown))) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  const glory = sum(T['renown.max']);
  const shame = sum(-T['renown.max']);
  assert.ok(glory.devotedPercent > shame.devotedPercent + 100, `devotion ${glory.devotedPercent} vs ${shame.devotedPercent}`);
  const strikes = (r: Record<string, number>) => r.schism + r.coup + r['coup.failed'];
  assert.ok(strikes(shame) > 2 * strikes(glory) + 2, `strikes ${strikes(shame)} after defeats vs ${strikes(glory)} after victories`);
});

test('a leader hears of a plot only from one who saw it and is loyal enough to them', async () => {
  const { seenBy, devoted } = await import('../src/sim/factions.ts');
  const { remember } = await import('../src/sim/life.ts');
  const { hear, heardLines } = await import('../src/sim/reports.ts');
  const w = createWorld('Standing Test B');
  runYears(w, 20);
  const f = w.factions.find((x) => x.ended < 0 && w.living.filter((p) => p.faction === x.id && p.died < 0 && p.id !== x.leader && p.rank >= 1 && w.year - p.born >= 16).length >= 3)!;
  const [by, q, s] = w.living.filter((p) => p.faction === f.id && p.died < 0 && p.id !== f.leader && p.rank >= 1 && w.year - p.born >= 16).slice(0, 3);
  for (const p of [by, q, s]) p.county = f.seat;
  by.personality.guile = 0;
  const plot = { by: by.id, against: f.leader, since: w.year, members: [by.id], aim: 'breakaway' as const };
  const sure = { ...T, 'plot.seenPercent': 100 };
  // Loved: the one who saw it is devoted, and tells.
  f.tenure!.renown = 100;
  remember(T, s, { year: w.year, kind: 'helped', person: f.leader, faction: f.id, weight: 100 });
  assert.ok(devoted(w, s, f));
  assert.equal(seenBy(w, sure, f, plot, q, [by, q, s], new Set([by.id]))?.id, s.id);
  // Livid: the plotters they saw are now their personal enemies.
  assert.ok(s.memories.some((m) => m.kind === 'conspired' && m.person === by.id));
  assert.ok(s.memories.some((m) => m.kind === 'conspired' && m.person === q.id));
  // Well enough disposed, but not enough to tell: they keep it to themself.
  const { loyaltyTo } = await import('../src/sim/bonds.ts');
  const lukewarm = { ...sure, 'plot.tellOpinion': loyaltyTo(w, s, w.people[f.leader], T) + 1 };
  assert.equal(seenBy(w, lukewarm, f, plot, q, [by, q, s], new Set([by.id])), null);
  // Hated: the one who saw it favours the plotter, and keeps quiet.
  f.tenure!.renown = -100;
  remember(T, s, { year: w.year, kind: 'humiliated', person: f.leader, faction: f.id, weight: -100 });
  remember(T, s, { year: w.year, kind: 'humiliated', person: f.leader, faction: f.id, weight: -100 });
  remember(T, s, { year: w.year, kind: 'helped', person: by.id, faction: f.id, weight: 100 });
  assert.equal(seenBy(w, sure, f, plot, q, [by, q, s], new Set([by.id])), null);
  // Nobody there to see it.
  s.county = (f.seat + 1) % w.counties.length;
  assert.equal(seenBy(w, sure, f, plot, q, [by, q, s], new Set([by.id])), null);
  // What the leader heard is kept a while, with who said it.
  hear(w, T, f, { kind: 'whisper', people: [by.id, q.id, s.id], faction: f.id });
  assert.match(heardLines(w, f).at(-1)!, /says .* have been seen together more than usual/);
  w.year += T['report.years'] + 1;
  hear(w, T, f, { kind: 'whisper', people: [q.id, by.id, s.id], faction: f.id });
  assert.equal(f.heard!.length, 1);
});
