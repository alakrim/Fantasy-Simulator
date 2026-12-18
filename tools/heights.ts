// The heights (owner's answer, docs/05 §6.1): do great experts deter, and
// what happens when two of them meet? Runs the same worlds twice: as tuned,
// and with councils blind to the peril (every decision.peril.* set to 0).
//
//   npm run heights            (12 seeds, 300 years)
//   npm run heights -- 6 200   (6 seeds, 200 years)

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { trueBests } from '../src/sim/intel.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';
import { rankName } from '../src/sim/rules.ts';

const ATTACKS = new Set(['battle.won', 'battle.lost', 'raid', 'raid.repelled']);

export function heights(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const minRank = T['duel.minRank'];
  const out = { yearsWithExpert: 0, yearsWithout: 0, attacksOnExpert: 0, attacksOnOthers: 0, attacksByOutmatched: 0, duels: 0, duelDeaths: 0, woundedWinners: 0, populaceLost: 0 };
  for (let y = 0; y < years; y++) {
    const best = trueBests(w);
    const alive = w.factions.filter((f) => f.ended < 0);
    for (const f of alive) best[f.id] >= minRank ? out.yearsWithExpert++ : out.yearsWithout++;
    const c0 = w.chronicle.length;
    const populace0 = w.counties.reduce((s, c) => s + c.populace, 0);
    runYears(w, 1, T);
    let ruined = 0;
    for (const e of w.chronicle.slice(c0)) {
      if (ATTACKS.has(e.kind)) {
        const [a, d] = e.factions;
        if (best[d] >= minRank) {
          out.attacksOnExpert++;
          if (best[a] < best[d]) out.attacksByOutmatched++;
        } else out.attacksOnOthers++;
      }
      if (e.kind === 'duel.high') {
        out.duels++;
        if (e.text.includes(' fell')) out.duelDeaths++;
        if (e.text.includes('was wounded')) out.woundedWinners++;
        ruined++;
      }
    }
    if (ruined) out.populaceLost += Math.max(0, populace0 - w.counties.reduce((s, c) => s + c.populace, 0));
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 12);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const blind: Tuning = { ...DEFAULT_SIM_TUNING };
  for (const k of Object.keys(blind)) if (k.startsWith('decision.peril.')) blind[k] = 0;
  const arms: [string, Tuning][] = [['Councils weigh the peril', DEFAULT_SIM_TUNING], ['Councils blind to it', blind]];
  const rows = arms.map(([label, T]) => {
    const sum: Record<string, number> = {};
    for (const seed of seeds) for (const [k, v] of Object.entries(heights(seed, years, T))) sum[k] = (sum[k] ?? 0) + v;
    return { label, ...sum } as any;
  });
  const per = (a: number, b: number) => (b ? (Math.round((a * 1000) / b) / 10).toFixed(1) : '-');
  console.log(`${n} seeds, ${years} years.\n`);
  const lines: [string, (r: any) => string | number][] = [
    [`Faction-years with someone of ${rankName(DEFAULT_SIM_TUNING['duel.minRank'])} or greater`, (r) => r.yearsWithExpert],
    ['Attacks on such factions, per 100 of their years', (r) => per(r.attacksOnExpert, r.yearsWithExpert)],
    ['…of them by a faction with no one of that rank', (r) => r.attacksByOutmatched],
    ['Attacks on other factions, per 100 of their years', (r) => per(r.attacksOnOthers, r.yearsWithout)],
    ['Duels between experts', (r) => r.duels],
    ['…in which the loser died', (r) => r.duelDeaths],
    ['…in which the winner was wounded', (r) => r.woundedWinners],
  ];
  console.log(`| | ${rows.map((r) => r.label).join(' | ')} |`);
  console.log(`|---|${rows.map(() => '---').join('|')}|`);
  for (const [h, f] of lines) console.log(`| ${h} | ${rows.map(f).join(' | ')} |`);
}
