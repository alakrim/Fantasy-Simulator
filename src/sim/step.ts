// The clock (docs/02 §4). A year is `clock.ticksPerYear` ticks (data/tuning/sim.json; 36 by
// default, ten days each). Yearly work is spread over the year so no single tick does much
// (docs/05 §10, `npm run smoothness`): each person reckons their year on their own tick, each
// faction settles its year and decides on its own tick, and the world's own yearly passes each
// have a tick of their own, laid out on the year as if it had 36 (`atTick`).

import type { World } from './types.ts';
import { TICKS_PER_YEAR, atTick } from './clock.ts';
import { hashString } from './util.ts';
import { dueOn } from './people.ts';
import { type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { deaths, births, growUp, marriages, wanderers, fadeMemories } from './life.ts';
import { useRulesOf } from './rules.ts';
import { observeYear } from './knowledge.ts';
import { alive } from './people.ts';
import { economy } from './economy.ts';
import { factionYear, factionDecisions, commonEnemies } from './factions.ts';
import { observeOthers } from './intel.ts';
import { treasureYear } from './treasures.ts';
import { seclusion } from './seclusion.ts';
import { temperYear } from './temper.ts';
import { wantsYear } from './wants.ts';
import { journeys, setOut } from './journeys.ts';
import { bondsYear } from './bonds.ts';
import { mastersYear } from './masters.ts';
import { setActiveTuning } from './chronicle.ts';
import { actionsDigest, ensureAccounting, stepActions } from './actions/index.ts';
import { ensureKnowingSync, knowingDigest } from './knowing/index.ts';
import * as news from './news/index.ts';

/**
 * The news lane may spread its work over the year by exporting `newsTick(w, T, tick)`, called
 * on every tick (docs/09 V0, docs/05 §1.1). Until it does, `newsYear` runs once, at the year's end.
 */
const newsTick = (news as { newsTick?: (w: World, T: Tuning, tick: number) => void }).newsTick;

export { TICKS_PER_YEAR };

/** The tick of the year on which each of the world's own yearly passes runs. */
export const WORLD_TICK = { lives: atTick(0), marriages: atTick(9), intel: atTick(18), treasures: atTick(22), economy: atTick(27), news: TICKS_PER_YEAR - 1 } as const;
/** The year among others (bonds.ts) is spread over four ticks, a quarter of the people on each. */
export const BOND_TICKS: readonly number[] = [4, 13, 22, 31].map(atTick);

/** A compact, stable picture of the state, hashed once a year to catch any drift. */
export function stateDigest(w: World): string {
  const people = w.living.map((p) => `${p.id}:${p.died}:${p.faction}:${p.county}:${p.rank}.${p.level}.${p.progress}:${p.spouse}:${p.dissent}:${p.memories.length}${p.journey ? `:${p.journey.to}.${p.journey.back ? 1 : 0}.${p.journey.next}.${p.journey.road}.${p.journey.tries}` : ''}`).join('|');
  const factions = w.factions.map((f) => `${f.id}:${f.ended}:${f.leader}:${f.seat}:${f.wealth}:${f.grain}:${f.archivist}:${Object.entries(f.relations).map(([k, r]) => `${k}=${r.value}${r.war ? 'w' : ''}${r.alliance ? 'a' : ''}`).join(',')}`).join('|');
  const counties = w.counties.map((c) => `${c.owner}:${c.populace}:${c.unrest}:${c.localWealth ?? 0}`).join('|');
  const treasures = (w.treasures ?? []).map((tr) => `${tr.id}:${tr.county}:${tr.holder}:${tr.keeper}:${tr.used ? 1 : 0}`).join('|');
  return `${w.year}#${w.people.length}#${w.chronicle.length}#${people}#${factions}#${counties}#${treasures}#${news.newsDigest(w)}#${actionsDigest(w)}#${knowingDigest(w)}`;
}

export function step(w: World, T: Tuning = DEFAULT_SIM_TUNING): void {
  const R = useRulesOf(w);
  ensureKnowingSync();
  setActiveTuning(w, T);
  if (w.tick === 0) ensureAccounting(w);
  const tick = w.tick % TICKS_PER_YEAR;
  // The world's year, one pass to a tick.
  if (tick === WORLD_TICK.lives) {
    w.living = w.living.filter((p) => p.died < 0);
    commonEnemies(w, T);
    deaths(w, T);
    growUp(w, T);
    births(w, T);
  }
  if (tick === WORLD_TICK.marriages) {
    marriages(w, T);
    wanderers(w, T);
  }
  if (tick === WORLD_TICK.intel) observeOthers(w, T);
  if (tick === WORLD_TICK.treasures) treasureYear(w, T);
  const slice = BOND_TICKS.indexOf(tick);
  if (slice >= 0) {
    bondsYear(w, T, slice, BOND_TICKS.length);
    mastersYear(w, T, slice, BOND_TICKS.length);
  }
  if (tick === WORLD_TICK.economy) economy(w, T);
  // Each person's year, on their own tick: take in the year, let memories fade, weigh
  // wants and fears, set out on a journey, withdraw or come out, live the ruleset's year (train,
  // try to rise), and notice what the world's laws did to them.
  const due = dueOn(w, tick);
  temperYear(w, T, due);
  fadeMemories(w, T, due);
  wantsYear(w, T, due);
  setOut(w, T, due);
  seclusion(w, T, due);
  R.personYear(w, T, due);
  for (const p of due) if (alive(p)) observeYear(w, T, p);
  // Those on the road take their next step, every tick.
  journeys(w, T);
  // Advance multi-tick actions and check interruptions (death, faction end, custom hooks).
  stepActions(w, T);
  // Each faction's year, on its own tick: settle its house, then decide.
  factionYear(w, T, tick);
  factionDecisions(w, T, tick);
  if (newsTick) newsTick(w, T, tick);
  else if (tick === WORLD_TICK.news) news.newsYear(w, T); // last, so it sees the whole year
  w.tick++;
  if (w.tick % TICKS_PER_YEAR === 0) {
    w.hashes.push(hashString(stateDigest(w)));
    w.year++;
  }
}

export function runYears(w: World, years: number, T: Tuning = DEFAULT_SIM_TUNING): void {
  for (let i = 0; i < years * TICKS_PER_YEAR; i++) step(w, T);
}
