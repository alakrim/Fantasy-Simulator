// Journeys (docs/06 §3.5). A person sets out for a county for a reason, goes there county by
// county along the roads, does what they came for, and comes back, or does not.
//
// The first reason is a rare treasure (docs/05 §6.3). Someone at a wall that only a treasure
// opens (the ruleset says who: `Ruleset.needsTreasure`) wants one (wants.ts). If they have heard of one lying somewhere, they
// may set out for it: the more they want it, the likelier, and less so while their faction is at
// war or when they lead it. No one sets out after a treasure someone of their own faction is
// already on the road for.
//
// On the road they cover some days of road each tick, a little more the higher their rank (owner:
// "not dramatically"). They are away (seclusion.ts `absent`): they sit in no council, fight in no
// battle and do no work. They train slower (by the ruleset's `journey.training`) and try no rise. Each county
// they come to is in the chronicle, so those who live there may see them pass (the news lane
// witnesses the chronicle).
//
// At the place they search for it, a while at a time. If someone of another faction is already
// there for the same treasure, each weighs the other by what they can see of them (news lane:
// `impressionOf`). One who seems the stronger may be let go by a prudent rival. Otherwise they
// fight, and the loser, if they live, goes home and remembers it. Whoever finds it, gives up, or
// finds it gone, goes home.
//
// Every number is a placeholder for the owner to tune on the dashboard (`journey.*`).

import type { Journey, Person, Treasure, World } from './types.ts';
import { below, clamp, div, rand } from './util.ts';
import { t, type Tuning } from './tuning.ts';
import { alive, insertById } from './people.ts';
import { record } from './chronicle.ts';
import { remember } from './life.ts';
import { duel } from './conflict.ts';
import { nextCounty, travelDays, UNREACHABLE } from './reach.ts';
import { secluded } from './seclusion.ts';
import { knowsOfTreasure, lying, needsTreasure } from './treasures.ts';
import { impressionOf } from './news/index.ts';
import { activeActionsOf, finishAction, startAction } from './actions/index.ts';
import { forgetBelief } from './knowing/index.ts';

const count = (w: World, k: string, by = 1) => (w.stats[k] = (w.stats[k] ?? 0) + by);

/** Days of road `p` covers in a tick: the same for all, and a little more for each rank. */
export const pace = (T: Tuning, p: Person) => Math.max(1, div(t(T, 'journey.daysPerTick') * (100 + p.rank * t(T, 'journey.rankPercent')), 100));

/**
 * Where `p` is on the road, as a map would draw it: the counties ahead, from where they stand,
 * and how far along that path they are (0..1000). `whole`: all the way to where they are going;
 * otherwise only the road they are on. Null for one not moving (searching, or not travelling).
 */
export function roadOf(w: World, T: Tuning, p: Person, whole: boolean): { path: number[]; progress: number } | null {
  const j = p.journey;
  if (!j || !alive(p) || p.county === j.to) return null;
  const path = [p.county];
  let total = 0;
  let first = 0;
  for (let at = p.county; at !== j.to; ) {
    const [next, days] = nextCounty(w, at, j.to);
    if (next < 0) break;
    if (path.length === 1) first = days;
    path.push(next);
    total += days;
    at = next;
    if (!whole) break;
  }
  if (path.length < 2) return null;
  return { path, progress: total ? div(1000 * clamp(j.road, 0, first), total) : 0 };
}

/**
 * Those who may be on the road, in the order of `w.living` (by id), so the travel pass need not
 * look at everyone. Kept per `w.living` array: built from it when the array is new (the year's
 * turn, a load), added to in `setOut` (the only place a journey begins), and cleared of those
 * home or dead at each travel pass. Anyone in it may have come home since: check `journey`.
 */
const roads = new WeakMap<Person[], Person[]>();
function travellers(w: World): Person[] {
  let list = roads.get(w.living);
  if (!list) {
    list = w.living.filter((p) => p.journey && alive(p));
    roads.set(w.living, list);
  }
  return list;
}

/**
 * Fix 1: Who has heard of a treasure: strictly those who witnessed its omen, spotted it, or
 * whose faction received word of it in `w.knowing` (never omniscient land knowledge).
 * Honour `treasure.sight <= 0` as the hear-all test override.
 */
function hearsOf(w: World, T: Tuning) {
  const sight = t(T, 'treasure.sight');
  if (sight <= 0) return () => true;
  return (p: Person, tr: Treasure, _days: number[]) => knowsOfTreasure(w, p, tr);
}

/**
 * On a person's own tick, after they weigh what they want: one who wants a treasure and has
 * heard of one may set out for the nearest. `who`: those whose tick it is.
 */
