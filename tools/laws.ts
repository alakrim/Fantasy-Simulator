// World laws and beliefs (docs/03): the hidden laws one world draws from the ruleset's library,
// and what people of each house and rank come to believe of them, at the start and after a run.
//
// The default ruleset has no laws, so this runs a world under the example ruleset
// (src/rules/example-laws.ts). A project's own ruleset would be registered the same way.
//
//   npm run laws                              ("Crimson Winter", 200 years)
//   npm run laws -- "Amber Delta" 100
//
// Optional laws are drawn only when `laws.optional.max` is above 0, for example:
//   SIM_TUNING_OVERRIDES='{"laws":{"optional.min":1,"optional.max":1}}' npm run laws

import { createWorld } from '../src/sim/world.ts';
import { runYears } from '../src/sim/step.ts';
import { alive } from '../src/sim/people.ts';
import { setDefaultRuleset, rules, rankName, rankCount } from '../src/sim/rules.ts';
import { describeLaws, feeling, read } from '../src/sim/laws.ts';
import { templateOf } from '../src/sim/knowledge.ts';
import { DEFAULT_SIM_TUNING as T } from '../src/sim/tuning.ts';
import { EXAMPLE_RULESET } from '../src/rules/example-laws.ts';
import type { Person, World } from '../src/sim/types.ts';

const SURENESS = ['unsure', 'a hunch', 'fairly sure', 'convinced'] as const;

interface Row {
  label: string;
  people: number;
  right: number;
  folk: number;
  sure: Record<string, number>;
  rightAndConvinced: number;
  wrongAndConvinced: number;
}

const row = (label: string): Row => ({ label, people: 0, right: 0, folk: 0, sure: Object.fromEntries(SURENESS.map((s) => [s, 0])), rightAndConvinced: 0, wrongAndConvinced: 0 });

function houseOf(w: World, p: Person, lawId: string): string {
  if (p.faction < 0) return 'no house';
  const f = w.factions[p.faction];
  if (f.kind === 'company') return 'company';
  return f.archive[lawId] ? `${f.kind} with records` : `${f.kind}, no records`;
}

/** What the living believe of one law, grouped by house and by rank. */
export function beliefTables(w: World, lawId: string): { byHouse: Row[]; byRank: Row[]; all: Row } {
  const law = w.laws.laws.find((l) => l.id === lawId)!;
  const houses = new Map<string, Row>();
  const ranks = Array.from({ length: rankCount() }, (_, r) => row(rankName(r)));
  const all = row('everyone');
  for (const p of w.living) {
    if (!alive(p)) continue;
    const l = p.beliefs[lawId];
    if (!l) continue;
    const f = feeling(l, T);
    const answer = read(l).answer;
    const h = houseOf(w, p, lawId);
    if (!houses.has(h)) houses.set(h, row(h));
    for (const r of [houses.get(h)!, ranks[p.rank], all]) {
      r.people++;
      if (answer === law.truth) r.right++;
      if (answer === law.folk) r.folk++;
      r.sure[f.sure]++;
      if (f.sure === 'convinced') answer === law.truth ? r.rightAndConvinced++ : r.wrongAndConvinced++;
    }
  }
  const byHouse = [...houses.values()].sort((a, b) => (a.label < b.label ? -1 : 1));
  return { byHouse, byRank: ranks.filter((r) => r.people > 0), all };
}

const pct = (n: number, of: number) => (of ? `${Math.round((n * 100) / of)}%` : '-');

function print(title: string, rows: Row[]): void {
  console.log(`\n  ${title}`);
  console.log(`  ${'group'.padEnd(26)}${'people'.padStart(7)}${'right'.padStart(7)}${'folk'.padStart(7)}${'convinced'.padStart(11)}${'sure+wrong'.padStart(12)}`);
  for (const r of rows) {
    console.log(`  ${r.label.padEnd(26)}${String(r.people).padStart(7)}${pct(r.right, r.people).padStart(7)}${pct(r.folk, r.people).padStart(7)}${pct(r.sure.convinced, r.people).padStart(11)}${pct(r.wrongAndConvinced, r.people).padStart(12)}`);
  }
}

function report(w: World, when: string): void {
  console.log(`\n=== ${when}: year ${w.year}, ${w.living.filter(alive).length} alive`);
  for (const law of w.laws.laws) {
    const tpl = templateOf(law.id)!;
    console.log(`\n${tpl.question ?? law.id}? Truth: ${tpl.answers[law.truth]}; folk say: ${tpl.answers[law.folk]}${law.truth === law.folk ? ' (the folk are right here)' : ''}`);
    const { byHouse, byRank, all } = beliefTables(w, law.id);
    print('by house', [...byHouse, all]);
    print('by rank', byRank);
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const seed = process.argv[2] ?? 'Crimson Winter';
  const years = Number(process.argv[3] ?? 200);
  setDefaultRuleset(EXAMPLE_RULESET);
  const w = createWorld(seed);
  console.log(`World "${seed}" under ruleset "${rules().id}". Its laws (the truth, for the developer):`);
  for (const line of describeLaws(w.laws, rules().laws)) console.log(`  ${line}`);
  console.log('\n"right": believes the true answer. "folk": believes what folk say. "sure+wrong": convinced of a wrong answer.');
  report(w, 'At the start');
  runYears(w, years);
  report(w, `After ${years} years`);
}
