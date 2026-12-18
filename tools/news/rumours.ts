// N2 measurement: how far and how fast news of each kind travels, how often
// rumours arrive distorted, and sample news heard by one faction (docs/08 §3 N2).
//
//   npm run news:rumours            (4 seeds, 200 years)
//   npm run news:rumours -- 6 300

import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { factionNews } from '../../src/sim/news/index.ts';
import type { NewsState } from '../../src/sim/news/types.ts';

const n = Number(process.argv[2] ?? 4);
const years = Number(process.argv[3] ?? 200);

let direct = 0;
let spread = 0;
let distorted = 0;
let dRank = 0;
let dCounty = 0;
let dPerson = 0;
const byKindHops: Record<string, number[]> = {};
let sampleFactionName = '';
let sampleLines: string[] = [];

for (let i = 1; i <= n; i++) {
  const w = createWorld(`News ${i}`);
  runYears(w, years);
  const st = (w.news as NewsState).stats;
  direct += st.directReports;
  spread += st.rumoursSpread;
  distorted += st.rumoursDistorted;
  dRank += st.distortedRank;
  dCounty += st.distortedCounty;
  dPerson += st.distortedPerson;

  for (const [kind, hops] of Object.entries(st.byKindHops)) {
    const acc = (byKindHops[kind] ??= [0, 0, 0, 0]);
    for (let h = 0; h < 4; h++) acc[h] += hops[h] ?? 0;
  }

  if (i === 1) {
    const aliveFaction = w.factions.find((f) => f.ended < 0 && factionNews(w, f.id).length > 0);
    if (aliveFaction) {
      sampleFactionName = aliveFaction.name;
      sampleLines = factionNews(w, aliveFaction.id)
        .slice(0, 6)
        .map((it) => `- Year ${it.heardYear} (hop ${it.hops}, ${it.certainty}%${it.distortion !== 'none' ? `, distorted: ${it.distortion}` : ''}): ${it.text}`);
    }
  }
}

const pct = (a: number, b: number) => `${Math.round((a * 100) / Math.max(1, b))}%`;

console.log(`### Telling and rumours over ${n} seeds, ${years} years\n`);
console.log(
  `First-hand reports to leaders: **${direct.toLocaleString()}**. Rumours spread across factions: **${spread.toLocaleString()}**. Arrived with a distorted detail: **${distorted.toLocaleString()}** (${pct(distorted, spread)} of spread rumours — rank ${dRank}, county ${dCounty}, person ${dPerson}).\n`,
);

console.log('| Event kind (top 15 by total reach) | Direct (hop 0) | Hop 1 | Hop 2 | Hop 3+ |');
console.log('|---|---:|---:|---:|---:|');
const rows = Object.entries(byKindHops)
  .map(([kind, h]) => ({ kind, h, total: h[0] + h[1] + h[2] + h[3] }))
  .sort((a, b) => b.total - a.total || a.kind.localeCompare(b.kind))
  .slice(0, 15);
for (const r of rows) {
  console.log(`| ${r.kind} | ${r.h[0]} | ${r.h[1]} | ${r.h[2]} | ${r.h[3]} |`);
}

if (sampleLines.length > 0) {
  console.log(`\n### Sample recent news heard by ${sampleFactionName} (seed "News 1")\n`);
  for (const line of sampleLines) console.log(line);
}
