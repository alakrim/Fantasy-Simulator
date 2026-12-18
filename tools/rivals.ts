// What councils believe of their rivals' greatest experts, and what they do with it
// (docs/05 §6.1, docs/08 N4). A council knows a rival's expert only from what its people saw,
// what news reached it, or what fought against it (`expertOf`). This script compares that
// belief with the truth, and counts the blows struck at factions whose expert was beyond the
// attacker's, or away in seclusion.
//
//   npm run rivals               (6 seeds, 200 years)
//   npm run rivals -- 4 300

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive, age } from '../src/sim/people.ts';
import { expertOf } from '../src/sim/intel.ts';
import { secluded } from '../src/sim/seclusion.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../src/sim/tuning.ts';
import type { World } from '../src/sim/types.ts';
import { rankName } from '../src/sim/rules.ts';

/** Each faction's greatest grown member, and whether they are in seclusion. */
function greatest(w: World, T: Tuning): { rank: number; away: boolean }[] {
  const out = w.factions.map(() => ({ rank: 0, away: false, id: -1 }));
  for (const p of w.living) {
    if (!alive(p) || p.faction < 0 || age(w, p) < t(T, 'life.adultAge')) continue;
    const o = out[p.faction];
    if (p.rank > o.rank || (p.rank === o.rank && !secluded(w, p) && o.away)) Object.assign(o, { rank: p.rank, away: secluded(w, p), id: p.id });
  }
  return out;
}

export function rivalsRun(seed: string, years: number, T: Tuning, every = 10) {
  const w = createWorld(seed, { tuning: T });
  const min = t(T, 'duel.minRank');
  const tally: Record<string, number> = {};
  const add = (k: string, n = 1) => (tally[k] = (tally[k] ?? 0) + n);
  const start = Date.now();
  let seen = w.chronicle.length;
  for (let y = 0; y < years; y++) {
    const truth = greatest(w, T);
    const live = w.factions.filter((f) => f.ended < 0);
    for (const g of live) if (truth[g.id].rank >= min) add(truth[g.id].away ? 'yearsAway' : 'yearsHome');
    runYears(w, 1, T);
    // Blows struck this year, against the truth at its start.
    for (let i = seen; i < w.chronicle.length; i++) {
      const e = w.chronicle[i];
      if (e.kind !== 'war.declared' && e.kind !== 'raid' && e.kind !== 'raid.repelled') continue;
      const none = { rank: 0, away: false };
      const [ta, td] = [truth[e.factions[0]] ?? none, truth[e.factions[1]] ?? none]; // a faction born this year had no one yet
      add('strikes');
      if (td.rank >= min && td.rank > ta.rank) add('strikesBeyond');
      if (td.rank >= min) add(td.away ? 'strikesAway' : 'strikesHome');
    }
    for (let i = seen; i < w.chronicle.length; i++) if (w.chronicle[i].kind === 'duel.high') add('duels');
    seen = w.chronicle.length;
    if (y % every !== every - 1) continue;
    // Beliefs, every `every` years: each faction about each other faction it knows of.
    const now = greatest(w, T);
    for (const f of w.factions) {
      if (f.ended >= 0) continue;
      for (const id of Object.keys(f.intel ?? {})) {
        const g = Number(id);
        const b = expertOf(w, T, f, g);
        const real = now[g];
        const thinks = b.beyond ? 99 : b.rank;
        if (real.rank >= min) {
          add('expert');
          add(b.beyond ? 'beyond' : thinks === 0 ? 'unknown' : thinks === real.rank ? 'right' : thinks < real.rank ? 'lower' : 'higher');
          if (real.away) add('expertAway');
          if (real.away && b.withdrawn > 0) add('awayKnown');
        } else {
          add('none');
          if (thinks >= min) add('phantom');
        }
        if (b.withdrawn > 0) add('withdrawn');
      }
    }
  }
  tally.ms = Date.now() - start;
  return tally;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 6);
  const years = Number(process.argv[3] ?? 200);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const runs = seeds.map((s) => rivalsRun(s, years, DEFAULT_SIM_TUNING));
  const s = (k: string) => runs.reduce((a, r) => a + (r[k] ?? 0), 0);
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const per100 = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : '–');
  console.log(`${n} seeds, ${years} years. Beliefs sampled every 10 years, for every faction a council knows of.\n`);
  console.log('| What a council believes | Count | Share |');
  console.log('|---|---|---|');
  const rows: [string, string, number][] = [
    [`Rival truly has an expert (${rankName(DEFAULT_SIM_TUNING['duel.minRank'])} up)`, 'expert', s('expert')],
    ['…believed at the right rank', 'right', s('expert')],
    ['…believed lower', 'lower', s('expert')],
    ['…believed higher', 'higher', s('expert')],
    ['…known only as far beyond us', 'beyond', s('expert')],
    ['…not known at all', 'unknown', s('expert')],
    ['Rival has no expert', 'none', s('none') + s('expert')],
    ['…but one is believed', 'phantom', s('none')],
    ['Rival\'s expert truly in seclusion', 'expertAway', s('expert')],
    ['…and the council has heard so', 'awayKnown', s('expertAway')],
  ];
  for (const [label, k, of] of rows) console.log(`| ${label} | ${s(k)} | ${pct(s(k), of)} |`);
  console.log('\n| What councils did | Value |');
  console.log('|---|---|');
  console.log(`| Wars declared and raids | ${s('strikes')} |`);
  console.log(`| …against a faction whose greatest was beyond the attacker's | ${s('strikesBeyond')} (${pct(s('strikesBeyond'), s('strikes'))}) |`);
  console.log(`| Blows a year per 100 faction-years with an expert at home | ${per100(s('strikesHome'), s('yearsHome'))} |`);
  console.log(`| Blows a year per 100 faction-years with the expert in seclusion | ${per100(s('strikesAway'), s('yearsAway'))} |`);
  console.log(`| Duels between experts | ${s('duels')} |`);
  console.log(`| Seconds per world | ${(s('ms') / 1000 / n).toFixed(1)} |`);
}
