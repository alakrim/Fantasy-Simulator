// Beliefs in the living world: the evidence ledgers of laws.ts (docs/03 §6), grown from each
// person's upbringing, access and years of watching, and the records a faction keeps once it has
// someone to keep them. Nothing here knows any particular law: it works over the laws the world's
// seed drew from the active ruleset's library (`rules().laws`).

import type { Faction, Ledger, Person, World } from './types.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from './tuning.ts';
import { rules, isTrained } from './rules.ts';
import { absorb, add, answerOf, folkLedger, observe, raisedOn, type Law, type LawTemplate } from './laws.ts';

/** The template of a law the world holds, from the active ruleset's library. */
export function templateOf(id: string): LawTemplate | undefined {
  return rules().laws.find((l) => l.id === id);
}

/** Each of the world's laws with its template, in the world's order (laws whose template is gone are skipped). */
function lawsOf(w: World): [Law, LawTemplate][] {
  const out: [Law, LawTemplate][] = [];
  for (const law of w.laws.laws) {
    const tpl = templateOf(law.id);
    if (tpl) out.push([law, tpl]);
  }
  return out;
}

/** Inner access: a family's own, an order's senior members and its leader. Companies keep no records. */
function access(w: World, p: Person): 'inner' | 'outer' | undefined {
  if (p.faction < 0) return undefined;
  const f = w.factions[p.faction];
  if (f.kind === 'family') return 'inner';
  if (f.kind === 'order') return p.rank >= t(DEFAULT_SIM_TUNING, 'archive.innerRank') || p.level >= t(DEFAULT_SIM_TUNING, 'archive.innerLevel') || f.leader === p.id ? 'inner' : 'outer';
  return undefined;
}

/** The records a person's house keeps of a law, if they belong to a house that keeps any. */
function recordsOf(w: World, p: Person, lawId: string): Ledger | undefined {
  if (p.faction < 0) return undefined;
  const f = w.factions[p.faction];
  if (f.kind === 'company') return undefined;
  return f.archive[lawId];
}

/**
 * Grow a person's beliefs from their situation and a past (used at creation and when someone
 * joins a faction). `history` is [rank, years] spent at each rank, oldest first: each of those
 * years they watched every law they could notice at that rank.
 */
export function raiseBeliefs(w: World, T: Tuning, p: Person, history: [number, number][]): void {
  const how = access(w, p);
  const beliefs: Record<string, Ledger> = {};
  for (const [law, tpl] of lawsOf(w)) {
    const records = recordsOf(w, p, law.id);
    // Grown up on the house's answer if it has records, on folk wisdom otherwise.
    const mine = records ? raisedOn(tpl.answers.length, tpl.window ?? 0, answerOf(records), T) : folkLedger(law, tpl, T);
    if (records && how) {
      add(mine, answerOf(records), t(T, 'laws.weight.lecture'), 'taught');
      if (how === 'inner') absorb(mine, records, t(T, 'laws.absorb.share'));
    }
    let year = 0;
    for (const [rank, years] of history) {
      if (rank < (tpl.observedFrom ?? 0)) {
        year += years;
        continue;
      }
      for (let i = 0; i < years; i++) observe(mine, w.seed, law, tpl, rank, p.personality.zeal, T, 'past', p.id, year++);
    }
    beliefs[law.id] = mine;
  }
  p.beliefs = beliefs;
}

/** A child raised in a faction grows up on its records (no years of their own yet). */
export function upbringing(w: World, T: Tuning, p: Person): void {
  raiseBeliefs(w, T, p, []);
}

/** The answer a person believes for a law (an index into the template's answers), or -1 if they hold no belief. */
export function believedAnswer(p: Person, lawId: string): number {
  const l = p.beliefs[lawId];
  return l ? answerOf(l) : -1;
}

/** The answer a faction's records hold for a law, or -1 if it keeps none. */
export function recordedAnswer(f: Faction, lawId: string): number {
  const l = f.archive[lawId];
  return l ? answerOf(l) : -1;
}

/**
 * One year of watching: each law a person is ranked enough to notice adds one observation to
 * their ledger, and to their house's records if it has an archivist.
 */
export function observeYear(w: World, T: Tuning, p: Person): void {
  if (!w.laws.laws.length) return;
  const f = p.faction >= 0 && w.factions[p.faction].kind !== 'company' ? w.factions[p.faction] : null;
  const recorderZeal = f && f.archivist >= 0 ? (w.people[f.leader]?.personality.zeal ?? 50) : -1;
  for (const [law, tpl] of lawsOf(w)) {
    if (p.rank < (tpl.observedFrom ?? 0)) continue;
    p.beliefs[law.id] ??= folkLedger(law, tpl, T);
    observe(p.beliefs[law.id], w.seed, law, tpl, p.rank, p.personality.zeal, T, p.id, w.year);
    if (f && recorderZeal >= 0) {
      f.archive[law.id] ??= folkLedger(law, tpl, T);
      observe(f.archive[law.id], w.seed, law, tpl, p.rank, recorderZeal, T, 'records', p.id, w.year);
    }
  }
}

/** Appoint an archivist once a faction is big enough: the most prudent trained member who is not the leader. */
export function appointArchivist(w: World, T: Tuning, f: Faction, living: Person[]): void {
  if (f.kind === 'company') return;
  if (f.archivist >= 0 && w.people[f.archivist].died < 0 && w.people[f.archivist].faction === f.id) return;
  f.archivist = -1;
  if (living.length < t(T, 'archive.minMembers')) return;
  let best: Person | null = null;
  for (const p of living) if (p.id !== f.leader && isTrained(p) && (!best || p.personality.prudence > best.personality.prudence)) best = p;
  if (best) f.archivist = best.id;
}
