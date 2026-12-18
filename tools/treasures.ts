// What the heights need (docs/05 §6.3): rare treasures, which the default ruleset asks for from
// `skill.treasure.minRank` up. Runs the same worlds twice: as tuned, and with no treasure needed.
//
//   npm run treasures            (8 seeds, 300 years)
//   npm run treasures -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { needsTreasure, treasureCounts } from '../src/sim/treasures.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';
import { rankName, topRank } from '../src/sim/rules.ts';

export function treasures(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const out: Record<string, number> = { expertYears: 0, waitingYears: 0, expertsAtEnd: 0, levelSum: 0, higherEver: 0 };
  const minRank = T['duel.minRank'];
  const reached = new Set<number>();
  for (let y = 0; y < years; y++) {
    runYears(w, 1, T);
    for (const p of w.living) {
      if (p.died >= 0 || p.rank < minRank) continue;
      out.expertYears++;
      if (needsTreasure(w, T, p)) out.waitingYears++;
      if (p.rank > minRank) reached.add(p.id);
    }
  }
  for (const p of w.living) if (p.died < 0 && p.rank === minRank) {
    out.expertsAtEnd++;
    out.levelSum += p.level;
  }
  out.higherEver = reached.size;
  for (const e of w.chronicle) {
    if (e.kind === 'duel.treasure') {
      out.contests = (out.contests ?? 0) + 1;
      if (e.text.includes(' fell')) out.contestDeaths = (out.contestDeaths ?? 0) + 1;
    }
    if (['treasure.omen', 'treasure.found', 'treasure.given'].includes(e.kind)) out[e.kind] = (out[e.kind] ?? 0) + 1;
  }
  const c = treasureCounts(w);
  out.used = c.used;
  out.gone = c.gone;
  out.lyingAtEnd = c.lying;
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 8);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const free: Tuning = { ...DEFAULT_SIM_TUNING, 'skill.treasure.minRank': 99 };
  const arms: [string, Tuning][] = [['As tuned', DEFAULT_SIM_TUNING], ['Nothing needed', free]];
  const rows = arms.map(([label, T]) => {
    const sum: Record<string, number> = {};
    for (const seed of seeds) for (const [k, v] of Object.entries(treasures(seed, years, T))) sum[k] = (sum[k] ?? 0) + v;
    return { label, ...sum } as any;
  });
  const v = (x: number | undefined) => x ?? 0;
  console.log(`${n} seeds, ${years} years.\n`);
  const lines: [string, (r: any) => string | number][] = [
    ['Treasures that appeared', (r) => v(r['treasure.omen'])],
    ['…found by a seeker', (r) => v(r['treasure.found'])],
    ['…given from a faction\'s store', (r) => v(r['treasure.given'])],
    ['…used', (r) => v(r.used)],
    ['…gone unclaimed', (r) => v(r.gone)],
    ['…still lying unclaimed at the end', (r) => v(r.lyingAtEnd)],
    ['Fights over a treasure', (r) => v(r.contests)],
    ['…in which the loser died', (r) => v(r.contestDeaths)],
    ['Expert-years spent waiting for a treasure (%)', (r) => (r.expertYears ? Math.round((r.waitingYears * 100) / r.expertYears) : 0)],
    [`${rankName(DEFAULT_SIM_TUNING['duel.minRank'])} alive at the end`, (r) => v(r.expertsAtEnd)],
    ['…their average level', (r) => (r.expertsAtEnd ? (Math.round((r.levelSum * 10) / r.expertsAtEnd) / 10).toFixed(1) : '-')],
    [`Ever rose above ${rankName(DEFAULT_SIM_TUNING['duel.minRank'])} (top rank: ${rankName(topRank())})`, (r) => v(r.higherEver)],
  ];
  console.log(`| | ${rows.map((r) => r.label).join(' | ')} |`);
  console.log(`|---|${rows.map(() => '---').join('|')}|`);
  for (const [h, f] of lines) console.log(`| ${h} | ${rows.map(f).join(' | ')} |`);
}
