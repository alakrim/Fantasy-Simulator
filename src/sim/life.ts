// Lives: deaths, births, coming of age, marriages, wanderers. Everyone is decided by the same
// rules; what a child inherits, and what coming of age brings, is the ruleset's (src/sim/rules.ts).

import type { Faction, Person, World } from './types.ts';
import { cursor, rand, roll, div, clamp } from './util.ts';
import { t, perRank, knobs, type Tuning } from './tuning.ts';
import { age, alive, setFaction, newPerson, marry, isCloseKin, inheritPersonality } from './people.ts';
import { record } from './chronicle.ts';
import { grievance, noteMemory } from './grudges.ts';
import { upbringing, raiseBeliefs } from './knowledge.ts';
import { rules, isTrained } from './rules.ts';
import { surname, givenName } from './names.ts';
import { undergo } from './temper.ts';
import { forgetBonds } from './bonds.ts';
import { closeTies, forgetTies } from './masters.ts';
import { mintWealth } from './actions/index.ts';
import { believed } from './intel.ts';
import { getBelief } from './knowing/index.ts';

// The numbers read most here, once per tuning (engine-notes R3).
const DEATH = perRank('death');
const FERTILE_UNTIL = perRank('fertileUntil');
const BIRTH = perRank('birth');
const knob = knobs([
  'birth.fromAge',
  'birth.femalePercent',
  'marriage.acceptAbove',
  'marriage.namePride',
  'marriage.perFaction',
  'marriage.maxGap',
  'marriage.gapPerAge',
  'marriage.commonerPride',
  'marriage.commonerHunger',
  'marriage.commonerChance',
  'marriage.wandererChance',
  'marriage.perRank',
  'marriage.perGift',
  'marriage.ageGapStep',
  'marriage.relationStep',
  'marriage.ambitionStep',
  'marriage.weakerPercent',
  'marriage.prideStep',
  'marriage.commonerPrideStep',
  'marriage.prosperityPull',
  'marriage.noise',
]);

// ------------------------------------------------------------------ death

export function die(w: World, T: Tuning, p: Person, cause: string, extra: { killer?: number; enemy?: number; county?: number } = {}): void {
  if (!alive(p)) return;
  p.died = w.year;
  p.cause = cause;
  forgetBonds(p);
  // Sworn kin, a master and disciples count among those closest (docs/14 §3.2).
  const closest = [...new Set([p.father, p.mother, p.spouse, ...p.children, ...closeTies(w, p)])];
  forgetTies(w, p);
  if ((extra.killer ?? -1) >= 0) p.killedBy = extra.killer;
  w.stats[`death.${cause}`] = (w.stats[`death.${cause}`] ?? 0) + 1;
  const notable = p.rank >= t(T, 'chronicle.notableRank') || (p.faction >= 0 && w.factions[p.faction].leader === p.id);
  const notability = p.rank >= t(T, 'chronicle.greatRank') ? 3 : notable ? 2 : 1;
  if (cause === 'age' || cause === 'illness') record(w, `death.${cause}`, { people: [p.id], county: p.county, x: age(w, p), notability });
  else if (cause === 'executed' || cause === 'coup') {
    /* recorded by the plot itself */
  } else if (cause === 'battle') record(w, 'death.battle', { people: [p.id], factions: [p.faction, extra.enemy ?? -1], county: extra.county ?? p.county, notability });
  // Kin remember who killed them, and grievances pass to the children at half strength.
  if (cause === 'battle' && p.faction >= 0) {
    const f = w.factions[p.faction];
    f.fallen = [...(f.fallen ?? []).filter((y) => y > w.year - t(T, 'council.lossYears')), w.year];
  }
  // Those closest grieve, however it came.
  for (const k of closest) if (k >= 0 && alive(w.people[k])) undergo(w.people[k], 'bereaved');
  // Kin remember whoever killed them: an enemy in battle, a rival in a duel, a leader who had them put to death.
  const killer = extra.killer ?? -1;
  if ((extra.enemy ?? -1) >= 0 || killer >= 0) {
    const faction = extra.enemy ?? (killer >= 0 ? w.people[killer].faction : -1);
    const kin = closest.filter((k) => k >= 0 && k !== killer && alive(w.people[k]));
    for (const k of kin) remember(T, w.people[k], { year: w.year, kind: 'killed_kin', person: killer, faction, weight: -t(T, 'memory.killedKin') });
  }
  for (const c of p.children) {
    const child = w.people[c];
    if (!alive(child)) continue;
    for (const m of p.memories) if (m.weight <= -t(T, 'memory.inheritAbove')) remember(T, child, { ...m, weight: div(m.weight * t(T, 'memory.inheritPercent'), 100) });
  }
}

