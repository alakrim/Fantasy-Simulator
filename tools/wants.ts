// Wants and fears (docs/06 §3.3–3.4): what grown people want and fear, by rank,
// age and temperament, with a few of them in words. Counted at the end of each
// century, everyone grown and alive at that moment.
//
//   npm run wants               (6 seeds, 300 years)
//   npm run wants -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive, fullName } from '../src/sim/people.ts';
import { rankName, topRank, trainedRank } from '../src/sim/rules.ts';
import { TRAITS, type Aim, type Person, type Personality, type World } from '../src/sim/types.ts';
import { WANTS, FEARS } from '../src/sim/wants.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';

// Rank bands from the active ruleset: below trained, trained, the next, and the rest.
const RANKS: (readonly [string, number, number])[] = [
  [`Below ${rankName(trainedRank())}`, 0, trainedRank() - 1],
  [rankName(trainedRank()), trainedRank(), trainedRank()],
  [rankName(trainedRank() + 1), trainedRank() + 1, trainedRank() + 1],
  [`${rankName(trainedRank() + 2)} and above`, trainedRank() + 2, topRank()],
];
const AGES = [
  ['16–29', 16, 29],
  ['30–59', 30, 59],
  ['60–119', 60, 119],
  ['120 and over', 120, 100000],
] as const;

const WANT_WORDS: Record<string, string> = {
  rank: 'the next rank',
  treasure: 'a rare treasure',
  standing: 'standing in',
  revenge: 'revenge on',
  heirs: 'gifted heirs',
  wealth: 'wealth and comfort',
  bond: 'a bond with',
  safety: 'safety',
};
const FEAR_WORDS: Record<string, string> = {
  early_death: 'dying before the next rank',
  enemy: 'an enemy:',
  loss: 'losing their treasure',
};

interface Held {
  rank: number;
  age: number;
  personality: Personality;
  wants: string[];
  first: string;
  fears: string[];
}

function words(w: World, a: Aim, table: Record<string, string>): string {
  const who = a.target < 0 ? '' : a.kind === 'standing' ? ` ${w.factions[a.target].name}` : ` ${fullName(w.people[a.target])}`;
  return `${table[a.kind]}${who} (${a.weight})`;
}

export function wantsRun(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const held: Held[] = [];
  for (let y = 100; y <= years; y += 100) {
    runYears(w, Math.min(100, years - (y - 100)), T);
    for (const p of w.living) {
      if (!alive(p) || !p.wants) continue;
      held.push({ rank: p.rank, age: w.year - p.born, personality: { ...p.personality }, wants: p.wants.map((a) => a.kind), first: p.wants[0]?.kind ?? '', fears: (p.fears ?? []).map((a) => a.kind) });
    }
  }
  // A few of them, in words: the strongest, and some of the rest.
  const grown = w.living.filter((p) => alive(p) && p.wants);
  const byRank = [...grown].sort((a, b) => b.rank - a.rank || b.level - a.level || a.id - b.id);
  const sample: Person[] = [...byRank.slice(0, 3), ...grown.filter((p) => p.rank <= 2).filter((_, i) => i % 97 === 0).slice(0, 3)];
  const examples = sample.map((p) => {
    const f = p.faction >= 0 ? w.factions[p.faction].name : 'no faction';
    const want = p.wants!.map((a) => words(w, a, WANT_WORDS)).join('; ') || 'nothing much';
    const fear = (p.fears ?? []).map((a) => words(w, a, FEAR_WORDS)).join('; ') || 'nothing much';
    return `${fullName(p)}, ${rankName(p.rank)}, ${w.year - p.born}, ${f}. Wants: ${want}. Fears: ${fear}.`;
  });
  return { held, examples };
}

const pct = (n: number, of: number) => (of ? `${Math.round((n * 100) / of)}%` : '–');

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 6);
  const years = Number(process.argv[3] ?? 300);
  const t0 = Date.now();
  const runs = Array.from({ length: n }, (_, i) => wantsRun(`Equilibrium ${i + 1}`, years, DEFAULT_SIM_TUNING));
  const all = runs.flatMap((r) => r.held);
  console.log(`${n} seeds, ${years} years, ${Date.now() - t0} ms. Grown people alive at the end of each century: ${all.length}. Each holds up to 3 wants and 2 fears.\n`);
  const table = (title: string, rows: readonly (readonly [string, number, number])[], key: (h: Held) => number, kinds: readonly string[], field: 'wants' | 'fears') => {
    console.log(`| ${title} | People | ${kinds.join(' | ')} | Holds none |`);
    console.log(`|---|---|${kinds.map(() => '---').join('|')}|---|`);
    for (const [label, lo, hi] of rows) {
      const g = all.filter((h) => key(h) >= lo && key(h) <= hi);
      console.log(`| ${label} | ${g.length} | ${kinds.map((k) => pct(g.filter((h) => h[field].includes(k)).length, g.length)).join(' | ')} | ${pct(g.filter((h) => !h[field].length).length, g.length)} |`);
    }
    console.log('');
  };
  console.log('Share holding each want, by rank:\n');
  table('Rank', RANKS, (h) => h.rank, WANTS, 'wants');
  console.log('Share whose strongest want it is, by rank:\n');
  console.log(`| Rank | ${WANTS.join(' | ')} |`);
  console.log(`|---|${WANTS.map(() => '---').join('|')}|`);
  for (const [label, lo, hi] of RANKS) {
    const g = all.filter((h) => h.rank >= lo && h.rank <= hi);
    console.log(`| ${label} | ${WANTS.map((k) => pct(g.filter((h) => h.first === k).length, g.length)).join(' | ')} |`);
  }
  console.log('\nShare holding each want, by age:\n');
  table('Age', AGES, (h) => h.age, WANTS, 'wants');
  console.log('Share holding each fear, by rank:\n');
  table('Rank', RANKS, (h) => h.rank, FEARS, 'fears');
  // Temperament: for each want, the traits whose highest quarter holds it most more often than their lowest.
  console.log('Temperament: for each want and fear, the two traits that make the most difference (share holding it in the quarter highest in the trait / the quarter lowest):\n');
  console.log('| Want or fear | First | Second |');
  console.log('|---|---|---|');
  for (const [kind, field] of [...WANTS.map((k) => [k, 'wants'] as const), ...FEARS.map((k) => [k, 'fears'] as const)]) {
    const gaps = TRAITS.map((tr) => {
      const sorted = [...all].sort((a, b) => a.personality[tr] - b.personality[tr]);
      const q = Math.floor(sorted.length / 4);
      const low = sorted.slice(0, q).filter((h) => h[field].includes(kind)).length;
      const high = sorted.slice(sorted.length - q).filter((h) => h[field].includes(kind)).length;
      return { tr, high: pct(high, q), low: pct(low, q), gap: Math.abs(high - low) };
    }).sort((a, b) => b.gap - a.gap);
    const cell = (g: (typeof gaps)[number]) => `${g.tr} ${g.high} / ${g.low}`;
    console.log(`| ${kind} | ${cell(gaps[0])} | ${cell(gaps[1])} |`);
  }
  console.log(`\nSome of them at year ${years} (seed "Equilibrium 1": the three highest in rank, then three others):\n`);
  for (const e of runs[0].examples) console.log(`- ${e}`);
}
