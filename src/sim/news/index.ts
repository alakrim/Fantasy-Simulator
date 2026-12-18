// News and impressions (docs/08-news-brief.md): who sees what happens, what they
// make of it, how word of it travels, impressions of strength and hiding it, and
// marks for what people have become. Owned by the news agent (AGENTS.md).
//
// The simulation calls `newsYear` once a year at its end and adds `newsDigest` to
// the yearly state hash (`src/sim/step.ts`). All state lives strictly under `w.news`.

import type { World } from '../types.ts';
import type { Tuning } from '../tuning.ts';
import { activeTuningOf, onChronicleRecord } from '../chronicle.ts';
import {
  buildNewsDigest,
  captureEventAtMoment,
  ensureNewsState,
  newsStepTick,
  newsStepYear,
  onNewsDelivered,
  onWitnessCaptured,
  witnessesOf,
} from './witness.ts';

// Fix 2: Capture witnesses and their subjective perceptions at the exact moment an event is recorded.
onChronicleRecord((w, eventIndex, event) => {
  captureEventAtMoment(w, activeTuningOf(w), eventIndex, event);
});

/** Per-tick news pass, called on every tick by `src/sim/step.ts` to keep ticks smooth (docs/09 V0). */
export function newsTick(w: World, T: Tuning, tick: number): void {
  newsStepTick(w, T, tick);
}

/** Full single-shot yearly news pass (kept for direct callers and tests). */
export function newsYear(w: World, T: Tuning): void {
  newsStepYear(w, T);
}

/** A compact, stable picture of `w.news`, added to the yearly state hash (src/sim/step.ts). */
export function newsDigest(w: World): string {
  return buildNewsDigest(w);
}

export { ensureNewsState, captureEventAtMoment, witnessesOf, onNewsDelivered, onWitnessCaptured };
export type { NewsDeliveryListener, WitnessCaptureListener } from './witness.ts';
export {
  PERCEPTION_TIERS,
  perceptionOf,
  perceptionLearningBonus,
  hidesStrength,
  veiledRank,
  knowsPerson,
  glimpseChance,
  impressionOf,
} from './perception.ts';
export { factionNews, factionKnownPeople, factionKnowsExpert, factionHeardSecluded } from './beliefs.ts';
export { marksOf, knownMarks } from './marks.ts';
export type {
  DistortionKind,
  ExpertBelief,
  Impression,
  Mark,
  NewsItem,
  NewsState,
  NewsStats,
  PerceptionLearningBonus,
  SeclusionBelief,
  WitnessObservation,
  WitnessRecord,
} from './types.ts';
