// What one person counts for in a fight (owner's answer, docs/05 §6.1). The ruleset says what
// their rank and training are worth (`Ruleset.power`); the core adds what is the same under any
// rules: arts honed in seclusion add to it, and a wound cuts it for a while (`duel.woundPower`).

import type { Person, World } from './types.ts';
import { div } from './util.ts';
import { t, type Tuning } from './tuning.ts';
import { rules } from './rules.ts';

// Read once per tuning: this is asked for every fighter in every reckoning.
const wounds = new WeakMap<Tuning, number>();

export function personPower(w: World, T: Tuning, p: Person): number {
  let base = rules().power(w, T, p);
  if (base <= 0) return 0;
  if (p.arts) base = div(base * (100 + p.arts), 100); // arts honed in seclusion
  if ((p.woundedUntil ?? -1) <= w.year) return base;
  let wound = wounds.get(T);
  if (wound === undefined) wounds.set(T, (wound = t(T, 'duel.woundPower')));
  return div(base * wound, 100);
}
