// Who leads next comes from a faction's custom and from its people's own
// judgements (docs/05 §5.4–5.5), never from a rule naming a faction.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { die } from '../src/sim/life.ts';
import { elect } from '../src/sim/factions.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { age, alive } from '../src/sim/people.ts';
import type { Faction, World } from '../src/sim/types.ts';

const firstOrder = (w: World) => w.factions.find((f) => f.kind === 'order' && f.ended < 0)!;
const members = (w: World, f: Faction) => w.living.filter((p) => alive(p) && p.faction === f.id);

test('under the heir custom, the one the master named succeeds', () => {
  const w = createWorld('Succession Test A');
  const f = firstOrder(w);
  f.succession = 'heir';
  runYears(w, 1); // the master names an heir at the turn of the year
  const heir = f.heir!;
  assert.ok(heir >= 0, 'an heir is named');
  die(w, T, w.people[f.leader], 'age');
  runYears(w, 1);
  assert.equal(f.leader, heir);
  assert.ok(w.chronicle.some((e) => e.kind === 'succession.heir' && e.people[0] === heir));
});

test('a named heir does not marry out of the order', () => {
  const w = createWorld('Succession Test B');
  const f = firstOrder(w);
  f.succession = 'heir';
  runYears(w, 30);
  for (const e of w.chronicle) {
    if (e.kind !== 'heir.named' || e.factions[0] !== f.id) continue;
    const named = e.people[0];
    // Until the next heir is named, they stay a member (unless they die or lead).
    const next = w.chronicle.find((x) => x.kind === 'heir.named' && x.factions[0] === f.id && x.year > e.year);
    const left = w.chronicle.find((x) => x.kind === 'marriage' && x.people.includes(named) && x.year >= e.year && (!next || x.year < next.year) && w.people[named].faction !== f.id && alive(w.people[named]));
    assert.equal(left, undefined, `${named} married out while heir`);
  }
});

test('under the council custom, elders elect whom they think best, not merely the strongest', () => {
  const w = createWorld('Succession Test C');
  const f = firstOrder(w);
  f.succession = 'council';
  runYears(w, 1);
  const people = members(w, f).filter((p) => p.id !== f.leader);
  const electors = people
    .filter((p) => p.rank >= 2 && age(w, p) >= 18)
    .sort((a, b) => b.rank - a.rank || b.level - a.level || a.born - b.born || a.id - b.id)
    .slice(0, T['council.size'] + 1);
  assert.ok(electors.length >= 3, 'enough electors to vote');
  // The weakest elector is loved by the rest; none of them wants the seat for themself.
  const favourite = electors[electors.length - 1];
  const strongest = electors[0];
  assert.notEqual(favourite.id, strongest.id);
  for (const v of electors) {
    v.personality.ambition = 10;
    v.personality.loyalty = 90;
    if (v.id !== favourite.id) v.memories.push({ year: w.year, kind: 'saved', person: favourite.id, faction: f.id, weight: 100 });
  }
  const before = elect(w, T, f, people)!;
  assert.equal(before.winner.id, favourite.id);
  assert.equal(before.votes, electors.length - 1); // everyone but the favourite, who votes for someone else
  // Make the strongest ambitious, disloyal and no friend of the favourite: now they vote for themself,
  // and the rest still carry it.
  strongest.personality.ambition = 100;
  strongest.personality.loyalty = 0;
  strongest.memories = strongest.memories.filter((m) => m.person !== favourite.id);
  const after = elect(w, T, f, people)!;
  assert.equal(after.winner.id, favourite.id);
  assert.equal(after.votes, electors.length - 2);
});

test('only where the strongest leads do members challenge the leader', () => {
  const w = createWorld('Succession Test D');
  for (const f of w.factions) if (f.kind === 'order') f.succession = 'heir';
  runYears(w, 80);
  const challenges = w.chronicle.filter((e) => e.kind.startsWith('challenge') && w.factions[e.factions[0]].succession !== 'strongest');
  assert.equal(challenges.length, 0);
});
