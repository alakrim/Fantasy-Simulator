// The line engine: choose a line from a bank by what is true for the one
// telling it, then fill it in (docs/19).
//
// A bank holds many lines per topic. Each line says when it fits ("when"),
// as facts it needs: the reader's tie to the subject, how sure the news is,
// what kind of thing happened. The engine keeps the lines whose facts all
// hold, prefers the most specific, avoids the lines just used, and picks one
// by a hash of the item, so the same item always reads the same.
//
// The engine decides nothing in the world. Facts come from what the reader
// knows, never from the truth (docs/03 §6): a caller that passes a hidden
// fact would leak it, so callers build facts from beliefs and news only.
//
// No setting: the bank is content (data/content/lines.json by default; a
// project brings its own with useLines).

import { below } from '../sim/util.ts';

import defaultBank from '../../data/content/lines.json' with { type: 'json' };

/** A fact's value. A line's condition is a value, a list of values (any of them), or "!value" (not). */
export type FactValue = string | number | boolean;
export type Facts = Record<string, FactValue>;
export type Condition = FactValue | FactValue[];

export interface Line {
  id: string;
  /** Facts that must hold. Empty: fits anything in its topic. */
  when?: Record<string, Condition>;
  /** Text with {slots} and [one|or|another] choices. */
  text: string;
  /** How often to choose it among equals, 1 by default. */
  weight?: number;
  /** Used only when no other line fits. */
  fallback?: boolean;
}

export interface Topic {
  /** The slots a line may use, and what each holds. */
  slots: Record<string, string>;
  /** The facts a line may test: the values each can take, or "number", "boolean", "text" (any word). */
  facts: Record<string, FactValue[] | 'number' | 'boolean' | 'text'>;
  lines: Line[];
}

export interface Bank {
  status?: string;
  note?: string;
  topics: Record<string, Topic>;
}

let ACTIVE: Bank = defaultBank as unknown as Bank;

/** The bank in use. */
export function lines(): Bank {
  return ACTIVE;
}

/** Use another bank, e.g. a project's own (docs/17). Returns the one it replaces. */
export function useLines(bank: Bank): Bank {
  const old = ACTIVE;
  ACTIVE = bank;
  return old;
}

function holds(cond: Condition, value: FactValue | undefined): boolean {
  if (Array.isArray(cond)) return cond.some((c) => holds(c, value));
  if (typeof cond === 'string' && cond.startsWith('!')) return value === undefined || String(value) !== cond.slice(1);
  return value !== undefined && String(value) === String(cond);
}

/** How many facts a line tests: more is more specific. */
export function specificity(line: Line): number {
  return line.when ? Object.keys(line.when).length : 0;
}

/** The lines of `topic` whose facts all hold. */
export function fitting(topic: Topic, facts: Facts): Line[] {
  return topic.lines.filter((l) => !l.when || Object.entries(l.when).every(([k, c]) => holds(c, facts[k])));
}

export interface PickOptions {
  /** Keys for the hash: the same keys always give the same line. */
  keys: (string | number)[];
  /** Line ids used just before, to avoid when anything else fits. */
  recent?: readonly string[];
  /** Fewer than this many lines at the most specific level: take in the next level too. */
  minPool?: number;
}

/**
 * The line to use, or null when none fits. The most specific level wins; when it holds fewer than
 * `minPool` lines, the next level joins it, so a narrow line does not repeat for ever.
 */
export function pick(topic: Topic, facts: Facts, o: PickOptions): Line | null {
  const all = fitting(topic, facts);
  const proper = all.filter((l) => !l.fallback);
  const fit = proper.length > 0 ? proper : all;
  if (fit.length === 0) return null;
  const levels = [...new Set(fit.map(specificity))].sort((a, b) => b - a);
  const minPool = o.minPool ?? 3;
  let pool: Line[] = [];
  for (const lv of levels) {
    pool = pool.concat(fit.filter((l) => specificity(l) === lv));
    if (pool.length >= minPool) break;
  }
  const fresh = o.recent && o.recent.length ? pool.filter((l) => !o.recent!.includes(l.id)) : pool;
  const from = fresh.length > 0 ? fresh : pool;
  let total = 0;
  for (const l of from) total += Math.max(1, l.weight ?? 1);
  let r = below(total, 'LINES', 'pick', ...o.keys);
  for (const l of from) {
    r -= Math.max(1, l.weight ?? 1);
    if (r < 0) return l;
  }
  return from[from.length - 1];
}