export function setOut(w: World, T: Tuning, who: readonly Person[]): void {
  const list = w.treasures ?? [];
  if (!list.some(lying)) return;
  const hears = hearsOf(w, T);
  // Treasures someone of a faction is already on the road for: looked up the first time anyone here wants one.
  let taken: Set<string> | null = null;
  for (const p of who) {
    if (!alive(p) || p.journey || secluded(w, p) || (p.woundedUntil ?? -1) > w.year) continue;
    const want = p.wants?.find((a) => a.kind === 'treasure');
    if (!want) continue;
    if (!taken) {
      taken = new Set<string>();
      for (const q of travellers(w)) if (q.journey && !q.journey.back && q.faction >= 0 && alive(q)) taken.add(`${q.faction}:${q.journey.target}`);
    }
    const days = travelDays(w, p.county);
    let tr: Treasure | undefined;
    for (const x of list) {
      if (!lying(x) || days[x.county] >= UNREACHABLE) continue;
      if (p.faction >= 0 && taken.has(`${p.faction}:${x.id}`)) continue;
      if (tr && (days[x.county] > days[tr.county] || (days[x.county] === days[tr.county] && x.id > tr.id))) continue;
      if (hears(p, x, days)) tr = x;
    }
    if (!tr) continue;
    let chance = div(want.weight * t(T, 'journey.goPercent'), 100);
    const f = p.faction >= 0 ? w.factions[p.faction] : null;
    if (f && Object.values(f.relations).some((r) => r.war)) chance = div(chance * t(T, 'journey.atWarPercent'), 100);
    if (f && f.leader === p.id) chance = div(chance * t(T, 'journey.leaderPercent'), 100);
    if (below(100, w.seed, 'JOURNEY/go', w.year, p.id) >= chance) continue;
    const j: Journey = { why: 'treasure', target: tr.id, to: tr.county, home: p.county, back: false, next: w.tick, road: 0, tries: 0, since: w.year };
    p.journey = j;
    startAction(w, T, {
      kind: 'journey',
      actorKind: 'person',
      actorId: p.id,
      targetKind: 'treasure',
      targetId: tr.id,
      durationTicks: -1,
      data: { county: tr.county },
    });
    insertById(travellers(w), p);
    if (p.faction >= 0) taken.add(`${p.faction}:${tr.id}`);
    count(w, 'journey.left');
    if (!f) count(w, 'journey.leftAlone');
    else if (f.leader === p.id) count(w, 'journey.leftLeader');
    record(w, 'journey.left', { people: [p.id], factions: [p.faction], county: p.county, notability: 1 });
    // They take to the road in the travel pass of this same tick.
    if (p.county === j.to) arrive(w, T, p, j);
  }
}

/** Turn for home: where they set out from, or their faction's seat if that land is no longer theirs. */
function turnHome(w: World, T: Tuning, p: Person, j: Journey): void {
  j.back = true;
  j.to = j.home;
  const f = p.faction >= 0 ? w.factions[p.faction] : null;
  if (f && f.ended < 0 && f.seat >= 0 && w.counties[j.home].owner !== f.id) j.to = f.seat;
  if (nextCounty(w, p.county, j.to)[0] < 0) j.to = p.county; // no road home: they stay where they are
  j.road = 0;
  if (p.county === j.to) home(w, p);
  else j.next = w.tick + 1;
}

function home(w: World, p: Person): void {
  delete p.journey;
  for (const act of activeActionsOf(w, 'person', p.id, 'journey')) finishAction(w, act.id, 'returned_home');
  count(w, 'journey.home');
  record(w, 'journey.home', { people: [p.id], factions: [p.faction], county: p.county, notability: 0 });
}

/** Does `p`, seeing `q`, think them the stronger? By what they can see (news lane). */
function seemsStronger(w: World, T: Tuning, p: Person, q: Person): boolean {
  const seen = impressionOf(w, T, p, q, w.tick);
  return seen.farBeyond || seen.apparentRank > p.rank;
}

/** Let the other have it? Only one who seems the stronger, and only by the prudent. */
function yields(w: World, T: Tuning, p: Person, q: Person): boolean {
  if (!seemsStronger(w, T, p, q)) return false;
  const chance = div(p.personality.prudence * t(T, 'journey.yieldPercent'), 100);
  return below(100, w.seed, 'JOURNEY/yield', w.tick, p.id, q.id) < chance;
}

