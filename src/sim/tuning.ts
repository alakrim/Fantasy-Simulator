// Every number the simulation uses comes from data/tuning/*.json (docs/02 §12).
// T is one flat map: sim.json ids as they are; the default ruleset's skill.json ids under
// "skill."; the hidden-laws framework's laws.json under "laws."; news.json under "news." (the
// news agent's file, docs/08); voice.json under "voice." (the voice layer's file, docs/09).
// A project that adds a ruleset adds its own file here, under its own prefix.

// @ts-ignore: plain JavaScript module
import { withOverrides } from '../../tools/tuning-overrides.mjs';
// JSON imports, not the file system, so the simulation also runs in a browser (docs/11 E2).
import sim from '../../data/tuning/sim.json' with { type: 'json' };
import skill from '../../data/tuning/skill.json' with { type: 'json' };
import laws from '../../data/tuning/laws.json' with { type: 'json' };
import news from '../../data/tuning/news.json' with { type: 'json' };
import voice from '../../data/tuning/voice.json' with { type: 'json' };

import { rules, type Ruleset } from './rules.ts';

const FILES: Record<string, unknown> = { sim, skill, laws, news, voice };

// The saved values, with any overrides for this run (the dashboard: tools/tuning-overrides.mjs).
const load = (name: string) => withOverrides(name, FILES[name]);
const flat = (file: any, prefix = '') => Object.fromEntries(Object.entries(file.params).map(([id, p]: [string, any]) => [prefix + id, p.value as number]));

export type Tuning = Record<string, number>;
export const DEFAULT_SIM_TUNING: Tuning = {
  ...flat(load('sim')),
  ...flat(load('skill'), 'skill.'),
  ...flat(load('laws'), 'laws.'),
  ...flat(load('news'), 'news.'),
  ...flat(load('voice'), 'voice.'),
};

/** Read a tuning value; a missing id is a bug, so it throws. */
export function t(T: Tuning, id: string): number {
  const v = T[id];
  if (v === undefined) throw new Error(`missing tuning value: ${id}`);
  return v;
}

/**
 * The values of `ids`, read once per tuning and kept, for code that reads them often: a small
 * object is several times faster to read than the whole map (docs/11, engine-notes R3). Every
 * id must exist, as with `t`. A tuning is never changed once made: a changed one is a new object.
 */
export function knobs<const K extends string>(ids: readonly K[]): (T: Tuning) => Readonly<Record<K, number>> {
  const kept = new WeakMap<Tuning, Record<K, number>>();
  return (T) => {
    let k = kept.get(T);
    if (!k) {
      k = {} as Record<K, number>;
      for (const id of ids) k[id] = t(T, id);
      kept.set(T, k);
    }
    return k;
  };
}

/**
 * `<prefix>.<rank key>` by rank, read once per tuning and ruleset: `perRank('death')(T)(p.rank)`.
 * The rank keys are the active ruleset's (src/sim/rules.ts). A rank with no such value throws,
 * as `t` would; a rank above the top reads the top's value.
 */
export function perRank(prefix: string): (T: Tuning) => (rank: number) => number {
  const kept = new WeakMap<Tuning, { by: Ruleset; get: (rank: number) => number }>();
  return (T) => {
    const r = rules();
    let k = kept.get(T);
    if (!k || k.by !== r) {
      const v = r.ranks.map((rank) => t(T, `${prefix}.${rank.key}`));
      k = { by: r, get: (rank: number) => v[rank < 0 ? 0 : rank >= v.length ? v.length - 1 : rank] };
      kept.set(T, k);
    }
    return k.get;
  };
}