/** Fill {slots}, choose among [a|b|c] by the keys, tidy spaces, and start with a capital unless `capital` is false. */
export function fill(text: string, slots: Record<string, string>, keys: (string | number)[], capital = true): string {
  let n = 0;
  const chosen = text.replace(/\[([^\[\]]*)\]/g, (_m, body: string) => {
    const opts = body.split('|');
    return opts[below(opts.length, 'LINES', 'choice', ...keys, n++)];
  });
  const filled = chosen.replace(/\{([a-zA-Z]+)\}/g, (_m, k: string) => slots[k] ?? '');
  const tidy = filled.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  return tidy.length && capital ? tidy[0].toUpperCase() + tidy.slice(1) : tidy;
}

export interface Told {
  text: string;
  line: string | null;
}

/** Pick and fill in one step. `fallback` is used when no line fits. */
export function tell(topicName: string, facts: Facts, slots: Record<string, string>, o: PickOptions & { fallback?: string; capital?: boolean }): Told {
  const topic = ACTIVE.topics[topicName];
  const line = topic ? pick(topic, facts, o) : null;
  if (!line) return { text: o.fallback ?? '', line: null };
  return { text: fill(line.text, slots, [...o.keys, line.id], o.capital ?? true), line: line.id };
}

// ---------------------------------------------------------------- checking a bank

export interface Problem {
  topic: string;
  line: string;
  problem: string;
}

/**
 * What is wrong with a bank, line by line. Every line written by hand or drafted by a language model
 * must pass, so no line can name what the facts do not hold:
 * - slots and facts the topic does not declare;
 * - a value a fact cannot take;
 * - a digit (numbers come from slots), or a capital letter inside a sentence that is not a slot
 *   (a capitalised word is a name, and names come from the world, not from lines);
 * - unbalanced braces or brackets, an empty choice, a repeated id, or a line over `maxLength`.
 */
export function checkBank(bank: Bank, maxLength = 220): Problem[] {
  const out: Problem[] = [];
  for (const [tn, topic] of Object.entries(bank.topics)) {
    const ids = new Set<string>();
    for (const l of topic.lines) {
      const bad = (problem: string) => out.push({ topic: tn, line: l.id, problem });
      if (ids.has(l.id)) bad('repeated id');
      ids.add(l.id);
      for (const m of l.text.matchAll(/\{([^}]*)\}/g)) if (!(m[1] in topic.slots)) bad(`unknown slot {${m[1]}}`);
      if ((l.text.match(/\{/g) ?? []).length !== (l.text.match(/\}/g) ?? []).length) bad('unbalanced braces');
      if ((l.text.match(/\[/g) ?? []).length !== (l.text.match(/\]/g) ?? []).length) bad('unbalanced brackets');
      if (/\[[^\]]*\|\s*\]|\[\s*\|/.test(l.text)) bad('empty choice');
      if (/\d/.test(l.text)) bad('a digit');
      const bare = l.text.replace(/\{[^}]*\}/g, 'x');
      // Each choice is checked as its own text, since each may open a sentence.
      const variants = bare.replace(/\[([^\]]*)\]/g, (_m, b: string) => b.split('|')[0]);
      for (const v of [variants, ...[...bare.matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1].split('|'))]) {
        const words = v.split(/\s+/);
        for (let i = 1; i < words.length; i++) {
          const prev = words[i - 1];
          if (/^[A-Z]/.test(words[i]) && words[i] !== 'I' && !/[.!?:"]$/.test(prev)) bad(`capitalised word "${words[i]}" (names come from slots)`);
        }
      }
      if (l.text.length > maxLength) bad(`longer than ${maxLength}`);
      for (const [k, c] of Object.entries(l.when ?? {})) {
        const spec = topic.facts[k];
        if (!spec) {
          bad(`unknown fact "${k}"`);
          continue;
        }
        if (spec === 'number' || spec === 'text') continue;
        if (spec === 'boolean') {
          for (const v of Array.isArray(c) ? c : [c]) if (typeof v !== 'boolean') bad(`fact "${k}" is true or false, not "${v}"`);
          continue;
        }
        for (const v of Array.isArray(c) ? c : [c]) {
          const plain = typeof v === 'string' && v.startsWith('!') ? v.slice(1) : v;
          if (!spec.map(String).includes(String(plain))) bad(`fact "${k}" cannot be "${plain}"`);
        }
      }
    }
  }
  return out;
}

/** How many lines each topic holds, and how many distinct sentences its choices can make. */
export function bankSize(bank: Bank): { topic: string; lines: number; sentences: number }[] {
  return Object.entries(bank.topics).map(([topic, t]) => ({
    topic,
    lines: t.lines.length,
    sentences: t.lines.reduce((s, l) => s + [...l.text.matchAll(/\[([^\]]*)\]/g)].reduce((p, m) => p * m[1].split('|').length, 1), 0),
  }));
}
