// Journeys (docs/06 §3.5): set out for a reason, go county by county, do what one came
// for, come back. The same rules for everyone: no one is sent, each decides from their
// own wants, and rivals weigh each other by what they can see.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { journeys, pace, setOut } from '../src/sim/journeys.ts';
import { actingHead, council, decide, factionYear } from '../src/sim/factions.ts';
import { speed } from '../src/rules/skill.ts';
import { absent } from '../src/sim/seclusion.ts';
import { travelDays, UNREACHABLE } from '../src/sim/reach.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../src/sim/tuning.ts';
import type { Person, Rank, World } from '../src/sim/types.ts';
import { projectFor } from '../src/sim/projection.ts';

// Everyone has heard of every treasure, and one who wants it always goes.
const T: Tuning = { ...DEFAULT_SIM_TUNING, 'treasure.sight': 0, 'journey.goPercent': 200, 'treasure.findPercent': 100 };

const lay = (w: World, county: number) => {
  const list = (w.treasures ??= []);
  const tr = { id: list.length, county, appeared: w.year, holder: -1, keeper: -1, used: false };
  list.push(tr);
  return tr;
};

/** An expert at a wall only a rare treasure opens, who wants one. */
const seeker = (p: Person, rank: Rank = 4) => {
  p.rank = rank;
  p.level = 1;
  p.progress = 1000;
  p.gift = Math.max(1, p.gift);
  delete p.secluded;
  delete p.woundedUntil;
  p.wants = [{ kind: 'treasure', weight: 100, target: -1 }];
};

const grown = (w: World, f: number) => w.living.find((p) => p.faction === f && p.died < 0 && w.year - p.born >= 20 && p.id !== w.factions[f].leader);

const ENTERED = ['journey.passed', 'journey.arrived', 'journey.home'];

/** Run the road for up to `tick` tick, or until `p` is home. The counties they entered, in order. */
const walk = (w: World, p: Person, tick: number) => {
  const start = p.county;
  const from = w.chronicle.length;
  for (let i = 0; i < tick && p.journey; i++) {
    w.tick++;
    journeys(w, T);
  }
  return [start, ...w.chronicle.slice(from).filter((e) => e.people[0] === p.id && ENTERED.includes(e.kind)).map((e) => e.county)];
};

test('one who wants a treasure sets out, goes county by county, finds it and comes home', () => {
  const w = createWorld('Journey Test');
  w.treasures = [];
  const f = w.factions.find((x) => x.ended < 0 && grown(w, x.id))!;
  const p = grown(w, f.id)!;
  seeker(p);
  const start = p.county;
  // A county at least two roads away.
  const days = travelDays(w, start);
  const far = w.counties
    .map((c) => c.id)
    .filter((c) => c !== start && !w.adjacency[start].includes(c) && days[c] < UNREACHABLE)
    .sort((a, b) => days[a] - days[b] || a - b)[0];
  const tr = lay(w, far);
  setOut(w, T, [p]);
  assert.ok(p.journey, 'they set out');
  assert.equal(p.journey!.to, far);
  assert.ok(absent(w, p), 'on the road, they are away');
  assert.ok(w.chronicle.some((e) => e.kind === 'journey.left' && e.people[0] === p.id));
  const path = walk(w, p, 36 * 5);
  assert.equal(p.journey, undefined, 'they came home');
  assert.equal(tr.holder, p.id, 'with the treasure');
  assert.ok(path.includes(far), 'they went to where it lay');
  for (let i = 1; i < path.length; i++) assert.ok(w.adjacency[path[i - 1]].includes(path[i]), 'one road at a time');
  assert.ok(path.length >= 5, 'there and back, through at least one county each way');
  assert.ok([start, f.seat].includes(p.county), 'home: where they set out from, or their seat');
  assert.ok(w.chronicle.some((e) => e.kind === 'journey.passed' && e.people[0] === p.id), 'the counties they passed saw them');
  assert.ok(w.chronicle.some((e) => e.kind === 'treasure.found' && e.people[0] === p.id));
  assert.ok(w.chronicle.some((e) => e.kind === 'journey.home' && e.people[0] === p.id));
});

test('no one sets out after a treasure someone of their own faction is already going for', () => {
  const w = createWorld('Journey Test');
  w.treasures = [];
  const f = w.factions.find((x) => x.ended < 0 && w.living.filter((p) => p.faction === x.id && p.died < 0 && w.year - p.born >= 20 && p.id !== x.leader).length >= 2)!;
  const [a, b] = w.living.filter((p) => p.faction === f.id && p.died < 0 && w.year - p.born >= 20 && p.id !== f.leader);
  seeker(a);
  seeker(b);
  const away = w.adjacency[a.county][0];
  lay(w, away);
  setOut(w, T, [a, b]);
  assert.ok(a.journey, 'the first goes');
  assert.equal(b.journey, undefined, 'the second does not race them');
});

