// Rare treasures: what the heights need and land does not give (docs/05 §6.3).
//
// Treasures appear now and then in some county, and are heard of by those who know that land.
// Who needs one, and when, is the ruleset's to say (`Ruleset.needsTreasure`; the default skill
// ruleset needs one for each level and each trial from `skill.treasure.minRank` up). Those who
// need one go for it in person, on a journey (journeys.ts); when two go for the same one, they
// may fight for it, and the land around pays. A faction keeps the treasures of its dead, and its
// leader gives them to whom they favour.

import type { Person, Treasure, World } from './types.ts';
import { rand } from './util.ts';
import { t, type Tuning } from './tuning.ts';
import { alive } from './people.ts';
import { record } from './chronicle.ts';
import { actingHead, opinion } from './factions.ts';
import { absent } from './seclusion.ts';
import { ensureKnowingSync, forgetSubject, getBelief, recordBelief } from './knowing/index.ts';
import { rules } from './rules.ts';

/** Lying somewhere, unclaimed: no one holds it, no faction keeps it, and it is not used up. */
export const lying = (tr: Treasure) => !tr.used && tr.holder < 0 && tr.keeper < 0;

/**
 * Fix 1: Does `p` know that `tr` lies unclaimed? Only if `p` personally witnessed/spotted it,
 * or `p`'s faction has a belief about it from witnesses, scouts or news in `w.knowing`.
 */
export function knowsOfTreasure(w: World, p: Person, tr: Treasure): boolean {
  ensureKnowingSync();
  if (getBelief(w, 'person', p.id, 'treasure', tr.id, 'known')) return true;
  if (p.faction >= 0 && getBelief(w, 'faction', p.faction, 'treasure', tr.id, 'known')) return true;
  return false;
}

/** An unused treasure the person holds, if any. */
export function heldTreasure(w: World, p: Person): Treasure | undefined {
  return (w.treasures ?? []).find((tr) => !tr.used && tr.holder === p.id);
}

/** Use up a treasure one holds. False if there is none to use. */
export function useTreasure(w: World, p: Person): boolean {
  const tr = heldTreasure(w, p);
  if (!tr) return false;
  tr.used = true;
  tr.holder = -1;
  forgetSubject(w, 'treasure', tr.id);
  w.stats['treasure.used'] = (w.stats['treasure.used'] ?? 0) + 1;
  return true;
}

/** At a wall that only a treasure can open, by the ruleset's reckoning. */
export function needsTreasure(w: World, T: Tuning, p: Person): boolean {
  return rules().needsTreasure(w, T, p);
}

function appear(w: World, county: number): void {
  ensureKnowingSync();
  const list = (w.treasures ??= []);
  list.push({ id: list.length, county, appeared: w.year, holder: -1, keeper: -1, used: false });
  record(w, 'treasure.omen', { county, notability: 1 });
}

/**
 * Fix 1: People physically living in a county where an unclaimed treasure lies have a yearly
 * chance (`treasure.spotChance`) to spot signs of it and report it to their faction.
 */
function discoverTreasures(w: World, T: Tuning): void {
  const list = (w.treasures ?? []).filter(lying);
  if (!list.length) return;
  const spotChance = t(T, 'treasure.spotChance');
  if (spotChance <= 0) return;
  const grown = t(T, 'life.adultAge');

  // Group lying treasures by county so we scan `w.living` only once.
  const byCounty = new Map<number, Treasure[]>();
  for (let i = 0; i < list.length; i++) {
    const tr = list[i];
    let bucket = byCounty.get(tr.county);
    if (!bucket) byCounty.set(tr.county, (bucket = []));
    bucket.push(tr);
  }

  for (let i = 0; i < w.living.length; i++) {
    const p = w.living[i];
    if (!alive(p) || absent(w, p) || w.year - p.born < grown) continue;
    const here = byCounty.get(p.county);
    if (!here) continue;
    for (let ti = 0; ti < here.length; ti++) {
      const tr = here[ti];
      if (getBelief(w, 'person', p.id, 'treasure', tr.id, 'known')) continue;
      if (rand(w.seed, 'TREASURE/spot', w.year, tr.id, p.id) % 100 >= spotChance) continue;
      recordBelief(w, 'person', p.id, {
        subjectKind: 'treasure',
        subjectId: tr.id,
        aspect: 'known',
        value: 1,
        extra: { county: tr.county },
        source: 'direct',
        sourceId: p.id,
        confidence: 90,
        year: w.year,
      });
      if (p.faction >= 0 && w.factions[p.faction].ended < 0) {
        recordBelief(w, 'faction', p.faction, {
          subjectKind: 'treasure',
          subjectId: tr.id,
          aspect: 'known',
          value: 1,
          extra: { county: tr.county },
          source: 'testimony',
          sourceId: p.id,
          confidence: 85,
          year: w.year,
        });
      }
    }
  }
}

