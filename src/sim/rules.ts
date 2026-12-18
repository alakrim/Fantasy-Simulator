// The ruleset: the one place a project plugs its own idea of power into the core (docs/05 §3,
// docs/17-building-on-the-core.md). The core simulates people, households, factions, land,
// wealth, beliefs, news and conflict; it never says what makes someone strong. It asks the
// ruleset: what the ranks are called, how strong someone is, what a child inherits, how people
// grow each year, and when they need a rare treasure to go on.
//
// One ruleset is active in a process at a time. A world records the id of the ruleset it was
// made under (`w.rules`), and `useRulesOf` switches to it when the world is stepped or loaded.
// The default is the plain skill ruleset in src/rules/skill.ts. A project registers its own
// with `registerRuleset` and makes it the default with `setDefaultRuleset`.

import type { Person, World } from './types.ts';
import type { Tuning } from './tuning.ts';
import type { LawTemplate } from './laws.ts';
import { SKILL } from '../rules/skill.ts';

/** One rank: a key for tuning ids (`death.<key>`, `lifespan.<key>`…) and a name for people to read. */
export interface RankDef {
  key: string;
  name: string;
}

export interface Ruleset {
  /** Kept with every world made under it. */
  id: string;
  /** The ranks, lowest first. Rank 0 is where everyone starts. Every per-rank tuning table has one value per key. */
  ranks: readonly RankDef[];
  /**
   * The first rank that counts as trained: such people fight in battles, sit in councils, may be
   * taken in by an order, may withdraw into seclusion and travel. Below it, a person is a commoner.
   */
  trainedRank: number;
  /** The law templates every world under these rules draws its hidden laws from (src/sim/laws.ts). May be empty. */
  laws: readonly LawTemplate[];

  /** Gift for someone with no known parents (founders, outsiders, newcomers), by the seed and `key`. 0: none. */
  rollGift(w: World, T: Tuning, ...key: (string | number)[]): number;
  /** A newborn's gift, from both parents. */
  childGift(w: World, T: Tuning, father: Person, mother: Person, key: number): number;
  /** Strength in a fight, before the core's own adjustments (wounds, arts). 0: not a fighter. */
  power(w: World, T: Tuning, p: Person): number;
  /** The strength someone of this rank usually has: what an onlooker reckons from the rank they seem to be. */
  rankPower(T: Tuning, rank: number): number;
  /** At the turn of each year, for one living person: coming of age and the like (life.ts `growUp`). */
  growUp(w: World, T: Tuning, p: Person, age: number): void;
  /** Each person's own year, on their own tick (step.ts): train, and try to rise. `who` is in id order. */
  personYear(w: World, T: Tuning, who: readonly Person[]): void;
  /** Waiting at the top of their rank to rise (seclusion: the prudent withdraw to prepare). */
  atLimit(w: World, T: Tuning, p: Person): boolean;
  /** How near `p` is to the next rank, in percent (0 just risen, 100 ready); -1 if they cannot rise. Cheap: wants read it for everyone. */
  nearRise(T: Tuning, p: Person): number;
  /** Years `p` would need to rise one rank at their usual pace, as they reckon it; -1 if they cannot rise. */
  yearsToRise(w: World, T: Tuning, p: Person): number;
  /** The most years `p` could need to rise, at the slowest pace the rules allow; -1 if they cannot rise. Cheap: a bound checked before `yearsToRise`. */
  mostYearsToRise(T: Tuning, p: Person): number;
  /** Does `p` need a rare treasure to go on? (wants, journeys, a house's store: treasures.ts) */
  needsTreasure(w: World, T: Tuning, p: Person): boolean;
}

const registry = new Map<string, Ruleset>();
let fallback: Ruleset | null = null;
let active: Ruleset | null = null;

/** Make a ruleset known by its id (a save names it). Registering an id again replaces it. */
export function registerRuleset(r: Ruleset): void {
  if (!r.ranks.length) throw new Error(`ruleset ${r.id}: no ranks`);
  if (r.trainedRank < 0 || r.trainedRank >= r.ranks.length) throw new Error(`ruleset ${r.id}: trainedRank out of range`);
  registry.set(r.id, r);
}

/** The ruleset new worlds are made under. */
export function setDefaultRuleset(r: Ruleset): void {
  registerRuleset(r);
  fallback = r;
  active = r;
}

function defaults(): Ruleset {
  if (!fallback) {
    registerRuleset(SKILL);
    fallback = SKILL;
  }
  return fallback;
}

/** The active ruleset. */
export function rules(): Ruleset {
  return (active ??= defaults());
}

/** The ruleset a world was made under, made active. Throws if this build does not know it. */
export function useRulesOf(w: World): Ruleset {
  defaults();
  if (active && active.id === w.rules) return active;
  const r = registry.get(w.rules);
  if (!r) throw new Error(`unknown ruleset "${w.rules}": register it before stepping or loading this world`);
  active = r;
  return r;
}

// ------------------------------------------------------------ helpers

export const rankCount = (): number => rules().ranks.length;
export const topRank = (): number => rules().ranks.length - 1;
export const rankKey = (rank: number): string => rules().ranks[Math.max(0, Math.min(rank, topRank()))].key;
export const rankName = (rank: number): string => rules().ranks[Math.max(0, Math.min(rank, topRank()))].name;
export const rankKeys = (): string[] => rules().ranks.map((r) => r.key);
/** Trained: at or above the ruleset's `trainedRank`. */
export const isTrained = (p: Person): boolean => p.rank >= rules().trainedRank;
export const trainedRank = (): number => rules().trainedRank;
