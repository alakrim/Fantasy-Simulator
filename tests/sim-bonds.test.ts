// Bonds between people (docs/14-relationships.md): feelings read from kinship, acquaintance,
// episodes and standing; acquaintances that grow by meeting and fade apart; ties read from both
// sides; and a yearly pass that meets the same people after a save and load.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears, step } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { enrol, remember } from '../src/sim/life.ts';
import { opinion } from '../src/sim/factions.ts';
import { acquaintances, bondsYear, bondWith, feel, loyaltyTo, meet, regard, tie, unlikeness, warmthOf } from '../src/sim/bonds.ts';
import { saveWorld, loadWorld } from '../src/engine/save.ts';
import { TICKS_PER_YEAR, TRAITS, type Person, type World } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T, t } from '../src/sim/tuning.ts';

/** Two grown strangers of no house in one world, with temperaments set to `a` and `b` on every trait. */
function pair(seed: string, a = 50, b = 50): { w: World; x: Person; y: Person } {
  const w = createWorld(seed);
  const [x, y] = w.living.filter((p) => alive(p) && w.year - p.born >= 20 && p.spouse < 0 && p.father < 0).slice(0, 2);
  for (const [p, v] of [[x, a], [y, b]] as const) {
    p.faction = -1;
    p.rank = 1;
    p.memories = [];
    p.bonds = undefined;
    for (const k of TRAITS) p.personality[k] = v;
  }
  return { w, x, y };
}

test('kin start warm and trusting; strangers alike start a little warm, unalike a little cold', () => {
  const w = createWorld('Bonds Kin');
  const p = w.living.find((q) => alive(q) && q.spouse >= 0 && alive(w.people[q.spouse]))!;
  const r = regard(w, p, w.people[p.spouse]);
  assert.ok(r.affection >= t(T, 'opinion.spouse'), `spouse affection ${r.affection}`);
  assert.ok(r.trust >= t(T, 'bond.kinTrust.spouse'), `spouse trust ${r.trust}`);
  const alike = pair('Bonds Alike', 50, 50);
  const unalike = pair('Bonds Unalike', 0, 100);
  assert.ok(regard(alike.w, alike.x, alike.y).affection > 0);
  assert.ok(regard(unalike.w, unalike.x, unalike.y).affection < 0);
  assert.equal(regard(alike.w, alike.x, alike.y).trust, 0, 'strangers do not trust each other yet');
});

test('a betrayal destroys trust and leaves resentment, more in the proud; a rescue leaves gratitude, more in the loyal', () => {
  const { w, x, y } = pair('Bonds Episodes');
  remember(T, x, { year: w.year, kind: 'betrayed', person: y.id, faction: -1, weight: -60 });
  const humble = regard(w, x, y);
  assert.ok(humble.trust < 0, `trust ${humble.trust}`);
  assert.ok(humble.resentment > 0);
  x.personality.pride = 100;
  assert.ok(regard(w, x, y).resentment > humble.resentment, 'the proud resent more');
  x.memories = [];
  remember(T, x, { year: w.year, kind: 'saved', person: y.id, faction: -1, weight: 60 });
  const plain = regard(w, x, y);
  assert.ok(plain.gratitude > 0 && plain.trust > 0);
  x.personality.loyalty = 100;
  assert.ok(regard(w, x, y).gratitude > plain.gratitude, 'the loyal are more grateful');
});

test('someone ranks above is respected and feared, the prudent fear more', () => {
  const { w, x, y } = pair('Bonds Standing');
  y.rank = 4;
  const r = regard(w, x, y);
  assert.ok(r.respect > 0 && r.fear > 0);
  x.personality.prudence = 100;
  assert.ok(regard(w, x, y).fear > r.fear);
  assert.equal(regard(w, y, x).fear, 0, 'nobody fears the weaker for their strength');
});

test('meeting warms those whose temperaments fit and cools those whose do not; the guileful trust slowly', () => {
  const alike = pair('Bonds Meet', 50, 50);
  const unalike = pair('Bonds Meet', 0, 100);
  assert.ok(unlikeness(unalike.x, unalike.y) > unlikeness(alike.x, alike.y));
  for (let i = 0; i < 5; i++) {
    meet(alike.w, T, alike.x, alike.y);
    meet(unalike.w, T, unalike.x, unalike.y);
  }
  assert.ok(bondWith(alike.x, alike.y.id)!.warmth > 0);
  assert.ok(bondWith(unalike.x, unalike.y.id)!.warmth < 0);
  // Both directions are kept, each by the one who feels it.
  assert.ok(bondWith(alike.y, alike.x.id));
  // y in the unlike pair is all guile (100), x has none.
  assert.ok(bondWith(unalike.y, unalike.x.id)!.trust < bondWith(unalike.x, unalike.y.id)!.trust);
});

test('acquaintances not met fade, a year at a time after the first, until nothing is left; the dead are let go', () => {
  const { w, x, y } = pair('Bonds Fade');
  for (let i = 0; i < 10; i++) meet(w, T, x, y);
  const b = bondWith(x, y.id)!;
  const warm = warmthOf(b, w.year);
  const fade = t(T, 'bond.fadePerYear');
  assert.equal(warmthOf(b, w.year + 1), warm, 'a year apart costs nothing');
  assert.equal(warmthOf(b, w.year + 3), warm - 2 * fade);
  const knows = () => acquaintances(w, x).some((a) => a.id === y.id);
  y.county = x.county + 1; // far apart: they cannot meet again
  w.year += 40;
  bondsYear(w, T);
  assert.ok(!knows(), 'nothing left after long apart');
  meet(w, T, x, y);
  assert.ok(knows(), 'met again: known again');
  y.died = w.year;
  assert.ok(!knows(), 'the dead are let go');
});

