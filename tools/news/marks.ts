// N5 measurement: commonest marks by rank and age, and how many living people
// know each marked person's marks (docs/08-news-brief.md §3 N5).
//
//   npm run news:marks            (4 seeds, 200 years)
//   npm run news:marks -- 6 300

import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING } from '../../src/sim/tuning.ts';
import { rankCount, rankName, trainedRank } from '../../src/sim/rules.ts';
import { age, alive } from '../../src/sim/people.ts';
import { knownMarks, marksOf } from '../../src/sim/news/index.ts';

const n = Number(process.argv[2] ?? 4);
const years = Number(process.argv[3] ?? 200);
const T = DEFAULT_SIM_TUNING;

const markCounts: Record<string, { label: string; total: number; trainedUp: number; aboveUp: number; old: number }> = {};
const byRank = Array.from({ length: rankCount() }, () => ({ people: 0, marked: 0, marks: 0 }));
let sampledMarked = 0;
let totalKnowers = 0;
let totalLivingChecked = 0;

for (let i = 1; i <= n; i++) {
  const w = createWorld(`News ${i}`);
  runYears(w, years);
  const living = w.living.filter(alive);
  const adults = living.filter((p) => age(w, p) >= 16);

  for (const p of adults) {
    const ms = marksOf(w, T, p);
    byRank[p.rank].people++;
    if (ms.length > 0) {
      byRank[p.rank].marked++;
      byRank[p.rank].marks += ms.length;
    }
    const yearsOld = age(w, p);
    for (const m of ms) {
      const row = (markCounts[m.id] ??= { label: m.label, total: 0, trainedUp: 0, aboveUp: 0, old: 0 });
      row.total++;
      if (p.rank >= trainedRank()) row.trainedUp++;
      if (p.rank >= trainedRank() + 1) row.aboveUp++;
      if (yearsOld >= 60) row.old++;
    }
  }

  // Sample up to 30 marked people per seed to measure how many others know their marks.
  const sample = adults.filter((p) => marksOf(w, T, p).length > 0).slice(0, 30);
  for (const target of sample) {
    sampledMarked++;
    let knowers = 0;
    for (const obs of adults) {
      if (obs.id === target.id) continue;
      if (knownMarks(w, T, obs, target).length > 0) knowers++;
    }
    totalKnowers += knowers;
    totalLivingChecked += Math.max(0, adults.length - 1);
  }
}

const pct = (a: number, b: number) => `${Math.round((a * 100) / Math.max(1, b))}%`;

console.log(`### Marks over ${n} seeds, ${years} years\n`);
console.log(
  `Sampled ${sampledMarked} marked people: on average **${(totalKnowers / Math.max(1, sampledMarked)).toFixed(1)}** other living adults know a marked person's marks (${pct(totalKnowers, totalLivingChecked)} of the living world — strangers do not know them).\n`,
);

console.log(`| Mark | Total | ${rankName(trainedRank())}+ | ${rankName(trainedRank() + 1)}+ | Age 60+ |`);
console.log('|---|---:|---:|---:|---:|');
const sorted = Object.values(markCounts).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
for (const r of sorted) {
  console.log(`| ${r.label} | ${r.total} | ${r.trainedUp} | ${r.aboveUp} | ${r.old} |`);
}

console.log('\n| Rank | Adults | With a mark (%) | Avg marks (if marked) |');
console.log('|---|---:|---:|---:|');
for (let r = 0; r < rankCount(); r++) {
  const row = byRank[r];
  if (row.people === 0) continue;
  console.log(`| ${rankName(r)} | ${row.people} | ${pct(row.marked, row.people)} | ${(row.marks / Math.max(1, row.marked)).toFixed(2)} |`);
}
