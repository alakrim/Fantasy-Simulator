// Experience shapes temperament (owner's answer, docs/06 §3.1). The eight traits
// drawn at birth are a predisposition (`nature`); what happens to a person does the
// heavy lifting. Once a year, each person takes in what they went through: the
// memories they formed (betrayed, humiliated, kin killed…), what befell them
// (battles, trials, wounds) and how they lived (hard times or plenty, ruling,
// seclusion). Each experience moves a few traits, by `temper.<kind>.<trait>` in
// data/tuning/sim.json. A wrong done by close kin teaches a further lesson of its own
// (`temper.wronged_by_kin.*`). Hard times wear loyalty down slowly; betrayal by family
// and public humiliation wear it down fast (owner's answer, docs/06 §3.1).
//
// The same experience teaches different lessons: where a `temper.<kind>.proud.*`
// lesson exists, the proud learn it instead (a humiliation hardens the proud and
// makes the humble careful). The young change most and the very old least. A trait
// moves freely in the middle and resists near its ends, so no one becomes all one
// thing from small pushes. The first time teaches most: the tenth lean year or the
// tenth battle won changes a person less than the first did. Fractions of a point
// are kept by chance, so small lessons add up as they should.

import type { Person, Personality, World } from './types.ts';
import { TRAITS } from './types.ts';
import { below, clamp, div } from './util.ts';
import { knobs, type Tuning } from './tuning.ts';
import { age, alive, isCloseKin } from './people.ts';
import { secluded } from './seclusion.ts';

// The numbers read most here, once per tuning (engine-notes R3).
const knob = knobs([
  'temper.proudAt',
  'temper.youthAge',
  'temper.youth',
  'temper.oldAge',
  'temper.old',
  'temper.habit',
  'temper.percent',
  'temper.weightUnit',
  'temper.weightCap',
  'temper.awareAge',
  'temper.hardTimes',
]);

type Lesson = Partial<Record<keyof Personality, number>>;
interface Table {
  plain: Map<string, Lesson>;
  proud: Map<string, Lesson>;
}

const tables = new WeakMap<Tuning, Table>();
function table(T: Tuning): Table {
  let tb = tables.get(T);
  if (tb) return tb;
  tb = { plain: new Map(), proud: new Map() };
  for (const [id, v] of Object.entries(T)) {
    if (!id.startsWith('temper.')) continue;
    const parts = id.split('.');
    const trait = parts[parts.length - 1] as keyof Personality;
    if (!TRAITS.includes(trait)) continue;
    const proud = parts[parts.length - 2] === 'proud';
    const kind = parts.slice(1, proud ? -2 : -1).join('.');
    const map = proud ? tb.proud : tb.plain;
    const lesson = map.get(kind) ?? {};
    lesson[trait] = v;
    map.set(kind, lesson);
  }
  tables.set(T, tb);
  return tb;
}

/** Something befell `p` this year, not tied to another person: taken in at the turn of the year. */
export function undergo(p: Person, kind: string): void {
  (p.lately ??= []).includes(kind) || p.lately.push(kind);
}

/** Move `p`'s temperament by one experience, at `scale` percent of its full weight. */
export function learn(w: World, T: Tuning, p: Person, kind: string, scale = 100): void {
  const K = knob(T);
  const tb = table(T);
  const proud = p.personality.pride >= K['temper.proudAt'] ? tb.proud.get(kind) : undefined;
  const lesson = proud ?? tb.plain.get(kind);
  if (!lesson) return;
  const years = age(w, p);
  const pliant = years < K['temper.youthAge'] ? K['temper.youth'] : years >= K['temper.oldAge'] ? K['temper.old'] : 100;
  // The first time teaches most: the n-th time teaches habit / (habit + n) as much.
  const taught = (p.taught ??= {});
  const n = taught[kind] ?? 0;
  taught[kind] = n + 1;
  const habit = K['temper.habit'];
  const fresh = div(100 * habit, habit + n);
  const weight = div(scale * pliant * K['temper.percent'] * fresh, 1000000); // percent
  for (const trait of TRAITS) {
    const d = lesson[trait];
    if (!d) continue;
    const v = p.personality[trait];
    // Free in the middle, resisting toward the end it is pushed to.
    const room = Math.min(100, 2 * (d > 0 ? 100 - v : v));
    // In ten-thousandths of a point; the fraction is kept by chance.
    const raw = Math.abs(d) * weight * room;
    const step = div(raw, 10000) + (below(10000, w.seed, 'TEMPER', p.id, w.year, kind, n, trait) < raw % 10000 ? 1 : 0);
    const now = clamp(v + Math.sign(d) * step, 0, 100);
    p.personality[trait] = now;
    if (now !== v) w.stats[`moved.${kind}.${trait}`] = (w.stats[`moved.${kind}.${trait}`] ?? 0) + now - v; // net points, for npm run temper
  }
  w.stats[`temper.${kind}`] = (w.stats[`temper.${kind}`] ?? 0) + 1;
}

/**
 * Once a year, on their own tick, each person takes in what they went through: last year's
 * memories, and what befell them since their last reckoning. Memories count by how much
 * they weigh (a grudge of 50 counts in full); things that befell them count in full.
 * `who`: those whose own tick it is (docs/02 §4); everyone by default.
 */
export function temperYear(w: World, T: Tuning, who: readonly Person[] = w.living): void {
  const K = knob(T);
  if (!K['temper.percent']) {
    for (const p of who) delete p.lately;
    return;
  }
  const last = w.year - 1;
  const unit = K['temper.weightUnit'];
  const leaders = new Set(w.factions.filter((f) => f.ended < 0 && f.leader >= 0).map((f) => f.leader));
  for (const p of who) {
    if (!alive(p)) continue;
    for (const m of p.memories) {
      if (m.year !== last) continue;
      const scale = Math.min(K['temper.weightCap'], div(Math.abs(m.weight) * 100, unit));
      learn(w, T, p, m.kind, scale);
      // A wrong from one's own close kin cuts deepest (owner: betraying family members).
      if (m.weight < 0 && m.person >= 0 && m.person !== p.id && isCloseKin(w, p, w.people[m.person])) learn(w, T, p, 'wronged_by_kin', scale);
    }
    for (const kind of p.lately ?? []) learn(w, T, p, kind);
    delete p.lately;
    // How they live.
    const f = p.faction >= 0 ? w.factions[p.faction] : null;
    if (f && age(w, p) >= K['temper.awareAge']) {
      const prov = f.provision ?? 0;
      if (prov <= -K['temper.hardTimes']) learn(w, T, p, 'hardship');
      else if (prov >= K['temper.hardTimes']) learn(w, T, p, 'plenty');
    }
    if (leaders.has(p.id)) learn(w, T, p, 'rule');
    if (secluded(w, p)) learn(w, T, p, 'seclusion');
  }
}