/** How much `p` holds against person `q`, from their own memories. */
export { grievance };

export function remember(T: Tuning, p: Person, m: Person['memories'][number]): void {
  // Betrayed by one's own master, or by a disciple one teaches: the worst of betrayals (docs/14 §3.2).
  if (m.kind === 'betrayed' && m.person >= 0 && (p.master === m.person || (p.disciples && p.disciples.includes(m.person))))
    m = { ...m, weight: div(m.weight * t(T, 'master.betrayal'), 100) };
  p.memories.push(m);
  noteMemory(p, m);
  const max = t(T, 'memory.max');
  if (p.memories.length > max) {
    p.memories.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || b.year - a.year);
    p.memories.length = max;
  }
}

export function deaths(w: World, T: Tuning): void {
  for (const p of w.living) {
    if (!alive(p)) continue;
    if (age(w, p) >= p.lifespan) die(w, T, p, 'age');
    else if (rand(w.seed, 'DEATH', w.year, p.id) % 1000 < DEATH(T)(p.rank)) die(w, T, p, 'illness');
  }
}

// ----------------------------------------------------------------- births

/** Which side's family name a child carries: the parent who belongs to the household by blood. */
function householdSurname(w: World, father: Person, mother: Person, faction: number): string {
  const f = faction >= 0 ? w.factions[faction] : null;
  // A family's name is its surname, told apart by its seat when two share one ("Ash family of Northvale").
  const named = (surname: string) => !!f && (f.name === `${surname} family` || f.name.startsWith(`${surname} family of `));
  if (f && f.kind === 'family' && named(mother.surname) && !named(father.surname)) return mother.surname;
  return father.surname;
}

export function births(w: World, T: Tuning): void {
  const K = knob(T);
  const mothers = w.living.filter((p) => alive(p) && p.female && p.spouse >= 0 && alive(w.people[p.spouse]));
  for (const mother of mothers) {
    const father = w.people[mother.spouse];
    const lower = Math.min(mother.rank, father.rank);
    if (age(w, mother) < K['birth.fromAge'] || age(w, mother) > FERTILE_UNTIL(T)(mother.rank)) continue;
    if (rand(w.seed, 'BIRTH', w.year, mother.id) % 1000 >= BIRTH(T)(lower)) continue;
    const key = rand(w.seed, 'BIRTH/key', w.year, mother.id);
    const gift = rules().childGift(w, T, father, mother, key);
    undergo(mother, 'parent');
    undergo(father, 'parent');
    w.stats.births = (w.stats.births ?? 0) + 1;
    const household = mother.faction >= 0 ? w.factions[mother.faction] : null;
    if (!gift) {
      w.stats.ungiftedBirths = (w.stats.ungiftedBirths ?? 0) + 1;
      // A family is a household and keeps its ungifted children: they carry the bloodline on.
      // Elsewhere an ungifted child grows up among the commoners, counted but not followed.
      if (household?.kind !== 'family') continue;
    }
    const child = newPerson(w, T, {
      surname: householdSurname(w, father, mother, mother.faction),
      female: roll(K['birth.femalePercent'], w.seed, 'BIRTH/sex', key),
      born: w.year,
      faction: mother.faction,
      county: mother.county,
      father: father.id,
      mother: mother.id,
      gift,
      personality: inheritPersonality(w, T, father.personality, mother.personality, 'child', key),
    });
    upbringing(w, T, child);
  }
}

/** At the turn of the year: those who come of age take the roof they live under as their own; the ruleset does the rest (the gifted begin, and so on). */
export function growUp(w: World, T: Tuning): void {
  const R = rules();
  const adult = t(T, 'life.adultAge');
  for (const p of w.living) {
    if (!alive(p)) continue;
    const a = age(w, p);
    if (a === adult) p.raisedIn = p.faction; // the roof they came of age under
    R.growUp(w, T, p, a);
  }
}

// -------------------------------------------------------------- marriage

