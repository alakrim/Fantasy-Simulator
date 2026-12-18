// The heights (owner's answer 1, docs/05 §6.1): experts of one rank are close to
// each other, a duel between them ruins the land and wounds the winner, and a
// council fears a rival's great expert. The same rules hold for every faction.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { battle } from '../src/sim/conflict.ts';
import { decide } from '../src/sim/factions.ts';
import { believed } from '../src/sim/intel.ts';
import { personPower } from '../src/sim/power.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import type { Faction, Person, World } from '../src/sim/types.ts';

const members = (w: World, f: Faction) => w.living.filter((p) => p.faction === f.id && p.died < 0 && w.year - p.born >= 16);

test('inside a rank the gaps are small; a wound halves their power', () => {
  const w = createWorld('Heights Test A');
  const p = w.living.find((x) => x.died < 0)!;
  p.rank = 4;
  p.level = 1;
  const first = personPower(w, T, p);
  p.level = T['skill.levels.expert'];
  const top = personPower(w, T, p);
  assert.ok(top > first, 'a higher level counts for more');
  assert.ok(top * 100 < first * T['duel.clearPercent'], `top level ${top} against first ${first}: no clear advantage inside the rank`);
  p.woundedUntil = w.year + 5;
  assert.equal(personPower(w, T, p), Math.floor((top * T['duel.woundPower']) / 100));
});

test('two matched experts: the land is laid waste and the winner is wounded', () => {
  const w = createWorld('Heights Test B');
  runYears(w, 10);
  const alive = w.factions.filter((f) => f.ended < 0 && members(w, f).length >= 2 && w.counties.some((c) => c.owner === f.id));
  const [a, d] = alive;
  const set = (f: Faction): Person => {
    for (const p of members(w, f)) if (p.rank >= 4) p.rank = 3;
    const champ = members(w, f)[0];
    champ.rank = 4;
    champ.level = 3;
    return champ;
  };
  const ca = set(a);
  const cd = set(d);
  const county = w.counties.find((c) => c.owner === d.id)!;
  // The defender's expert lives where the blow falls; the attacker's chose this fight and marched.
  cd.county = county.id;
  ca.county = county.id;
  const before = county.populace;
  battle(w, T, a, d, county.id, 'war', 'test', new Set([ca.id]));
  const duel = w.chronicle.find((e) => e.kind === 'duel.high');
  assert.ok(duel, 'the experts fought each other');
  assert.ok(county.populace * 100 <= before * (100 - T['duel.devastation']) + 100, `populace ${before} -> ${county.populace}`);
  const [winner, loser] = duel!.people.map((id) => w.people[id]);
  assert.deepEqual(new Set([winner.id, loser.id]), new Set([ca.id, cd.id]));
  assert.ok((winner.woundedUntil ?? -1) > w.year, 'no clear advantage, so the winner is wounded');
  assert.ok(loser.died >= 0 || (loser.woundedUntil ?? -1) > w.year, 'the loser is dead or wounded');
});

test('experts keep to their training: no duel unless both are there by their own choice', () => {
  const w = createWorld('Heights Test B');
  runYears(w, 10);
  const [a, d] = w.factions.filter((f) => f.ended < 0 && members(w, f).length >= 2 && w.counties.some((c) => c.owner === f.id));
  for (const f of [a, d]) {
    for (const p of members(w, f)) if (p.rank >= 4) p.rank = 3;
    members(w, f)[0].rank = 4;
  }
  const county = w.counties.find((c) => c.owner === d.id)!;
  members(w, a)[0].county = county.id;
  members(w, d)[0].county = county.id;
  battle(w, T, a, d, county.id, 'war', 'test'); // the attacker's expert did not choose it
  assert.equal(w.chronicle.filter((e) => e.kind === 'duel.high').length, 0);
});

test('a council weighs a rival\'s great expert before making war', () => {
  const w = createWorld('Heights Test C');
  runYears(w, 15);
  let checked = 0;
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const first = decide(w, T, f);
    const war = first?.chosen && Object.keys(first.votes[0]?.scores ?? {}).find((l) => l.startsWith('make war on '));
    if (!war) continue;
    const g = w.factions.find((x) => war === `make war on ${x.name}`)!;
    const total = (d: ReturnType<typeof decide>) => d!.votes.reduce((s, v) => s + v.scores[war] * v.weight, 0);
    f.intel ??= {};
    f.intel[g.id] = { ...believed(w, T, f, g.id), best: 0 };
    const unafraid = total(decide(w, T, f));
    f.intel[g.id] = { ...f.intel[g.id], best: 6 };
    const afraid = total(decide(w, T, f));
    assert.ok(afraid <= unafraid, `${f.name} on ${g.name}: ${afraid} with a great expert against ${unafraid} without`);
    // A war already hopeless (at the floor) cannot look worse; count only those that can.
    if (afraid === unafraid) continue;
    checked++;
  }
  assert.ok(checked >= 2, `checked ${checked} councils`);
});