/** At the world's start, a few treasures already lie somewhere, unclaimed. */
export function seedTreasures(w: World, T: Tuning): void {
  w.treasures ??= [];
  for (let i = 0; i < t(T, 'treasure.start'); i++) {
    const county = rand(w.seed, 'TREASURE/start', i) % w.counties.length;
    w.treasures.push({ id: w.treasures.length, county, appeared: w.year, holder: -1, keeper: -1, used: false });
  }
}

// ------------------------------------------------------------------ the year

/** Once a year: treasures pass on from the dead, wither, appear, are spotted, and are given out. They are sought on journeys (journeys.ts). */
export function treasureYear(w: World, T: Tuning): void {
  const list = (w.treasures ??= []);
  // From the dead: to whoever killed them, else to their faction's store, else where they fell.
  for (const tr of list) {
    if (tr.used) continue;
    if (tr.keeper >= 0 && w.factions[tr.keeper].ended >= 0) tr.keeper = -1;
    if (tr.holder < 0 || alive(w.people[tr.holder])) continue;
    const dead = w.people[tr.holder];
    const killer = dead.killedBy ?? -1;
    tr.county = dead.county;
    tr.appeared = w.year; // lost again: it lies from now
    if (killer >= 0 && alive(w.people[killer])) tr.holder = killer;
    else {
      tr.holder = -1;
      if (dead.faction >= 0 && w.factions[dead.faction].ended < 0) tr.keeper = dead.faction;
    }
  }
  // An unclaimed treasure does not wait forever: in time it withers, or someone from beyond takes it.
  for (const tr of list) {
    if (lying(tr) && w.year - tr.appeared >= t(T, 'treasure.fadeYears')) {
      tr.used = true;
      forgetSubject(w, 'treasure', tr.id);
    }
  }
  // New treasures: anywhere, owned land or not.
  for (const c of w.counties) {
    if (rand(w.seed, 'TREASURE', w.year, c.id) % 1000 >= t(T, 'treasure.perMille')) continue;
    appear(w, c.id);
  }
  // Local people physically present in a county may spot signs of unclaimed treasures lying there.
  discoverTreasures(w, T);
  // A faction's store: the leader, or whoever acts for one long away, gives each treasure to the
  // member they favour who needs it and is at hand (not away on a journey).
  for (const tr of list) {
    if (tr.used || tr.keeper < 0) continue;
    const f = w.factions[tr.keeper];
    const leader = actingHead(w, T, f) ?? (f.leader >= 0 ? w.people[f.leader] : null);
    const want = w.living.filter((q) => q.faction === f.id && !q.journey && needsTreasure(w, T, q));
    if (!want.length || !leader) continue;
    const to = want.find((q) => q.id === leader.id) ?? want.sort((a, b) => opinion(w, leader, b, T) - opinion(w, leader, a, T) || a.id - b.id)[0];
    tr.holder = to.id;
    tr.keeper = -1;
    if (to.id !== leader.id) record(w, 'treasure.given', { people: [to.id, leader.id], factions: [f.id], notability: 1 });
  }
}

export const treasureCounts = (w: World) => {
  const list = w.treasures ?? [];
  return { lying: list.filter(lying).length, held: list.filter((tr) => !tr.used && tr.holder >= 0).length, stored: list.filter((tr) => !tr.used && tr.keeper >= 0).length, used: w.stats['treasure.used'] ?? 0, gone: list.filter((tr) => tr.used).length - (w.stats['treasure.used'] ?? 0) };
};
