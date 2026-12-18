// Masters and disciples, sworn kin and rivals (docs/14 §3.2, step B3): who takes whom, what
// teaching gives and costs, how it ends, oaths between old friends, contests remembered, and a
// world that runs the same after a save and load.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { runYears, step } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { die, remember } from '../src/sim/life.ts';
import { feel, meet, regard, tie } from '../src/sim/bonds.ts';
import { contended, mastersYear, taughtNow, teacherAtHand } from '../src/sim/masters.ts';
import { SKILL, speed } from '../src/rules/skill.ts';
import { EXAMPLE_RULESET } from '../src/rules/example-laws.ts';
import { setDefaultRuleset } from '../src/sim/rules.ts';
import { saveWorld, loadWorld } from '../src/engine/save.ts';
import { TICKS_PER_YEAR, TRAITS, type Person, type World } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T, t } from '../src/sim/tuning.ts';

/** Every chance taken and every candidate good enough: the rules alone decide. */
const SURE = { ...T, 'master.chance': 100, 'master.threshold': -1000, 'sworn.chance': 100 };

/** A world where one house has an elder of Adept or above and a young gifted member in one county. */
function house(seed: string): { w: World; m: Person; d: Person } {
  const w = createWorld(seed);
  for (let y = 0; y < 40; y++) {
    const m = w.living.find((p) => alive(p) && p.gift > 0 && p.faction >= 0 && p.rank >= 3 && !p.journey);
    const d = m && w.living.find((q) => alive(q) && q.gift > 0 && q.faction === m.faction && q.id !== m.id && q.rank < m.rank && w.year - q.born >= 8 && w.year - q.born <= 30);
    if (m && d) {
      for (const p of [m, d]) {
        p.journey = undefined;
        p.secluded = undefined;
        p.county = w.factions[m.faction].seat;
      }
      // Start them untaught and teaching no one.
      if (taughtNow(w, d)) {
        const old = w.people[d.master!];
        old.disciples = old.disciples!.filter((x) => x !== d.id);
      }
      d.master = undefined;
      m.disciples = undefined;
      return { w, m, d };
    }
    runYears(w, 1);
  }
  throw new Error(`no house with an elder and a young member in ${seed}`);
}

/** Make `m` the only one who can take, and `d` the only one who can be taken, then run the pass. */
function teach(w: World, m: Person, d: Person, Tx: typeof T = SURE): void {
  for (const p of w.living) if (p !== m && p !== d && p.county === m.county) p.county = (m.county + 1) % w.counties.length;
  mastersYear(w, Tx);
}

test('a willing elder takes a young housemate, who learns faster while the elder gives up time', () => {
  const { w, m, d } = house('Masters Take');
  d.rank = 2;
  const before = { d: speed(w, T, d), m: speed(w, T, m) };
  teach(w, m, d);
  assert.equal(d.master, m.id);
  assert.deepEqual(m.disciples, [d.id]);
  assert.ok(taughtNow(w, d));
  assert.equal(teacherAtHand(w, d)?.id, m.id);
  assert.ok(speed(w, T, d) > before.d, 'the disciple trains faster with the master at hand');
  assert.ok(speed(w, T, m) < before.m, 'the master gives up time');
  // Apart, no help and no cost.
  d.county = (m.county + 1) % w.counties.length;
  assert.equal(teacherAtHand(w, d), null);
  assert.equal(speed(w, T, d), before.d);
  assert.equal(speed(w, T, m), before.m);
});

test('no one teaches when no one may; the unwilling young refuse', () => {
  const a = house('Masters None');
  teach(a.w, a.m, a.d, { ...SURE, 'master.max': 0 });
  assert.equal(a.d.master, undefined);
  const b = house('Masters Refuse');
  // The young one resents the elder bitterly.
  for (let i = 0; i < 6 && feel(b.w, b.d, b.m, 'learn') >= t(T, 'master.accept'); i++)
    remember(T, b.d, { year: b.w.year, kind: 'robbed', person: b.m.id, faction: b.m.faction, weight: -100 });
  assert.ok(feel(b.w, b.d, b.m, 'learn') < t(T, 'master.accept'));
  teach(b.w, b.m, b.d);
  assert.equal(b.d.master, undefined);
});

test('the master passes on what they believe, and the disciple grows grateful year by year', () => {
  // A world whose ruleset has a law to hold beliefs about (the default has none).
  setDefaultRuleset(EXAMPLE_RULESET);
  const { w, m, d } = house('Masters Beliefs');
  setDefaultRuleset(SKILL);
  const law = 'example.season';
  assert.ok(m.beliefs[law], 'the master holds a belief');
  const before = d.beliefs[law] ? d.beliefs[law].w.reduce((a, b) => a + b, 0) : 0;
  teach(w, m, d);
  const after = d.beliefs[law]!.w.reduce((a, b) => a + b, 0);
  assert.ok(after > before, `evidence taken in: ${before} -> ${after}`);
  const thanks = () => d.memories.find((x) => x.kind === 'taught' && x.person === m.id)?.weight ?? 0;
  const first = thanks();
  assert.ok(first > 0);
  w.year++;
  mastersYear(w, SURE);
  assert.ok(thanks() > first, 'a second year taught, more gratitude');
  assert.ok(regard(w, d, m).gratitude > 0);
});

