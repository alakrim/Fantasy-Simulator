// What mercy costs, and what hardness costs (docs/05 §2.1): take the same worlds at the same moment and
// set every family head's choice of how many untrained kin to keep: none, as
// their temperament has it, or the most. Nothing else changes.
//
//   npm run mercy             (8 seeds, 60 years after year 30)
//   npm run mercy -- 12 100   (12 seeds, 100 years)

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { isTrained } from '../src/sim/rules.ts';

const WARMUP = 30;

export function mercy(seed: string, years: number, keep: number | null) {
  const w = createWorld(seed);
  runYears(w, WARMUP);
  const families = w.factions.filter((f) => f.ended < 0 && f.kind === 'family');
  const ids = new Set(families.map((f) => f.id));
  if (keep !== null) for (const f of families) f.policy = { commonersPerCounty: keep };
  const people0 = w.people.length;
  let shortYears = 0;
  for (let y = 0; y < years; y++) {
    runYears(w, 1);
    for (const f of families) if (f.ended < 0 && f.shortage) shortYears++;
  }
  const alive = families.filter((f) => f.ended < 0);
  const out = { families: families.length, survived: alive.length, wealth: 0, trained: 0, commonKin: 0, giftedBorn: 0, turnedOut: 0, schisms: 0, grudges: 0, shortYears };
  for (const f of alive) {
    out.wealth += f.wealth;
    for (const p of w.living) {
      if (p.faction !== f.id || p.died >= 0) continue;
      if (isTrained(p)) out.trained++;
      if (p.rank === 0 && w.year - p.born >= 16) out.commonKin++;
      if (p.memories.some((m) => m.kind === 'turned_out' && m.person === f.leader)) out.grudges++;
    }
  }
  for (let i = people0; i < w.people.length; i++) if (ids.has(w.people[i].bornInto) && w.people[i].gift > 0) out.giftedBorn++;
  for (const e of w.chronicle) {
    if (e.year < WARMUP) continue;
    if (e.kind === 'turned.out' && ids.has(e.factions[0])) out.turnedOut += Number(e.text.match(/turned (\d+)/)?.[1] ?? 0);
    if (e.kind === 'schism' && ids.has(e.factions[1])) out.schisms++;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 8);
  const years = Number(process.argv[3] ?? 60);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const max = T['family.commonersPerCountyMax'];
  const arms: [string, number | null][] = [['Keep none', 0], ['As their temperament has it', null], [`Keep the most (${max} a county)`, max]];
  const rows = arms.map(([label, keep]) => {
    const sum: Record<string, number> = {};
    for (const seed of seeds) for (const [k, v] of Object.entries(mercy(seed, years, keep))) sum[k] = (sum[k] ?? 0) + v;
    return { label, ...sum };
  });
  console.log(`${n} seeds; at year ${WARMUP} every family head is set to one choice; counts over the next ${years} years (families alive at year ${WARMUP}).\n`);
  const col = (r: any) => [
    `${r.survived} of ${r.families}`,
    Math.round(r.wealth / Math.max(1, r.survived)),
    r.trained,
    r.commonKin,
    r.giftedBorn,
    r.turnedOut,
    r.schisms,
    r.grudges,
    r.shortYears,
  ];
  const head = ['Families surviving', 'Wealth per surviving family', 'Trained and above', 'Grown untrained kin', 'Gifted children born', 'Untrained kin turned out', 'Schisms', 'Members holding it against the head that kin were turned out', 'Family-years short of wealth'];
  console.log(`| | ${rows.map((r) => r.label).join(' | ')} |`);
  console.log(`|---|${rows.map(() => '---').join('|')}|`);
  head.forEach((h, i) => console.log(`| ${h} | ${rows.map((r) => col(r)[i]).join(' | ')} |`));
}
