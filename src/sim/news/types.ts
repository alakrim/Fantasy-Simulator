// State owned by the news agent (AGENTS.md, docs/08-news-brief.md): who saw what,
// what each faction has heard, impressions of people, marks. Kept under one field,
// `World.news`, so the rest of the world's state stays out of this lane.

export type DistortionKind = 'none' | 'rank' | 'county' | 'person';

/** What one witness actually perceived at the exact moment an event occurred (Fix 2). */
export interface WitnessObservation {
  witness: number; // witness person id
  faction: number; // witness faction id at the moment of the event (-1 if none)
  omen: boolean; // true if seen from a neighbouring/distant county as an omen
  person: number; // perceived subject person id if known by name then, else -1
  rank: number; // perceived rank (0..6) from impressionOf then, or -1 if farBeyond/none
  farBeyond: boolean;
  glimpsed: boolean;
}

/** Witness record captured at the exact moment a chronicle event occurred (Fix 2). */
export interface WitnessRecord {
  eventIndex: number;
  year: number;
  tick: number;
  kind: string;
  notability: number;
  county: number;
  subjectPerson: number;
  subjectFaction: number;
  directWitnesses: number[];
  omenWitnesses: number[];
  observations: WitnessObservation[];
  toldFactions: number[];
  reported?: boolean;
}

/** One report or rumour currently remembered by a faction. */
export interface NewsItem {
  id: number;
  eventIndex: number;
  year: number;
  heardYear: number;
  kind: string;
  notability: number;
  subjectPerson: number; // perceived main person (-1 if unknown/unnamed)
  subjectFaction: number; // faction linked to the event (-1 if none)
  perceivedRank: number; // 0..6, or -1 if unknown / "far beyond me"
  farBeyond: boolean;
  glimpsedHidden: boolean;
  county: number; // perceived county (-1 if unknown)
  sourceFaction: number; // -1 if own witness, else faction id that passed the rumour
  teller: number; // witness person id (-1 if received from another faction)
  hops: number; // 0 = direct witness, 1..maxHops = rumour
  certainty: number; // 0..100
  distortion: DistortionKind;
  text: string;
}

/** What one observer perceives when sizing up another person. */
export interface Impression {
  knownName: boolean;
  apparentRank: number; // 0..6, or -1 if farBeyond
  farBeyond: boolean;
  glimpsedHidden: boolean;
  summary: string;
}

/** Learning bonuses granted by a person's hidden perception gift (for simulation wiring). */
export interface PerceptionLearningBonus {
  tier: number; // 0 dull .. 4 rare
  artSpeedPct: number; // signed percent change to art learning/honing speed
  methodSpeedPct: number; // signed percent change to method learning speed
}

/** A name people give to what someone has become, from temperament, memories and history. */
export interface Mark {
  id: string;
  label: string;
  reason: string;
}

/** What a faction believes about another faction's greatest expert from evidence. */
export interface ExpertBelief {
  known: boolean;
  bestRank: number; // 0..6, or -1 if only known as "far beyond us"
  farBeyond: boolean;
  certainty: number; // 0..100
  source: 'own' | 'direct' | 'rumour' | 'none';
  year: number;
  personId: number; // -1 if unnamed
}

/** Whether a faction has evidence that a person has withdrawn into seclusion. */
export interface SeclusionBelief {
  believed: boolean;
  certainty: number;
  year: number;
  source: 'own' | 'direct' | 'rumour' | 'none';
}

/** Counters kept inside w.news for measurement scripts (never written to w.stats). */
export interface NewsStats {
  eventsProcessed: number;
  eventsSeen: number;
  eventsUnseen: number;
  witnessTotal: number;
  directReports: number;
  rumoursSpread: number;
  rumoursDistorted: number;
  distortedRank: number;
  distortedCounty: number;
  distortedPerson: number;
  byKindSeen: Record<string, number>;
  byKindUnseen: Record<string, number>;
  byNotabilitySeen: Record<number, number>;
  byNotabilityUnseen: Record<number, number>;
  byKindHops: Record<string, number[]>;
}

export interface NewsState {
  lastChronicleIndex: number;
  nextId: number;
  witnesses: WitnessRecord[];
  byFaction: Record<number, NewsItem[]>;
  stats: NewsStats;
}
