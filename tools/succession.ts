// Who comes to lead, and what follows (docs/05 §5.4–5.5).
//
//   npm run succession            (12 seeds, 300 years)
//   npm run succession -- 6 200   (6 seeds, 200 years)
//
// Families: how often the headship goes to someone who married in, to blood
// raised elsewhere, or is handed back to the blood. Orders and companies, by
// their custom: how often the new leader is not the strongest member, and how
// many challenges and schisms follow.

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import type { World } from '../src/sim/types.ts';

const STRONGEST = (w: World, faction: number) =>
  w.living.filter((p) => p.faction === faction && p.died < 0).sort((a, b) => b.rank - a.rank || b.level - a.level || a.born - b.born || a.id - b.id)[0];

const CHANGES = new Set(['succession', 'succession.heir', 'succession.elected', 'succession.yield', 'challenge.won']);

export function measure(seed: string, years: number) {
  const w = createWorld(seed);
  const custom: Record<string, { factions: number; changes: number; notStrongest: number; challenges: number; schisms: number; heirsNamed: number }> = {};
  const row = (k: string) => (custom[k] ??= { factions: 0, changes: 0, notStrongest: 0, challenges: 0, schisms: 0, heirsNamed: 0 });
  // Checked once a year, so a change is seen a year late: "not the strongest" has a floor from what happened since.
  for (let y = 0; y < years; y++) {
    const before = w.factions.map((f) => f.leader);
    runYears(w, 1);
    for (const f of w.factions) {
      if (f.kind === 'family' || f.ended >= 0 || before[f.id] === undefined || before[f.id] < 0 || before[f.id] === f.leader) continue;
      row(f.succession).changes++;
      if (STRONGEST(w, f.id)?.id !== f.leader) row(f.succession).notStrongest++;
    }
  }
  for (const f of w.factions) if (f.kind !== 'family') row(f.succession).factions++;
  const family = { changes: 0, inlaw: 0, annexation: 0, regent: 0, refused: 0, outsider: 0, handedBack: 0 };
  for (const e of w.chronicle) {
    const f = w.factions[e.factions[0]];
    if (!f) continue;
    if (f.kind === 'family') {
      if (CHANGES.has(e.kind)) family.changes++;
      if (e.kind === 'succession.inlaw') family.inlaw++;
      if (e.kind === 'succession.annexation') family.annexation++;
      if (e.kind === 'succession.outsider') family.outsider++;
      if (e.kind === 'succession.regent') family.regent++;
      if (e.kind === 'regent.refused') family.refused++;
      if (e.kind === 'succession.yield') family.handedBack++;
      continue;
    }
    if (e.kind.startsWith('challenge')) row(f.succession).challenges++;
    if (e.kind === 'heir.named') row(f.succession).heirsNamed++;
    if (e.kind === 'schism' && e.factions[1] >= 0 && w.factions[e.factions[1]].kind !== 'family') row(w.factions[e.factions[1]].succession).schisms++;
  }
  return { custom, family };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 12);
  const years = Number(process.argv[3] ?? 300);
  const seeds = Array.from({ length: n }, (_, i) => `Equilibrium ${i + 1}`);
  const custom: ReturnType<typeof measure>['custom'] = {};
  const fam = { changes: 0, inlaw: 0, annexation: 0, regent: 0, refused: 0, outsider: 0, handedBack: 0 };
  for (const seed of seeds) {
    const r = measure(seed, years);
    for (const [k, v] of Object.entries(r.custom)) {
      const c = (custom[k] ??= { factions: 0, changes: 0, notStrongest: 0, challenges: 0, schisms: 0, heirsNamed: 0 });
      for (const key of Object.keys(v) as (keyof typeof v)[]) c[key] += v[key];
    }
    for (const key of Object.keys(fam) as (keyof typeof fam)[]) fam[key] += r.family[key];
  }
  console.log(`${n} seeds, ${years} years.\n`);
  console.log('Families');
  console.log('| Changes of head | To a regent who married in, for a child of the blood | Regents who would not hand over | To one who married in, with no child of the blood at home | …of them from another faction | To blood raised elsewhere | Handed back to the blood |');
  console.log('|---|---|---|---|---|---|---|');
  console.log(`| ${fam.changes} | ${fam.regent} | ${fam.refused} | ${fam.inlaw + fam.annexation} | ${fam.annexation} | ${fam.outsider} | ${fam.handedBack} |`);
  console.log('\nOrders and companies, by custom');
  console.log('| Custom | Factions | Changes of leader | New leader not the strongest | Challenges | Schisms from them | Heirs named |');
  console.log('|---|---|---|---|---|---|---|');
  for (const k of ['strongest', 'heir', 'council']) {
    const s = custom[k];
    if (!s) continue;
    console.log(`| ${k} | ${s.factions} | ${s.changes} | ${s.notStrongest} (${Math.round((s.notStrongest * 100) / Math.max(1, s.changes))}%) | ${s.challenges} | ${s.schisms} | ${s.heirsNamed} |`);
  }
}
