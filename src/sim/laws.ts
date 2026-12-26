// The world's hidden laws, and how people come to believe things about them (docs/03).
//
// A ruleset brings a library of law templates. Each world draws its own from the seed: every
// core law, and a few of the optional ones. A law has a true answer, chosen by the seed, among a
// list of answers people could believe. Nobody is handed the truth. People keep LEDGERS: integer
// weights over the answers. Evidence adds weight:
//   taught    - what they grew up on: folk wisdom (which may be wrong), or their house's records
//   observed  - what they noticed themselves, one year at a time; senses sharpen with rank
//               (less noise; never a gate, never certainty)
//   records   - evidence absorbed from an archive they were allowed to read
// Beliefs, and how sure someone feels, are read off the ledger. Certainty grows with the weight
// of evidence, so members of old, large houses are sure more often. Zeal discounts evidence
// against what someone already believes, so zealous houses can stay wrong for a long time.
//
// The framework knows no law. A project writes templates (see src/rules/example-laws.ts for a small
// one) and its ruleset reads beliefs (`believedAnswer`, knowledge.ts) to act on them, and the
// truth (`lawIn(w.laws, id).truth`) to decide what really happens.

import type { Ledger } from './types.ts';
import { cursor, type Cursor } from './util.ts';
import { t, perRank, type Tuning } from './tuning.ts';

export interface LawTemplate {
  id: string;
  /** Every world has it (true), or only some worlds draw it (false). */
  core: boolean;
  /** The question, as people would put it ("When training goes best"): what the voice layer says before an answer. Default: the id. */
  question?: string;
  /** The answers one could believe, in order. A ledger is kept over them. */
  answers: readonly string[];
  /** For answers on a circle (seasons, hours): how far evidence for one answer counts for its neighbours. 0 for none. */
  window?: number;
  /** The least rank that notices this law at work in a year of their own life (0: everyone). */
  observedFrom?: number;
  /** This world's truth, drawn from the seed: the true answer, and any numbers the rules read. */
  roll(c: Cursor, T: Tuning): { truth: number; params?: Record<string, number> };
  /** What people are taught before they know better: an answer, which may be wrong. Default: one drawn at random. */
  folk?(c: Cursor, truth: number, T: Tuning): number;
  /** One line for the developer: what this world's law says. */
  describe?(law: Law): string;
}

/** One law as a world holds it. */
export interface Law {
  id: string;
  core: boolean;
  truth: number;
  folk: number;
  params: Record<string, number>;
}

/** A world's laws: those its seed drew, in library order. */
export interface LawWorld {
  seed: number;
  laws: Law[];
}

/** Draw a world's laws from a library: every core law, and between `laws.optional.min` and `.max` optional ones. */
export function generateLaws(seed: number, library: readonly LawTemplate[], T: Tuning): LawWorld {
  const c = cursor(seed, 'LAWS');
  const core = library.filter((l) => l.core);
  const optional = library.filter((l) => !l.core);
  const want = Math.min(optional.length, c.range(t(T, 'laws.optional.min'), Math.max(t(T, 'laws.optional.min'), t(T, 'laws.optional.max'))));
  const pool = optional.slice();
  const chosen: LawTemplate[] = [];
  for (let i = 0; i < want; i++) chosen.push(pool.splice(c.below(pool.length), 1)[0]);
  const active = library.filter((l) => core.includes(l) || chosen.includes(l));
  return {
    seed,
    laws: active.map((tpl) => {
      const lc = cursor(seed, 'LAW', tpl.id);
      const rolled = tpl.roll(lc, T);
      const fc = cursor(seed, 'LAW/folk', tpl.id);
      const folk = tpl.folk ? tpl.folk(fc, rolled.truth, T) : fc.below(tpl.answers.length);
      return { id: tpl.id, core: tpl.core, truth: rolled.truth, folk, params: rolled.params ?? {} };
    }),
  };
}

/** The world's law of that id, if its seed drew it. */
export const lawIn = (laws: LawWorld, id: string): Law | undefined => laws.laws.find((l) => l.id === id);

/** One line per law, for the developer (the full truth: never for a player's screen). */
export function describeLaws(laws: LawWorld, library: readonly LawTemplate[]): string[] {
  return laws.laws.map((law) => {
    const tpl = library.find((l) => l.id === law.id);
    if (tpl?.describe) return tpl.describe(law);
    const a = tpl?.answers ?? [];
    return `${law.id}: ${a[law.truth] ?? law.truth} (folk say ${a[law.folk] ?? law.folk})`;
  });
}

// ------------------------------------------------------------------ ledgers

/** An empty ledger over `n` answers; `window` > 0 for answers on a circle. */
export function newLedger(n: number, window = 0): Ledger {
  return { w: new Array(n).fill(0), window, from: { taught: 0, observed: 0, records: 0 } };
}

const near = (ledger: Ledger, i: number, j: number, span: number) => {
  const n = ledger.w.length;
  return Math.min((i - j + n) % n, (j - i + n) % n) <= span;
};

/**
 * The best-supported answer; support = how strongly it beats its best rival
 * (50 = a tie, 100 = no rival at all); weight = all evidence held.
 */
export function read(ledger: Ledger): { answer: number; best: number; rival: number; support: number; weight: number } {
  const { w, window } = ledger;
  const n = w.length;
  const sums = w.map((_, i) => {
    let s = 0;
    for (let d = -window; d <= window; d++) s += w[window ? (i + d + n) % n : i];
    return s;
  });
  // Ties go to the answer with the most direct evidence, then the earliest.
  let answer = 0;
  for (let i = 1; i < n; i++) if (sums[i] > sums[answer] || (sums[i] === sums[answer] && w[i] > w[answer])) answer = i;
  let rival = 0;
  for (let i = 0; i < n; i++) if (!near(ledger, i, answer, 2 * window) && sums[i] > rival) rival = sums[i];
  let total = 0;
  for (const x of w) total += x;
  const best = sums[answer];
  return { answer, best, rival, support: best ? Math.floor((best * 100) / (best + rival)) : 0, weight: total };
}

