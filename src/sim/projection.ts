// What one faction's people know of the map (docs/04 §3, docs/03 §6). The map
// draws only this. Knowledge comes from presence and contact, not from the
// truth: a county no one of yours has seen or heard of is black.
//
// Pure: reads the world, changes nothing. The same for the player and for
// anyone else, since the player's faction is a faction like the others.

import type { World } from './types.ts';
import type { HeardItem, Knowledge, MapLayer, MapProjection, Mover, Omen, ProjectedFaction, ProjectedSettlement, RelationKind } from '../contracts/map.ts';
import { div } from './util.ts';
import { t, type Tuning, DEFAULT_SIM_TUNING } from './tuning.ts';
import { yearPart } from './clock.ts';
import { roadOf } from './journeys.ts';
import { factionNews } from './news/index.ts';
import { tellNews } from '../text/news.ts';

const WATCHED: Knowledge = 3;
const KNOWN: Knowledge = 2;
const RUMOURED: Knowledge = 1;

/**
 * What `viewer` heard lately (news.ts): the same reports and rumours its council weighs, wrong or
 * not, newest first.
 */
export function heardBy(w: World, viewer: number, T: Tuning = DEFAULT_SIM_TUNING): HeardItem[] {
  const items = factionNews(w, viewer, { sinceYear: w.year - t(T, 'projection.heardYears') }).slice(0, t(T, 'projection.heardMax'));
  // Told for this house from the line bank (docs/19): the words are chosen here, not stored.
  const told = tellNews(w, viewer, items, T);
  return items.map((n, i) => ({
      id: n.id,
      kind: n.kind,
      year: n.year,
      heard: n.heardYear,
      county: n.county >= 0 ? n.county : null,
      person: n.subjectPerson >= 0 ? n.subjectPerson : null,
      faction: n.subjectFaction >= 0 ? n.subjectFaction : null,
      rank: n.perceivedRank >= 0 ? n.perceivedRank : null,
      farBeyond: n.farBeyond,
      certainty: n.certainty,
      hops: n.hops,
      text: told[i].text,
    }));
}

/** Per county: what `viewer`'s people know of it. */
/** `homes`: where the viewer's people are, if the caller already knows (it saves a pass over the living). */
export function knowledgeOf(w: World, viewer: number, T: Tuning = DEFAULT_SIM_TUNING, homes?: Iterable<number>): Knowledge[] {
  const k: Knowledge[] = w.counties.map(() => 0);
  const raise = (c: number, level: Knowledge) => {
    if (k[c] < level) k[c] = level;
  };
  const f = w.factions[viewer];
  // Watched: where we hold land or have people.
  for (const c of w.counties) if (c.owner === viewer) raise(c.id, WATCHED);
  if (homes) for (const c of homes) raise(c, WATCHED);
  else for (const p of w.living) if (p.died < 0 && p.faction === viewer) raise(p.county, WATCHED);
  // Known: next to what we watch; where we fought lately; the lands of allies and in-laws, who tell us.
  for (const c of w.counties) if (k[c.id] === WATCHED) for (const nb of w.adjacency[c.id]) raise(nb, KNOWN);
  const recent = w.year - t(T, 'knowledge.battleYears');
  for (let i = w.chronicle.length - 1; i >= 0 && w.chronicle[i].year >= recent; i--) {
    const e = w.chronicle[i];
    if (e.county >= 0 && e.factions.includes(viewer)) raise(e.county, KNOWN);
  }
  const friends = Object.entries(f.relations)
    .filter(([, r]) => r.alliance || r.marriages > 0)
    .map(([id]) => Number(id));
  for (const c of w.counties) if (c.owner >= 0 && friends.includes(c.owner)) raise(c.id, KNOWN);
  // Rumoured: a step further than what we know, and the lands of any faction we know.
  const known = k.map((v) => v >= KNOWN);
  for (let c = 0; c < k.length; c++) if (known[c]) for (const nb of w.adjacency[c]) raise(nb, RUMOURED);
  const heardOf = new Set<number>();
  for (let c = 0; c < k.length; c++) if (known[c] && w.counties[c].owner >= 0) heardOf.add(w.counties[c].owner);
  for (const c of w.counties) if (c.owner >= 0 && heardOf.has(c.owner)) raise(c.id, RUMOURED);
  return k;
}

const SETTLEMENT = (w: World, county: number): ProjectedSettlement['kind'] => {
  const owner = w.counties[county].owner;
  const f = owner >= 0 ? w.factions[owner] : null;
  if (f && f.seat === county) return f.kind === 'order' ? 'order_hall' : f.kind === 'company' ? 'fortress' : 'town';
  const m = w.counties[county].populace;
  return m >= 60000 ? 'city' : m >= 20000 ? 'town' : 'village';
};

/** How faction `a` stands with `b`, as one word for the map and the screens. */
export function relationKind(w: World, a: number, b: number, T: Tuning): RelationKind | null {
  const r = w.factions[a].relations[b];
  if (!r) return null;
  if (r.war) return 'war';
  if (r.value <= t(T, 'relation.feudFloor')) return 'feud';
  if (r.alliance) return 'alliance';
  if (r.truceUntil >= w.year) return 'truce';
  if (r.marriages > 0 && r.value > 0) return 'marriage';
  return null;
}

