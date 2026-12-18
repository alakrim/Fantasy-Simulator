// Does a world stay alive? Runs many seeds and reports, per century, the
// signs of the three ways a simulated world dies (docs/05 §8):
//   stagnation: no wars, no changes of hands, no new factions;
//   collapse:   factions or people dying out;
//   hegemony:   one faction holding most of the land, and keeping it.
// A great power that rises and falls is history; one that never falls is a dead world.
//
//   npm run equilibrium            (12 seeds, 300 years)
//   npm run equilibrium -- 30 300  (30 seeds)

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import type { World } from '../src/sim/types.ts';

export interface Century {
  factions: number;
  families: number;
  largestShare: number; // percent of counties held by the largest faction
  wars: number;
  taken: number; // counties changing hands by war, peace or revolt
  newFactions: number;
  ended: number;
  alive: number;
  leaders: number; // changes of leader
  peakRank: number;
}

export function century(w: World, from: number): Century {
  const ev = (k: (kind: string) => boolean) => w.chronicle.filter((e) => e.year >= from && k(e.kind)).length;
  const fs = w.factions.filter((f) => f.ended < 0);
  const held = fs.map((f) => w.counties.filter((c) => c.owner === f.id).length);
  return {
    factions: fs.length,
    families: fs.filter((f) => f.kind === 'family').length,
    largestShare: Math.floor((Math.max(0, ...held) * 100) / w.counties.length),
    wars: ev((k) => k === 'war.declared'),
    taken: ev((k) => k === 'county.taken' || k === 'peace.county' || k === 'revolt'),
    newFactions: ev((k) => k === 'schism' || k === 'founded'),
    ended: ev((k) => k === 'ended' || k === 'absorbed'),
    alive: w.living.filter((p) => p.died < 0).length,
    leaders: ev((k) => k === 'succession' || k === 'succession.heir' || k === 'succession.elected' || k === 'succession.yield' || k === 'challenge.won'),
    peakRank: Math.max(0, ...w.living.filter((p) => p.died < 0).map((p) => p.rank)),
  };
}

export function runSeed(seed: string, years: number): Century[] {
  const w = createWorld(seed);
  const out: Century[] = [];
  for (let y = 0; y < years; y += 100) {
    const from = w.year;
    runYears(w, Math.min(100, years - y));
    out.push(century(w, from));
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const seeds = Number(process.argv[2] ?? 12);
  const years = Number(process.argv[3] ?? 300);
  const t0 = Date.now();
  const rows: Century[][] = [];
  for (let i = 0; i < seeds; i++) rows.push(runSeed(`Equilibrium ${i + 1}`, years));
  const centuries = rows[0].length;
  const keys: (keyof Century)[] = ['factions', 'families', 'largestShare', 'wars', 'taken', 'newFactions', 'ended', 'alive', 'leaders', 'peakRank'];
  console.log(`${seeds} seeds, ${years} years, ${Date.now() - t0} ms. Each cell: min / median / max over seeds.\n`);
  console.log(`| measure | ${Array.from({ length: centuries }, (_, c) => `century ${c + 1}`).join(' | ')} |`);
  console.log(`|---|${'---|'.repeat(centuries)}`);
  for (const k of keys) {
    const cells: string[] = [];
    for (let c = 0; c < centuries; c++) {
      const v = rows.map((r) => r[c][k]).sort((a, b) => a - b);
      cells.push(`${v[0]} / ${v[v.length >> 1]} / ${v[v.length - 1]}`);
    }
    console.log(`| ${k} | ${cells.join(' | ')} |`);
  }
  const fails = { stagnant: 0, collapsed: 0, hegemon: 0, lasting: 0 };
  for (const r of rows)
    r.forEach((c, i) => {
      if (c.wars === 0 && c.taken === 0 && c.newFactions === 0) fails.stagnant++;
      if (c.factions < 4 || c.alive < 150) fails.collapsed++;
      if (c.largestShare >= 60) fails.hegemon++;
      if (c.largestShare >= 60 && i > 0 && r[i - 1].largestShare >= 60) fails.lasting++;
    });
  console.log(`\nCenturies (of ${seeds * centuries}) that were stagnant: ${fails.stagnant}, collapsed: ${fails.collapsed}, ended under a hegemon (60% of the land): ${fails.hegemon}, of which the hegemony had already lasted a century: ${fails.lasting}.`);
}
