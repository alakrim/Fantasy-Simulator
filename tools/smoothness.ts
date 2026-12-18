// Smooth ticks (docs/05 §1.1): how evenly the simulation's work is spread over the
// year. The game steps one tick (a tick, ten days) at a time: up to 8 a second in
// play and as fast as it can when advancing (docs/02 §4.1, §13). A tick that does a
// whole year's work at once is a stall the player feels, however short the year is
// on average. The owner: what matters is in-game smoothness; a whole run may take
// up to about 45 s on the development machine.
//
//   npm run smoothness                         (seed "Crimson Winter", 300 years)
//   npm run smoothness -- "Equilibrium 3" 200

import { createWorld } from '../src/sim/world.ts';
import { step, TICKS_PER_YEAR } from '../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';

export function timeTicks(seed: string, years: number) {
  const w = createWorld(seed, { tuning: T });
  const ms: number[] = [];
  const living: number[] = [];
  for (let i = 0; i < years * TICKS_PER_YEAR; i++) {
    const t0 = process.hrtime.bigint();
    step(w, T);
    ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
    living.push(w.living.length);
  }
  return { ms, living };
}

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))];
};
const f1 = (x: number) => x.toFixed(1);

if (import.meta.url === `file://${process.argv[1]}`) {
  const seed = process.argv[2] ?? 'Crimson Winter';
  const years = Number(process.argv[3] ?? 300);
  const { ms, living } = timeTicks(seed, years);
  const total = ms.reduce((a, b) => a + b, 0);
  console.log(`## Smooth ticks: "${seed}", ${years} years\n`);
  console.log(`${Math.round(total)} ms in all for ${ms.length} ticks (${f1(total / years)} ms a year on average). ${living[living.length - 1]} people alive at the end.\n`);
  // The first third warms the engine up and the world is small; count the rest.
  const from = Math.floor(ms.length / 3);
  const late = ms.slice(from);
  console.log(`From year ${Math.floor(years / 3)} on, one tick takes: median ${f1(q(late, 50))} ms, 95th percentile ${f1(q(late, 95))} ms, 99th ${f1(q(late, 99))} ms, worst ${f1(Math.max(...late))} ms. The worst is often a garbage-collection pause, which lands on any tick.\n`);
  console.log('| Tick of the year (tick) | Median ms | Worst ms | Share of the year\'s work |');
  console.log('|---|---|---|---|');
  const byTick = Array.from({ length: TICKS_PER_YEAR }, (_, x) => late.filter((_, i) => (from + i) % TICKS_PER_YEAR === x));
  const sum = late.reduce((a, b) => a + b, 0);
  const shares = byTick.map((xs) => xs.reduce((a, b) => a + b, 0) / sum);
  const shown = (x: number) => shares[x] >= 0.04 || x === 0;
  for (let x = 0; x < TICKS_PER_YEAR; x++) if (shown(x)) console.log(`| ${x} | ${f1(q(byTick[x], 50))} | ${f1(Math.max(...byTick[x]))} | ${Math.round(shares[x] * 100)}% |`);
  const others = byTick.filter((_, x) => !shown(x));
  const rest = others.flat();
  console.log(`| each of the other ${others.length} | ${f1(q(rest, 50))} | ${f1(Math.max(...rest))} | ${Math.round(shares.filter((_, x) => !shown(x)).reduce((a, b) => a + b, 0) * 100)}% in all |`);
  console.log(`\nAn even year would give each tick ${f1(100 / TICKS_PER_YEAR)}% of the work.`);
}
