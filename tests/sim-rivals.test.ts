// A council knows a rival's greatest expert only from what its people saw, what news
// reached it, or what fought against it (docs/05 §6.1, docs/08 N4). It fears what it believes,
// less for a rumour, and sees an opening when it hears that expert has gone into seclusion.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { decide } from '../src/sim/factions.ts';
import { expertOf, learnFromBattle } from '../src/sim/intel.ts';
import { alive, age } from '../src/sim/people.ts';
import { DEFAULT_SIM_TUNING as T, t } from '../src/sim/tuning.ts';
import type { NewsItem, NewsState } from '../src/sim/news/index.ts';
import type { Faction, Person, World } from '../src/sim/types.ts';

const grown = (w: World, f: Faction) => w.living.filter((p) => alive(p) && p.faction === f.id && age(w, p) >= t(T, 'life.adultAge'));

/** A report `f` heard this year about `q`. */
function hear(w: World, f: Faction, q: Person, kind: string, rank: number, certainty: number): NewsItem {
  const state = w.news as NewsState;
  const item: NewsItem = {
    id: state.nextId++,
    eventIndex: -1,
    year: w.year,
    heardYear: w.year,
    kind,
    notability: 2,
    subjectPerson: q.id,
    subjectFaction: q.faction,
    perceivedRank: rank,
    farBeyond: false,
    glimpsedHidden: false,
    county: q.county,
    sourceFaction: -1,
    teller: -1,
    hops: 0,
    certainty,
    distortion: 'none',
    text: 'test',
  };
  (state.byFaction[f.id] ??= []).push(item);
  return item;
}

function forget(w: World, f: Faction, item: NewsItem): void {
  const list = (w.news as NewsState).byFaction[f.id];
  list.splice(list.indexOf(item), 1);
}

test('a rival\'s expert no one has seen or heard of is not known, however great', () => {
  const w = createWorld('Rivals Test A');
  runYears(w, 20);
  let checked = 0;
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const mine = new Set(grown(w, f).map((p) => p.county));
    for (const g of w.factions) {
      if (g.ended >= 0 || g.id === f.id) continue;
      const q = grown(w, g).find((p) => !mine.has(p.county));
      if (!q) continue;
      const before = expertOf(w, T, f, g.id);
      const rank = q.rank;
      q.rank = 6;
      assert.deepEqual(expertOf(w, T, f, g.id), before, `${f.name} learnt of ${g.name}'s expert without seeing or hearing`);
      q.rank = rank;
      checked++;
    }
  }
  assert.ok(checked >= 10, `checked ${checked} pairs`);
});

test('what news says is believed, and what a battle showed is trusted for a while', () => {
  const w = createWorld('Rivals Test B');
  runYears(w, 20);
  const [f, g] = w.factions.filter((x) => x.ended < 0 && grown(w, x).length >= 2);
  const q = grown(w, g)[0];
  const item = hear(w, f, q, 'rise', 6, 40);
  const b = expertOf(w, T, f, g.id);
  assert.equal(b.rank, 6);
  assert.equal(b.certainty, 40);
  forget(w, f, item);
  learnFromBattle(w, f, g, 100, 100, 0, 6);
  assert.equal(expertOf(w, T, f, g.id).rank, 6, 'seen in battle');
  f.intel![g.id].bestYear = w.year - t(T, 'intel.expertYears') - 1;
  const later = expertOf(w, T, f, g.id);
  assert.ok(!(later.rank === 6 && later.certainty === 100), 'an old battle is not trusted');
});

