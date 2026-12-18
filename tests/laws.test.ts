// World laws and beliefs (docs/03): the ledger arithmetic, drawing a world's laws from a
// library, observation and archives, and beliefs in a living world made under a ruleset
// that has laws (the example ruleset, src/rules/example-laws.ts).

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { absorb, add, answerOf, buildArchive, describeLaws, feeling, folkLedger, generateLaws, lawIn, newLedger, observe, read, type Law, type LawTemplate } from '../src/sim/laws.ts';
import { believedAnswer, observeYear, recordedAnswer } from '../src/sim/knowledge.ts';
import { rules, setDefaultRuleset, topRank } from '../src/sim/rules.ts';
import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { saveWorld, loadWorld } from '../src/engine/save.ts';
import { cursor } from '../src/sim/util.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { SKILL } from '../src/rules/skill.ts';
import { EXAMPLE_LAWS, EXAMPLE_RULESET } from '../src/rules/example-laws.ts';

after(() => setDefaultRuleset(SKILL));

const SEASON = EXAMPLE_LAWS.find((l) => l.id === 'example.season')!;

// ------------------------------------------------------------------ ledgers

test('ledger: reading, support against the best rival, absorbing a share of an archive', () => {
  const l = newLedger(5);
  assert.deepEqual(read(l), { answer: 0, best: 0, rival: 0, support: 0, weight: 0 });
  add(l, 2, 30, 'taught');
  assert.equal(read(l).answer, 2);
  assert.equal(read(l).support, 100, 'no rival at all');
  add(l, 4, 30, 'observed');
  assert.equal(read(l).support, 50, 'a tie');
  const big = newLedger(5);
  add(big, 1, 10000, 'observed');
  const reader = newLedger(5);
  absorb(reader, big, 6);
  assert.equal(reader.w[1], 600);
  assert.equal(reader.from.records, 600);
});

test('ledger: how sure someone feels grows with the weight of evidence, not with the share alone', () => {
  const sure = (n: number) => {
    const l = newLedger(5);
    add(l, 0, T['laws.weight.observation'] * n * 3, 'observed');
    add(l, 1, T['laws.weight.observation'] * n, 'observed');
    return feeling(l, T).sure;
  };
  // Always three to one, but more evidence makes it count for more.
  assert.equal(sure(1), 'a hunch');
  assert.equal(sure(4), 'fairly sure');
  assert.equal(sure(9), 'convinced');
});

test('ledger: zeal makes people discount evidence against what they already believe', () => {
  const run = (zeal: number) => {
    const l = newLedger(24, 1);
    add(l, 21, 100, 'taught');
    for (let i = 0; i < 15; i++) add(l, 9, 10, 'observed', zeal);
    return read(l).answer;
  };
  assert.equal(run(0), 9, 'the open-minded change their minds');
  assert.equal(run(90), 21, 'the zealous do not');
});

test('ledger: answerOf always agrees with read, on a line and on a circle', () => {
  for (const window of [0, 1, 2]) {
    for (let k = 0; k < 400; k++) {
      const c = cursor(k, 'TEST/answerOf', window);
      const n = c.range(3, 24);
      const l = newLedger(n, window);
      for (let i = 0; i < n; i++) l.w[i] = c.below(4) === 0 ? 0 : c.below(60);
      assert.equal(answerOf(l), read(l).answer, `window ${window}, case ${k}: ${l.w.join(',')}`);
    }
  }
});

// ------------------------------------------------------------- drawing laws

test('laws: same seed, same laws; core laws always drawn; optional ones within the bounds', () => {
  assert.deepEqual(generateLaws(7, EXAMPLE_LAWS, T), generateLaws(7, EXAMPLE_LAWS, T));
  const none = generateLaws(7, EXAMPLE_LAWS, { ...T, 'laws.optional.min': 0, 'laws.optional.max': 0 });
  assert.deepEqual(none.laws.map((l) => l.id), ['example.season']);
  const one = generateLaws(7, EXAMPLE_LAWS, { ...T, 'laws.optional.min': 1, 'laws.optional.max': 1 });
  assert.deepEqual(one.laws.map((l) => l.id), ['example.season', 'example.line']);
  assert.ok(Number.isInteger(lawIn(one, 'example.line')!.params.strength));
  assert.equal(generateLaws(7, [], T).laws.length, 0, 'an empty library draws nothing');
});

test('laws: truths vary between seeds, and every answer turns up', () => {
  const seen = new Set<number>();
  for (let s = 0; s < 60; s++) seen.add(lawIn(generateLaws(s, EXAMPLE_LAWS, T), 'example.season')!.truth);
  assert.equal(seen.size, SEASON.answers.length);
});

test('laws: every law has a plain line for the developer, written or default', () => {
  const laws = generateLaws(3, EXAMPLE_LAWS, { ...T, 'laws.optional.min': 1, 'laws.optional.max': 1 });
  const lines = describeLaws(laws, EXAMPLE_LAWS);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(line.length > 10 && !/undefined|NaN/.test(line), line);
});

// ---------------------------------------------------------------- evidence

/** A season law whose folk answer is wrong. */
const wrongFolk = (truth: number): Law => ({ id: SEASON.id, core: true, truth, folk: 0, params: {} });

