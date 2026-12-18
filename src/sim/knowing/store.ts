// Unified subjective belief store (docs/13-fixes-brief.md §1 & §5).
//
// Holds what any faction or person believes about any faction, person, county or treasure,
// with source, confidence (0..100), acquisition year, and contradictory evidence.
// Integer math only; stable iteration order; plain JSON for E3 save/load.

import type { World } from '../types.ts';
import { clamp, div } from '../util.ts';
import type {
  Belief,
  BeliefSource,
  Contradiction,
  HolderBeliefMatch,
  HolderKind,
  KnowingState,
  SubjectKind,
} from './types.ts';

const MAX_CONTRADICTIONS = 3;

const SOURCE_RANK: Record<BeliefSource, number> = {
  own: 100,
  battle: 95,
  direct: 90,
  witness: 85,
  record: 80,
  testimony: 70,
  inference: 55,
  rumour: 45,
};

const ESTIMATE_ASPECTS = new Set(['power', 'wealth', 'county_value']);

const holderKey = (kind: HolderKind, id: number): string => `${kind}:${id}`;
const beliefKey = (subjectKind: SubjectKind, subjectId: number, aspect: string): string =>
  `${subjectKind}:${subjectId}:${aspect}`;

/** Initialize or fetch `w.knowing`. */
export function ensureKnowing(w: World): KnowingState {
  if (w.knowing) return w.knowing;
  const st: KnowingState = { byHolder: {} };
  w.knowing = st;
  return st;
}

function valuesContradict(aspect: string, a: number | string, b: number | string): boolean {
  if (a === b) return false;
  if (typeof a === 'number' && typeof b === 'number' && ESTIMATE_ASPECTS.has(aspect)) {
    const hi = Math.max(Math.abs(a), Math.abs(b));
    if (hi === 0) return false;
    return Math.abs(a - b) * 100 > hi * 25;
  }
  return true;
}

function pushContradiction(list: Contradiction[] | undefined, item: Contradiction): Contradiction[] {
  const next = list ? list.slice() : [];
  // Avoid exact duplicate contradiction entries.
  const dup = next.findIndex(
    (c) => c.value === item.value && c.source === item.source && c.sourceId === item.sourceId && c.year === item.year,
  );
  if (dup >= 0) next.splice(dup, 1);
  next.push(item);
  if (next.length > MAX_CONTRADICTIONS) next.splice(0, next.length - MAX_CONTRADICTIONS);
  return next;
}

function effectiveStrength(b: { confidence: number; source: BeliefSource; year: number }, nowYear: number): number {
  const ageYears = Math.max(0, nowYear - b.year);
  return b.confidence + div(SOURCE_RANK[b.source], 2) - Math.min(40, ageYears * 2);
}

export interface BeliefInput {
  subjectKind: SubjectKind;
  subjectId: number;
  aspect: string;
  value: number | string;
  extra?: Record<string, number | string | boolean>;
  source: BeliefSource;
  sourceId?: number;
  confidence: number;
  year?: number;
}

/**
 * Record new evidence for a holder (`faction` or `person`).
 * - First evidence creates the belief.
 * - Corroborating evidence refreshes date and can raise confidence.
 * - Contradicting evidence either supersedes the prior belief (preserving the old claim
 *   in `contradictions`) or is kept under `contradictions` while nudging confidence down.
 */
