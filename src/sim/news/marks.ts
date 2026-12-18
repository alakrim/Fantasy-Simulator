// N5: Marks — names people give to what someone has become (docs/06 §3.2 option B,
// docs/08-news-brief.md §3 N5).
//
// Marks are never rolled arbitrarily and never tied to faction type: they emerge from
// a person's temperament, grievances, battles, seclusions, plots, rule and wounds, and
// are known only to observers who know the person.

import type { Person, World } from '../types.ts';
import { t, type Tuning, DEFAULT_SIM_TUNING } from '../tuning.ts';
import { age } from '../people.ts';
import { knowsPerson } from './perception.ts';
import { NEWS_CONTENT } from './templates.ts';
import type { Mark } from './types.ts';

function makeMark(id: string): Mark {
  const tpl = NEWS_CONTENT.marks[id];
  return {
    id,
    label: tpl?.label ?? id,
    reason: tpl?.reason ?? id,
  };
}

/**
 * The marks `p` has earned from who they have become (temperament, memories and history),
 * ordered deterministically by strength and capped at `news.mark.maxPerPerson`.
 */
export function marksOf(w: World, T: Tuning = DEFAULT_SIM_TUNING, p: Person): Mark[] {
  const minAge = t(T, 'news.mark.minAge');
  const years = age(w, p);
  if (years < minAge) return [];

  const hi = t(T, 'news.mark.highTrait');
  const lo = t(T, 'news.mark.lowTrait');
  const prudenceGate = t(T, 'news.mark.prudenceGate');
  const schemingMargin = t(T, 'news.mark.schemingLoyaltyMargin');
  const ironRules = t(T, 'news.mark.ironHandedRules');
  const notableRank = t(T, 'news.mark.notableRank');
  const cautiousMaxAmb = t(T, 'news.mark.cautiousMaxAmbition');
  const humbleAgeMargin = t(T, 'news.mark.humbleAgeMargin');
  const scarredWounds = t(T, 'news.mark.scarredWounds');
  const grudgeNeed = t(T, 'news.mark.grudgeWeight');
  const battlesNeed = t(T, 'news.mark.battles');
  const seclusionsNeed = t(T, 'news.mark.seclusions');
  const renownNeed = t(T, 'news.mark.renown');
  const maxMarks = t(T, 'news.mark.maxPerPerson');

  const q = p.personality;
  const taught = p.taught ?? {};
  const grudgeTotal = p.memories.reduce((sum, m) => (m.weight < 0 ? sum - m.weight : sum), 0);
  const battles = (taught['battle.won'] ?? 0) + (taught['battle.lost'] ?? 0);
  const seclusions = taught['seclusion'] ?? 0;
  const rules = taught['rule'] ?? 0;
  const plotted = taught['plotted'] ?? 0;
  const wounded = taught['wounded'] ?? 0;

  const candidates: { id: string; score: number }[] = [];

  if (q.ruthlessness >= hi && grudgeTotal >= grudgeNeed) {
    candidates.push({ id: 'vengeful', score: q.ruthlessness + grudgeTotal });
  }
  if (battles >= battlesNeed) {
    candidates.push({ id: 'battle_hardened', score: t(T, 'news.mark.score.battleBase') + battles * t(T, 'news.mark.score.battleStep') });
  }
  if (seclusions >= seclusionsNeed && q.prudence >= prudenceGate) {
    candidates.push({ id: 'reclusive', score: t(T, 'news.mark.score.reclusiveBase') + seclusions * t(T, 'news.mark.score.reclusiveStep') + q.prudence });
  }
  if (q.guile >= hi && (plotted > 0 || q.loyalty <= lo + schemingMargin)) {
    candidates.push({ id: 'scheming', score: q.guile + plotted * t(T, 'news.mark.score.plotStep') + (100 - q.loyalty) });
  }
  if (rules >= ironRules && q.ruthlessness >= hi) {
    candidates.push({ id: 'iron_handed', score: q.ruthlessness + rules * t(T, 'news.mark.score.ruleStep') });
  }
  if (q.loyalty >= hi && q.prudence >= prudenceGate) {
    candidates.push({ id: 'steadfast', score: q.loyalty + q.prudence });
  }
  if (q.ambition >= hi && (rules > 0 || p.rank >= notableRank)) {
    candidates.push({ id: 'ambitious', score: q.ambition + p.rank * t(T, 'news.mark.score.ambitiousRank') });
  }
  if (q.prudence >= hi && q.ambition <= cautiousMaxAmb) {
    candidates.push({ id: 'cautious', score: q.prudence + (t(T, 'news.mark.score.cautiousBase') - q.ambition) });
  }
  if (q.pride >= hi && ((p.arts ?? 0) > 0 || p.rank >= notableRank)) {
    candidates.push({ id: 'proud', score: q.pride + p.rank * t(T, 'news.mark.score.proudRank') });
  } else if (q.pride <= lo && years >= minAge + humbleAgeMargin) {
    candidates.push({ id: 'humble', score: t(T, 'news.mark.score.humbleBase') - q.pride });
  }
  if (p.faction >= 0) {
    const f = w.factions[p.faction];
    if (f && f.ended < 0 && f.leader === p.id && ((f.tenure?.renown ?? 0) >= renownNeed || f.tenure?.revered)) {
      candidates.push({ id: 'renowned', score: t(T, 'news.mark.score.renownedBase') + (f.tenure?.renown ?? 0) * t(T, 'news.mark.score.renownedStep') });
    }
  }
  const scars = p.wounds ?? 0;
  if (scars > 0 || wounded >= scarredWounds) {
    candidates.push({ id: 'scarred', score: t(T, 'news.mark.score.scarredBase') + scars * t(T, 'news.mark.score.scarredPast') + wounded * t(T, 'news.mark.score.scarredWound') });
  }

  candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return candidates.slice(0, maxMarks).map((c) => makeMark(c.id));
}

/**
 * The marks `observer` knows of `target`. Strangers do not magically know someone's
 * marks: `observer` must know `target` (same faction, kin, memory, or heard news).
 */
export function knownMarks(w: World, T: Tuning = DEFAULT_SIM_TUNING, observer: Person, target: Person): Mark[] {
  if (!knowsPerson(w, observer, target)) return [];
  return marksOf(w, T, target);
}