test('observation: sharper senses find the truth in fewer years', () => {
  const right = (rank: number, years: number) => {
    let ok = 0;
    for (let s = 0; s < 120; s++) {
      const law = wrongFolk(1 + (s % 3));
      const l = folkLedger(law, SEASON, T);
      for (let y = 0; y < years; y++) observe(l, s, law, SEASON, rank, 30, T, 'test', y);
      if (read(l).answer === law.truth) ok++;
    }
    return ok;
  };
  const low = right(0, 12);
  const high = right(topRank(), 12);
  assert.ok(high > low, `top rank ${high}/120, lowest ${low}/120`);
  assert.ok(right(topRank(), 40) >= 115, 'given long enough, the sharpest see it');
});

test('archives: a big, old house knows better than a small, young one', () => {
  let big = 0;
  let small = 0;
  for (let s = 0; s < 60; s++) {
    const law = wrongFolk(1 + (s % 3));
    if (answerOf(buildArchive(s, law, SEASON, 60, [{ rank: 3, count: 6 }], 30, T, 'big')) === law.truth) big++;
    if (answerOf(buildArchive(s, law, SEASON, 2, [{ rank: 1, count: 1 }], 30, T, 'small')) === law.truth) small++;
  }
  assert.ok(big >= 57, `big ${big}/60`);
  assert.ok(small <= 10, `small ${small}/60`);
});

test('people can be convinced and wrong: folk wisdom alone feels certain', () => {
  const f = feeling(folkLedger(wrongFolk(2), SEASON, T), T);
  assert.equal(f.sure, 'convinced');
  assert.notEqual(f.answer, 2);
});

// ----------------------------------------------------------- a living world

test('the default ruleset has no laws: its worlds draw none and nobody holds beliefs', () => {
  setDefaultRuleset(SKILL);
  const w = createWorld('Plain Laws');
  assert.equal(w.laws.laws.length, 0);
  assert.ok(w.living.every((p) => Object.keys(p.beliefs).length === 0));
});

test('a world under a ruleset with laws: houses with records know better than people with none', () => {
  setDefaultRuleset(EXAMPLE_RULESET);
  let housed = 0;
  let housedRight = 0;
  let loose = 0;
  let looseRight = 0;
  let worlds = 0;
  for (let s = 0; worlds < 4; s++) {
    const w = createWorld(`Laws ${s}`);
    assert.equal(w.rules, EXAMPLE_RULESET.id);
    const law = lawIn(w.laws, SEASON.id)!;
    if (law.truth === law.folk) continue;
    worlds++;
    for (const p of w.living) {
      if (!alive(p)) continue;
      const right = believedAnswer(p, law.id) === law.truth;
      const f = p.faction >= 0 ? w.factions[p.faction] : null;
      if (f && f.archive[law.id]) {
        housed++;
        if (right) housedRight++;
        assert.equal(recordedAnswer(f, law.id) >= 0, true);
      } else if (!f) {
        loose++;
        if (right) looseRight++;
      }
    }
  }
  assert.ok(housedRight * 100 >= housed * 85, `with records: ${housedRight}/${housed}`);
  assert.ok(looseRight * 100 <= loose * 75, `no house: ${looseRight}/${loose}`);
});

test('a year of watching: only those ranked enough to notice a law gain evidence of it', () => {
  setDefaultRuleset(EXAMPLE_RULESET);
  const w = createWorld('Laws Watching');
  const from = SEASON.observedFrom ?? 0;
  const below = w.living.find((p) => alive(p) && p.rank < from);
  const above = w.living.find((p) => alive(p) && p.rank >= from);
  assert.ok(above, 'someone can notice');
  const seen = (p: (typeof w.living)[number]) => p.beliefs[SEASON.id]?.from.observed ?? 0;
  if (below) {
    const before = seen(below);
    observeYear(w, T, below);
    assert.equal(seen(below), before);
  }
  const before = seen(above!);
  observeYear(w, T, above!);
  assert.ok(seen(above!) > before);
});

test('a world remembers its ruleset: it runs and reloads under it, the same either way', () => {
  setDefaultRuleset(EXAMPLE_RULESET);
  const a = createWorld('Laws Saved');
  runYears(a, 3);
  const b = loadWorld(saveWorld(a));
  // Another ruleset made default in between: the world still steps under its own.
  setDefaultRuleset(SKILL);
  runYears(a, 4);
  runYears(b, 4);
  assert.equal(rules().id, EXAMPLE_RULESET.id);
  assert.equal(saveWorld(a), saveWorld(b));
  const unknown = { ...b, rules: 'not-registered' };
  assert.throws(() => runYears(unknown, 1), /unknown ruleset/);
});

test('beliefs can be held about laws the world drew, and no others', () => {
  setDefaultRuleset(EXAMPLE_RULESET);
  const w = createWorld('Laws Held');
  const ids = new Set(w.laws.laws.map((l: Law) => l.id));
  for (const p of w.living) for (const id of Object.keys(p.beliefs)) assert.ok(ids.has(id), id);
  const tpl: LawTemplate | undefined = rules().laws.find((l) => l.id === SEASON.id);
  assert.ok(tpl);
});