export function recordBelief(
  w: World,
  holderKind: HolderKind,
  holderId: number,
  input: BeliefInput,
): Belief {
  const st = ensureKnowing(w);
  const hKey = holderKey(holderKind, holderId);
  let bucket = st.byHolder[hKey];
  if (!bucket) {
    bucket = {};
    st.byHolder[hKey] = bucket;
  }
  const bKey = beliefKey(input.subjectKind, input.subjectId, input.aspect);
  const year = input.year ?? w.year;
  const sourceId = input.sourceId ?? -1;
  const conf = clamp(Math.floor(input.confidence), 0, 100);
  const existing = bucket[bKey];

  if (!existing) {
    const fresh: Belief = {
      subjectKind: input.subjectKind,
      subjectId: input.subjectId,
      aspect: input.aspect,
      value: input.value,
      source: input.source,
      sourceId,
      confidence: conf,
      year,
    };
    if (input.extra) fresh.extra = { ...input.extra };
    bucket[bKey] = fresh;
    return fresh;
  }

  const contradicts = valuesContradict(input.aspect, existing.value, input.value);
  const oldStrength = effectiveStrength(existing, w.year);
  const newStrength = effectiveStrength({ confidence: conf, source: input.source, year }, w.year);

  if (!contradicts) {
    // Corroborates current belief: keep fresher date and boost confidence if distinct source.
    const distinct = existing.source !== input.source || existing.sourceId !== sourceId;
    const boosted = distinct ? clamp(Math.max(existing.confidence, conf) + 5, 0, 100) : Math.max(existing.confidence, conf);
    existing.value = newStrength >= oldStrength ? input.value : existing.value;
    if (newStrength >= oldStrength) {
      existing.source = input.source;
      existing.sourceId = sourceId;
      if (input.extra) existing.extra = { ...input.extra };
    }
    existing.confidence = boosted;
    existing.year = Math.max(existing.year, year);
    return existing;
  }

  // Contradicting evidence!
  if (newStrength >= oldStrength || year > existing.year + 2) {
    const oldClaim: Contradiction = {
      value: existing.value,
      source: existing.source,
      sourceId: existing.sourceId,
      confidence: existing.confidence,
      year: existing.year,
    };
    const recentConflict = Math.abs(year - existing.year) <= 3 && existing.confidence >= 40;
    const penalty = recentConflict && input.source !== 'own' && input.source !== 'battle' ? 10 : 0;
    const next: Belief = {
      subjectKind: input.subjectKind,
      subjectId: input.subjectId,
      aspect: input.aspect,
      value: input.value,
      source: input.source,
      sourceId,
      confidence: clamp(conf - penalty, 1, 100),
      year,
      contradictions: pushContradiction(existing.contradictions, oldClaim),
    };
    if (input.extra) next.extra = { ...input.extra };
    bucket[bKey] = next;
    return next;
  }

  // Existing belief is stronger/fresher; preserve the incoming contradiction and temper confidence.
  existing.contradictions = pushContradiction(existing.contradictions, {
    value: input.value,
    source: input.source,
    sourceId,
    confidence: conf,
    year,
  });
  if (conf >= 30 && existing.source !== 'own') {
    existing.confidence = clamp(existing.confidence - 5, 1, 100);
  }
  return existing;
}

/** Read one specific belief held by `holderKind:holderId`, or undefined if unknown. */
export function getBelief(
  w: World,
  holderKind: HolderKind,
  holderId: number,
  subjectKind: SubjectKind,
  subjectId: number,
  aspect: string,
): Belief | undefined {
  const bucket = w.knowing?.byHolder[holderKey(holderKind, holderId)];
  if (!bucket) return undefined;
  return bucket[beliefKey(subjectKind, subjectId, aspect)];
}

/** List beliefs held by `holderKind:holderId`, optionally filtered by subject or aspect, in stable key order. */
export function beliefsOf(
  w: World,
  holderKind: HolderKind,
  holderId: number,
  filter?: { subjectKind?: SubjectKind; subjectId?: number; aspect?: string },
): Belief[] {
  const bucket = w.knowing?.byHolder[holderKey(holderKind, holderId)];
  if (!bucket) return [];
  const keys = Object.keys(bucket).sort();
  const out: Belief[] = [];
  for (let i = 0; i < keys.length; i++) {
    const b = bucket[keys[i]];
    if (filter?.subjectKind && b.subjectKind !== filter.subjectKind) continue;
    if (filter?.subjectId !== undefined && b.subjectId !== filter.subjectId) continue;
    if (filter?.aspect && b.aspect !== filter.aspect) continue;
    out.push(b);
  }
  return out;
}

