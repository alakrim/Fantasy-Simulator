// The simulation core: determinism, integer state, consistency, and the
// north-star property that behaviour comes from the people in charge.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import type { World, Personality } from '../src/sim/types.ts';

test('the same seed gives the same history; another seed does not', () => {
  const a = createWorld('Test Seed A');
  const b = createWorld('Test Seed A');
  const c = createWorld('Test Seed C');
  runYears(a, 40);
  runYears(b, 40);
  runYears(c, 40);
  assert.equal(a.hashes.length, 40);
  assert.deepEqual(a.hashes, b.hashes);
  assert.notEqual(a.hashes[39], c.hashes[39]);
  assert.equal(a.chronicle.length, b.chronicle.length);
});

function nonIntegers(value: unknown, path: string, out: string[]): void {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) out.push(`${path} = ${value}`);
  } else if (Array.isArray(value)) value.forEach((v, i) => nonIntegers(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) nonIntegers(v, `${path}.${k}`, out);
}

test('state stays integer and consistent over a century', () => {
  const w = createWorld('Test Seed B');
  runYears(w, 100);
  const bad: string[] = [];
  nonIntegers({ people: w.people, factions: w.factions, counties: w.counties, stats: w.stats }, 'w', bad);
  assert.deepEqual(bad.slice(0, 5), []);
  for (const p of w.people) {
    if (!alive(p)) continue;
    if (p.faction >= 0) assert.equal(w.factions[p.faction].ended, -1, `${p.id} belongs to an ended faction`);
    if (p.spouse >= 0 && alive(w.people[p.spouse])) assert.equal(w.people[p.spouse].spouse, p.id, `${p.id}'s marriage is one-sided`);
    assert.ok(p.rank >= 0 && p.rank <= 6);
  }
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const leader = w.people[f.leader];
    // Succession happens at the turn of the year, so a leader who fell this past year may still hold the seat.
    assert.ok(alive(leader) || leader.died >= w.year - 1, `${f.name} is led by someone long dead`);
    assert.equal(leader.faction, f.id, `${f.name} is led by someone outside it`);
    for (const r of Object.values(f.relations)) assert.ok(r.value >= -100 && r.value <= 100);
  }
  for (const c of w.counties) if (c.owner >= 0) assert.equal(w.factions[c.owner].ended, -1, `county ${c.id} held by an ended faction`);
  for (const p of w.living) assert.ok(p.died < 0 || p.died === w.year - 1 || p.died === w.year, 'the living list holds the long dead');
});

/**
 * The north star (docs/00): the same factions, in the same world, at the same
 * moment, behave differently when different people lead them. Nothing in the
 * rules names a kind of faction; only the leaders' temperaments differ here.
 */
test('a faction follows the temperament of whoever leads it', () => {
  const hawk: Partial<Personality> = { ambition: 90, ruthlessness: 90, greed: 80, pride: 80, prudence: 10 };
  const dove: Partial<Personality> = { ambition: 15, ruthlessness: 10, greed: 20, pride: 20, prudence: 90 };
  const aggressive = (w: World, from: number) => {
    let n = 0;
    for (const e of w.chronicle) if (e.year >= from && (e.kind === 'war.declared' || e.kind === 'raid' || e.kind === 'raid.repelled' || e.kind.startsWith('battle.'))) n++;
    return n;
  };
  let hawks = 0;
  let doves = 0;
  for (const seed of ['Leader Test 1', 'Leader Test 2', 'Leader Test 3']) {
    const base = createWorld(seed);
    runYears(base, 30);
    const from = base.year;
    const runWith = (temper: Partial<Personality>) => {
      const w: World = structuredClone(base);
      // Every leader, and only the leaders, take on the temperament for as long as they lead.
      for (const f of w.factions) if (f.ended < 0 && f.leader >= 0) Object.assign(w.people[f.leader].personality, temper);
      runYears(w, 30);
      return aggressive(w, from);
    };
    hawks += runWith(hawk);
    doves += runWith(dove);
  }
  assert.ok(hawks > doves * 2, `hawkish leaders fought ${hawks} times, dovish leaders ${doves}`);
});
