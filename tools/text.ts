// What a house reads: the news as it was stored, against the news as the
// line engine tells it (docs/19). Counts lines, distinct lines, distinct
// shapes once names are taken out, the ten commonest shapes, code names on
// screen, and lines about the house's own people.
//
// Usage: node tools/text.ts [seeds=4] [years=60] [--samples]

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { factionNews } from '../src/sim/news/index.ts';
import { tellNews } from '../src/text/news.ts';
import { checkBank, bankSize, lines } from '../src/text/lines.ts';
import { DEFAULT_SIM_TUNING } from '../src/sim/tuning.ts';

const SEEDS = ['Crimson Winter', 'Jade Moon', 'Ashen Peak', 'Moon Crane', 'Silent Pine', 'Gilded Crane', 'Cold Dew Valley', 'Iron Lantern'];
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const nSeeds = Math.max(1, Math.min(SEEDS.length, Number(args[0] ?? 4)));
const years = Math.max(5, Number(args[1] ?? 60));
const samples = process.argv.includes('--samples');
const T = DEFAULT_SIM_TUNING;

/** A line with its names and numbers taken out: every capitalised word that does not open a sentence. */
const shape = (s: string) => s.replace(/\d+/g, '#').replace(/(^|[.!?:]\s+)([A-Z])/g, '$1\u0001$2').replace(/\b(?<!\u0001)[A-Z][\w'-]*(\s+[A-Z][\w'-]*)*/g, 'N').replace(/\u0001/g, '');
const CODE = /\((?:[a-z]+\.)+[a-z]+\)|\b[a-z]+\.[a-z]+\b/;

interface Tally {
  lines: number;
  distinct: Set<string>;
  shapes: Map<string, number>;
  codes: number;
  ours: number;
}
const fresh = (): Tally => ({ lines: 0, distinct: new Set(), shapes: new Map(), codes: 0, ours: 0 });
const before = fresh();
const after = fresh();
const add = (t: Tally, s: string, ours: boolean) => {
  t.lines++;
  t.distinct.add(s);
  const sh = shape(s);
  t.shapes.set(sh, (t.shapes.get(sh) ?? 0) + 1);
  if (CODE.test(s)) t.codes++;
  if (ours) t.ours++;
};
const sample: string[] = [];

for (const seed of SEEDS.slice(0, nSeeds)) {
  const w = createWorld(seed, { tuning: T });
  runYears(w, 100, T);
  // The three largest houses at the start, as a player might choose.
  const count = new Map<number, number>();
  for (const p of w.living) if (p.faction >= 0) count.set(p.faction, (count.get(p.faction) ?? 0) + 1);
  const houses = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([id]) => id);
  const seen = houses.map(() => new Set<number>());
  for (let y = 0; y < years; y += 5) {
    runYears(w, Math.min(5, years - y), T);
    houses.forEach((h, hi) => {
      if (w.factions[h].ended >= 0) return;
      const items = factionNews(w, h, { sinceYear: w.year - 5 }).filter((n) => !seen[hi].has(n.id));
      const told = tellNews(w, h, items, T);
      items.forEach((n, i) => {
        seen[hi].add(n.id);
        const person = n.subjectPerson >= 0 ? w.people[n.subjectPerson] : null;
        const ours = (!!person && person.faction === h) || n.subjectFaction === h;
        add(before, n.text, ours);
        add(after, told[i].text, ours);
        if (samples && sample.length < 40 && i % 7 === 0) sample.push(`| ${n.text} | ${told[i].text} |`);
      });
    });
  }
}

const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
const top10 = (t: Tally) => [...t.shapes.values()].sort((a, b) => b - a).slice(0, 10).reduce((s, v) => s + v, 0);
console.log(`# What a house reads\n\n${nSeeds} seeds; the three largest houses of each; news heard over ${years} years after year 100.\n`);
console.log('| | Stored text | Told by the line engine |');
console.log('|---|---|---|');
console.log(`| Lines | ${before.lines} | ${after.lines} |`);
console.log(`| Distinct lines | ${pct(before.distinct.size, before.lines)}% | ${pct(after.distinct.size, after.lines)}% |`);
console.log(`| Distinct shapes (names taken out) | ${before.shapes.size} | ${after.shapes.size} |`);
console.log(`| Share held by the ten commonest shapes | ${pct(top10(before), before.lines)}% | ${pct(top10(after), after.lines)}% |`);
console.log(`| Lines showing a code name | ${pct(before.codes, before.lines)}% | ${pct(after.codes, after.lines)}% |`);
console.log(`| Lines about our own house or people | ${pct(before.ours, before.lines)}% | ${pct(after.ours, after.lines)}% |`);
console.log('\n## The commonest shapes, told by the engine\n');
for (const [s, n] of [...after.shapes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`- ${pct(n, after.lines)}%: ${s}`);
const problems = checkBank(lines());
console.log(`\n## The bank\n\n${bankSize(lines()).map((b) => `- ${b.topic}: ${b.lines} lines, ${b.sentences} sentences with their choices`).join('\n')}\n- Problems found by checkBank: ${problems.length}`);
if (samples) console.log(`\n## Samples\n\n| Stored | Told |\n|---|---|\n${sample.join('\n')}`);
