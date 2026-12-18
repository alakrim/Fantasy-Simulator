// World creation: geography, laws, counties, and the founding factions and people. After this,
// nothing is placed by hand: history comes from step().

import type { Geography } from '../contracts/map.ts';
import type { CountyState, Faction, FactionKind, Person, World } from './types.ts';
import { generatePlaceholderGeography } from './geo/placeholder.ts';
import { cursor, div, str32, clamp, rand, type Cursor } from './util.ts';
import { surname, orderName, companyName } from './names.ts';
import { DEFAULT_SIM_TUNING, t, perRank, type Tuning } from './tuning.ts';
import { newPerson, marry, rollPersonality, inheritPersonality, lifespanFor } from './people.ts';
import { raiseBeliefs, templateOf } from './knowledge.ts';
import { seedTreasures } from './treasures.ts';
import { generateLaws, buildArchive } from './laws.ts';
import { rules, isTrained, trainedRank } from './rules.ts';

export interface WorldOptions {
  geography?: Geography;
  tuning?: Tuning;
}

const COLOURS = ['#b0413e', '#3e6db0', '#4f8f4a', '#c08a2e', '#7a4fa0', '#2e9c9c', '#a05a2c', '#5c6b7a', '#c25b8a', '#6f8f2e', '#2e4f8f', '#8f2e4f', '#d0a040', '#40a0d0', '#7f7f3f', '#3f7f6f', '#9f5f9f', '#5f9f5f', '#af6f3f', '#3f5faf'];

/** What a county is worth to whoever holds it: its fields, and what can be dug from it. */
const countyValue = (w: World, T: Tuning, id: number) => w.geo.counties[id].fertility + div(w.geo.counties[id].minerals * t(T, 'economy.mineralWorth'), 100);

const LIFESPAN = perRank('lifespan');

/** A number drawn between a tuned least and most: `${id}Min`..`${id}Max`. */
const span = (c: Cursor, T: Tuning, id: string) => c.range(t(T, `${id}Min`), t(T, `${id}Max`));

/** A starting member of an order or company in a role (`world.<role>.*`): sex, rank, level and age. */
function member(w: World, T: Tuning, c: Cursor, f: Faction, sn: string, role: string, county: number): Person {
  const female = c.chance(t(T, `world.${role}.femalePercent`));
  const level = span(c, T, `world.${role}.level`);
  const ageYears = span(c, T, `world.${role}.age`);
  return founder(w, T, f, sn, female, t(T, `world.${role}.rank`), level, ageYears, county);
}

function newFaction(w: World, kind: FactionKind, name: string, seat: number, founded: number): Faction {
  const id = w.factions.length;
  const f: Faction = {
    id,
    name,
    kind,
    founded,
    ended: -1,
    endReason: '',
    parent: -1,
    leader: -1,
    succession: kind === 'family' ? 'eldest' : kind === 'order' ? 'strongest' : 'strongest',
    seat,
    wealth: 0,
    grain: 0,
    colour: COLOURS[id % COLOURS.length],
    archive: {},
    archivist: -1,
    relations: {},
    lastDecision: null,
    isPlayer: false,
  };
  w.factions.push(f);
  if (seat >= 0) w.counties[seat].owner = id;
  return f;
}

/** A founder or member of a starting faction, with a believable past at their rank. Anyone ranked has a gift. */
function founder(w: World, T: Tuning, f: Faction | null, sn: string, female: boolean, rank: number, level: number, ageYears: number, county: number): Person {
  const gift = rank >= 1 ? Math.max(1, rules().rollGift(w, T, 'founder', w.people.length)) : 0;
  const p = newPerson(w, T, { surname: sn, female, born: w.year - ageYears, faction: f ? f.id : -1, county, gift, rank, level });
  p.lifespan = Math.max(p.lifespan, ageYears + t(T, 'world.founderLifeLeft') + cursor(w.seed, 'FOUNDER/life', p.id).range(0, div(LIFESPAN(T)(rank), t(T, 'world.founderLifeSpread'))));
  return p;
}

/**
 * The past a founder lived, for their beliefs: [rank, years] at each rank up to their own. The
 * untrained count their years from `world.pastFromAge`; the trained spread theirs from
 * `world.trainedFromAge` over the ranks they passed, more at the higher ones.
 */
export function pastHistory(T: Tuning, p: Person, ageYears: number): [number, number][] {
  if (!isTrained(p)) return [[p.rank, Math.max(0, ageYears - t(T, 'world.pastFromAge'))]];
  const spans: [number, number][] = [];
  const from = t(T, 'world.trainedFromAge');
  const first = trainedRank();
  let left = Math.max(1, ageYears - from);
  let total = 0;
  for (let r = first; r <= p.rank; r++) total += r - first + 1;
  for (let r = first; r <= p.rank; r++) {
    const years = r === p.rank ? left : div((ageYears - from) * (r - first + 1), total);
    spans.push([r, Math.max(0, years)]);
    left -= years;
  }
  return spans;
}

