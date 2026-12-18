// Who holds a grudge against whom (docs/06 §3.4), looked up by the one wronged.
//
// Each tick, those whose year it is weigh their enemies: everyone alive who remembers a wrong
// they did. Looking through everyone's memories on every tick is slow, so the world keeps an
// index from a person to those who may hold a grudge against them. It answers exactly what the
// full search would: the index only says where to look, and each answer is checked against
// the memories as they are now. It is built from everyone once a year (each new `w.living`),
// takes in newcomers as they appear, and hears of every new wrong from `remember` (life.ts),
// the one way a memory is added. Nothing in it is saved: a loaded world builds it again.

import type { Person, World } from './types.ts';
import { alive, insertById } from './people.ts';

/** How much `p` holds against person `q`: the sum of their bad memories of them. */
export const grievance = (p: Person, q: number): number => p.memories.reduce((s, m) => (m.person === q && m.weight < 0 ? s - m.weight : s), 0);

const wrong = (q: Person, m: Person['memories'][number]) => m.weight < 0 && m.person >= 0 && m.person !== q.id;

interface Index {
  living: Person[]; // the `w.living` it was built from
  seen: number; // how many of it have been looked through
  by: Map<number, Person[]>; // wronged -> those who may hold it against them, by id
}
const indexOf = new WeakMap<World, Index>();
const worldOf = new WeakMap<Person, World>();

function note(ix: Index, q: Person, target: number): void {
  const list = ix.by.get(target);
  if (!list) ix.by.set(target, [q]);
  else insertById(list, q);
}

function indexed(w: World): Index {
  let ix = indexOf.get(w);
  if (!ix || ix.living !== w.living) {
    ix = { living: w.living, seen: 0, by: new Map() };
    indexOf.set(w, ix);
  }
  for (; ix.seen < w.living.length; ix.seen++) {
    const q = w.living[ix.seen];
    worldOf.set(q, w);
    for (const m of q.memories) if (wrong(q, m)) note(ix, q, m.person);
  }
  return ix;
}

/** `q` has just remembered `m` (life.ts `remember`): keep the index whole. */
export function noteMemory(q: Person, m: Person['memories'][number]): void {
  if (!wrong(q, m)) return;
  const w = worldOf.get(q);
  const ix = w && indexOf.get(w);
  // Not yet looked through, or the index is a year old: the next look takes it in from the memories.
  if (!ix || ix.living !== w.living) return;
  note(ix, q, m.person);
}

/**
 * Who holds a grudge against whom, as the one who did the wrong knows it: wronged id ->
 * [holder, grievance], holders in the order of `w.living`, each once. `against`: only grudges
 * against these people; null for everyone (then everyone's memories are read).
 */
export function grudgesAgainst(w: World, against: readonly Person[] | null): Map<number, [Person, number][]> {
  const by = new Map<number, [Person, number][]>();
  if (!against) {
    for (const q of w.living) {
      if (!alive(q)) continue;
      for (const m of q.memories) {
        if (!wrong(q, m)) continue;
        const list = by.get(m.person);
        if (!list) by.set(m.person, [[q, grievance(q, m.person)]]);
        else if (list[list.length - 1][0] !== q) list.push([q, grievance(q, m.person)]); // once per holder
      }
    }
    return by;
  }
  const ix = indexed(w);
  for (const p of against) {
    const may = ix.by.get(p.id);
    if (!may || by.has(p.id)) continue;
    let out: [Person, number][] | null = null;
    for (const q of may) {
      if (!alive(q) || q.id === p.id) continue;
      const g = grievance(q, p.id);
      if (g > 0) (out ??= []).push([q, g]);
    }
    if (out) by.set(p.id, out);
  }
  return by;
}