test('teaching ends when the disciple catches up, leaves the house, or is sent away', () => {
  const caught = house('Masters Caught');
  teach(caught.w, caught.m, caught.d);
  caught.d.rank = caught.m.rank;
  mastersYear(caught.w, SURE);
  assert.equal(caught.m.disciples, undefined);
  assert.equal(caught.d.master, caught.m.id, 'who taught them is kept');
  assert.ok(!taughtNow(caught.w, caught.d));

  const left = house('Masters Left');
  teach(left.w, left.m, left.d);
  left.d.faction = -1;
  mastersYear(left.w, SURE);
  assert.ok(!taughtNow(left.w, left.d));

  const sent = house('Masters Sent');
  teach(sent.w, sent.m, sent.d);
  sent.m.bonds!.find((b) => b.id === sent.d.id)!.warmth = -60;
  mastersYear(sent.w, { ...SURE, 'master.max': 0 }); // and takes no one in their place
  assert.ok(!taughtNow(sent.w, sent.d));
  assert.ok(sent.d.memories.some((x) => x.kind === 'turned_out' && x.person === sent.m.id));
});

test('a master killed is grieved and remembered by the disciple; a disciple\'s betrayal weighs double', () => {
  const { w, m, d } = house('Masters Killed');
  teach(w, m, d);
  const killer = w.living.find((p) => alive(p) && p.id !== m.id && p.id !== d.id && p.faction !== m.faction)!;
  die(w, T, m, 'duel', { killer: killer.id });
  assert.ok(d.memories.some((x) => x.kind === 'killed_kin' && x.person === killer.id), 'the disciple remembers who killed their master');
  assert.ok(!taughtNow(w, d));

  const b = house('Masters Betrayed');
  teach(b.w, b.m, b.d);
  remember(T, b.m, { year: b.w.year, kind: 'betrayed', person: b.d.id, faction: b.d.faction, weight: -30 });
  assert.equal(b.m.memories.find((x) => x.kind === 'betrayed' && x.person === b.d.id)!.weight, -60);
});

test('two old friends of loyal temper swear to be as kin; the disloyal do not', () => {
  const run = (loyalty: number) => {
    const { w, m: a, d: b } = house(`Masters Sworn ${loyalty}`);
    for (const p of [a, b]) {
      for (const k of TRAITS) p.personality[k] = 50;
      p.personality.loyalty = loyalty;
      p.memories = [];
      p.bonds = undefined;
    }
    // Twenty years of friendship.
    const year = w.year;
    w.year -= 20;
    for (let i = 0; i < 20; i++) {
      meet(w, T, a, b);
      w.year++;
    }
    w.year = year;
    assert.equal(tie(w, a, b), 'friend');
    mastersYear(w, { ...SURE, 'master.max': 0 });
    return { w, a, b };
  };
  const loyal = run(100);
  assert.ok(loyal.a.sworn?.includes(loyal.b.id) && loyal.b.sworn?.includes(loyal.a.id));
  assert.equal(tie(loyal.w, loyal.a, loyal.b), 'kin');
  assert.ok(regard(loyal.w, loyal.a, loyal.b).trust >= t(T, 'bond.sworn.trust'));
  const fickle = run(40);
  assert.equal(fickle.a.sworn, undefined);
});

test('two who contended for the same place remember it of each other', () => {
  const { w, m: a, d: b } = house('Masters Contest');
  contended(w, T, a, b);
  assert.ok(a.memories.some((x) => x.kind === 'rivalled' && x.person === b.id));
  assert.ok(b.memories.some((x) => x.kind === 'rivalled' && x.person === a.id));
  const r = regard(w, b, a);
  assert.ok(r.respect > 0 && r.resentment > 0);
});

test('masters, disciples and oaths survive a save and load: the world runs on the same', () => {
  const w = createWorld('Masters Save');
  runYears(w, 80);
  for (let i = 0; i < 13; i++) step(w); // part way into a year
  assert.ok(w.living.some((p) => p.disciples?.length), 'someone is teaching');
  const copy = loadWorld(saveWorld(w));
  for (let i = 0; i < 5 * TICKS_PER_YEAR; i++) {
    step(w);
    step(copy);
  }
  assert.equal(copy.hashes.at(-1), w.hashes.at(-1));
  const ties = (x: World) => x.living.map((p) => `${p.id}:${p.master ?? ''}:${(p.disciples ?? []).join(',')}:${(p.sworn ?? []).join(',')}`).join('|');
  assert.equal(ties(copy), ties(w));
});
