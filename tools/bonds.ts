// Bonds between people (docs/14-relationships.md): how many acquaintances people keep, how
// warm and trusting they grow with the years, who counts as friends, rivals and enemies, how
// many of these cross the lines between houses, what members feel for their own leader, and how
// loyal they are to them (close kin of the leader apart from the rest).
// Also the cost: the same worlds with no one meeting anyone (`bond.meetings` 0).
//
//   npm run bonds               (4 seeds, 200 years)
//   npm run bonds -- 6 300

import { createWorld } from '../src/sim/world.ts';
import { BOND_TICKS, step } from '../src/sim/step.ts';
import { TICKS_PER_YEAR } from '../src/sim/types.ts';
import { age, alive } from '../src/sim/people.ts';
import { FEELINGS, acquaintances, loyaltyTo, regard, tie, trustOf, warmthOf, type Feeling } from '../src/sim/bonds.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../src/sim/tuning.ts';
import type { Person } from '../src/sim/types.ts';

export function bondsRun(seed: string, years: number, T: Tuning) {
  const w = createWorld(seed, { tuning: T });
  // Time the ticks that carry the year among others apart from the rest.
  let ms = 0;
  let rest = 0;
  for (let i = 0; i < years * TICKS_PER_YEAR; i++) {
    const bonds = BOND_TICKS.includes(w.tick % TICKS_PER_YEAR);
    const t0 = process.hrtime.bigint();
    step(w, T);
    const d = Number(process.hrtime.bigint() - t0) / 1e6;
    if (bonds) ms += d;
    else rest += d;
  }
  const grown = w.living.filter((p) => alive(p) && age(w, p) >= t(T, 'bond.minAge'));
  const out = {
    ms,
    rest,
    grown: grown.length,
    bonds: 0,
    warm: 0,
    cold: 0,
    across: 0,
    withRogue: 0,
    byYears: [0, 0, 0].map(() => ({ n: 0, warmth: 0, trust: 0 })),
    ties: { friend: 0, rival: 0, enemy: 0 } as Record<string, number>,
    friendsAcross: 0,
    friendless: 0,
    leader: { n: 0, sum: Object.fromEntries(FEELINGS.map((f) => [f, 0])) as Record<Feeling, number>, top: Object.fromEntries(FEELINGS.map((f) => [f, 0])) as Record<Feeling, number> },
    // Loyalty to the leader, close kin of the leader apart from the rest.
    loyal: { kin: { n: 0, sum: 0, devoted: 0 }, other: { n: 0, sum: 0, devoted: 0 } },
    oldest: null as null | { a: Person; b: Person; since: number; warmth: number; trust: number },
  };
  const seen = new Set<string>();
  for (const p of grown) {
    let friends = 0;
    for (const b of acquaintances(w, p, T)) {
      const warmth = warmthOf(b, w.year, T);
      const trust = trustOf(b, w.year, T);
      const q = w.people[b.id];
      out.bonds++;
      if (warmth > 0) out.warm++;
      if (warmth < 0) out.cold++;
      if (q.faction !== p.faction) out.across++;
      if (q.faction < 0 || p.faction < 0) out.withRogue++;
      const known = w.year - b.since;
      const slot = out.byYears[known < 5 ? 0 : known < 20 ? 1 : 2];
      slot.n++;
      slot.warmth += warmth;
      slot.trust += trust;
      const key = p.id < q.id ? `${p.id}-${q.id}` : `${q.id}-${p.id}`;
      const kind = tie(w, p, q, T);
      if (kind === 'friend') friends++;
      if (seen.has(key)) continue;
      seen.add(key);
      if (kind && kind !== 'kin') {
        out.ties[kind]++;
        if (kind === 'friend' && q.faction !== p.faction) out.friendsAcross++;
      }
      if (kind === 'friend' && (!out.oldest || b.since < out.oldest.since)) out.oldest = { a: p, b: q, since: b.since, warmth, trust };
    }
    if (friends === 0) out.friendless++;
    // What members feel for their own leader.
    const f = p.faction >= 0 ? w.factions[p.faction] : null;
    if (f && f.leader >= 0 && f.leader !== p.id) {
      const r = regard(w, p, w.people[f.leader], T);
      out.leader.n++;
      let top: Feeling = 'affection';
      for (const k of FEELINGS) {
        out.leader.sum[k] += r[k];
        if (Math.abs(r[k]) > Math.abs(r[top])) top = k;
      }
      out.leader.top[top]++;
      const head = w.people[f.leader];
      const l = loyaltyTo(w, p, head, T);
      const side = tie(w, p, head, T) === 'kin' ? out.loyal.kin : out.loyal.other;
      side.n++;
      side.sum += l;
      if (l >= t(T, 'devotion.threshold')) side.devoted++;
    }
  }
  return { w, ...out };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 4);
  const years = Number(process.argv[3] ?? 200);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const T = DEFAULT_SIM_TUNING;
  // Alternate which runs first, so warming up does not count against one side.
  const runs: ReturnType<typeof bondsRun>[] = [];
  const none: ReturnType<typeof bondsRun>[] = [];
  seeds.forEach((s, i) => {
    const off = () => none.push(bondsRun(s, years, { ...T, 'bond.meetings': 0 }));
    if (i % 2) off();
    runs.push(bondsRun(s, years, T));
    if (!(i % 2)) off();
  });
  const sum = (rs: typeof runs, f: (r: (typeof runs)[number]) => number) => rs.reduce((a, r) => a + f(r), 0);
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const one = (a: number, b: number) => (b ? (a / b).toFixed(1) : '–');
  const grown = sum(runs, (r) => r.grown);
  const bonds = sum(runs, (r) => r.bonds);
  console.log(`\nBonds: ${n} seeds, ${years} years (docs/14). People counted: those alive at the end, aged ${t(T, 'bond.minAge')} or more.\n`);
  console.log('| Measure | Value |');
  console.log('|---|---|');
  const rows: [string, string][] = [
    ['People counted', `${grown}`],
    ['Acquaintances kept, per person', one(bonds, grown)],
    ['…warm (warmth above 0)', pct(sum(runs, (r) => r.warm), bonds)],
    ['…cold (warmth below 0)', pct(sum(runs, (r) => r.cold), bonds)],
    ['…with someone of another house', pct(sum(runs, (r) => r.across), bonds)],
    ['…where one or both have no house', pct(sum(runs, (r) => r.withRogue), bonds)],
    ['Friend pairs (not kin), per 100 people', one(100 * sum(runs, (r) => r.ties.friend), grown)],
    ['…of different houses', pct(sum(runs, (r) => r.friendsAcross), sum(runs, (r) => r.ties.friend))],
    ['Rival pairs, per 100 people', one(100 * sum(runs, (r) => r.ties.rival), grown)],
    ['Enemy pairs (among acquaintances), per 100 people', one(100 * sum(runs, (r) => r.ties.enemy), grown)],
    ['People with no friend outside kin', pct(sum(runs, (r) => r.friendless), grown)],
  ];
  for (const [k, v] of rows) console.log(`| ${k} | ${v} |`);
  console.log('\nAcquaintances by how long they have known each other:\n');
  console.log('| Known for | Share | Mean warmth | Mean trust |');
  console.log('|---|---|---|---|');
  ['under 5 years', '5 to 19 years', '20 years or more'].forEach((label, i) => {
    const s = sum(runs, (r) => r.byYears[i].n);
    console.log(`| ${label} | ${pct(s, bonds)} | ${one(sum(runs, (r) => r.byYears[i].warmth), s)} | ${one(sum(runs, (r) => r.byYears[i].trust), s)} |`);
  });
  const ln = sum(runs, (r) => r.leader.n);
  console.log(`\nWhat members feel for their own leader (${ln} members):\n`);
  console.log('| Feeling | Mean | Strongest feeling for |');
  console.log('|---|---|---|');
  for (const f of FEELINGS) console.log(`| ${f} | ${one(sum(runs, (r) => r.leader.sum[f]), ln)} | ${pct(sum(runs, (r) => r.leader.top[f]), ln)} |`);
  console.log(`\nLoyalty to their own leader (\`loyaltyTo\`; devoted at ${t(T, 'devotion.threshold')} or more):\n`);
  console.log('| Members | Count | Mean loyalty | Devoted |');
  console.log('|---|---|---|---|');
  for (const [label, k] of [['Close kin of the leader', 'kin'], ['Others', 'other']] as const) {
    const c = sum(runs, (r) => r.loyal[k].n);
    console.log(`| ${label} | ${c} | ${one(sum(runs, (r) => r.loyal[k].sum), c)} | ${pct(sum(runs, (r) => r.loyal[k].devoted), c)} |`);
  }
  const perYear = (rs: typeof runs, f: (r: (typeof runs)[number]) => number) => (sum(rs, f) / (n * years)).toFixed(1);
  console.log(`\nCost: the ${BOND_TICKS.length} ticks that carry the year among others (ticks ${BOND_TICKS.join(', ')}) take ${perYear(runs, (r) => r.ms)} ms a year in all, against ${perYear(none, (r) => r.ms)} ms with no one meeting; the other ticks ${perYear(runs, (r) => r.rest)} and ${perYear(none, (r) => r.rest)} ms (wall time, one run each, taking turns; noisy to about 10%).`);
  const old = runs.map((r) => r.oldest && { ...r.oldest, w: r.w }).filter(Boolean).sort((a, b) => a!.since - b!.since)[0];
  if (old) {
    const name = (p: Person) => `${p.surname} ${p.name}`;
    const house = (p: Person) => (p.faction >= 0 ? old.w.factions[p.faction].name : 'no house');
    console.log(`\nOldest friendship: ${name(old.a)} (${house(old.a)}) and ${name(old.b)} (${house(old.b)}), since year ${old.since}: warmth ${old.warmth}, trust ${old.trust}.`);
  }
}