const canMarry = (w: World, T: Tuning, p: Person) => alive(p) && age(w, p) >= t(T, 'marriage.minAge') && (p.spouse < 0 || !alive(w.people[p.spouse]));

/** A faction's strength as its own people reckon it: what each member's rank is usually worth (the ruleset's `rankPower`). */
function factionPower(w: World, T: Tuning, f: number): number {
  const R = rules();
  let s = 0;
  for (const p of w.living) if (p.faction === f && alive(p) && p.rank >= 1) s += R.rankPower(T, p.rank);
  return s;
}

/** Every faction's power at once: one pass over the people. */
function powers(w: World, T: Tuning): number[] {
  const R = rules();
  const s = w.factions.map(() => 0);
  for (const p of w.living) if (p.faction >= 0 && alive(p) && p.rank >= 1) s[p.faction] += R.rankPower(T, p.rank);
  return s;
}

/** Which side a family keeps its children and its married members on: its custom (`f.line`), the father's unless it says the mother's. */
export const familyLine = (f: Faction): 'father' | 'mother' => f.line ?? 'father';

/** Whose household the couple joins, by each side's custom. null: they cannot agree. */
function household(w: World, a: Person, b: Person): number | null {
  const wantsToKeep = (p: Person, other: Person) => {
    if (p.faction < 0) return false;
    const f = w.factions[p.faction];
    if (f.leader === p.id || f.heir === p.id) return true; // a leader, or their named heir, does not leave
    if (p.marryOut) return false; // hard times: they mean to marry into another household
    if (f.kind !== 'family') return p.faction >= 0 && other.faction < 0; // orders keep members; wanderers and commoners move in
    return familyLine(f) === 'mother' ? p.female : !p.female;
  };
  const ka = wantsToKeep(a, b);
  const kb = wantsToKeep(b, a);
  if (a.faction === b.faction) return a.faction;
  if (ka && !kb) return a.faction;
  if (kb && !ka) return b.faction;
  if (!ka && !kb) return a.faction >= 0 ? (a.female ? b.faction : a.faction) : b.faction;
  return null;
}

/**
 * How the head of `judge`'s faction values a match for their member `own` with `other` (Fix 1:
 * subjective beliefs only). A gift counts once it has been seen used: from rank 1 up.
 */
export function matchScore(
  w: World,
  T: Tuning,
  own: Person,
  other: Person,
  judge: Person | null,
  keyBase: number,
  ownPower: number,
): number {
  const K = knob(T);
  const pers = judge?.personality ?? own.personality;
  const f = own.faction >= 0 ? w.factions[own.faction] : null;
  const shownGift = other.rank >= 1 ? other.gift : 0;
  let s = shownGift * K['marriage.perGift'] + other.rank * K['marriage.perRank'] - div(Math.abs(age(w, own) - age(w, other)), K['marriage.ageGapStep']);
  if (other.faction >= 0 && other.faction !== own.faction) {
    if (f) {
      const rel = f.relations[other.faction]?.value ?? 0;
      s += div(rel, K['marriage.relationStep']) + div(pers.ambition, K['marriage.ambitionStep']);
      const est = believed(w, T, f, other.faction);
      if (est.known) {
        if (est.power * 100 < ownPower * K['marriage.weakerPercent']) s -= div(pers.pride, K['marriage.prideStep']);
        // Believed prosperity inferred strictly from believed wealth, never reading true `other.provision`.
        const believedProv = clamp(div((est.wealth - 200) * 100, 400), -100, 100);
        s += div(believedProv * K['marriage.prosperityPull'], 100);
      } else {
        // Unobserved house: mild pride caution without peeking at true power or provision.
        s -= div(pers.pride, K['marriage.prideStep'] * 2);
      }
    } else {
      const bWealth = getBelief(w, 'person', own.id, 'faction', other.faction, 'wealth');
      if (bWealth) {
        const believedProv = clamp(div((Number(bWealth.value) - 200) * 100, 400), -100, 100);
        s += div(believedProv * K['marriage.prosperityPull'], 100);
      }
    }
  }
  if (other.faction < 0 && !isTrained(other)) s -= div(pers.pride, K['marriage.commonerPrideStep']); // a commoner
  const noise = K['marriage.noise'];
  return s + (rand(w.seed, 'MATCH/noise', keyBase, other.id) % (2 * noise + 1)) - noise;
}