test('no one keeps more acquaintances than bond.max', () => {
  const w = createWorld('Bonds Many');
  runYears(w, 60);
  const max = t(T, 'bond.max');
  for (const p of w.living) assert.ok((p.bonds?.length ?? 0) <= max);
});

test('ties are read from both sides', () => {
  const { w, x, y } = pair('Bonds Ties');
  assert.equal(tie(w, x, y), null);
  for (let i = 0; i < 30; i++) meet(w, T, x, y);
  assert.equal(tie(w, x, y), 'friend');
  remember(T, y, { year: w.year, kind: 'betrayed', person: x.id, faction: -1, weight: -90 });
  assert.equal(tie(w, x, y), 'enemy', 'one side bearing a heavy grudge is enough');
});

test('friends form over the years, some across the lines between houses', () => {
  const w = createWorld('Bonds Friends');
  runYears(w, 120);
  let friends = 0;
  let across = 0;
  for (const p of w.living) {
    if (!alive(p)) continue;
    for (const b of acquaintances(w, p)) {
      const q = w.people[b.id];
      if (p.id < q.id && tie(w, p, q) === 'friend') {
        friends++;
        if (p.faction !== q.faction) across++;
      }
    }
  }
  assert.ok(friends > 0, 'some friendships');
  assert.ok(across > 0, 'some across houses');
});

test('a world saved and loaded mid-year meets the same people as one that ran on', () => {
  const a = createWorld('Bonds Save');
  runYears(a, 30);
  for (let i = 0; i < 10; i++) step(a); // mid-year, before the bonds pass
  const b = loadWorld(saveWorld(a));
  for (let i = 0; i < 3 * TICKS_PER_YEAR; i++) {
    step(a);
    step(b);
  }
  const bonds = (w: World) => w.living.map((p) => `${p.id}:${(p.bonds ?? []).map((x) => `${x.id}.${x.warmth}.${x.trust}.${x.seen}`).join(',')}`).join('|');
  assert.equal(bonds(b), bonds(a));
});

// ---- B2: decisions read the right feeling (docs/14 §3.4)

test('the one-number summary keeps each kind of memory at its old weight, for a middling temper', () => {
  const kinds = ['killed_kin', 'killed_me_nearly', 'saved', 'betrayed', 'wed_into', 'overruled', 'humiliated', 'helped', 'taken_in', 'turned_out', 'robbed', 'conspired'] as const;
  for (const kind of kinds) {
    const { w, x, y } = pair(`Bonds Summary ${kind}`);
    const before = opinion(w, x, y);
    const good = ['saved', 'wed_into', 'helped', 'taken_in'].includes(kind);
    remember(T, x, { year: w.year, kind, person: y.id, faction: -1, weight: good ? 50 : -50 });
    const moved = opinion(w, x, y) - before;
    assert.ok(Math.abs(moved - (good ? 50 : -50)) <= 3, `${kind}: moved ${moved}`);
  }
});

test('loyalty to a leader grows with gratitude and shrinks with the follower\'s own ambition', () => {
  const { w, x, y } = pair('Bonds Loyalty');
  const base = loyaltyTo(w, x, y);
  remember(T, x, { year: w.year, kind: 'taken_in', person: y.id, faction: -1, weight: 30 });
  const grateful = loyaltyTo(w, x, y);
  assert.ok(grateful > base, `${grateful} against ${base}`);
  x.personality.ambition = 100;
  assert.ok(loyaltyTo(w, x, y) < grateful, 'the ambitious give the seat less');
});

test('one taken into a house remembers its head with gratitude', () => {
  const w = createWorld('Bonds Taken In');
  runYears(w, 5);
  const f = w.factions.find((g) => g.ended < 0 && g.kind === 'order' && g.leader >= 0)!;
  const p = w.living.find((q) => alive(q) && q.faction < 0 && w.year - q.born >= 16)!;
  enrol(w, T, p, f, 'joined');
  assert.ok(p.memories.some((m) => m.kind === 'taken_in' && m.person === f.leader));
  assert.ok(regard(w, p, w.people[f.leader]).gratitude > 0);
});

test('a steward is chosen on trust, an heir on affection: two people can rank differently for each', () => {
  const { w, x, y } = pair('Bonds Uses');
  const liked = w.living.find((q) => alive(q) && q.id !== x.id && q.id !== y.id && q.faction < 0)!;
  for (const k of TRAITS) liked.personality[k] = 50;
  liked.rank = y.rank;
  // y is trusted but not loved; liked is loved but not trusted.
  x.bonds = [
    { id: y.id, warmth: 0, trust: 60, since: w.year, seen: w.year },
    { id: liked.id, warmth: 60, trust: 0, since: w.year, seen: w.year },
  ];
  assert.ok(feel(w, x, y, 'steward') > feel(w, x, liked, 'steward'), 'the trusted keep the land');
  assert.ok(feel(w, x, liked, 'heir') > feel(w, x, y, 'heir'), 'the loved inherit');
});