export function projectFor(w: World, viewer: number, T: Tuning = DEFAULT_SIM_TUNING): MapProjection {
  const knowledge = knowledgeOf(w, viewer, T);
  const owners = w.counties.map((c) => (knowledge[c.id] >= RUMOURED && c.owner >= 0 ? c.owner : null));

  // Factions: ourselves, those holding land we know of, and those we deal with.
  const seen = new Set<number>([viewer]);
  for (const o of owners) if (o !== null) seen.add(o);
  for (const id of Object.keys(w.factions[viewer].relations)) if (w.factions[Number(id)].ended < 0) seen.add(Number(id));
  const ids = [...seen].filter((id) => w.factions[id].ended < 0).sort((a, b) => a - b);
  const factions: ProjectedFaction[] = ids.map((id) => {
    const f = w.factions[id];
    return { id, name: f.name, kind: f.kind, colour: f.colour, seat: f.seat >= 0 && knowledge[f.seat] >= RUMOURED ? f.seat : null, isPlayer: f.isPlayer };
  });

  // Relations: all of ours; between others, only what shows where we can see (open war and alliance).
  const relations: MapProjection['relations'] = [];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = [ids[i], ids[j]];
      const kind = relationKind(w, a, b, T);
      if (!kind) continue;
      const ours = a === viewer || b === viewer;
      const visible = kind === 'war' || kind === 'alliance';
      const near = owners.some((o, c) => (o === a || o === b) && knowledge[c] >= KNOWN);
      if (ours || (visible && near)) relations.push({ a, b, kind });
    }

  // One settlement per county we have heard of; numbers are as exact as our knowledge.
  const settlements: ProjectedSettlement[] = [];
  for (const c of w.counties) {
    const k = knowledge[c.id];
    if (k < RUMOURED) continue;
    const step = k >= WATCHED ? 10 : k >= KNOWN ? 100 : 1000;
    settlements.push({ id: c.id, county: c.id, name: w.geo.counties[c.id].name, kind: SETTLEMENT(w, c.id), population: div(c.populace + div(step, 2), step) * step, owner: owners[c.id] });
  }

  // Omens: what happened lately where we can see, and the great signs everyone sees.
  const omens: Omen[] = [];
  const greatRank = t(T, 'chronicle.greatRank');
  const since = w.year - 1;
  let first = w.chronicle.length;
  while (first > 0 && w.chronicle[first - 1].year >= since) first--;
  for (const e of w.chronicle.slice(first)) {
    if (e.county < 0) continue;
    const visible = knowledge[e.county] >= KNOWN || e.notability >= 3;
    if (!visible) continue;
    const person = e.people.length ? w.people[e.people[0]] : null;
    const great = !!person && person.rank >= greatRank;
    const intensity = person && person.rank > greatRank ? 3 : 2;
    if (e.kind === 'rise' && great) omens.push({ county: e.county, kind: 'rise', intensity });
    else if (e.kind.startsWith('death.') && great) omens.push({ county: e.county, kind: 'death_of_a_great', intensity });
    else if (e.kind === 'battle.won' || e.kind === 'battle.lost' || e.kind === 'raid' || e.kind === 'raid.repelled') omens.push({ county: e.county, kind: 'battle', intensity: e.notability >= 2 ? 2 : 1 });
  }

  // Travellers on the road (journeys.ts): our own wherever they are, all the way to where they
  // are going; strangers only where we watch, and only the road they are on, with no colours.
  const movers: Mover[] = [];
  for (const p of w.living) {
    if (!p.journey || p.died >= 0) continue;
    const own = p.faction === viewer;
    if (!own && knowledge[p.county] < WATCHED) continue;
    const road = roadOf(w, T, p, own);
    if (road) movers.push({ id: p.id, kind: 'traveller', faction: own ? viewer : null, path: road.path, progress: road.progress });
  }

  const heard = heardBy(w, viewer, T);

  // Layers the game defines; the map draws them without knowing what they mean.
  const ours = w.factions[viewer].relations;
  const layers: MapLayer[] = [
    {
      id: 'unrest',
      label: 'Unrest',
      values: w.counties.map((c) => (knowledge[c.id] >= KNOWN ? c.unrest : null)),
      palette: 'sequential',
      legend: [
        { value: 0, label: 'Calm' },
        { value: 100, label: 'Rising' },
      ],
    },
    {
      id: 'minerals',
      label: 'Known ore and stone',
      values: w.counties.map((c) => (knowledge[c.id] >= WATCHED ? w.geo.counties[c.id].minerals : null)),
      palette: 'sequential',
      legend: [
        { value: 0, label: 'None to speak of' },
        { value: 100, label: 'Rich' },
      ],
    },
    {
      id: 'standing',
      label: 'How we stand with the owner',
      values: owners.map((o) => (o === null ? null : o === viewer ? 100 : div((ours[o]?.value ?? 0) + 100, 2))),
      palette: 'diverging',
      legend: [
        { value: 0, label: 'Blood feud' },
        { value: 50, label: 'Strangers' },
        { value: 100, label: 'Our own and sworn allies' },
      ],
    },
  ];

  return { year: w.year, term: yearPart(w.tick), owners, factions, relations, settlements, movers, omens, knowledge, layers, heard, focus: null };
}