test('a council fears the expert it heard of, less on a rumour, and less again if they are in seclusion', () => {
  const w = createWorld('Heights Test C');
  runYears(w, 15);
  let checked = 0;
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const first = decide(w, T, f);
    const war = first?.chosen && Object.keys(first.votes[0]?.scores ?? {}).find((l) => l.startsWith('make war on '));
    if (!war) continue;
    const g = w.factions.find((x) => war === `make war on ${x.name}`)!;
    const now = expertOf(w, T, f, g.id);
    const q = grown(w, g).sort((a, b) => b.rank - a.rank || a.id - b.id)[0];
    // Only councils that know of no expert there yet: one who already knows a lesser expert may take
    // a faint rumour of a greater one for the truth, and fear less (a known quirk, docs/05 §6.1).
    if (!q || now.beyond || now.rank >= T['duel.minRank']) continue;
    const memory = structuredClone(f.intel?.[g.id]);
    // Each council's verdict from the same memory: a council keeps what it hears (tested below).
    const total = () => {
      if (memory) f.intel![g.id] = structuredClone(memory);
      return decide(w, T, f)!.votes.reduce((s, v) => s + v.scores[war] * v.weight, 0);
    };
    const unafraid = total();
    const sure = hear(w, f, q, 'rise', 6, 100);
    const afraid = total();
    forget(w, f, sure);
    const rumour = hear(w, f, q, 'rise', 6, 10);
    const doubtful = total();
    forget(w, f, rumour);
    const seen = hear(w, f, q, 'rise', 6, 100);
    const away = hear(w, f, q, 'secluded', 6, 100);
    const opening = total();
    forget(w, f, away);
    forget(w, f, seen);
    assert.ok(afraid < doubtful && doubtful < unafraid, `${f.name} on ${g.name}: sure ${afraid}, rumour ${doubtful}, none ${unafraid}`);
    assert.ok(afraid < opening && opening < unafraid, `${f.name} on ${g.name}: in seclusion ${opening}`);
    assert.equal(total(), unafraid, 'nothing else changed');
    checked++;
  }
  assert.ok(checked >= 2, `checked ${checked} councils`);
});

test('a council remembers a rival\'s expert after the talk has stopped, until it hears they died', () => {
  const w = createWorld('Rivals Test D');
  runYears(w, 20);
  const pair = w.factions.flatMap((f) => w.factions.map((g) => [f, g] as const)).find(([f, g]) => f.ended < 0 && g.ended < 0 && f !== g && f.intel?.[g.id] && grown(w, g).length);
  assert.ok(pair, 'a faction that knows of another');
  const [f, g] = pair;
  const q = grown(w, g)[0];
  const item = hear(w, f, q, 'rise', 6, 70);
  expertOf(w, T, f, g.id, true); // the council hears it
  forget(w, f, item); // and the talk stops
  const kept = expertOf(w, T, f, g.id);
  assert.equal(kept.rank, 6);
  assert.equal(kept.person, q.id);
  assert.equal(kept.certainty, 70);
  w.year += t(T, 'intel.expertYears') + 1;
  assert.notEqual(expertOf(w, T, f, g.id).rank, 6, 'long unheard of, no longer counted on');
  w.year -= t(T, 'intel.expertYears') + 1;
  hear(w, f, q, 'death.old', -1, 80);
  assert.notEqual(expertOf(w, T, f, g.id).person, q.id, 'heard to be dead');
});

test('knowing of no expert is not knowing there is none: the prudent fear it more, unless they see the seat', () => {
  const w = createWorld('Heights Test C');
  runYears(w, 15);
  const blind = { ...T, 'decision.peril.unknown': 0 };
  let checked = 0;
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const first = decide(w, T, f);
    const war = first?.chosen && Object.keys(first.votes[0]?.scores ?? {}).find((l) => l.startsWith('make war on '));
    if (!war) continue;
    const g = w.factions.find((x) => war === `make war on ${x.name}`)!;
    if (expertOf(w, T, f, g.id).rank >= t(T, 'duel.minRank') || expertOf(w, T, f, g.id).beyond) continue;
    if (grown(w, f).some((p) => p.county === g.seat)) continue;
    // The council remembers an expert in some other faction it knows of: experts exist.
    const other = Number(Object.keys(f.intel ?? {}).find((id) => Number(id) !== g.id));
    if (Number.isNaN(other)) continue;
    const memory = structuredClone(f.intel);
    const votes = (tuning: typeof T) => {
      f.intel = structuredClone(memory);
      f.intel![other] = { ...f.intel![other], best: 5, bestPerson: -1, bestSure: 100, bestYear: w.year };
      return decide(w, tuning, f)!.votes;
    };
    const afraid = votes(T);
    const unafraid = votes(blind);
    const fear = afraid.map((v, i) => ({ prudence: w.people[v.person].personality.prudence, fear: unafraid[i].scores[war] - v.scores[war] }));
    for (const x of fear) assert.ok(x.fear >= 0, 'fear only ever holds back');
    fear.sort((a, b) => a.prudence - b.prudence);
    assert.ok(fear[fear.length - 1].fear >= fear[0].fear, `the most prudent fear most: ${JSON.stringify(fear)}`);
    assert.ok(fear.some((x) => x.fear > 0), 'someone is afraid');
    f.intel = memory;
    checked++;
  }
  assert.ok(checked >= 1, `checked ${checked} councils`);
});
