// The simulation's state. Integers only; ids are array indices; everything is
// iterated in id order (docs/02 §5). The world is made of people: factions
// have no will of their own (docs/00-north-star.md).

import type { Geography } from '../contracts/map.ts';
import type { NewsState } from './news/types.ts';
import type { KnowingState } from './knowing/types.ts';
import type { ActionState, WealthAccounting } from './actions/types.ts';
import type { LawWorld } from './laws.ts';

/** Ticks in a year (`clock.ticksPerYear` in data/tuning/sim.json, read once at load: src/sim/clock.ts). */
export { TICKS_PER_YEAR } from './clock.ts';

/**
 * A person's rank: 0 is where everyone starts; the ruleset (src/sim/rules.ts) names the ranks and
 * decides how people rise through them. Higher is stronger. Nothing in the core names a rank.
 */
export type Rank = number;

export interface Personality {
  ambition: number; // 0..100
  pride: number;
  prudence: number;
  ruthlessness: number;
  loyalty: number;
  greed: number;
  guile: number;
  zeal: number;
}
export const TRAITS: (keyof Personality)[] = ['ambition', 'pride', 'prudence', 'ruthlessness', 'loyalty', 'greed', 'guile', 'zeal'];

/** An evidence ledger (tools/knowledge.mjs): integer weights over answers. */
export interface Ledger {
  w: number[];
  window: number;
  from: { taught: number; observed: number; records: number };
}

/** Something a person remembers about someone else. Kept small (docs/02 §7.2). */
export interface Memory {
  year: number;
  kind: 'killed_kin' | 'killed_me_nearly' | 'saved' | 'betrayed' | 'wed_into' | 'overruled' | 'humiliated' | 'helped' | 'taken_in' | 'turned_out' | 'robbed' | 'conspired' | 'taught' | 'rivalled';
  person: number; // who it is about (-1 if a faction)
  faction: number; // the faction they belonged to then (-1 if none)
  weight: number; // -100..100, negative is a grievance
}

/** One acquaintance, kept by the one who feels it (bonds.ts, docs/14): whom, how warmly (-100..100), how far trusted (0..100), since and last met (years). */
export interface Bond {
  id: number;
  warmth: number;
  trust: number;
  since: number;
  seen: number;
}

/** A journey under way (journeys.ts, docs/06 §3.5). */
export interface Journey {
  why: 'treasure';
  /** What they went for: a treasure's id. */
  target: number;
  /** The county they are making for: the target's, or home on the way back. */
  to: number;
  /** The county they set out from. */
  home: number;
  /** On the way back. */
  back: boolean;
  /** The tick of their next step: the next tick on the road, or the end of a search. */
  next: number;
  /** Days already walked along the road to the next county. */
  road: number;
  /** Searches made at the place. */
  tries: number;
  /** The year they set out. */
  since: number;
}