/** Forget one specific belief. */
export function forgetBelief(
  w: World,
  holderKind: HolderKind,
  holderId: number,
  subjectKind: SubjectKind,
  subjectId: number,
  aspect: string,
): void {
  const bucket = w.knowing?.byHolder[holderKey(holderKind, holderId)];
  if (!bucket) return;
  delete bucket[beliefKey(subjectKind, subjectId, aspect)];
}

/** Drop all beliefs held by a gone faction or dead person. */
export function forgetHolder(w: World, holderKind: HolderKind, holderId: number): void {
  if (!w.knowing) return;
  delete w.knowing.byHolder[holderKey(holderKind, holderId)];
}

/** Drop all beliefs held by anyone about a gone subject (e.g. an ended faction or used treasure). */
export function forgetSubject(w: World, subjectKind: SubjectKind, subjectId: number): void {
  const st = w.knowing;
  if (!st) return;
  const prefix = `${subjectKind}:${subjectId}:`;
  for (const hKey in st.byHolder) {
    const bucket = st.byHolder[hKey];
    for (const bKey in bucket) {
      if (bKey.startsWith(prefix)) delete bucket[bKey];
    }
  }
}

/**
 * Ask "who knows this?" (docs/13-fixes-brief.md §5 — for secrets in Relationships 14).
 * Returns every faction and/or person holding a belief about `(subjectKind, subjectId, aspect)`
 * meeting `minConfidence`, sorted stably by `(holderKind, holderId)`.
 */
export function whoKnows(
  w: World,
  subjectKind: SubjectKind,
  subjectId: number,
  aspect: string,
  opts: { holderKind?: HolderKind; minConfidence?: number } = {},
): HolderBeliefMatch[] {
  const st = w.knowing;
  if (!st) return [];
  const bKey = beliefKey(subjectKind, subjectId, aspect);
  const minConf = opts.minConfidence ?? 1;
  const out: HolderBeliefMatch[] = [];

  for (const hKey in st.byHolder) {
    const b = st.byHolder[hKey][bKey];
    if (!b || b.confidence < minConf) continue;
    const sep = hKey.indexOf(':');
    const holderKind = hKey.slice(0, sep) as HolderKind;
    if (opts.holderKind && holderKind !== opts.holderKind) continue;
    const holderId = Number(hKey.slice(sep + 1));
    out.push({ holderKind, holderId, belief: b });
  }

  out.sort((a, b) => (a.holderKind < b.holderKind ? -1 : a.holderKind > b.holderKind ? 1 : a.holderId - b.holderId));
  return out;
}

function fnvInt(h: number, n: number): number {
  const v = n | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 24) & 0xff;
  return Math.imul(h, 0x01000193);
}

function fnvStr(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h;
}

/** Compact deterministic FNV-1a digest of `w.knowing` for `stateDigest`. */
export function knowingDigest(w: World): string {
  const st = w.knowing;
  if (!st) return '';
  let h = 0x811c9dc5;
  const hKeys = Object.keys(st.byHolder).sort();
  h = fnvInt(h, hKeys.length);
  for (let i = 0; i < hKeys.length; i++) {
    const hk = hKeys[i];
    const bucket = st.byHolder[hk];
    const bKeys = Object.keys(bucket).sort();
    if (bKeys.length === 0) continue;
    h = fnvStr(h, hk);
    h = fnvInt(h, bKeys.length);
    for (let j = 0; j < bKeys.length; j++) {
      const b = bucket[bKeys[j]];
      h = fnvStr(h, bKeys[j]);
      h = typeof b.value === 'number' ? fnvInt(h, b.value) : fnvStr(h, b.value);
      h = fnvInt(h, b.confidence);
      h = fnvInt(h, b.year);
      h = fnvInt(h, b.contradictions?.length ?? 0);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