test('rivals of different factions at the same treasure fight for it, and the land pays', () => {
  const w = createWorld('Journey Test');
  w.treasures = [];
  const fs = w.factions.filter((x) => x.ended < 0 && grown(w, x.id));
  const [a, b] = [grown(w, fs[0].id)!, grown(w, fs[1].id)!];
  for (const p of w.living) if (p.rank >= 4 && p !== a && p !== b) p.rank = 3;
  seeker(a);
  seeker(b);
  b.county = a.county;
  const county = w.counties[a.county];
  const tr = lay(w, a.county);
  const before = county.populace;
  setOut(w, T, [a]);
  assert.ok(a.journey && !a.journey.back, 'the first is searching');
  setOut(w, T, [b]);
  assert.ok(w.chronicle.some((e) => e.kind === 'duel.treasure'), 'they fought for it');
  assert.ok(county.populace < before, 'the land around was laid waste');
  const loser = [a, b].find((p) => !p.journey || p.journey.back || p.died >= 0)!;
  const winner = loser === a ? b : a;
  assert.ok(winner.journey && !winner.journey.back, 'the winner searches on');
  if (loser.died < 0) assert.ok(loser.memories.some((m) => m.kind === 'robbed' && m.person === winner.id), 'the loser remembers');
  walk(w, winner, 36);
  assert.equal(tr.holder, winner.id);
});

test('a prudent one lets a rival who seems stronger have it', () => {
  const w = createWorld('Journey Test');
  w.treasures = [];
  const fs = w.factions.filter((x) => x.ended < 0 && grown(w, x.id));
  const [a, b] = [grown(w, fs[0].id)!, grown(w, fs[1].id)!];
  seeker(a, 5);
  seeker(b, 4);
  Object.assign(a.personality, { prudence: 0, guile: 0, pride: 100 }); // shows their strength
  b.personality.prudence = 100;
  b.county = a.county;
  lay(w, a.county);
  setOut(w, T, [a]);
  setOut(w, T, [b]);
  assert.ok(w.chronicle.some((e) => e.kind === 'journey.yielded' && e.people[0] === b.id && e.people[1] === a.id), 'they let it go');
  assert.ok(!w.chronicle.some((e) => e.kind === 'duel.treasure'), 'without a fight');
  assert.ok(!b.journey || b.journey.back, 'and turned for home');
});

test('the map shows our travellers all the way, and strangers only where we watch', () => {
  const w = createWorld('Journey Test');
  w.treasures = [];
  const f = w.factions.find((x) => x.ended < 0 && grown(w, x.id))!;
  const p = grown(w, f.id)!;
  seeker(p);
  const days = travelDays(w, p.county);
  const far = w.counties
    .map((c) => c.id)
    .filter((c) => c !== p.county && !w.adjacency[p.county].includes(c) && days[c] < UNREACHABLE)
    .sort((a, b) => days[a] - days[b] || a - b)[0];
  lay(w, far);
  setOut(w, T, [p]);
  const ours = projectFor(w, f.id, T).movers.find((m) => m.id === p.id);
  assert.ok(ours, 'their own house sees them');
  assert.equal(ours!.faction, f.id);
  assert.equal(ours!.path[0], p.county);
  assert.equal(ours!.path[ours!.path.length - 1], far, 'all the way to where they are going');
  for (let i = 1; i < ours!.path.length; i++) assert.ok(w.adjacency[ours!.path[i - 1]].includes(ours!.path[i]));
  assert.ok(ours!.progress >= 0 && ours!.progress <= 1000);
  for (const g of w.factions) {
    if (g.ended >= 0 || g.id === f.id) continue;
    const seen = projectFor(w, g.id, T);
    const them = seen.movers.find((m) => m.id === p.id);
    if (seen.knowledge[p.county] < 3) assert.equal(them, undefined, 'unwatched: unseen');
    else {
      assert.ok(them, 'watched: seen');
      assert.equal(them!.faction, null, 'a stranger, of no known house');
      assert.equal(them!.path.length, 2, 'only the road they are on');
    }
  }
});

test('higher ranks cover a little more road in a tick', () => {
  const p0 = { rank: 0 } as Person;
  const [common, expert, higher] = [0, 4, 5].map((rank) => pace(DEFAULT_SIM_TUNING, { ...p0, rank } as Person));
  assert.ok(common < expert && expert < higher);
  // Fine-grained roads, so the difference shows in the time it takes.
  const T2: Tuning = { ...T, 'journey.daysPerTick': 2, 'journey.rankPercent': 50 };
  const tickTo = (rank: Rank) => {
    const w = createWorld('Journey Test');
    w.treasures = [];
    const f = w.factions.find((x) => x.ended < 0 && grown(w, x.id))!;
    const p = grown(w, f.id)!;
    seeker(p, rank);
    const days = travelDays(w, p.county);
    const far = w.counties.map((c) => c.id).filter((c) => days[c] < UNREACHABLE).sort((a, b) => days[b] - days[a] || a - b)[0];
    lay(w, far);
    setOut(w, T2, [p]);
    let n = 0;
    for (; p.county !== far && n < 36 * 50; n++) {
      w.tick++;
      journeys(w, T2);
    }
    return n;
  };
  assert.ok(tickTo(5) < tickTo(4), 'the higher rank gets there sooner');
});

