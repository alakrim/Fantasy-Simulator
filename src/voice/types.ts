// Types for the voice level (docs/09-voice-brief.md).
//
// The simulation decides every frame, disposition (tell / keep / bend) and stance
// deterministically from beliefs — never truth. Both the template voice and the
// optional model voice sit behind one interface returning `VoiceReply`.

import type { AskOptions } from '../ai/client.ts';
import type { Impression, Mark } from '../sim/news/types.ts';

export type Stance = 'warm' | 'guarded' | 'curt' | 'hostile';
export type Disposition = 'tell' | 'keep' | 'bend';

export type Topic =
  | { kind: 'self' }
  | { kind: 'person'; personId: number }
  | { kind: 'faction'; factionId: number }
  | { kind: 'place'; countyId: number }
  | { kind: 'laws' }
  | { kind: 'news' };

/** One belief-only fact the speaker holds on the requested topic. */
export interface VoiceFact {
  id: string;
  category: string;
  /** Plain statement if told truly. */
  summary: string;
  /** Plain statement if the speaker decides to bend/spin this fact. */
  bentSummary: string;
  /** Where the speaker got this belief (e.g. "own", "direct", "rumour", "intel", "taught", "observed", "records"). */
  source: string;
  /** How sure the speaker is (0..100). */
  certainty: number;
  /** True when the fact is a house secret or weakness (plot, wound, seclusion, shortage, hiding strength). */
  sensitive: boolean;
  /** True when the asker could check this easily (makes bending less likely). */
  verifiable: boolean;
  /** Person this fact concerns, or -1. */
  subjectPerson: number;
  /** Faction this fact concerns, or -1. */
  subjectFaction: number;
  /** True when boasting/pride applies (e.g. rank, victories, strength). */
  boastsStrength: boolean;
}

export interface SpeakerSelfView {
  id: number;
  name: string;
  rank: number;
  rankName: string;
  admittedRank: number;
  admittedRankName: string;
  hidingStrength: boolean;
  factionId: number;
  house: string;
  isLeader: boolean;
  wants: { kind: string; label: string; weight: number }[];
  fears: { kind: string; label: string; weight: number }[];
}

export interface AskerView {
  id: number;
  name: string; // "a stranger" if not known by name
  knownName: boolean;
  sameHouse: boolean;
  closeKin: boolean;
  opinion: number; // speaker's opinion of asker (-100..100)
  impression: Impression;
  marks: Mark[];
  memories: { year: number; kind: string; weight: number }[];
}

/** Everything the speaker knows and believes on the topic — zero hidden truth. */
export interface SpeakerFrame {
  year: number;
  speaker: SpeakerSelfView;
  asker: AskerView;
  topic: Topic;
  facts: VoiceFact[];
}

export interface FactDecision {
  factId: string;
  disposition: Disposition;
  tellScore: number;
  keepScore: number;
  bendScore: number;
  /** The wording selected for this fact (empty string if kept back). */
  text: string;
}

export interface SpeechDecision {
  stance: Stance;
  effectiveOpinion: number;
  items: FactDecision[];
  toldCount: number;
  keptCount: number;
  bentCount: number;
}

export interface VoiceReply {
  speaker: string;
  line: string;
  tone: Stance;
  source: 'template' | 'model' | 'cache';
  frameHash: string;
  fallbackReason?: string;
  provider?: string;
  usage?: { prompt: number; completion: number; reasoning: number } | null;
}

export interface VoiceSession {
  log: Map<string, VoiceReply>;
  modelCalls: number;
  cap: number;
}

export interface SpeakOptions {
  mode?: 'template' | 'model';
  session?: VoiceSession;
  /** Optional untrusted words from the asker; placed strictly inside an untrusted block. */
  askerWords?: string;
  /** Forwarded to `src/ai/client.ts` (e.g. fake `fetch` and `env` in tests). */
  ai?: Partial<Omit<AskOptions, 'messages' | 'json'>>;
}