export interface Person {
  id: number;
  name: string; // given name
  surname: string;
  female: boolean;
  born: number; // year
  died: number; // year, or -1
  cause: string; // how they died, if they did
  faction: number; // -1: no faction (a wanderer, or a commoner relative)
  bornInto: number; // the faction whose household they were born into, -1 if none
  raisedIn: number; // the faction they lived in when they came of age (16), -1 if none or not yet
  county: number;
  father: number; // -1 if unknown or outside the simulation
  mother: number;
  spouse: number;
  children: number[];
  /** Inborn talent for the ruleset's path, 0 = none (rulesets decide what it does). Hidden from others until they see it used. */
  gift: number;
  rank: Rank;
  level: number; // 1-based level within the rank (a ruleset may keep it at 1)
  progress: number; // permille toward the next level
  /** Wounded in a fight between experts: fights at reduced strength until this year. */
  woundedUntil?: number;
  /** Wounds taken in fights over a life (a count: hurt, then healed). */
  wounds?: number;
  killedBy?: number; // who killed them, if anyone did
  marryOut?: boolean; // in hard times, means to marry into another household
  working?: boolean; // spent part of last year working for wealth
  /** Withdrawn from the world for a while, and why (seclusion.ts, docs/06 §3.6). */
  secluded?: { why: 'wounds' | 'plateau' | 'art' | 'gains'; since: number; until: number };
  /** On the road, and why (journeys.ts, docs/06 §3.5). */
  journey?: Journey;
  arts?: number; // percent added to their strength in a fight, from arts honed in seclusion
  lifespan: number; // years
  personality: Personality;
  /** The temperament they were born with: a predisposition. Life moves `personality` from it (temper.ts). */
  nature?: Personality;
  /** What befell them this year, not tied to another person, taken in at the turn of the year (temper.ts). */
  lately?: string[];
  /** How many times each kind of experience has already taught them: the first time teaches most (temper.ts). */
  taught?: Record<string, number>;
  /** What they want most this year, strongest first (wants.ts, docs/06 §3.3). Grown people only. */
  wants?: Aim[];
  /** What they fear most this year, strongest first (wants.ts, docs/06 §3.4). */
  fears?: Aim[];
  comprehension: number; // hidden, -3..3
  fortune: number; // hidden, -3..3
  /** What they believe of the world's hidden laws, by law id (src/sim/knowledge.ts, docs/03). */
  beliefs: Record<string, Ledger>;
  /** Per-person integers a ruleset or a project keeps (saved and hashed with the person). */
  ext?: Record<string, number>;
  memories: Memory[];
  /** Acquaintances: whom they have lived alongside, how warmly and how far trusted (bonds.ts, docs/14). */
  bonds?: Bond[];
  /** Who taught them: their master now, or the last one they had (masters.ts, docs/14 §3.2). */
  master?: number;
  /** Whom they teach now (masters.ts). */
  disciples?: number[];
  /** Those they have sworn to be as kin with (masters.ts). */
  sworn?: number[];
  /** Grievance against the faction's current leader for being overruled; reset when the leader changes. */
  dissent: number;
  nextTrial: number; // year before which they won't try to rise again (the ruleset's trial)
}

/** A want or a fear: what, how strongly, and whom it is about (-1: no one in particular). */
export interface Aim {
  kind: string;
  weight: number;
  target: number; // a person (revenge, bond, enemy, safety), a faction (standing), or -1
}

export type FactionKind = 'family' | 'order' | 'company';
/**
 * Who leads next: the eldest line of the blood (families), the strongest (with challenges),
 * an heir the leader names, or whoever the elders elect. A custom, not a law: it is the
 * faction's own, inherited by those who break away.
 */
export type Succession = 'eldest' | 'strongest' | 'heir' | 'council';

export interface Relation {
  value: number; // -100 (blood feud) .. 100 (sworn allies)
  war: boolean;
  warSince: number; // year the current war began, or -1
  truceUntil: number; // year
  alliance: boolean;
  marriages: number; // marriages between the two, ever
}

export interface Faction {
  id: number;
  name: string;
  kind: FactionKind;
  founded: number;
  ended: number; // year, or -1
  endReason: string;
  parent: number; // faction it split from, or -1
  founder?: number; // person id of its founder, if known (a family's blood descends from them)
  leader: number; // person id, -1 if none
  succession: Succession;
  /** Under the 'heir' custom: whom the leader has named, or -1. */
  heir?: number;
  /** While the leader has been away for years: who acts for them (the heir), or -1 if the elders decide alone. */
  standIn?: number;
  /** Standing choices of the leader that override their temperament (a player's, or an experiment's). */
  policy?: { commonersPerCounty?: number };
  seat: number; // county id, -1 if landless
  wealth: number; // wealth
  grain: number;
  colour: string;
  /** What the faction's records hold of the world's hidden laws, by law id (docs/03 §6). */
  archive: Record<string, Ledger>;
  /** A family's custom: which side keeps the children and the married members. Absent: the father's. */
  line?: 'father' | 'mother';
  archivist: number; // person id or -1
  relations: Record<number, Relation>; // by other faction id
  lastDecision: Decision | null;
  isPlayer: boolean;
  /** Not enough wealth for everyone's upkeep this year. */
  shortage?: boolean;
  provision?: number; // how well it has provided for its people of late: -100 hard times .. 100 prosperous
  /** The current leader's record, to notice when a new leader changes the faction's course. */
  tenure?: { leader: number; since: number; aggressive: number; decisions: number; before: number | null; legitimacy?: number; renown?: number; revered?: boolean; regentFor?: number };
  /** Plots against the leader. Hidden: only those in them know, until they come to light or strike. */
  plots?: Plot[];
  /** What its leader has been told by its people, the last `report.years` years (reports.ts). */
  heard?: Report[];
  /** Per-faction integers a ruleset or a project keeps (saved and hashed with the faction). */
  ext?: Record<string, number>;
  /** The year each of its people fell in battle, the last ten years only. */
  fallen?: number[];
  /** What it believes about other factions' strength and wealth, from evidence (intel.ts). */
  intel?: Record<number, { power: number; wealth: number; year: number; best?: number; bestPerson?: number; bestSure?: number; bestYear?: number }>;
}

