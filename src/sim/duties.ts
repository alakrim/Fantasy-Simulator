// Duties: the time a post takes (docs/05 §6.2). A leader rules the seat and settles quarrels;
// a steward holds a county; those who worked for a living last year spent part of it working.
// Time spent on duties is time a person cannot spend on their own growth (the ruleset reads it).

import type { Person, World } from './types.ts';
import { div } from './util.ts';
import { t, type Tuning } from './tuning.ts';
import { alive } from './people.ts';

/**
 * Time spent ruling, in percent (docs/05 §6.2). A leader rules the seat, more for every county
 * held, and settles the quarrels of the seat and of counties no steward holds. A steward holds
 * one county and settles its quarrels. Time spent ruling is time not spent training (the ruleset reads it).
 */
export function rulingShares(w: World, T: Tuning): Map<number, number> {
  const out = new Map<number, number>();
  const quarrels = (unrest: number) => div(unrest * t(T, 'rule.unrest'), 100);
  for (const f of w.factions) {
    if (f.ended >= 0 || f.leader < 0) continue;
    let share = t(T, 'rule.leader');
    let held = 0;
    for (const c of w.counties) {
      if (c.owner !== f.id) continue;
      held++;
      const steward = c.steward >= 0 && c.id !== f.seat && alive(w.people[c.steward]) && w.people[c.steward].faction === f.id;
      if (steward) out.set(c.steward, Math.min(t(T, 'rule.max'), t(T, 'rule.steward') + quarrels(c.unrest)));
      else share += quarrels(c.unrest);
    }
    share += Math.max(0, held - 1) * t(T, 'rule.perCounty');
    out.set(f.leader, Math.min(t(T, 'rule.max'), share));
  }
  // Those who worked for wealth last year had that much less time for anything else.
  for (const p of w.living) if (p.working && !out.has(p.id)) out.set(p.id, t(T, 'work.time'));
  return out;
}

/**
 * Time one person spends ruling, in percent: the same as `rulingShares` gives them, worked
 * out for them alone (the ruleset asks for a few people at a time, docs/02 §4).
 */
export function rulingShare(w: World, T: Tuning, p: Person): number {
  const quarrels = (unrest: number) => div(unrest * t(T, 'rule.unrest'), 100);
  const f = p.faction >= 0 ? w.factions[p.faction] : null;
  if (f && f.ended < 0 && f.leader >= 0) {
    if (f.leader === p.id) {
      let share = t(T, 'rule.leader');
      let held = 0;
      for (const c of w.counties) {
        if (c.owner !== f.id) continue;
        held++;
        const steward = c.steward >= 0 && c.id !== f.seat && alive(w.people[c.steward]) && w.people[c.steward].faction === f.id;
        if (!steward) share += quarrels(c.unrest);
      }
      return Math.min(t(T, 'rule.max'), share + Math.max(0, held - 1) * t(T, 'rule.perCounty'));
    }
    let stewardOf = -1;
    if (alive(p)) for (const c of w.counties) if (c.owner === f.id && c.steward === p.id && c.id !== f.seat) stewardOf = c.id;
    if (stewardOf >= 0) return Math.min(t(T, 'rule.max'), t(T, 'rule.steward') + quarrels(w.counties[stewardOf].unrest));
  }
  return p.working ? t(T, 'work.time') : 0;
}