function outsider(w: World, T: Tuning, own: Person, key: number): Person {
  const gifted = roll(t(T, 'marriage.outsiderGifted'), w.seed, 'OUTSIDER/gifted', key);
  const p = newPerson(w, T, {
    surname: surname(w.seed, 'outsider', key),
    female: !own.female,
    born: own.born + (rand(w.seed, 'OUTSIDER/age', key) % (2 * t(T, 'marriage.outsiderAgeSpread') + 1)) - t(T, 'marriage.outsiderAgeSpread'),
    faction: own.faction,
    county: own.county,
    gift: gifted ? rules().rollGift(w, T, 'outsider', key) : 0,
    rank: gifted ? rules().trainedRank : 0,
  });
  p.lifespan = Math.max(p.lifespan, age(w, p) + t(T, 'marriage.outsiderLifeLeft'));
  upbringing(w, T, p);
  return p;
}

function wed(w: World, T: Tuning, a: Person, b: Person, home: number): void {
  const fa = a.faction;
  const fb = b.faction;
  marry(w, a, b);
  undergo(a, 'wed');
  undergo(b, 'wed');
  delete a.marryOut;
  delete b.marryOut;
  const prominent = [a, b].some((p) => p.rank >= t(T, 'chronicle.greatRank') || (p.faction >= 0 && (w.factions[p.faction].leader === p.id || w.people[w.factions[p.faction].leader]?.children.includes(p.id))));
  if (fa >= 0 || fb >= 0) record(w, 'marriage', { people: [a.id, b.id], factions: [fa, fb], notability: fa >= 0 && fb >= 0 && fa !== fb && prominent ? 2 : 1 });
  for (const p of [a, b]) {
    if (p.faction !== home) {
      setFaction(w, p, home);
      p.county = home >= 0 && w.factions[home].seat >= 0 ? w.factions[home].seat : p.county;
      p.dissent = 0;
    }
  }
  if (fa >= 0 && fb >= 0 && fa !== fb) {
    for (const [x, y] of [
      [fa, fb],
      [fb, fa],
    ]) {
      const r = relation(w, x, y);
      r.value = clamp(r.value + t(T, 'relation.marriage'), -100, 100);
      r.marriages++;
    }
  }
}

/**
 * Memories fade: grievances and debts lose a little weight each year, and vanish at zero.
 * Once a year, on each person's own tick, after they have taken in last year. A memory
 * formed this year has not had its year yet and keeps its weight.
 */
export function fadeMemories(w: World, T: Tuning, who: readonly Person[] = w.living): void {
  const fade = t(T, 'memory.fadePerYear');
  for (const p of who) {
    if (!alive(p) || !p.memories.length) continue;
    for (const m of p.memories) if (m.year < w.year) m.weight = m.weight > 0 ? Math.max(0, m.weight - fade) : Math.min(0, m.weight + fade);
    p.memories = p.memories.filter((m) => m.weight !== 0);
  }
}

export function relation(w: World, a: number, b: number) {
  const f = w.factions[a];
  return (f.relations[b] ??= { value: 0, war: false, warSince: -1, truceUntil: -1, alliance: false, marriages: 0 });
}