const agrees = (ledger: Ledger, i: number, answer: number) => near(ledger, i, answer, ledger.window);

/** The answer `read` gives, without the rest of it: the windowed sums kept as a running sum, nothing allocated. */
export function answerOf(ledger: Ledger): number {
  const { w, window } = ledger;
  const n = w.length;
  let s = 0;
  for (let d = -window; d <= window; d++) s += w[((d % n) + n) % n];
  let answer = 0;
  let best = s;
  // Moving one step: the answer `window` ahead comes in, the one `window + 1` behind goes out.
  let enter = window % n;
  let leave = (((-window - 1) % n) + n) % n;
  for (let i = 1; i < n; i++) {
    if (++enter === n) enter = 0;
    if (++leave === n) leave = 0;
    s += w[enter] - w[leave];
    // Ties go to the answer with the most direct evidence, then the earliest (as in read).
    if (s > best || (s === best && w[i] > w[answer])) {
      answer = i;
      best = s;
    }
  }
  return answer;
}

/**
 * Plain evidence: teaching, or one observation. Zeal discounts what contradicts the current
 * belief, by zeal² / 100 percent: the prudent barely discount, zealots discard most of it.
 */
export function add(ledger: Ledger, answers: number | number[], weight: number, source: keyof Ledger['from'], zeal = 0): void {
  const list = Array.isArray(answers) ? answers : [answers];
  let total = 0;
  for (const x of ledger.w) total += x;
  const cur = total > 0 ? answerOf(ledger) : -1; // with no evidence at all, nothing contradicts it
  let against = cur >= 0;
  for (let k = 0; against && k < list.length; k++) if (agrees(ledger, list[k], cur)) against = false;
  const w = against ? Math.floor((weight * (10000 - zeal * zeal)) / 10000) : weight;
  for (const i of list) ledger.w[i] += w;
  ledger.from[source] += w * list.length;
}

/** Absorb someone else's evidence (an archive, a master's experience): `share` percent of it. */
export function absorb(ledger: Ledger, source: Ledger, share: number, kind: keyof Ledger['from'] = 'records'): void {
  for (let i = 0; i < ledger.w.length; i++) {
    const w = Math.floor((source.w[i] * share) / 100);
    ledger.w[i] += w;
    ledger.from[kind] += w;
  }
}

/** A new ledger holding what someone grows up believing: one answer, at the weight of upbringing. */
export function raisedOn(n: number, window: number, answer: number, T: Tuning): Ledger {
  const l = newLedger(n, window);
  add(l, answer, t(T, 'laws.weight.folk'), 'taught');
  return l;
}

/**
 * How sure the holder feels, and where most of their evidence came from. Sureness is how many
 * "observations' worth" the best answer leads its rival by, against the noise expected from that
 * much evidence: z = (best - rival) / sqrt(unit * (best + rival)). Compared in squares.
 */
export function feeling(ledger: Ledger, T: Tuning) {
  const r = read(ledger);
  const lead = r.best - r.rival;
  const noise = t(T, 'laws.weight.observation') * (r.best + r.rival);
  const atLeast = (z: number) => lead > 0 && lead * lead >= z * z * noise;
  const sure = atLeast(t(T, 'laws.feel.convincedZ')) ? 'convinced' : atLeast(t(T, 'laws.feel.fairlyZ')) ? 'fairly sure' : atLeast(t(T, 'laws.feel.hunchZ')) ? 'a hunch' : 'unsure';
  const [mostly] = Object.entries(ledger.from).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return { ...r, sure, mostly };
}

// --------------------------------------------------------------- evidence

/** What everyone grows up believing of a law: its folk answer. */
export const folkLedger = (law: Law, tpl: LawTemplate, T: Tuning): Ledger => raisedOn(tpl.answers.length, tpl.window ?? 0, law.folk, T);

const SENSES = perRank('laws.senses');

/**
 * One year's observation of a law at work, as someone of `rank` perceived it: with a chance
 * that grows with rank (`laws.senses.<rank>` percent) they see the truth; otherwise they see an
 * answer at random (on a circle: near the truth, within `window * 2`).
 */
export function observe(ledger: Ledger, seed: number, law: Law, tpl: LawTemplate, rank: number, zeal: number, T: Tuning, ...key: (string | number)[]): void {
  const c = cursor(seed, 'LAW/observe', law.id, ...key);
  const n = tpl.answers.length;
  const win = tpl.window ?? 0;
  const seen = c.chance(SENSES(T)(rank)) ? law.truth : win ? (law.truth + c.range(-2 * win, 2 * win) + n * 4) % n : c.below(n);
  add(ledger, seen, t(T, 'laws.weight.observation'), 'observed', zeal);
}

/**
 * A house's records of one law, kept over `years`: each year, every observer reports what they
 * noticed. Bigger, older houses with higher-ranked members hold more, and better, evidence.
 */
export function buildArchive(seed: number, law: Law, tpl: LawTemplate, years: number, observers: { rank: number; count: number }[], zeal: number, T: Tuning, ...key: (string | number)[]): Ledger {
  const ledger = folkLedger(law, tpl, T);
  for (let y = 0; y < years; y++) {
    let k = 0;
    for (const { rank, count } of observers) for (let i = 0; i < count; i++) observe(ledger, seed, law, tpl, rank, zeal, T, 'archive', ...key, y, k++);
  }
  return ledger;
}
