// Experience shapes temperament (docs/06 §3.1). How far people move from the
// temperament they were born with, whether whole populations drift to extremes,
// which experiences do the moving, and what it changes in the world. Compared with
// worlds where people stay as they were born.
//
//   npm run temper               (6 seeds, 300 years)
//   npm run temper -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { TRAITS, type Person } from '../src/sim/types.ts';
import { rankName, trainedRank } from '../src/sim/rules.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';

const EVENTS = ['war.declared', 'county.taken', 'death.battle', 'schism', 'coup', 'plot.told', 'raid'];

export function temper(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const drift: Record<string, number>[] = [];
  const grown = (p: Person) => alive(p) && w.year - p.born >= 16;
  for (let y = 100; y <= years; y += 100) {
    runYears(w, Math.min(100, years - (y - 100)), T);
    const now = w.living.filter(grown);
    drift.push(Object.fromEntries(TRAITS.map((k) => [k, now.reduce((s, p) => s + p.personality[k], 0) / Math.max(1, now.length)])));
  }
  const lives = w.people.filter((p) => p.born > 0 && p.died >= 0 && p.rank >= trainedRank() && p.nature);
  const stats = Object.fromEntries(Object.entries(w.stats).filter(([k]) => k.startsWith('temper.')));
  const moved = Object.fromEntries(Object.entries(w.stats).filter(([k]) => k.startsWith('moved.')));
  const events = Object.fromEntries(EVENTS.map((k) => [k, w.stats[`event.${k}`] ?? 0]));
  return { lives: lives.map((p) => ({ nature: p.nature!, now: p.personality, years: p.died - p.born })), drift, stats, moved, events };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const corr = (a: number[], b: number[]) => {
  const ma = mean(a);
  const mb = mean(b);
  const cov = mean(a.map((x, i) => (x - ma) * (b[i] - mb)));
  return cov / Math.max(1e-9, sd(a) * sd(b));
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 6);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const off: Tuning = { ...DEFAULT_SIM_TUNING, 'temper.percent': 0 };
  const arms = [['As tuned', DEFAULT_SIM_TUNING], ['People stay as born', off]] as const;
  const runs = arms.map(([label, T]) => ({ label, rs: seeds.map((s) => temper(s, years, T)) }));
  const tuned = runs[0].rs;
  const all = tuned.flatMap((r) => r.lives);
  const long = all.filter((l) => l.years >= 40);
  console.log(`${n} seeds, ${years} years. Lives: ${all.length} people born in the world, who reached ${rankName(trainedRank())} and died before the end; ${long.length} of them lived 40 years or more.\n`);
  console.log('| Trait | Spread at birth | Spread at death | Moved on average | Moved 20 or more | Was there at birth | Lived 40+: moved | Lived 40+: was there at birth |');
  console.log('|---|---|---|---|---|---|---|---|');
  const there = (ls: typeof all, k: (typeof TRAITS)[number]) => Math.round(corr(ls.map((l) => l.nature[k]), ls.map((l) => l.now[k])) ** 2 * 100);
  const moved = (ls: typeof all, k: (typeof TRAITS)[number]) => ls.map((l) => Math.abs(l.now[k] - l.nature[k]));
  for (const k of TRAITS) {
    const m = moved(all, k);
    console.log(`| ${k[0].toUpperCase() + k.slice(1)} | ${sd(all.map((l) => l.nature[k])).toFixed(0)} | ${sd(all.map((l) => l.now[k])).toFixed(0)} | ${mean(m).toFixed(1)} | ${Math.round((m.filter((x) => x >= 20).length * 100) / all.length)}% | ${there(all, k)}% | ${mean(moved(long, k)).toFixed(1)} | ${there(long, k)}% |`);
  }
  console.log('\n"Was there at birth" is the share of the spread in temperament at death that the temperament at birth accounts for (r², in percent). The rest is what life did.\n');
  console.log(`| Average among grown people alive | ${tuned[0].drift.map((_, i) => `Year ${(i + 1) * 100}`).join(' | ')} |`);
  console.log(`|---|${tuned[0].drift.map(() => '---').join('|')}|`);
  for (const k of TRAITS) console.log(`| ${k[0].toUpperCase() + k.slice(1)} | ${tuned[0].drift.map((_, i) => mean(tuned.map((r) => r.drift[i][k])).toFixed(0)).join(' | ')} |`);
  console.log('\nAt birth every trait averages 50.\n');
  const taken: Record<string, number> = {};
  for (const r of tuned) for (const [k, v] of Object.entries(r.stats)) taken[k] = (taken[k] ?? 0) + v;
  console.log('| Experience | Times taken in |');
  console.log('|---|---|');
  for (const [k, v] of Object.entries(taken).sort((a, b) => b[1] - a[1])) console.log(`| ${k.replace('temper.', '')} | ${v} |`);
  const net: Record<string, number> = {};
  for (const r of tuned) for (const [k, v] of Object.entries(r.moved)) net[k] = (net[k] ?? 0) + v;
  const thousands = (v: number) => `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) / 1000)}k`;
  console.log('\nWhat moved each trait, in points summed over everyone, all seeds (the three largest each way):\n');
  console.log('| Trait | Pushed up by | Pushed down by |');
  console.log('|---|---|---|');
  for (const k of TRAITS) {
    const by = Object.entries(net)
      .filter(([key]) => key.endsWith(`.${k}`))
      .map(([key, v]) => [key.slice('moved.'.length, -k.length - 1), v] as const);
    const up = by.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const down = by.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1]).slice(0, 3);
    console.log(`| ${k[0].toUpperCase() + k.slice(1)} | ${up.map(([x, v]) => `${x} ${thousands(v)}`).join(', ')} | ${down.map(([x, v]) => `${x} ${thousands(v)}`).join(', ')} |`);
  }
  console.log(`\n| In ${years} years, all seeds | ${runs.map((r) => r.label).join(' | ')} |`);
  console.log(`|---|${runs.map(() => '---').join('|')}|`);
  for (const k of EVENTS) console.log(`| ${k} | ${runs.map((r) => r.rs.reduce((s, x) => s + x.events[k], 0)).join(' | ')} |`);
}
