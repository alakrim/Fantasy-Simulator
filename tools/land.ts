// What land costs (owner's answer 2, docs/05 §6.2): time spent ruling, local quarrels,
// talent spread thin, upkeep. Samples every faction every 10 years and groups them by
// how many counties they hold. Then runs the same worlds with land made free (no ruling
// time, no county upkeep, everyone at every battle) to see what the burden changes.
//
//   npm run land            (8 seeds, 300 years)
//   npm run land -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { force } from '../src/sim/conflict.ts';
import { rulingShares } from '../src/sim/duties.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';
import { div } from '../src/sim/util.ts';

const BUCKETS: [string, number, number][] = [
  ['1', 1, 1],
  ['2–5', 2, 5],
  ['6–10', 6, 10],
  ['11 or more', 11, 999],
];

export function land(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const rows = BUCKETS.map(() => ({ n: 0, ruling: 0, short: 0, defended: 0, expertLeader: 0 }));
  const largest: number[] = [];
  for (let y = 10; y <= years; y += 10) {
    runYears(w, 10, T);
    const ruling = rulingShares(w, T);
    for (const f of w.factions) {
      if (f.ended >= 0 || f.leader < 0) continue;
      const held = w.counties.filter((c) => c.owner === f.id);
      const b = BUCKETS.findIndex(([, lo, hi]) => held.length >= lo && held.length <= hi);
      if (b < 0) continue;
      const whole = Math.max(1, force(w, T, f.id).total);
      let share = 0;
      for (const c of held) share += div(force(w, T, f.id, { county: c.id, side: 'defend' }).total * 100, whole);
      const r = rows[b];
      r.n++;
      r.ruling += ruling.get(f.leader) ?? 0;
      r.short += f.shortage ? 1 : 0;
      r.defended += div(share, held.length);
      r.expertLeader += w.people[f.leader].rank >= T['duel.minRank'] ? 1 : 0;
    }
    if (y % 100 === 0) {
      const counts = new Map<number, number>();
      for (const c of w.counties) if (c.owner >= 0) counts.set(c.owner, (counts.get(c.owner) ?? 0) + 1);
      largest.push(Math.max(0, ...counts.values()));
    }
  }
  return { rows, largest };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 8);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const free: Tuning = { ...DEFAULT_SIM_TUNING };
  for (const k of ['rule.leader', 'rule.perCounty', 'rule.steward', 'rule.unrest', 'upkeep.county', 'upkeep.unrest']) free[k] = 0;
  free['muster.days'] = free['muster.marchDays'] = 100000;
  const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
  const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1] ?? 0;
  console.log(`${n} seeds, ${years} years; every faction sampled every 10 years.\n`);
  const summary: string[] = [];
  for (const [label, T] of [['As tuned', DEFAULT_SIM_TUNING], ['Land made free', free]] as [string, Tuning][]) {
    const rows = BUCKETS.map(() => ({ n: 0, ruling: 0, short: 0, defended: 0, expertLeader: 0 }));
    const largest: number[][] = [];
    for (const seed of seeds) {
      const r = land(seed, years, T);
      r.rows.forEach((x, i) => {
        for (const k of Object.keys(x) as (keyof typeof x)[]) rows[i][k] += x[k];
      });
      r.largest.forEach((v, i) => (largest[i] ??= []).push(v));
    }
    console.log(`**${label}**\n`);
    console.log('| Counties held | Faction samples | Leader\'s time spent ruling (%) | Short of wealth (%) | Strength that can defend a county (% of the whole) | Led by an expert (%) |');
    console.log('|---|---|---|---|---|---|');
    BUCKETS.forEach(([name], i) => {
      const r = rows[i];
      console.log(`| ${name} | ${r.n} | ${r.n ? Math.round(r.ruling / r.n) : '-'} | ${pct(r.short, r.n)} | ${r.n ? Math.round(r.defended / r.n) : '-'} | ${pct(r.expertLeader, r.n)} |`);
    });
    console.log('');
    summary.push(`| ${label} | ${largest.map((xs) => median(xs)).join(' / ')} |`);
  }
  console.log('| | Largest faction\'s counties at the end of each century (median over seeds) |');
  console.log('|---|---|');
  for (const s of summary) console.log(s);
}