/** A plot against a leader: who leads it, whom they have won over, and what they mean to do. */
export interface Plot {
  by: number;
  against: number; // the leader it targets; it lapses if they no longer lead
  since: number;
  members: number[]; // the plotter first
  aim: 'coup' | 'breakaway';
  heard?: number; // whispers of it that have reached the leader
}

/** Something a faction's leader was told: what, about whom, and by whom. Not proof. */
export interface Report {
  year: number;
  kind: string; // a template in data/content/chronicle.json, as "report.<kind>"
  people: number[]; // whom it names, then the teller last
  faction: number; // whose people it is about
}

export interface CountyState {
  id: number;
  owner: number; // faction id, -1 unclaimed
  populace: number; // people
  unrest: number; // 0..100
  lastRaided: number; // year
  steward: number; // the member who holds it for its owner, or -1
  /** Wealth circulating in this county's local economy (Fix 3 accounting). */
  localWealth?: number;
}

export interface DecisionOption {
  kind: 'consolidate' | 'expand' | 'raid' | 'war' | 'peace' | 'ally' | 'recruit';
  target: number; // county or faction id, -1 if none
  label: string;
}

/** A council's choice, with every voice kept: the "why" breakdown (docs/02 §6.3). */
export interface Decision {
  year: number;
  term: number;
  chosen: DecisionOption;
  votes: { person: number; weight: number; choice: string; scores: Record<string, number> }[];
  /** Who sat in the head's seat: the leader, one acting for them, or -1 if the elders decided alone. */
  head?: number;
}

export interface ChronicleEvent {
  year: number;
  term: number;
  kind: string;
  people: number[];
  factions: number[];
  county: number;
  text: string; // rendered from a template
  why?: string; // short reason, when a decision caused it
  notability: number; // 1 local · 2 regional · 3 great
}

export interface World {
  seed: number;
  seedText: string;
  year: number;
  tick: number; // ticks since the start: TICKS_PER_YEAR to a year
  /** The ruleset this world runs under (src/sim/rules.ts): its id, kept with the save. */
  rules: string;
  /** The world's hidden laws, rolled from the ruleset's law library (src/sim/laws.ts, docs/03). */
  laws: LawWorld;
  geo: Geography;
  adjacency: number[][]; // county -> neighbouring counties, sorted
  counties: CountyState[];
  people: Person[]; // everyone who ever lived, by id
  /** Derived, never saved: everyone not long dead, in id order. Pruned once a year; still check alive(). */
  living: Person[];
  factions: Faction[];
  chronicle: ChronicleEvent[];
  hashes: string[]; // one per completed year
  stats: Record<string, number>;
  treasures?: Treasure[]; // rare treasures people seek (docs/05 §6.3); what they are for is the ruleset's
  news?: NewsState; // who saw what, what has been heard, impressions: the news agent's (docs/08)
  /** Unified subjective belief store for factions and individuals (Fix 1, docs/13 §1). */
  knowing?: KnowingState;
  /** Active and recent actions under the universal action lifecycle (Fix 3, docs/13 §3). */
  actions?: ActionState;
  /** Conserved wealth accounting and escrow reservations (Fix 3, docs/13 §3). */
  ledger?: WealthAccounting;
}

/** A rare treasure: lying somewhere, held by someone, kept in a faction's store, or used up. */
export interface Treasure {
  id: number;
  county: number; // where it lies, or was last seen
  appeared: number;
  holder: number; // person, or -1
  keeper: number; // faction whose store holds it, or -1
  used: boolean;
}

