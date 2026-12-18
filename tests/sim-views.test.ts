// What one house knows, for the screens (src/sim/views.ts, src/contracts/screens.ts): its own
// people as they are, others only as seen or heard, and never another's feelings, temperament or
// wants. Pure: reading views changes nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { members } from '../src/sim/people.ts';
import { housesKnownTo, houseView, peopleKnownTo, personView, rosterOf } from '../src/sim/views.ts';
import { factionKnownPeople } from '../src/sim/news/index.ts';
import { saveWorld } from '../src/engine/save.ts';
import { SCREENS_VERSION } from '../src/contracts/screens.ts';
import type { World } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';

let cached: World | null = null;
/** One world, run long enough for houses to know each other. */
function world(): World {
  if (!cached) {
    cached = createWorld('Crimson Winter');
    runYears(cached, 60);
  }
  return cached;
}

/** A house with people. */
const someHouse = (w: World) => w.factions.find((f) => f.ended < 0 && members(w, f.id).length >= 5)!.id;

test('the contract has a version', () => {
  assert.equal(SCREENS_VERSION, 2);
});

test('a house sees its own people as they are', () => {
  const w = world();
  const v = someHouse(w);
  const roster = rosterOf(w, v);
  const own = members(w, v);
  assert.equal(roster.length, own.length);
  assert.deepEqual(new Set(roster.map((c) => c.id)), new Set(own.map((p) => p.id)));
  for (const c of roster) {
    const p = w.people[c.id];
    assert.equal(c.ours, true);
    assert.equal(c.alive, true);
    assert.equal(c.age, w.year - p.born);
    assert.equal(c.house, v);
    assert.equal(c.rank.source, 'own');
    assert.equal(c.rank.rank, p.rank);
    assert.equal(c.rank.level, p.level);
    assert.equal(c.rank.certainty, 100);
  }
  // The head comes first.
  if (w.factions[v].leader >= 0) assert.equal(roster[0].role, 'head');
});

test('a house knows the temperament, wants and feelings of its own', () => {
  const w = world();
  const v = someHouse(w);
  const head = personView(w, v, members(w, v)[0].id)!;
  assert.ok(head.temperament);
  for (const band of Object.values(head.temperament!)) assert.ok(band >= 0 && band <= 4);
  assert.ok(Array.isArray(head.wants));
  for (const f of head.feelings) assert.equal(f.from, head.id);
});

test('others: no temperament, wants or feelings of their own; only what ours feel for them', () => {
  const w = world();
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const ours = new Set(members(w, f.id).map((p) => p.id));
    for (const c of peopleKnownTo(w, f.id).slice(0, 40)) {
      const pv = personView(w, f.id, c.id)!;
      assert.ok(pv, `known person ${c.id} has a view`);
      assert.equal(pv.ours, false);
      assert.equal(pv.temperament, null);
      assert.equal(pv.wants, null);
      assert.equal(pv.away, null);
      assert.equal(pv.role, null);
      for (const fe of pv.feelings) {
        assert.ok(ours.has(fe.from), 'a feeling shown comes from one of ours');
        assert.equal(fe.to, c.id);
      }
      // Their ties: only with ours, or kin we know of.
      const known = factionKnownPeople(w, f.id);
      for (const t of pv.ties) assert.ok(t.ours || known.has(t.person));
    }
  }
});

test('a stranger never heard of has no view; a house never heard of has none', () => {
  const w = world();
  const v = someHouse(w);
  const known = factionKnownPeople(w, v);
  const stranger = w.people.find((p) => p.faction !== v && !known.has(p.id) && !(p.died >= 0 && p.faction === v));
  assert.ok(stranger);
  assert.equal(personView(w, v, stranger!.id), null);
  const listed = new Set(housesKnownTo(w, v).map((h) => h.id));
  for (const f of w.factions) {
    if (listed.has(f.id)) assert.ok(houseView(w, v, f.id));
    else assert.equal(houseView(w, v, f.id), null);
  }
});

test('another house shows only what is known: no members, wealth or provision', () => {
  const w = world();
  const v = someHouse(w);
  const houses = housesKnownTo(w, v);
  assert.equal(houses[0].id, v);
  assert.equal(houses[0].ours, true);
  assert.equal(houses[0].members, members(w, v).length);
  assert.equal(houses[0].wealth, w.factions[v].wealth);
  for (const h of houses.slice(1)) {
    assert.equal(h.ours, false);
    assert.equal(h.members, null);
    assert.equal(h.wealth, null);
    assert.equal(h.provision, null);
    assert.equal(h.succession, null);
    if (h.head) assert.ok(factionKnownPeople(w, v).has(h.head.id));
  }
});

test('outsiders’ ranks come from sight or hearsay, never straight from the truth', () => {
  const w = world();
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    for (const c of peopleKnownTo(w, f.id)) {
      assert.notEqual(c.rank.source, 'own');
      if (c.rank.source === 'unknown') {
        assert.equal(c.rank.rank, null);
        assert.equal(c.rank.certainty, 0);
      }
      assert.ok(c.rank.certainty <= 100);
    }
  }
});

test('reading views changes nothing', () => {
  const w = createWorld('Jade Moon');
  runYears(w, 30);
  const before = saveWorld(w);
  for (const f of w.factions) {
    rosterOf(w, f.id);
    peopleKnownTo(w, f.id);
    housesKnownTo(w, f.id);
    for (const p of members(w, f.id).slice(0, 5)) personView(w, f.id, p.id, T);
  }
  assert.deepEqual(saveWorld(w), before);
});
