// The chronicle: the append-only log of what happened (docs/02 §8). Text comes
// from templates in data/content/chronicle.json; content, never plot.

import type { ChronicleEvent, World } from './types.ts';
import { fullName } from './people.ts';
import { yearPart } from './clock.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from './tuning.ts';

import chronicle from '../../data/content/chronicle.json' with { type: 'json' };

const TEMPLATES: Record<string, string> = chronicle.templates;

export type ChronicleListener = (w: World, eventIndex: number, event: ChronicleEvent) => void;
const LISTENERS: ChronicleListener[] = [];
const ACTIVE_TUNING = new WeakMap<World, Tuning>();

/** Register a listener invoked immediately when any event is recorded (Fix 2 real-time witnessing). */
export function onChronicleRecord(fn: ChronicleListener): void {
  if (!LISTENERS.includes(fn)) LISTENERS.push(fn);
}

/** Remember the active Tuning for `w` during a tick so listeners use the exact run tuning (never saved). */
export function setActiveTuning(w: World, T: Tuning): void {
  ACTIVE_TUNING.set(w, T);
}

/** Current Tuning for `w`, defaulting to `DEFAULT_SIM_TUNING`. */
export function activeTuningOf(w: World): Tuning {
  return ACTIVE_TUNING.get(w) ?? DEFAULT_SIM_TUNING;
}

export interface Record_ {
  people?: number[];
  factions?: number[];
  county?: number;
  x?: string | number;
  y?: string | number;
  why?: string;
  notability?: number;
}

function personWithFaction(w: World, id: number): string {
  const p = w.people[id];
  const f = p.faction >= 0 ? w.factions[p.faction] : null;
  return f ? `${fullName(p)} of ${f.name}` : `${fullName(p)} (a wanderer)`;
}

/** A template filled in with names, as anyone would say it. */
export function render(w: World, kind: string, r: Record_): string {
  const people = r.people ?? [];
  const factions = r.factions ?? [];
  const template = TEMPLATES[kind] ?? kind;
  return template.replace(/\{(pf|p|f|c|x|y)(\d?)\}/g, (_m, k: string, n: string) => {
    const i = Number(n || 0);
    if (k === 'p') return people[i] >= 0 ? fullName(w.people[people[i]]) : 'someone';
    if (k === 'pf') return people[i] >= 0 ? personWithFaction(w, people[i]) : 'someone';
    if (k === 'f') return factions[i] >= 0 ? w.factions[factions[i]].name : 'no one';
    if (k === 'c') return r.county !== undefined && r.county >= 0 ? w.geo.counties[r.county].name : 'the wilds';
    if (k === 'x') return String(r.x ?? '');
    return String(r.y ?? '');
  }).replace(/s's\b/g, "s'");
}

export function record(w: World, kind: string, r: Record_): ChronicleEvent {
  const people = r.people ?? [];
  const factions = r.factions ?? [];
  const text = render(w, kind, r);
  const e: ChronicleEvent = {
    year: w.year,
    term: yearPart(w.tick),
    kind,
    people,
    factions,
    county: r.county ?? -1,
    text,
    notability: r.notability ?? 1,
  };
  if (r.why) e.why = r.why;
  const idx = w.chronicle.length;
  w.chronicle.push(e);
  w.stats[`event.${kind}`] = (w.stats[`event.${kind}`] ?? 0) + 1;
  for (let i = 0; i < LISTENERS.length; i++) LISTENERS[i](w, idx, e);
  return e;
}

export function chronicleText(w: World, minNotability = 1, from = 0, to = Infinity): string[] {
  return w.chronicle.filter((e) => e.notability >= minNotability && e.year >= from && e.year <= to).map((e) => `Year ${e.year}: ${e.text}${e.why ? ` (${e.why})` : ''}`);
}
