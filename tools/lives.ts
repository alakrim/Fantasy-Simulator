// What a life holds today (docs/06 §1). Follow everyone born in the world who
// reached the trained rank and died before the end, and ask whether the
// temperament they were born with shaped what became of them: compare the quarter
// highest in each trait at birth with the quarter lowest. (Life also moves
// temperament, docs/06 §3.1, so their temperament at death is partly the result.)
//
//   npm run lives               (6 seeds, 300 years)
//   npm run lives -- 4 200

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { TRAITS, type Personality } from '../src/sim/types.ts';
import { rankName, trainedRank } from '../src/sim/rules.ts';

const quiet = (kind: string) => kind === 'marriage' || kind.startsWith('death.');
const LED = new Set(['succession', 'succession.heir', 'succession.elected', 'succession.regent', 'succession.outsider', 'succession.yield', 'coup', 'challenge.won', 'founded', 'schism']);
const VIOLENT = new Set(['battle', 'coup', 'duel', 'executed']);

export interface Life {
  personality: Personality;
  rank: number;
  led: boolean;
  moved: boolean; // died in another faction than the one they grew up in
  violent: boolean;
  aged: boolean;
  events: number; // chronicle events naming them, beyond birth, marriage and death
}

export function lives(seed: string, years: number): Life[] {
  const w = createWorld(seed);
  runYears(w, years);
  const named = new Map<number, { led: boolean; events: number }>();
  for (const e of w.chronicle)
    e.people.forEach((id, i) => {
      const n = named.get(id) ?? { led: false, events: 0 };
      if (i === 0 && LED.has(e.kind)) n.led = true;
      if (!quiet(e.kind)) n.events++;
      named.set(id, n);
    });
  const out: Life[] = [];
  for (const p of w.people) {
    if (p.born <= 0 || p.died < 0 || p.rank < trainedRank()) continue;
    const n = named.get(p.id) ?? { led: false, events: 0 };
    out.push({
      personality: p.nature ?? p.personality,
      rank: p.rank,
      led: n.led,
      moved: p.raisedIn >= 0 && p.faction !== p.raisedIn,
      violent: VIOLENT.has(p.cause),
      aged: p.cause === 'age',
      events: n.events,
    });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 6);
  const years = Number(process.argv[3] ?? 300);
  const all: Life[] = [];
  for (let i = 1; i <= n; i++) all.push(...lives(`Equilibrium ${i}`, years));
  const pct = (list: Life[], f: (l: Life) => boolean) => Math.round((list.filter(f).length * 100) / Math.max(1, list.length));
  const avg = (list: Life[], f: (l: Life) => number) => (list.reduce((s, l) => s + f(l), 0) / Math.max(1, list.length)).toFixed(1);
  console.log(`${n} seeds, ${years} years: ${all.length} people born in the world, who reached ${rankName(trainedRank())} and died before the end.\n`);
  console.log('| Of them | |');
  console.log('|---|---|');
  console.log(`| Died of age | ${pct(all, (l) => l.aged)}% |`);
  console.log(`| Died by violence (battle, duel, coup, execution) | ${pct(all, (l) => l.violent)}% |`);
  console.log(`| Died of illness or accident | ${pct(all, (l) => !l.aged && !l.violent)}% |`);
  console.log(`| Led a faction at some time | ${pct(all, (l) => l.led)}% |`);
  console.log(`| Died in another faction than the one they grew up in | ${pct(all, (l) => l.moved)}% |`);
  console.log(`| Named in the chronicle beyond birth, marriage and death | ${pct(all, (l) => l.events > 0)}% |`);
  console.log(`| Average rank at death (${trainedRank()} = ${rankName(trainedRank())}) | ${avg(all, (l) => l.rank)} |\n`);
  console.log('Each cell: the quarter highest in the trait at birth / the quarter lowest.\n');
  console.log('| Trait | Rank at death | Led a faction (%) | Moved faction (%) | Died by violence (%) | Named in events (%) |');
  console.log('|---|---|---|---|---|---|');
  for (const tr of TRAITS) {
    const sorted = [...all].sort((a, b) => a.personality[tr] - b.personality[tr]);
    const q = Math.floor(sorted.length / 4);
    const low = sorted.slice(0, q);
    const high = sorted.slice(sorted.length - q);
    const pair = (f: (l: Life[]) => string | number) => `${f(high)} / ${f(low)}`;
    console.log(`| ${tr[0].toUpperCase() + tr.slice(1)} | ${pair((l) => avg(l, (x) => x.rank))} | ${pair((l) => pct(l, (x) => x.led))} | ${pair((l) => pct(l, (x) => x.moved))} | ${pair((l) => pct(l, (x) => x.violent))} | ${pair((l) => pct(l, (x) => x.events > 0))} |`);
  }
}
