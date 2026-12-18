// A leader's standing (docs/05 §5.6): take the same worlds at the same moment and
// give every leader one record: just come from great victories, as they are, or
// from bitter defeats. Nothing else changes. Count what their own people do.
//
//   npm run standing            (8 seeds, 20 years after year 30)
//   npm run standing -- 12 30   (12 seeds, 30 years)

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { devoted } from '../src/sim/factions.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';

const WARMUP = 30;
const KINDS = ['plot.whisper', 'plot.told', 'plot.found', 'schism', 'coup', 'coup.failed', 'awe'];

export function standing(seed: string, years: number, renown: number | null) {
  const w = createWorld(seed);
  runYears(w, WARMUP);
  const leaders = new Map(w.factions.filter((f) => f.ended < 0).map((f) => [f.id, f.leader]));
  if (renown !== null) for (const f of w.factions) if (f.ended < 0 && f.tenure) f.tenure.renown = renown;
  // Devotion right after: how many of the leaders' people hold them in awe.
  let devotedNow = 0;
  let members = 0;
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    for (const p of w.living) if (p.faction === f.id && p.died < 0 && p.id !== f.leader && p.rank >= 1) {
      members++;
      if (devoted(w, p, f)) devotedNow++;
    }
  }
  const before = { ...w.stats };
  runYears(w, years);
  const out: Record<string, number> = { devotedPercent: Math.round((devotedNow * 100) / Math.max(1, members)), stillLeading: 0 };
  for (const k of ['plot.foundOnWhispers', 'plot.struckUnheard', 'plot.toldInPrivate', 'plot.enemiesMade']) out[k] = (w.stats[k] ?? 0) - (before[k] ?? 0);
  for (const k of KINDS) out[k] = 0;
  for (const e of w.chronicle) if (e.year >= WARMUP && KINDS.includes(e.kind) && leaders.has(e.factions[e.kind === 'schism' ? 1 : 0])) out[e.kind]++;
  for (const [f, l] of leaders) if (w.factions[f].ended < 0 && w.factions[f].leader === l) out.stillLeading++;
  out.leaders = leaders.size;
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 8);
  const years = Number(process.argv[3] ?? 20);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const max = T['renown.max'];
  const arms: [string, number | null][] = [[`Great victories (renown ${max})`, max], ['As they are', null], [`Bitter defeats (renown -${max})`, -max]];
  const rows = arms.map(([label, r]) => {
    const sum: Record<string, number> = {};
    for (const seed of seeds) for (const [k, v] of Object.entries(standing(seed, years, r))) sum[k] = (sum[k] ?? 0) + v;
    sum.devotedPercent = Math.round(sum.devotedPercent / n);
    return { label, ...sum };
  });
  console.log(`${n} seeds; at year ${WARMUP} every leader is given one record; counts over the next ${years} years in their factions.\n`);
  const lines: [string, (r: any) => string | number][] = [
    ['Members devoted to the leader at once (%)', (r) => r.devotedPercent],
    ['The young holding the leader in awe (chronicle)', (r) => r.awe],
    ['Whispers of plots reported to the leader', (r) => r['plot.whisper']],
    ['Plots told to the leader by one asked to join', (r) => r['plot.told']],
    ['Plots the leader uncovered', (r) => r['plot.found']],
    ['…of them after hearing whispers', (r) => r['plot.foundOnWhispers']],
    ['Plots that struck with no whisper heard', (r) => r['plot.struckUnheard']],
    ['Members who told the leader in private (loyalty 80+)', (r) => r['plot.toldInPrivate']],
    ['Plotters made personal enemies (loyalty 95+)', (r) => r['plot.enemiesMade']],
    ['Breakaways', (r) => r.schism],
    ['Coups', (r) => r.coup],
    ['Coups that failed', (r) => r['coup.failed']],
    ['Leaders still leading at the end', (r) => `${r.stillLeading} of ${r.leaders}`],
  ];
  console.log(`| | ${rows.map((r) => r.label).join(' | ')} |`);
  console.log(`|---|${rows.map(() => '---').join('|')}|`);
  for (const [h, f] of lines) console.log(`| ${h} | ${rows.map(f).join(' | ')} |`);
}