export function marriages(w: World, T: Tuning): void {
  const K = knob(T);
  const single = w.living.filter((p) => canMarry(w, T, p));
  const taken = new Set<number>();
  const ownPowers = powers(w, T); // each faction knows only its own strength; others are weighed via `believed()`
  const bar = (h: Faction | null) => K['marriage.acceptAbove'] + (h ? div(Math.max(0, h.provision ?? 0) * K['marriage.namePride'], 100) : 0);
  for (const f of w.factions) {
    if (f.ended >= 0) continue;
    const judge = f.leader >= 0 ? w.people[f.leader] : null;
    const mine = single.filter((p) => p.faction === f.id && !taken.has(p.id)).sort((a, b) => a.born - b.born || a.id - b.id);
    for (const own of mine.slice(0, K['marriage.perFaction'])) {
      if (taken.has(own.id)) continue;
      const key = rand(w.seed, 'MATCH', w.year, own.id);
      let best: Person | null = null;
      let bestScore = -1000;
      for (const other of single) {
        if (taken.has(other.id) || other.female === own.female || other.id === own.id) continue;
        if (Math.abs(age(w, own) - age(w, other)) > Math.max(K['marriage.maxGap'], div(age(w, own), K['marriage.gapPerAge']))) continue;
        if (other.faction >= 0 && other.faction !== own.faction) {
          const r = f.relations[other.faction];
          if (r && (r.war || r.value < 0)) continue;
        }
        if (isCloseKin(w, own, other)) continue;
        const s = matchScore(w, T, own, other, judge, key, ownPowers[f.id]);
        if (s > bestScore) {
          best = other;
          bestScore = s;
        }
      }
      // The other side must want it too, and the two households must agree where the couple lives.
      // A prosperous house asks more of a match: its name is something to keep up.
      if (best && bestScore >= bar(f)) {
        const theirJudge = best.faction >= 0 && w.factions[best.faction].leader >= 0 ? w.people[w.factions[best.faction].leader] : best;
        const home = household(w, own, best);
        const theirOwnPower = best.faction >= 0 ? ownPowers[best.faction] : 0;
        if (home !== null && matchScore(w, T, best, own, theirJudge, key + 1, theirOwnPower) >= bar(best.faction >= 0 ? w.factions[best.faction] : null)) {
          taken.add(own.id);
          taken.add(best.id);
          wed(w, T, own, best, home);
          continue;
        }
      }
      // Otherwise, a match from among the commoners of the county. A prosperous house is slow to
      // allow it; a hungry one has no room for another mouth; one who means to marry out will not.
      const prov = f.provision ?? 0;
      const pride = 100 - div(Math.max(0, prov) * K['marriage.commonerPride'], 100);
      const hunger = 100 - div(Math.max(0, -prov) * K['marriage.commonerHunger'], 100);
      const commoner = div(div(K['marriage.commonerChance'] * pride, 100) * hunger, 100);
      if (!own.marryOut && rand(w.seed, 'MATCH/commoner', key) % 100 < commoner) {
        taken.add(own.id);
        wed(w, T, own, outsider(w, T, own, key), own.faction);
      }
    }
  }
  // Wanderers marry rarely, and their children are wanderers too.
  for (const p of single) {
    if (p.faction >= 0 || taken.has(p.id) || !roll(K['marriage.wandererChance'], w.seed, 'WANDERER/marry', w.year, p.id)) continue;
    taken.add(p.id);
    const spouse = outsider(w, T, p, rand(w.seed, 'WANDERER/spouse', w.year, p.id));
    marry(w, p, spouse);
    undergo(p, 'wed');
  }
}

// -------------------------------------------------------------- wanderers

/** Newcomers: gifted people from beyond the map who arrive trained, and those without a house who look for one. */
export function wanderers(w: World, T: Tuning): void {
  const R = rules();
  for (const region of w.geo.regions) {
    for (let i = 0; i < t(T, 'wanderer.perRegion'); i++) {
      const c = cursor(w.seed, 'WANDERER/new', w.year, region.id, i);
      const county = c.pick(region.counties);
      const p = newPerson(w, T, { surname: surname(w.seed, 'wanderer', w.year, region.id, i), female: c.chance(t(T, 'wanderer.femalePercent')), born: w.year - c.range(t(T, 'wanderer.ageMin'), t(T, 'wanderer.ageMax')), faction: -1, county, gift: R.rollGift(w, T, 'wanderer', w.year, region.id, i), rank: R.trainedRank, level: 1 });
      p.lifespan = Math.max(p.lifespan, age(w, p) + t(T, 'wanderer.lifeLeft'));
      upbringing(w, T, p);
    }
  }
  for (const p of w.living) {
    if (!alive(p) || p.faction >= 0 || !isTrained(p)) continue;
    // The ambitious and strong found families on unclaimed land.
    if (p.rank >= t(T, 'wanderer.foundRank') && p.personality.ambition >= t(T, 'wanderer.foundAmbition') && roll(t(T, 'wanderer.foundChance'), w.seed, 'WANDERER/found', w.year, p.id)) {
      const spots = [p.county, ...w.adjacency[p.county]].filter((c) => w.counties[c].owner < 0);
      if (spots.length) {
        foundFamily(w, T, p, spots[0], -1, 'founded');
        continue;
      }
    }
    // Others look for a faction nearby that will have them.
    if (!roll(t(T, 'wanderer.joinChance'), w.seed, 'WANDERER/join', w.year, p.id)) continue;
    const f = takenInBy(w, T, p);
    if (f) enrol(w, T, p, f, 'joined');
  }
}

