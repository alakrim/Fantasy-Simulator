// Speed-ups answer exactly what the slow way did (docs/11, engine-notes R1–R5). The golden
// hashes (`npm run engine:golden -- --check`) catch any drift in whole worlds; these check
// the lookups themselves on every tick of a running world, against a full search.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.ts';
import { step } from '../src/sim/step.ts';
import { dueOn, ownTick, alive, members } from '../src/sim/people.ts';
import { grudgesAgainst } from '../src/sim/grudges.ts';
import { remember } from '../src/sim/life.ts';
import { TICKS_PER_YEAR, type Person } from '../src/sim/types.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const plain = (m: Map<number, [Person, number][]>, only: Set<number>) =>
  [...m.entries()]
    .filter(([k]) => only.has(k))
    .sort((a, b) => a[0] - b[0])
    .map(([k, list]) => `${k}:${list.map(([q, g]) => `${q.id}=${g}`).join(',')}`)
    .join('|');

test("those due on a tick, the grudges against them and each faction's members are what a full search finds", () => {
  const w = createWorld('Speed Test');
  for (let i = 0; i < 40 * TICKS_PER_YEAR; i++) {
    const tick = w.tick % TICKS_PER_YEAR;
    const due = dueOn(w, tick);
    assert.deepEqual(
      due.map((p) => p.id),
      w.living.filter((p) => ownTick(p) === tick).map((p) => p.id),
      `due on tick ${w.tick}`,
    );
    const ids = new Set(due.map((p) => p.id));
    assert.equal(plain(grudgesAgainst(w, due), ids), plain(grudgesAgainst(w, null), ids), `grudges on tick ${w.tick}`);
    for (const f of w.factions) {
      assert.deepEqual(
        members(w, f.id).map((p) => p.id),
        w.living.filter((p) => p.faction === f.id && alive(p)).map((p) => p.id),
        `members of ${f.id} on tick ${w.tick}`,
      );
    }
    step(w, T);
  }
});

test('a wrong remembered mid-year is found at once', () => {
  const w = createWorld('Speed Test');
  for (let i = 0; i < 5 * TICKS_PER_YEAR + 3; i++) step(w, T);
  const [a, b] = w.living.filter(alive).slice(-2);
  grudgesAgainst(w, [a]); // the index is built
  remember(T, b, { year: w.year, kind: 'betrayed', person: a.id, faction: a.faction, weight: -50 });
  const found = grudgesAgainst(w, [a]).get(a.id) ?? [];
  assert.ok(found.some(([q]) => q === b), 'the new grudge is there');
  assert.equal(plain(grudgesAgainst(w, [a]), new Set([a.id])), plain(grudgesAgainst(w, null), new Set([a.id])));
});

// The indexes hear of changes from the one place each is made. Making them anywhere else
// would leave an index short, so the code is checked for it.
test('people join factions, set out and remember wrongs only where the indexes hear of it', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.name.endsWith('.ts')) files.push(at);
    }
  };
  walk(new URL('../src', import.meta.url).pathname);
  const found: string[] = [];
  for (const file of files) {
    const name = file.slice(file.indexOf('/src/') + 1);
    readFileSync(file, 'utf8').split('\n').forEach((line: string, i: number) => {
      const at = `${name}:${i + 1}`;
      const joins = /\.faction\s*=(?!=)\s*(\S+)/.exec(line); // leaving (-1) needs no word to the index
      if (joins && !joins[1].startsWith('-1') && name !== 'src/sim/people.ts') found.push(`${at} sets faction (use setFaction)`);
      if (/\.journey\s*=(?!=)/.test(line) && name !== 'src/sim/journeys.ts') found.push(`${at} sets a journey (only setOut may)`);
      if (/\.memories\.(push|unshift|splice)\(/.test(line) && name !== 'src/sim/life.ts') found.push(`${at} adds a memory (use remember)`);
      if (/\.memories\s*=(?!=)/.test(line) && !/\.memories\s*=\s*\w+\.memories\.filter\(/.test(line)) found.push(`${at} replaces memories (only filtering is allowed)`);
    });
  }
  assert.deepEqual(found, []);
});

test('evidence is weighed as before: the quick read of the current answer matches the full one', async () => {
  const L = await import('../src/sim/laws.ts');
  // @ts-ignore: plain JavaScript modules
  const { cursor } = await import('../tools/rng.mjs');
  // The rule as it was written first, on a full read of the ledger.
  const before = (ledger: any, answers: number | number[], weight: number, source: string, zeal: number) => {
    const list = Array.isArray(answers) ? answers : [answers];
    const cur = L.read(ledger);
    const n = ledger.w.length;
    const near = (i: number, j: number) => Math.min((i - j + n) % n, (j - i + n) % n) <= ledger.window;
    const against = cur.weight > 0 && !list.some((i) => near(i, cur.answer));
    const w = against ? Math.floor((weight * (10000 - zeal * zeal)) / 10000) : weight;
    for (const i of list) ledger.w[i] += w;
    ledger.from[source] += w * list.length;
  };
  for (let k = 0; k < 300; k++) {
    const c = cursor('Speed Test', 'LEDGER', k);
    const n = [3, 5, 12, 24][k % 4];
    const window = c.range(0, Math.min(3, n >> 1));
    const a = L.newLedger(n, window);
    const b = L.newLedger(n, window);
    for (let step = 0; step < 40; step++) {
      const answers = c.chance(30) ? [c.range(0, n - 1), c.range(0, n - 1)] : c.range(0, n - 1);
      const weight = c.range(1, 60);
      const zeal = c.range(0, 100);
      L.add(a, answers, weight, 'observed', zeal);
      before(b, answers, weight, 'observed', zeal);
      assert.deepEqual(a.w, b.w, `ledger ${k}, step ${step}`);
    }
  }
});