test('a leader away for years: the heir acts for them, or else the elders decide alone; a short absence changes nothing', () => {
  const w = createWorld('Journey Test');
  const f = w.factions.find((x) => x.ended < 0 && x.leader >= 0 && w.living.filter((p) => p.faction === x.id && p.died < 0 && p.rank >= 2 && w.year - p.born >= 20).length >= 3)!;
  const people = w.living.filter((p) => p.faction === f.id && p.died < 0);
  const leader = w.people[f.leader];
  const heir = people.find((p) => p.id !== leader.id && p.rank >= 2 && w.year - p.born >= 20)!;
  const weight = t(T, `council.leaderWeight.${f.kind}`);
  f.succession = 'heir';
  f.heir = heir.id;
  leader.secluded = { why: 'wounds', since: w.year, until: w.year + 10 };
  assert.equal(council(w, T, f, people)[0].p.id, leader.id, 'away a short while: they still lead');
  leader.secluded.since = w.year - t(T, 'council.awayYears');
  const seats = council(w, T, f, people);
  assert.equal(seats[0].p.id, heir.id, 'away for years: the heir takes their seat');
  assert.equal(seats[0].weight, weight);
  assert.ok(!seats.some((s) => s.p.id === leader.id));
  f.heir = -1;
  const elders = council(w, T, f, people);
  assert.ok(!elders.some((s) => s.p.id === leader.id) && elders.every((s) => s.weight === 1), 'no heir: the elders alone');
  assert.equal(decide(w, T, f)!.head, -1);
  factionYear(w, T);
  assert.ok(w.chronicle.some((e) => (e.kind === 'head.elders' || e.kind === 'head.heir') && e.factions[0] === f.id), 'the chronicle notes it');
  if (f.leader === leader.id) {
    delete leader.secluded;
    factionYear(w, T);
    assert.ok(w.chronicle.some((e) => e.kind === 'head.back' && e.people[0] === leader.id), 'and notes their return');
  }
});

test('a leader away for years: where no heir is named, the one the custom would raise acts; where the elders elect, no one does', () => {
  const w = createWorld('Journey Test');
  const grownOf = (id: number) => w.living.filter((p) => p.faction === id && p.died < 0 && p.id !== w.factions[id].leader && w.year - p.born >= t(T, 'life.adultAge'));
  const fam = w.factions.find((x) => x.ended < 0 && x.kind === 'family' && x.leader >= 0 && grownOf(x.id).some((p) => p.rank >= 1))!;
  const leader = w.people[fam.leader];
  leader.secluded = { why: 'wounds', since: w.year - t(T, 'council.awayYears'), until: w.year + 10 };
  for (const custom of ['eldest', 'strongest'] as const) {
    fam.succession = custom;
    const head = actingHead(w, T, fam);
    assert.ok(head && head.id !== leader.id && head.faction === fam.id, `${custom}: someone acts`);
    assert.ok(w.year - head!.born >= t(T, 'life.adultAge'), `${custom}: they are grown`);
  }
  fam.succession = 'eldest';
  const standIn = actingHead(w, T, fam)!;
  standIn.secluded = { why: 'wounds', since: w.year, until: w.year + 5 };
  assert.equal(actingHead(w, T, fam), null, 'the one who would inherit is away too: the elders decide');
  delete standIn.secluded;
  fam.succession = 'council';
  assert.equal(actingHead(w, T, fam), null, 'the elders elect: no one acts before the vote');
});

test('on the road, training is slower', () => {
  const w = createWorld('Journey Test');
  const p = w.living.find((x) => x.died < 0 && x.rank >= 2 && x.gift > 0)!;
  const T0: Tuning = { ...DEFAULT_SIM_TUNING, 'journey.training': 0 };
  const home = speed(w, T0, p);
  p.journey = { why: 'treasure', target: 0, to: p.county, home: p.county, back: false, next: w.tick, road: 0, tries: 0, since: w.year };
  assert.ok(absent(w, p));
  assert.equal(speed(w, T0, p), t(T0, 'skill.minSpeed'));
  assert.ok(home > t(T0, 'skill.minSpeed'));
});

test('in a running world, experts set out on their own, pass through counties and come home', () => {
  const w = createWorld('Journey Test');
  runYears(w, 60);
  assert.ok((w.stats['journey.left'] ?? 0) > 0, 'someone set out');
  assert.ok((w.stats['journey.home'] ?? 0) > 0, 'someone came home');
  const passed = w.chronicle.filter((e) => e.kind === 'journey.passed');
  assert.ok(passed.length > 0);
  for (const e of passed) assert.ok(e.county >= 0);
  // The same seed walks the same roads.
  const v = createWorld('Journey Test');
  runYears(v, 60);
  assert.deepEqual(v.hashes, w.hashes);
});
