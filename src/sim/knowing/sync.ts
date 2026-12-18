// Bridge from real-time witnessing and news delivery into `w.knowing` (Fix 1 + Fix 2).
//
// Keeps `w.knowing` synced with what witnesses actually observed at the moment of an event
// and what factions later hear through direct testimony or rumours. Never reads hidden truth:
// uses only the witness's frozen `WitnessObservation` and delivered `NewsItem`.

import type { ChronicleEvent, World } from '../types.ts';
import { onNewsDelivered, onWitnessCaptured, type NewsItem, type WitnessRecord } from '../news/index.ts';
import { forgetBelief, forgetSubject, recordBelief } from './store.ts';

let wired = false;

function handleWitnessCaptured(w: World, rec: WitnessRecord, event: ChronicleEvent): void {
  if (rec.kind === 'treasure.omen' && rec.county >= 0) {
    const lyingHere = (w.treasures ?? []).filter(
      (tr) => !tr.used && tr.holder < 0 && tr.keeper < 0 && tr.county === rec.county,
    );
    if (!lyingHere.length) return;
    for (let i = 0; i < rec.observations.length; i++) {
      const obs = rec.observations[i];
      const conf = obs.omen ? 60 : 90;
      for (let ti = 0; ti < lyingHere.length; ti++) {
        const tr = lyingHere[ti];
        recordBelief(w, 'person', obs.witness, {
          subjectKind: 'treasure',
          subjectId: tr.id,
          aspect: 'known',
          value: 1,
          extra: { county: tr.county },
          source: 'witness',
          sourceId: obs.witness,
          confidence: conf,
          year: rec.year,
        });
      }
    }
    return;
  }

  if (rec.kind === 'treasure.found' && rec.county >= 0) {
    const takenHere = (w.treasures ?? []).filter(
      (tr) => (tr.used || tr.holder >= 0 || tr.keeper >= 0) && tr.county === rec.county,
    );
    for (let i = 0; i < rec.observations.length; i++) {
      const obs = rec.observations[i];
      for (let ti = 0; ti < takenHere.length; ti++) {
        forgetBelief(w, 'person', obs.witness, 'treasure', takenHere[ti].id, 'known');
      }
    }
    return;
  }

  // Overt exposed plots / coups let witnesses know the plotter and leader are enemies.
  if (
    (rec.kind === 'plot.told' || rec.kind === 'plot.found' || rec.kind === 'coup' || rec.kind === 'coup.failed') &&
    event.people.length >= 2
  ) {
    const plotterId = event.people[0];
    const leaderId = event.people[1];
    if (plotterId >= 0 && leaderId >= 0 && plotterId !== leaderId) {
      recordBelief(w, 'person', plotterId, {
        subjectKind: 'person',
        subjectId: leaderId,
        aspect: 'grudge',
        value: 70,
        source: 'witness',
        sourceId: plotterId,
        confidence: 95,
        year: rec.year,
      });
      recordBelief(w, 'person', leaderId, {
        subjectKind: 'person',
        subjectId: plotterId,
        aspect: 'grudge',
        value: 70,
        source: 'witness',
        sourceId: leaderId,
        confidence: 95,
        year: rec.year,
      });
    }
  }
}

function handleNewsDelivered(w: World, factionId: number, item: NewsItem): void {
  const f = w.factions[factionId];
  if (!f || f.ended >= 0) return;

  const source = item.hops === 0 ? 'testimony' : 'rumour';
  const sourceId = item.hops === 0 ? item.teller : item.sourceFaction;

  if (item.kind === 'treasure.omen' && item.county >= 0) {
    const lyingHere = (w.treasures ?? []).filter(
      (tr) => !tr.used && tr.holder < 0 && tr.keeper < 0 && tr.county === item.county,
    );
    for (let i = 0; i < lyingHere.length; i++) {
      const tr = lyingHere[i];
      recordBelief(w, 'faction', factionId, {
        subjectKind: 'treasure',
        subjectId: tr.id,
        aspect: 'known',
        value: 1,
        extra: { county: tr.county },
        source,
        sourceId,
        confidence: item.certainty,
        year: item.heardYear,
      });
    }
    return;
  }

  if (item.kind === 'treasure.found' && item.county >= 0) {
    const takenHere = (w.treasures ?? []).filter(
      (tr) => (tr.used || tr.holder >= 0 || tr.keeper >= 0) && tr.county === item.county,
    );
    for (let i = 0; i < takenHere.length; i++) {
      forgetBelief(w, 'faction', factionId, 'treasure', takenHere[i].id, 'known');
    }
    return;
  }

  if (item.subjectPerson >= 0) {
    if (item.kind.startsWith('death.')) {
      forgetBelief(w, 'faction', factionId, 'person', item.subjectPerson, 'rank');
      recordBelief(w, 'faction', factionId, {
        subjectKind: 'person',
        subjectId: item.subjectPerson,
        aspect: 'dead',
        value: 1,
        source,
        sourceId,
        confidence: item.certainty,
        year: item.heardYear,
      });
    } else if (item.perceivedRank >= 3 || item.farBeyond) {
      recordBelief(w, 'faction', factionId, {
        subjectKind: 'person',
        subjectId: item.subjectPerson,
        aspect: 'rank',
        value: item.farBeyond ? -1 : item.perceivedRank,
        extra: {
          farBeyond: item.farBeyond,
          county: item.county,
          faction: item.subjectFaction,
        },
        source,
        sourceId,
        confidence: item.certainty,
        year: item.heardYear,
      });
    }
  }

  // Record last reported location of another faction (especially useful for locating landless bands).
  if (item.subjectFaction >= 0 && item.subjectFaction !== factionId && item.county >= 0) {
    const g = w.factions[item.subjectFaction];
    if (g && g.ended < 0 && g.seat < 0) {
      recordBelief(w, 'faction', factionId, {
        subjectKind: 'faction',
        subjectId: item.subjectFaction,
        aspect: 'location',
        value: item.county,
        source,
        sourceId,
        confidence: item.certainty,
        year: item.heardYear,
      });
    }
  }
}

/** Register the news-to-knowing listeners once per process (idempotent). */
export function ensureKnowingSync(): void {
  if (wired) return;
  wired = true;
  onWitnessCaptured(handleWitnessCaptured);
  onNewsDelivered(handleNewsDelivered);
}

/** Prune gone treasures/ended factions helper re-export for convenience. */
export function forgetGoneTreasure(w: World, treasureId: number): void {
  forgetSubject(w, 'treasure', treasureId);
}
