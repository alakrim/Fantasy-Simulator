// What the heights need (owner's answer 1, docs/05 §6.3): rare treasures and few
// seats. The same rules hold for every cultivator.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { cultivate } from '../src/sim/cultivation.ts';
import { seatGate, takeSeat, treasureYear } from '../src/sim/treasures.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import type { Element, Person, World } from '../src/sim/types.ts';

const give = (w: World, p: Person, element: Element, holder = p.id) => {
  const list = (w.treasures ??= []);
  const tr = { id: list.length, element, county: p.county, appeared: w.year, holder, keeper: -1, used: false };
  list.push(tr);
  return tr;
};

const expert = (p: Person, level = 1) => {
  p.rank = 4;
  p.level = level;
  p.progress = 1000;
  p.method ??= 'fire';
  p.rooted = true;
};

test('from Spirit Refinement up, a level needs a treasure of one\'s own element', () => {
  const w = createWorld('Treasure Test A');
  const p = w.living.find((x) => x.died < 0 && x.faction >= 0 && x.rank >= 2)!;
  expert(p);
  cultivate(w, T);
  assert.equal(p.level, 1, 'no treasure: the level does not open');
  const other = p.method === 'water' ? 'fire' : 'water';
  give(w, p, other);
  cultivate(w, T);
  assert.equal(p.level, 1, 'a treasure of another element does not help');
  const tr = give(w, p, p.method!);
  cultivate(w, T);
  assert.equal(p.level, 2);
  assert.ok(tr.used, 'the treasure is used up');
});

test('a treasure lying unclaimed is not handed to anyone: it must be gone for (journeys.ts)', () => {
  const w = createWorld('Treasure Test B');
  runYears(w, 5);
  const p = w.living.find((x) => x.died < 0 && x.faction >= 0 && w.year - x.born >= 20)!;
  expert(p);
  p.method = 'thunder';
  const tr = give(w, p, 'thunder', -1);
  treasureYear(w, T);
  assert.equal(tr.holder, -1, 'it lies where it is');
  assert.ok(!w.chronicle.some((e) => e.kind === 'treasure.found'));
});

test('seats: one main seat while it is free; lesser seats by the main holder\'s leave; Return to the Void needs the main seat', () => {
  const w = createWorld('Treasure Test C');
  const ps = w.living.filter((x) => x.died < 0).slice(0, 5);
  for (const p of ps) {
    expert(p, 6);
    p.method = 'ice';
  }
  const [first, liked, disliked, third, fourth] = ps;
  assert.equal(seatGate(w, T, first, 5), 'main');
  takeSeat(w, first, 'main');
  assert.equal(seatGate(w, T, first, 6), 'none', 'the main holder may go on');
  // The main holder's opinion decides the lesser seats.
  first.memories.push({ year: w.year, kind: 'helped', person: liked.id, faction: liked.faction, weight: 100 });
  first.memories.push({ year: w.year, kind: 'betrayed', person: disliked.id, faction: disliked.faction, weight: -100 });
  assert.equal(seatGate(w, T, liked, 5), 'lesser');
  assert.equal(seatGate(w, T, disliked, 5), null);
  assert.ok(disliked.memories.some((m) => m.kind === 'refused_seat' && m.person === first.id), 'the refused remember it');
  takeSeat(w, liked, 'lesser');
  first.memories.push({ year: w.year, kind: 'helped', person: third.id, faction: third.faction, weight: 100 });
  first.memories.push({ year: w.year, kind: 'helped', person: fourth.id, faction: fourth.faction, weight: 100 });
  takeSeat(w, third, 'lesser');
  assert.equal(seatGate(w, T, fourth, 5), null, `only ${T['seat.lesser']} lesser seats`);
  assert.equal(seatGate(w, T, liked, 6), null, 'a lesser seat does not open Return to the Void');
});
