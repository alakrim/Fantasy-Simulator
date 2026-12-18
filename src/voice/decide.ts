// V2: What a speaker will say (docs/09-voice-brief.md §3 V2).
//
// Decides deterministically, from temperament, loyalty, opinion and verifiability:
//   - the speaker's whole-answer stance (`warm`, `guarded`, `curt`, `hostile`);
//   - for each fact in the frame: `tell`, `keep` (hold back), or `bend` (spin).
//
// Integer math only, RNG streams strictly prefixed `VOICE/`, every balance number
// in `data/tuning/voice.json`, zero state mutation, and zero special cases by role.

import type { World } from '../sim/types.ts';
import { below, clamp, div } from '../sim/util.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../sim/tuning.ts';
import { opinion } from '../sim/factions.ts';
import type { Disposition, FactDecision, SpeakerFrame, SpeechDecision, Stance } from './types.ts';

function computeEffectiveOpinion(T: Tuning, frame: SpeakerFrame, speakerPride: number): number {
  let op = frame.asker.opinion;
  if (frame.asker.sameHouse) op += t(T, 'voice.stance.sameHouseBonus');
  if (frame.asker.closeKin) op += t(T, 'voice.stance.kinBonus');
  if (!frame.asker.knownName) op -= t(T, 'voice.stance.strangerCaution');
  const askerWeaker =
    !frame.asker.impression.farBeyond &&
    frame.asker.impression.apparentRank >= 0 &&
    frame.asker.impression.apparentRank < frame.speaker.rank;
  if (!frame.asker.knownName && askerWeaker && speakerPride >= t(T, 'voice.stance.prideGate')) {
    op -= t(T, 'voice.stance.pridePenalty');
  }
  return clamp(op, -100, 100);
}

function chooseStance(T: Tuning, effectiveOpinion: number, frame: SpeakerFrame, speakerPrudence: number): Stance {
  if (effectiveOpinion <= t(T, 'voice.stance.hostileOpinion')) return 'hostile';
  if (effectiveOpinion < t(T, 'voice.stance.curtOpinion')) return 'curt';
  if (effectiveOpinion >= t(T, 'voice.stance.warmOpinion')) {
    // Even a polite stranger gets a guarded stance from a very cautious speaker.
    if (!frame.asker.knownName && speakerPrudence >= t(T, 'voice.stance.cautiousPrudence')) return 'guarded';
    return 'warm';
  }
  return 'guarded';
}

/**
 * Decide stance and per-fact disposition (`tell` / `keep` / `bend`) for `frame`.
 * The simulation decides everything here before any template or model puts it into words.
 */
export function decideSpeech(
  w: World,
  T: Tuning = DEFAULT_SIM_TUNING,
  frame: SpeakerFrame,
): SpeechDecision {
  const speaker = w.people[frame.speaker.id];
  const q = speaker.personality;

  const effectiveOpinion = computeEffectiveOpinion(T, frame, q.pride);
  const stance = chooseStance(T, effectiveOpinion, frame, q.prudence);

  const baseTell = t(T, 'voice.candour.baseTell');
  const opWeight = t(T, 'voice.candour.opinionWeight');
  const subjOpWeight = t(T, 'voice.candour.subjectOpinionWeight');
  const prudenceKeep = t(T, 'voice.candour.prudenceKeep');
  const guileBend = t(T, 'voice.candour.guileBend');
  const prideBoast = t(T, 'voice.candour.prideBoast');
  const secretLoyaltyKeep = t(T, 'voice.candour.secretLoyaltyKeep');
  const secretBaseKeep = t(T, 'voice.candour.secretBaseKeep');
  const verifiablePen = t(T, 'voice.candour.verifiablePenalty');
  const privateTrustGate = t(T, 'voice.candour.privateTrustGate');
  const certWeight = t(T, 'voice.candour.certaintyWeight');
  const jitter = t(T, 'voice.candour.jitter');
  const bendMargin = t(T, 'voice.candour.bendMargin');
  const hostileKeepBonus = t(T, 'voice.candour.hostileKeepBonus');
  const strangerKeepBonus = t(T, 'voice.candour.strangerKeepBonus');

  const items: FactDecision[] = [];
  let toldCount = 0;
  let keptCount = 0;
  let bentCount = 0;

  for (let i = 0; i < frame.facts.length; i++) {
    const f = frame.facts[i];
    const rollJitter =
      jitter > 0
        ? below(2 * jitter + 1, w.seed, 'VOICE/candour', w.year, frame.speaker.id, frame.asker.id, f.id) - jitter
        : 0;

    // Opinion of the fact's subject (if another person): high opinion makes one protective, low opinion makes one loose-tongued.
    let subjectOp = 0;
    if (f.subjectPerson >= 0 && f.subjectPerson !== speaker.id && f.subjectPerson < w.people.length) {
      subjectOp = opinion(w, speaker, w.people[f.subjectPerson]);
    }

    const sameHouseSecret = f.sensitive && f.subjectFaction >= 0 && f.subjectFaction === speaker.faction;
    const askerIsInsider = frame.asker.sameHouse || frame.asker.closeKin;
    const privateConfidant = effectiveOpinion >= privateTrustGate && askerIsInsider;

    let tellScore =
      baseTell +
      div(effectiveOpinion * opWeight, 100) +
      div((f.certainty - 50) * certWeight, 100) -
      div(subjectOp * subjOpWeight, 100) +
      rollJitter;

    let keepScore = div(q.prudence * prudenceKeep, 100);
    let bendScore = div(q.guile * guileBend, 100);

    if (stance === 'hostile') keepScore += hostileKeepBonus;
    if (!frame.asker.knownName) keepScore += strangerKeepBonus;

    if (f.boastsStrength) {
      const prideShift = div(q.pride * prideBoast, 100);
      tellScore += prideShift;
      bendScore += prideShift;
    }

    if (f.sensitive && !privateConfidant) {
      if (sameHouseSecret && !askerIsInsider) {
        keepScore += secretBaseKeep + div(q.loyalty * secretLoyaltyKeep, 100);
        // Cunning loyalists may spin a house weakness rather than only stay silent.
        bendScore += div(q.guile * secretLoyaltyKeep, 100);
      } else if (!askerIsInsider) {
        keepScore += secretBaseKeep;
      }
    }

    if (f.verifiable) {
      bendScore -= verifiablePen;
    }

    let disposition: Disposition;
    let text: string;
    const canBend = Boolean(f.bentSummary && f.bentSummary !== f.summary);

    if (tellScore >= keepScore && tellScore >= bendScore) {
      disposition = 'tell';
      text = f.summary;
      toldCount++;
    } else if (canBend && bendScore >= keepScore + bendMargin) {
      disposition = 'bend';
      text = f.bentSummary;
      bentCount++;
    } else {
      disposition = 'keep';
      text = '';
      keptCount++;
    }

    items.push({
      factId: f.id,
      disposition,
      tellScore,
      keepScore,
      bendScore,
      text,
    });
  }

  return {
    stance,
    effectiveOpinion,
    items,
    toldCount,
    keptCount,
    bentCount,
  };
}
