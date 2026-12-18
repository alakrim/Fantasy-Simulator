// The contract between the simulation and the screens (docs/16-screens-brief.md).
//
// Owned by the simulation side. The screens agent codes against it and asks for changes in
// docs/ui-notes.md; it does not edit this file.
//
// Everything here is what ONE house knows: the viewer. The player's house is a viewer like any
// other, so the same functions answer for any house (src/sim/views.ts). A screen never reads the
// world itself: what a house does not know is null, and a screen shows it as unknown. That is
// how the world stays a mystery (docs/00-north-star.md).
//
// Erasable TypeScript only (no enums, namespaces or parameter properties): Node 22.18+ runs it
// directly.

import type { HeardItem, RelationKind } from './map.ts';

export const SCREENS_VERSION = 2;

/** Where what we know of something came from. */
export type Source = 'own' | 'seen' | 'heard' | 'unknown';

/** A temperament trait, for our own people only. */
export type TraitName = 'ambition' | 'pride' | 'prudence' | 'ruthlessness' | 'loyalty' | 'greed' | 'guile' | 'zeal';

/** How strong a trait is, in five bands: 0 very low, 1 low, 2 middling, 3 high, 4 very high. The screen words it. */
export type Band = 0 | 1 | 2 | 3 | 4;

/** Someone's strength as we know it. Ranks are 0 (untrained) .. the ruleset's top (src/sim/rules.ts). */
export interface RankAsKnown {
  rank: number | null; // null: unknown, or beyond what any of ours could read
  level: number | null; // only for our own people
  farBeyond: boolean; // seemed far beyond the one of ours who saw them
  certainty: number; // 0..100
  source: Source;
  year: number | null; // when we learned it
}

/** A place in our own house. */
export type Role = 'head' | 'heir' | 'stand-in' | 'steward' | 'archivist' | 'member';

/** One row in a list of people. */
export interface PersonCard {
  id: number;
  name: string;
  female: boolean;
  ours: boolean; // a member of the viewer's house
  alive: boolean | null; // null: we do not know whether they live
  age: number | null; // null: unknown
  house: number | null; // faction id as we know it; null: none, or unknown (see houseKnown)
  houseKnown: boolean;
  rank: RankAsKnown;
  role: Role | null; // in our house; null for others
  away: 'journey' | 'secluded' | null; // our own only
}

/** What one person feels for another: the six feelings of docs/14 §3.1. */
export interface Feelings {
  affection: number; // -100..100
  trust: number; // -100..100
  respect: number; // -100..100
  fear: number; // 0..100
  resentment: number; // 0..100
  gratitude: number; // 0..100
}

export type TieKind = 'spouse' | 'parent' | 'child' | 'sibling' | 'master' | 'disciple' | 'sworn' | 'friend' | 'rival' | 'enemy';

/** A tie between the person viewed and someone else, as far as we know of it. */
export interface TieAsKnown {
  kind: TieKind; // what the other is to the person viewed: their 'master', their 'child'…
  person: number;
  name: string;
  alive: boolean | null;
  ours: boolean;
}

/**
 * What one of ours feels for someone. We know only our own people's feelings: never what
 * others feel, not even for us.
 */
export interface FeelingAsKnown {
  from: number; // always one of ours
  to: number;
  feelings: Feelings;
}

export interface PersonView extends PersonCard {
  temperament: Record<TraitName, Band> | null; // our own only
  marks: { id: string; label: string }[]; // the names people give them, as far as we know them
  ties: TieAsKnown[];
  feelings: FeelingAsKnown[]; // ours: what they feel for others; others: what our people feel for them; strongest first
  wants: { kind: string; weight: number; target: number }[] | null; // our own only, strongest first
  heard: HeardItem[]; // what we heard of them lately, newest first
}

/** A house (faction) as we know it. */
export interface HouseView {
  id: number;
  name: string;
  kind: 'family' | 'order' | 'company';
  colour: string; // "#rrggbb"
  ours: boolean;
  ended: boolean | null; // null: we do not know
  seat: number | null; // county, if we know it
  head: PersonCard | null; // if we know who leads it
  heir: PersonCard | null; // our own, or a named heir we know of
  succession: 'strongest' | 'heir' | 'council' | 'eldest' | null; // our own only
  members: number | null; // our own only
  counties: number[]; // those we know it holds
  wealth: number | null; // our own only
  provision: number | null; // our own only: -100 (hunger) .. 100 (plenty)
  strongest: RankAsKnown; // its strongest member, as we believe
  relation: RelationKind | null; // with us; null when nothing has a name (no war, feud, alliance, truce or marriage)
  standing: number | null; // how we stand with them, -100..100
}

/** A house's story as it knows it, told at the start of a game (src/sim/start.ts). Version 2. */
export interface HouseStory {
  house: number;
  name: string;
  year: number; // the year it is told
  lines: string[]; // a few plain sentences, in order
}
