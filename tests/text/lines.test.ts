// The line engine and the bank it reads (docs/19).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBank, fill, lines, pick, specificity, type Bank, type Topic } from '../../src/text/lines.ts';
import { tellNews } from '../../src/text/news.ts';
import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { factionNews } from '../../src/sim/news/index.ts';
import chronicle from '../../data/content/chronicle.json' with { type: 'json' };

const topic = (ls: Topic['lines']): Topic => ({ slots: { who: '', county: '' }, facts: { kind: 'text', ours: 'boolean', side: ['us', 'other'] }, lines: ls });

test('the bank passes its own check', () => {
  assert.deepEqual(checkBank(lines()), []);
});

test('every kind the news can carry has its own line, not only the fallback', () => {
  const have = new Set(lines().topics['news.what'].lines.filter((l) => !l.fallback).map((l) => String(l.when?.kind)));
  const missing = Object.keys(chronicle.templates).filter((k) => k !== 'plot.whisper' && !have.has(k));
  assert.deepEqual(missing, []);
});

test('the most specific line that fits wins, and the same keys give the same line', () => {
  const t = topic([
    { id: 'plain', when: { kind: 'death' }, text: '{who} died' },
    { id: 'ours/1', when: { kind: 'death', ours: true }, text: 'our {who} died' },
    { id: 'ours/2', when: { kind: 'death', ours: true }, text: 'we lost {who}' },
    { id: 'ours/3', when: { kind: 'death', ours: true }, text: '{who} is gone' },
  ]);
  const a = pick(t, { kind: 'death', ours: true }, { keys: [1, 2] });
  assert.ok(a && a.id.startsWith('ours/'));
  assert.equal(pick(t, { kind: 'death', ours: true }, { keys: [1, 2] })?.id, a!.id);
  assert.equal(pick(t, { kind: 'death', ours: false }, { keys: [1, 2] })?.id, 'plain');
  assert.equal(pick(t, { kind: 'birth' }, { keys: [1] }), null);
  assert.equal(specificity(t.lines[1]), 2);
});

test('a narrow level too small for variety takes in the next level, and recent lines are avoided', () => {
  const t = topic([
    { id: 'a', when: { kind: 'k' }, text: 'a' },
    { id: 'b', when: { kind: 'k' }, text: 'b' },
    { id: 'narrow', when: { kind: 'k', ours: true }, text: 'n' },
  ]);
  const got = new Set<string>();
  for (let i = 0; i < 60; i++) got.add(pick(t, { kind: 'k', ours: true }, { keys: [i], minPool: 3 })!.id);
  assert.deepEqual([...got].sort(), ['a', 'b', 'narrow']);
  for (let i = 0; i < 30; i++) assert.notEqual(pick(t, { kind: 'k', ours: true }, { keys: [i], recent: ['narrow', 'a'] })!.id, 'narrow');
});

test('a fallback line is used only when nothing else fits; "!" means not', () => {
  const t = topic([
    { id: 'fb', fallback: true, text: 'something happened' },
    { id: 'not-us', when: { side: '!us' }, text: 'they' },
  ]);
  assert.equal(pick(t, { side: 'other' }, { keys: [1] })?.id, 'not-us');
  assert.equal(pick(t, { side: 'us' }, { keys: [1] })?.id, 'fb');
});

test('fill puts in slots, makes choices by the keys, tidies, and capitalises', () => {
  assert.equal(fill('{who} [fell|died] in {county} .', { who: 'Ada Linden', county: 'Marsh' }, [7]).replace('died', 'fell'), 'Ada Linden fell in Marsh.');
  assert.equal(fill('a raid in {county}', { county: 'Marsh' }, [1]), 'A raid in Marsh');
  assert.equal(fill('a raid in {county}', { county: 'Marsh' }, [1], false), 'a raid in Marsh');
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add(fill('[one|two|three]', {}, [i]));
  assert.equal(seen.size, 3);
});

test('the check refuses what a drafted line must never do', () => {
  const bank: Bank = {
    topics: {
      t: {
        slots: { who: '' },
        facts: { kind: 'text', side: ['us', 'other'], ours: 'boolean' },
        lines: [
          { id: 'ok', when: { kind: 'x', side: 'us' }, text: 'Word came: {who} fell. I saw it.' },
          { id: 'slot', text: '{whom} fell' },
          { id: 'digit', text: '{who} lost 3 sons' },
          { id: 'name', text: '{who} fell at the Gates of Dawn' },
          { id: 'fact', when: { mood: 'sad' }, text: '{who} fell' },
          { id: 'value', when: { side: 'enemy' }, text: '{who} fell' },
          { id: 'bool', when: { ours: 'yes' }, text: '{who} fell' },
          { id: 'brackets', text: '[a|b {who}' },
          { id: 'ok', text: '{who} fell' },
        ],
      },
    },
  };
  const got = checkBank(bank).map((p) => `${p.line}: ${p.problem.split(' ')[0]}`);
  assert.deepEqual(got.sort(), ['bool: fact', 'brackets: unbalanced', 'digit: a', 'fact: unknown', 'name: capitalised', 'name: capitalised', 'ok: repeated', 'slot: unknown', 'value: fact'].sort());
});

test('a house reads real sentences: no codes, no unfilled slots, the same each time', () => {
  const w = createWorld('Moon Crane');
  runYears(w, 40);
  let total = 0;
  for (const f of w.factions.filter((x) => x.ended < 0).slice(0, 6)) {
    const items = factionNews(w, f.id);
    const a = tellNews(w, f.id, items);
    const b = tellNews(w, f.id, items);
    assert.deepEqual(a, b);
    for (const t of a) {
      total++;
      assert.doesNotMatch(t.text, /[{}\[\]]|\((?:[a-z]+\.)+[a-z]+\)/, t.text);
      assert.match(t.text, /^[A-Z].*[.!?]$/, t.text);
      assert.ok(t.what !== null, `no line for ${t.text}`);
    }
  }
  assert.ok(total > 50, `only ${total} items heard`);
});

test('drafted lines are screened like the bank: bad or repeated lines are refused, good ones kept', async () => {
  const { screen, draftPrompt } = await import('../../tools/lines.ts');
  const bank = lines();
  const got = screen(bank, 'news.what', 'death.battle', { ours: true }, ['our {who} was lost at {county}', '{who} fell in battle in {county}', '{who} died at the Black Gate', '{who} lost 3 sons', '{victim} fell', 42], 'draft/test');
  assert.deepEqual(got.kept.map((l) => l.text), ['our {who} was lost at {county}']);
  assert.deepEqual(got.kept[0].when, { kind: 'death.battle', ours: true });
  assert.equal(got.refused.length, 5);
  const prompt = draftPrompt(bank, 'news.what', 'death.battle', { ours: true }, 8).map((m) => m.content).join('\n');
  assert.match(prompt, /someone fell in battle against a house in a place/);
  assert.doesNotMatch(prompt, /\{pf0\}|\{f1\}|\{c\}/);
});