/**
 * The first order or company near a wanderer that would take them in: one with wealth to spare,
 * whose leader thinks them worth it, with no grudge either way. Families take in only by marriage.
 */
export function takenInBy(w: World, T: Tuning, p: Person): Faction | null {
  const near = [p.county, ...w.adjacency[p.county]];
  const candidates = w.factions.filter((f) => (f.ended < 0 && f.kind !== 'family' && w.counties.some((c) => c.owner === f.id && near.includes(c.id))) || (f.ended < 0 && f.kind === 'company'));
  for (const f of candidates) {
    if (f.shortage || f.id === p.faction) continue; // no wealth to spare for another mouth
    const leader = f.leader >= 0 ? w.people[f.leader] : null;
    const want = f.kind === 'company' ? t(T, 'join.companyWant') : p.gift * t(T, 'join.perGift') + p.rank * t(T, 'join.perRank');
    const bar = leader ? div(leader.personality.pride, 2) + t(T, 'join.bar') : t(T, 'join.barLeaderless');
    // Neither takes in, nor goes to, someone they hold a grudge against.
    if (leader && (grievance(leader, p.id) > 0 || grievance(p, leader.id) > t(T, 'join.grudge'))) continue;
    if (want >= bar) return f;
  }
  return null;
}

export function enrol(w: World, T: Tuning, p: Person, f: Faction, kind: 'joined' | 'enrolled'): void {
  const from = p.faction;
  setFaction(w, p, f.id);
  p.dissent = 0;
  if (f.seat >= 0) p.county = f.seat;
  // Taken in: remembered of the head who took them, with gratitude (docs/14 §4).
  if (f.leader >= 0 && f.leader !== p.id) remember(T, p, { year: w.year, kind: 'taken_in', person: f.leader, faction: f.id, weight: t(T, 'memory.takenIn') });
  raiseBeliefs(w, T, p, []);
  record(w, kind, { people: [p.id], factions: [f.id, from], notability: p.rank >= t(T, 'chronicle.notableRank') ? 2 : 1 });
}

export function foundFamily(w: World, T: Tuning, head: Person, county: number, parent: number, how: 'founded' | 'schism', followers: Person[] = []): Faction {
  const id = w.factions.length;
  const f: Faction = {
    id,
    name: `${head.surname} family`,
    kind: 'family',
    founded: w.year,
    ended: -1,
    endReason: '',
    parent,
    leader: head.id,
    succession: 'eldest',
    seat: county,
    wealth: 0,
    grain: 0,
    colour: ['#b0413e', '#3e6db0', '#4f8f4a', '#c08a2e', '#7a4fa0', '#2e9c9c', '#a05a2c', '#5c6b7a', '#c25b8a', '#6f8f2e'][id % 10],
    archive: {},
    archivist: -1,
    relations: {},
    lastDecision: null,
    isPlayer: false,
  };
  f.founder = head.id;
  // A family keeps the custom of the house its founder left; a new one draws its own.
  const old = parent >= 0 ? w.factions[parent] : head.faction >= 0 ? w.factions[head.faction] : null;
  if (old?.kind === 'family') f.line = familyLine(old);
  else if (rand(w.seed, 'FAMILY/line', id) % 100 < t(T, 'family.motherLinePercent')) f.line = 'mother';
  if (w.factions.some((x) => x.name === f.name && x.ended < 0)) f.name = county >= 0 ? `${head.surname} family of ${w.geo.counties[county].name}` : `${head.surname} family of ${head.name}`;
  w.factions.push(f);
  if (how === 'founded') mintWealth(w, { kind: 'faction', id }, t(T, 'family.startWealth'), 'family_founded');
  if (county >= 0) w.counties[county].owner = id;
  const household = [head, ...[head.spouse, ...head.children].filter((x) => x >= 0).map((x) => w.people[x]).filter((p) => alive(p) && (p.faction === head.faction || p.faction < 0)), ...followers];
  const seen = new Set<number>();
  for (const p of household) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    setFaction(w, p, id);
    p.county = county >= 0 ? county : p.county;
    p.dissent = 0;
  }
  if (how === 'founded') record(w, 'founded', { people: [head.id], factions: [id], county, notability: 2 });
  return f;
}

export { factionPower, givenName };
