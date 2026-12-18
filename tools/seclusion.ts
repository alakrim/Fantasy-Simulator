// Seclusion (docs/06 §3.6): who withdraws, why and for how long, what it does to
// the heights, and what it costs their people. Compared with worlds where no one
// withdraws.
//
//   npm run seclusion               (6 seeds, 300 years)
//   npm run seclusion -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { secluded } from '../src/sim/seclusion.ts';
import { needsTreasure } from '../src/sim/treasures.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../src/sim/tuning.ts';
import { rankName, topRank, trainedRank } from '../src/sim/rules.ts';

// The ranks from the trained one up, in three bands: the trained, the next rank, and the rest.
const BANDS: [string, number, number][] = [
  [rankName(trainedRank()), trainedRank(), trainedRank()],
  [rankName(trainedRank() + 1), trainedRank() + 1, trainedRank() + 1],
  [`${rankName(trainedRank() + 2)} and above`, trainedRank() + 2, topRank()],
];
const EXPERT = trainedRank() + 2;
const WHY = ['wounds', 'plateau', 'art', 'gains'] as const;

export function seclusionRun(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  const years_ = BANDS.map(() => ({ all: 0, secluded: 0, wounds: 0, plateau: 0, art: 0, gains: 0 }));
  const experts = { all: 0, secluded: 0, post: 0, waiting: 0 };
  for (let y = 0; y < years; y++) {
    runYears(w, 1, T);
    const posts = new Set<number>();
    for (const f of w.factions) if (f.ended < 0 && f.leader >= 0) posts.add(f.leader);
    for (const c of w.counties) if (c.steward >= 0) posts.add(c.steward);
    for (const p of w.living) {
      if (!alive(p) || p.rank < trainedRank()) continue;
      const b = BANDS.findIndex(([, lo, hi]) => p.rank >= lo && p.rank <= hi);
      const row = years_[b];
      row.all++;
      if (secluded(w, p)) {
        row.secluded++;
        row[p.secluded!.why]++;
      }
      if (p.rank >= EXPERT) {
        experts.all++;
        if (secluded(w, p)) experts.secluded++;
        else if (posts.has(p.id)) experts.post++;
        else if (needsTreasure(w, T, p)) experts.waiting++;
      }
    }
  }
  const count = (lo: number) => w.living.filter((p) => alive(p) && p.rank >= lo).length;
  return {
    bands: years_,
    experts,
    adept: count(trainedRank() + 1),
    expert: count(EXPERT),
    battleDeaths: w.stats['event.death.battle'] ?? 0,
    expertAway: w.stats['battle.expertSecluded'] ?? 0,
    decisions: w.stats['decision.all'] ?? 0,
    byHeir: w.stats['decision.byHeir'] ?? 0,
    byElders: w.stats['decision.byElders'] ?? 0,
    entered: Object.fromEntries(WHY.map((k) => [k, w.stats[`seclusion.${k}`] ?? 0])),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 6);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const off: Tuning = { ...DEFAULT_SIM_TUNING };
  for (const k of Object.keys(off)) if (k.startsWith('seclusion.chance.') || k === 'seclusion.wounds.chance' || k === 'seclusion.plateau.chance') off[k] = 0;
  const runs = [['As tuned', DEFAULT_SIM_TUNING], ['No one withdraws', off]] as const;
  const out = runs.map(([label, T]) => {
    const rs = seeds.map((s) => seclusionRun(s, years, T));
    const sum = (f: (r: (typeof rs)[number]) => number) => rs.reduce((a, r) => a + f(r), 0);
    return { label, rs, sum };
  });
  const tuned = out[0];
  console.log(`${n} seeds, ${years} years. Each person of rank ${rankName(trainedRank())} or above is counted once a year.\n`);
  console.log('| Rank | Person-years | Withdrawn | To heal | At a plateau | To hone an art | For small gains |');
  console.log('|---|---|---|---|---|---|---|');
  BANDS.forEach(([name], i) => {
    const all = tuned.sum((r) => r.bands[i].all);
    const pc = (k: 'secluded' | (typeof WHY)[number]) => `${Math.round((tuned.sum((r) => r.bands[i][k]) * 100) / Math.max(1, all))}%`;
    console.log(`| ${name} | ${all} | ${pc('secluded')} | ${pc('wounds')} | ${pc('plateau')} | ${pc('art')} | ${pc('gains')} |`);
  });
  const ex = tuned.sum((r) => r.experts.all);
  const share = (k: 'secluded' | 'post' | 'waiting') => Math.round((tuned.sum((r) => r.experts[k]) * 100) / Math.max(1, ex));
  console.log(`\n${rankName(EXPERT)} and above, ${ex} expert-years: ${share('secluded')}% withdrawn, ${share('post')}% holding a post, ${share('waiting')}% waiting for a treasure, ${100 - share('secluded') - share('post') - share('waiting')}% free.\n`);
  console.log(`| At year ${years}, all seeds | ${out.map((o) => o.label).join(' | ')} |`);
  console.log(`|---|${out.map(() => '---').join('|')}|`);
  const rows: [string, (o: (typeof out)[number]) => number | string][] = [
    [`${rankName(trainedRank() + 1)} and above alive`, (o) => o.sum((r) => r.adept)],
    [`${rankName(EXPERT)} and above alive`, (o) => o.sum((r) => r.expert)],
    ['Deaths in battle', (o) => o.sum((r) => r.battleDeaths)],
    ['Battles fought where the defenders had an expert withdrawn', (o) => o.sum((r) => r.expertAway)],
    ['Seclusions: to heal / plateau / art / gains', (o) => WHY.map((k) => o.sum((r) => r.entered[k])).join(' / ')],
    ['Council decisions', (o) => o.sum((r) => r.decisions)],
    ['…with the leader away for years: the heir acting / the elders alone', (o) => `${o.sum((r) => r.byHeir)} / ${o.sum((r) => r.byElders)}`],
  ];
  for (const [h, f] of rows) console.log(`| ${h} | ${out.map(f).join(' | ')} |`);
}