/** At the place: is it still there, and is anyone else after it? Then the search begins. */
function arrive(w: World, T: Tuning, p: Person, j: Journey): void {
  const tr = (w.treasures ?? [])[j.target];
  if (!tr || !lying(tr)) {
    forgetBelief(w, 'person', p.id, 'treasure', j.target, 'known');
    if (p.faction >= 0) forgetBelief(w, 'faction', p.faction, 'treasure', j.target, 'known');
    count(w, 'journey.gone');
    turnHome(w, T, p, j);
    return;
  }
  const rivals = travellers(w).filter((q) => q.id !== p.id && alive(q) && q.journey && !q.journey.back && q.journey.target === tr.id && q.county === tr.county && (p.faction < 0 || q.faction !== p.faction));
  for (const q of rivals) {
    if (!alive(p) || !alive(q) || !q.journey) continue;
    if (yields(w, T, p, q)) {
      count(w, 'journey.yielded');
      record(w, 'journey.yielded', { people: [p.id, q.id], county: tr.county, notability: 1 });
      turnHome(w, T, p, j);
      return;
    }
    if (yields(w, T, q, p)) {
      count(w, 'journey.yielded');
      record(w, 'journey.yielded', { people: [q.id, p.id], county: tr.county, notability: 1 });
      turnHome(w, T, q, q.journey);
      continue;
    }
    const r = duel(w, T, p, q, tr.county, rand(w.seed, 'JOURNEY/duel', w.tick, p.id, q.id));
    count(w, 'journey.fought');
    record(w, 'duel.treasure', { people: [r.winner.id, r.loser.id], county: tr.county, x: r.outcome, notability: 3 });
    if (alive(r.loser)) {
      remember(T, r.loser, { year: w.year, kind: 'robbed', person: r.winner.id, faction: r.winner.faction, weight: -t(T, 'treasure.robbedGrudge') });
      if (r.loser.journey) turnHome(w, T, r.loser, r.loser.journey);
    }
    if (r.loser.id === p.id) return;
  }
  j.tries = 0;
  j.next = w.tick + t(T, 'journey.searchTicks');
}

/** A search ends: found, or not yet, or not at all. */
function search(w: World, T: Tuning, p: Person, j: Journey): void {
  const tr = (w.treasures ?? [])[j.target];
  if (!tr || !lying(tr)) {
    forgetBelief(w, 'person', p.id, 'treasure', j.target, 'known');
    if (p.faction >= 0) forgetBelief(w, 'faction', p.faction, 'treasure', j.target, 'known');
    count(w, 'journey.gone');
    turnHome(w, T, p, j);
    return;
  }
  j.tries++;
  if (below(100, w.seed, 'JOURNEY/search', w.tick, p.id) < t(T, 'treasure.findPercent')) {
    tr.holder = p.id;
    forgetBelief(w, 'person', p.id, 'treasure', tr.id, 'known');
    if (p.faction >= 0) forgetBelief(w, 'faction', p.faction, 'treasure', tr.id, 'known');
    count(w, 'journey.found');
    record(w, 'treasure.found', { people: [p.id], county: tr.county, notability: 2 });
    turnHome(w, T, p, j);
    return;
  }
  if (j.tries >= t(T, 'journey.searchTries')) {
    count(w, 'journey.gaveUp');
    turnHome(w, T, p, j);
    return;
  }
  j.next = w.tick + t(T, 'journey.searchTicks');
}

/** Every tick: those on the road whose step is due take it, in order of who they are. */
export function journeys(w: World, T: Tuning): void {
  const list = travellers(w).filter((p) => p.journey && alive(p));
  roads.set(w.living, list);
  for (const p of list) {
    const j = p.journey;
    if (!j || !alive(p)) continue;
    count(w, 'journey.tick');
    if (j.next > w.tick) continue;
    // One who no longer needs what they went for (it came to them another way) turns back.
    if (!j.back && !needsTreasure(w, T, p)) {
      turnHome(w, T, p, j);
      continue;
    }
    if (p.county === j.to) {
      if (j.back) home(w, p);
      else search(w, T, p, j);
      continue;
    }
    walk(w, T, p, j);
  }
}

/** A tick on the road: as many days as they can walk, county by county, until they get there. */
function walk(w: World, T: Tuning, p: Person, j: Journey): void {
  let left = pace(T, p);
  while (left > 0) {
    const [to, days] = nextCounty(w, p.county, j.to);
    if (to < 0) {
      // The road is cut (they were moved where it does not lead): they make for home from here.
      if (j.back) home(w, p);
      else turnHome(w, T, p, j);
      return;
    }
    if (left < days - j.road) {
      j.road += left;
      break;
    }
    left -= days - j.road;
    j.road = 0;
    p.county = to;
    count(w, 'journey.counties');
    if (to === j.to) {
      if (j.back) home(w, p);
      else {
        record(w, 'journey.arrived', { people: [p.id], factions: [p.faction], county: to, notability: 1 });
        arrive(w, T, p, j);
      }
      return;
    }
    record(w, 'journey.passed', { people: [p.id], factions: [p.faction], county: to, notability: 1 });
  }
  j.next = w.tick + 1;
}