/** A starting house's records: `years` of what its trained members (a share of them) noticed of each law. */
function seedArchive(w: World, T: Tuning, f: Faction, years: number, zeal: number): void {
  if (!w.laws.laws.length) return;
  const counts = new Map<number, number>();
  for (const p of w.people) if (p.faction === f.id && isTrained(p)) counts.set(p.rank, (counts.get(p.rank) ?? 0) + 1);
  const observers = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([rank, count]) => ({ rank, count: Math.max(1, div(count * t(T, 'world.archiveShare'), 100)) }));
  for (const law of w.laws.laws) {
    const tpl = templateOf(law.id);
    if (!tpl) continue;
    const seen = observers.filter((o) => o.rank >= (tpl.observedFrom ?? 0));
    f.archive[law.id] = buildArchive(w.seed, law, tpl, years, seen, zeal, T, f.id);
  }
}

export function createWorld(seedText: string | number, options: WorldOptions = {}): World {
  const T = options.tuning ?? DEFAULT_SIM_TUNING;
  const seed = typeof seedText === 'number' ? seedText >>> 0 : str32(seedText);
  const geo = options.geography ?? generatePlaceholderGeography(seed);
  const adjacency: number[][] = geo.counties.map(() => []);
  for (const e of geo.edges) {
    adjacency[e.a].push(e.b);
    adjacency[e.b].push(e.a);
  }
  for (const list of adjacency) list.sort((a, b) => a - b);
  const w: World = {
    seed,
    seedText: String(seedText),
    year: 0,
    tick: 0,
    rules: rules().id,
    laws: generateLaws(seed, rules().laws, T),
    geo,
    adjacency,
    counties: geo.counties.map((c): CountyState => ({ id: c.id, owner: -1, populace: c.area * c.fertility * t(T, 'world.populacePerCell'), unrest: 0, lastRaided: -100, steward: -1 })),
    people: [],
    living: [],
    factions: [],
    chronicle: [],
    hashes: [],
    stats: {},
  };
  const c = cursor(seed, 'WORLD/factions');
  const free = (id: number) => w.counties[id].owner < 0;
  const byValue = (ids: number[]) => ids.slice().sort((a, b) => countyValue(w, T, b) - countyValue(w, T, a) || a - b);

  // ---- orders: one per region to start with, on its best ground
  const orders: { f: Faction; years: number }[] = [];
  for (let s = 0; s < t(T, 'world.orders'); s++) {
    const region = w.geo.regions[s % w.geo.regions.length];
    const seat = byValue(region.counties.filter(free))[0];
    if (seat === undefined) continue;
    const years = c.range(t(T, 'world.orderAgeMin'), t(T, 'world.orderAgeMax'));
    const f = newFaction(w, 'order', orderName(seed, s), seat, -years);
    // Most orders follow the strongest; some keep a named heir; a few let the elders choose.
    const custom = rand(seed, 'WORLD/order-succession', s) % 100;
    if (custom < t(T, 'succession.orderHeirPercent')) f.succession = 'heir';
    else if (custom < t(T, 'succession.orderHeirPercent') + t(T, 'succession.orderCouncilPercent')) f.succession = 'council';
    for (const nb of byValue(adjacency[seat].filter(free)).slice(0, span(c, T, 'world.order.extraCounties'))) w.counties[nb].owner = f.id;
    const master = member(w, T, c, f, surname(seed, 'order', s, 0), 'master', seat);
    f.leader = master.id;
    const elders = span(c, T, 'world.elder.count');
    for (let i = 0; i < elders; i++) member(w, T, c, f, surname(seed, 'order', s, 'e', i), 'elder', seat);
    const inner = span(c, T, 'world.inner.count');
    for (let i = 0; i < inner; i++) member(w, T, c, f, surname(seed, 'order', s, 'i', i), 'inner', seat);
    const outer = span(c, T, 'world.outer.count');
    for (let i = 0; i < outer; i++) member(w, T, c, f, surname(seed, 'order', s, 'o', i), 'outer', seat);
    f.wealth = span(c, T, 'world.order.wealth');
    orders.push({ f, years });
  }

  // ---- families: one county each, spread out
  const families: { f: Faction; years: number }[] = [];
  for (let k = 0; k < t(T, 'world.families'); k++) {
    const options = w.counties.filter((cs) => free(cs.id) && adjacency[cs.id].every((nb) => w.counties[nb].owner < 0 || w.factions[w.counties[nb].owner].kind !== 'family')).map((cs) => cs.id);
    const pool = options.length ? options : w.counties.filter((cs) => free(cs.id)).map((cs) => cs.id);
    if (!pool.length) break;
    const seat = c.pick(byValue(pool).slice(0, Math.max(t(T, 'world.family.seatChoices'), div(pool.length * t(T, 'world.family.seatBestPercent'), 100))));
    const sn = surname(seed, 'family', k);
    const years = c.range(t(T, 'world.familyAgeMin'), t(T, 'world.familyAgeMax'));
    // Two families of one surname are told apart by their seat, as founded families are (life.ts).
    const plain = `${sn} family`;
    const f = newFaction(w, 'family', w.factions.some((x) => x.name === plain) ? `${plain} of ${w.geo.counties[seat].name}` : plain, seat, -years);
    if (rand(seed, 'WORLD/family-line', k) % 100 < t(T, 'family.motherLinePercent')) f.line = 'mother';
    const headFemale = c.chance(t(T, 'world.head.femalePercent'));
    const high = c.chance(t(T, 'world.head.highPercent')) ? 'high' : 'low';
    const headAge = span(c, T, `world.head.${high}Age`);
    const head = founder(w, T, f, sn, headFemale, t(T, `world.head.${high}Rank`), span(c, T, `world.head.${high}Level`), headAge, seat);
    f.leader = head.id;
    f.founder = head.id;
    head.bornInto = head.raisedIn = f.id;
    const spouse = founder(w, T, f, surname(seed, 'family', k, 'spouse'), !headFemale, c.chance(t(T, 'world.spouse.trainedPercent')) ? t(T, 'world.spouse.rank') : 0, span(c, T, 'world.spouse.level'), headAge - span(c, T, 'world.spouse.younger'), seat);
    marry(w, head, spouse);
    const kids = span(c, T, 'world.kids.count');
    for (let i = 0; i < kids; i++) {
      const youngest = t(T, 'world.kids.ageMin');
      const kidAge = c.range(youngest, Math.max(youngest + 1, Math.min(headAge - t(T, 'world.kids.parentAgeMin'), t(T, 'world.kids.ageMax'))));
      const kid = newPerson(w, T, {
        surname: sn,
        female: c.chance(t(T, 'world.kids.femalePercent')),
        born: w.year - kidAge,
        faction: f.id,
        county: seat,
        father: headFemale ? spouse.id : head.id,
        mother: headFemale ? head.id : spouse.id,
        gift: Math.max(1, rules().rollGift(w, T, 'familykid', k, i)),
        rank: trainedRank(),
        level: clamp(div(kidAge, t(T, 'world.kids.yearsPerLevel')), 1, t(T, 'world.kids.maxLevel')),
        personality: inheritPersonality(w, T, head.personality, spouse.personality, 'familykid', k, i),
      });
      kid.lifespan = Math.max(kid.lifespan, kidAge + t(T, 'world.kids.lifeLeft'));
    }
    f.wealth = span(c, T, 'world.family.wealth');
    families.push({ f, years });
  }

  // ---- companies: landless, a captain and a band
  for (let k = 0; k < t(T, 'world.companies'); k++) {
    const f = newFaction(w, 'company', companyName(seed, k), -1, -span(c, T, 'world.companyAge'));
    const county = c.below(w.counties.length);
    const captainFemale = c.chance(t(T, 'world.captain.femalePercent'));
    const captainRank = c.chance(t(T, 'world.captain.highPercent')) ? t(T, 'world.captain.highRank') : t(T, 'world.captain.lowRank');
    const captain = founder(w, T, f, surname(seed, 'company', k), captainFemale, captainRank, span(c, T, 'world.captain.level'), span(c, T, 'world.captain.age'), county);
    f.leader = captain.id;
    const band = span(c, T, 'world.band.count');
    for (let i = 0; i < band; i++) member(w, T, c, f, surname(seed, 'company', k, i), 'band', county);
    f.wealth = span(c, T, 'world.company.wealth');
  }

  // ---- wanderers: trained people who belong to no house
  for (let k = 0; k < t(T, 'world.wanderers'); k++) {
    const high = c.chance(t(T, 'world.wanderer.highPercent')) ? 'high' : 'low';
    const female = c.chance(t(T, 'world.wanderer.femalePercent'));
    const level = span(c, T, `world.wanderer.${high}Level`);
    const ageYears = span(c, T, `world.wanderer.${high}Age`);
    founder(w, T, null, surname(seed, 'wanderer', k), female, t(T, `world.wanderer.${high}Rank`), level, ageYears, c.below(w.counties.length));
  }

  // ---- what everyone believes, grown from their faction's records and their own past
  for (const { f, years } of [...orders, ...families]) seedArchive(w, T, f, years, w.people[f.leader].personality.zeal);
  for (const p of w.people) raiseBeliefs(w, T, p, pastHistory(T, p, w.year - p.born));
  seedTreasures(w, T);
  return w;
}

export { lifespanFor, rollPersonality };
