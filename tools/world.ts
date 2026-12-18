// Run a world for some years and read what happened.
//
//   npm run world -- "Crimson Winter" 300            summary, factions, great events
//   npm run world -- "Crimson Winter" 300 --level 2  more of the chronicle (1 = everything)
//   npm run world -- "Crimson Winter" 300 --why      how each council voted last
//   npm run world -- "Crimson Winter" 300 --faction 3   one faction's whole history
//
// Everything is decided by the simulation; this only prints it.

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { chronicleText } from '../src/sim/chronicle.ts';
import { rankName } from '../src/sim/rules.ts';
import type { World } from '../src/sim/types.ts';
import { fullName } from '../src/sim/people.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--why'));
const seed = positional[0] ?? 'Crimson Winter';
const years = Number(positional[1] ?? 200);
const level = value('level', 3);
const only = value('faction', -1);
const every = value('every', 50);

export function census(w: World): string {
  const alive = w.living.filter((p) => p.died < 0);
  const fs = w.factions.filter((f) => f.ended < 0);
  const kinds = (['family', 'order', 'company'] as const).map((k) => fs.filter((f) => f.kind === k).length);
  const held = w.counties.filter((c) => c.owner >= 0).length;
  const top = Math.max(0, ...fs.map((f) => w.counties.filter((c) => c.owner === f.id).length));
  const wars = fs.reduce((a, f) => a + Object.entries(f.relations).filter(([k, r]) => r.war && w.factions[Number(k)].ended < 0).length, 0) / 2;
  const ranks = [0, 1, 2, 3, 4, 5, 6].map((r) => alive.filter((p) => p.rank === r).length);
  return `year ${String(w.year).padStart(4)} | ${String(alive.length).padStart(5)} alive | factions ${String(fs.length).padStart(3)} (${kinds.join('/')}) | counties held ${held}/${w.counties.length}, largest ${top} | wars ${wars} | ranks ${ranks.join('/')}`;
}

function factionTable(w: World): string[] {
  const rows = w.factions
    .filter((f) => f.ended < 0)
    .map((f) => {
      const people = w.living.filter((p) => p.died < 0 && p.faction === f.id);
      const counties = w.counties.filter((c) => c.owner === f.id).length;
      const best = Math.max(0, ...people.map((p) => p.rank));
      const leader = f.leader >= 0 ? w.people[f.leader] : null;
      const wars = Object.entries(f.relations)
        .filter(([k, r]) => r.war && w.factions[Number(k)].ended < 0)
        .map(([k]) => w.factions[Number(k)].name);
      const p = leader?.personality;
      const temper = p ? `amb ${p.ambition} pru ${p.prudence} ruth ${p.ruthlessness} loy ${p.loyalty}` : '';
      return { counties, line: `${String(f.id).padStart(3)} ${f.name.padEnd(28)} ${f.kind.padEnd(9)} since ${String(f.founded).padStart(4)} | ${String(counties).padStart(2)} counties ${String(people.length).padStart(4)} people, best ${rankName(best)} | led by ${leader ? fullName(leader) : '-'} (${temper})${wars.length ? ` | at war with ${wars.join(', ')}` : ''}` };
    })
    .sort((a, b) => b.counties - a.counties);
  return rows.map((r) => r.line);
}

function votes(w: World): string[] {
  const out: string[] = [];
  for (const f of w.factions) {
    if (f.ended >= 0 || !f.lastDecision) continue;
    const d = f.lastDecision;
    out.push(`${f.name}, year ${d.year}: chose to ${d.chosen.label}`);
    for (const v of d.votes) {
      const top = Object.entries(v.scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, s]) => `${k} ${s}`).join(', ');
      out.push(`   ${fullName(w.people[v.person]).padEnd(18)} weight ${v.weight}: wanted to ${v.choice} (${top})`);
    }
  }
  return out;
}

const t0 = Date.now();
const w = createWorld(seed);
console.log(`World "${seed}" (seed ${w.seed}), ${w.geo.counties.length} counties, ${w.factions.length} factions, ${w.people.length} notable people.`);
console.log(census(w));
for (let done = 0; done < years; ) {
  const n = Math.min(every, years - done);
  runYears(w, n);
  done += n;
  console.log(census(w));
}
console.log(`\n${years} years in ${Date.now() - t0} ms. Final state hash ${w.hashes[w.hashes.length - 1]}.\n`);

if (only >= 0) {
  const f = w.factions[only];
  console.log(`History of ${f.name}:`);
  for (const e of w.chronicle) if (e.factions.includes(only) && e.notability >= Math.min(level, 2)) console.log(`Year ${e.year}: ${e.text}${e.why ? ` (${e.why})` : ''}`);
} else {
  console.log('Factions now:');
  for (const line of factionTable(w)) console.log(line);
  console.log(`\nChronicle (notability ${level} and up):`);
  for (const line of chronicleText(w, level)) console.log(line);
}
if (flag('why')) {
  console.log('\nHow each council last voted:');
  for (const line of votes(w)) console.log(line);
}
const counts = Object.entries(w.stats)
  .filter(([k]) => k.startsWith('decision.') || k.startsWith('event.'))
  .map(([k, v]) => `${k.replace('event.', '')} ${v}`)
  .sort();
console.log(`\nCounts: ${counts.join(' · ')}`);
