// The contract between the simulation and the map (docs/04-map-requirements.md).
//
// Owned by the simulation side. The map agent codes against it and proposes
// changes in docs/map-notes.md; it does not edit this file.
//
// Two flows, nothing else:
//   1. Geography: map generator -> simulation, ONCE per world. Integer-only,
//      stored in the save. It is the only thing the map ever gives the
//      simulation, apart from player intents (MapEvent).
//   2. MapProjection: simulation -> renderer, every tick (or on change).
//      It carries only what the player's faction knows. The renderer never
//      receives hidden truth, so it can never leak it.
//
// Erasable TypeScript only (no enums, namespaces or parameter properties):
// Node 22.18+ runs it directly.

// ----------------------------------------------------------------- geography

export const GEOGRAPHY_VERSION = 1;

/** Biome ids follow ATLAS's BIOMES table (Map-Generator src/core/terrain.js). */
export type BiomeId =
  | 'deep_ocean' | 'shallow_water' | 'ice_sea' | 'beach' | 'marsh' | 'grassland' | 'temperate_forest'
  | 'taiga' | 'tundra' | 'desert' | 'jungle' | 'highland' | 'alpine_rock' | 'snow_peak' | 'volcanic_ash';

/** 0 flat, 1 hills, 2 mountains, 3 high peaks. */
export type Relief = 0 | 1 | 2 | 3;

/** 0 none, 1 stream, 2 river, 3 great river. */
export type RiverSize = 0 | 1 | 2 | 3;

export type LandmarkKind =
  | 'peak' | 'waterfall' | 'gorge' | 'cave' | 'hot_spring' | 'lake' | 'volcano' | 'ancient_forest' | 'cliff' | 'island' | 'pass';

export interface Landmark {
  id: string; // stable within the world, e.g. "lm-17"
  kind: LandmarkKind;
  county: number;
  x: number; // grid coordinates, integers
  y: number;
  name?: string; // seeded placeholder name; the game may rename
}

/**
 * A county: the smallest unit of territory (Crusader Kings-style). The
 * partition is fixed for the life of a world. Ownership changes recolour
 * counties; they never redraw or renumber them.
 */
export interface County {
  id: number; // index in Geography.counties, 0..n-1, stable for the world's life
  name: string; // seeded placeholder name
  region: number; // index in Geography.regions
  x: number; // label/centre point, grid coordinates
  y: number;
  area: number; // land cells in the county
  elevation: number; // mean, metres
  relief: Relief;
  biome: BiomeId; // dominant
  biomeMix: Partial<Record<BiomeId, number>>; // percent of land cells, sums to ~100
  temperature: number; // 0 (frozen) .. 100 (tropical)
  moisture: number; // 0 (arid) .. 100 (soaked)
  fertility: number; // 0..100: how much food the land can grow
  forest: number; // 0..100: timber and forest cover
  minerals: number; // 0..100: ore and stone potential (more in mountains)
  coastal: boolean;
  river: RiverSize; // largest river crossing the county
  lake: boolean;
  landmarks: string[]; // Landmark ids inside this county
}

export type EdgeKind = 'land' | 'river' | 'pass' | 'sea';

/** Two counties you can travel between directly. Undirected: a < b. */
export interface Edge {
  a: number;
  b: number;
  kind: EdgeKind; // 'pass' crosses a mountain range; 'sea' joins coasts across water
  days: number; // travel time on foot for an ordinary traveller, whole days, >= 1
  border: number; // shared border length in cells (0 for sea links)
}

/** A circuit: a geographic grouping of about 25 counties (a basin, a range, an island). Not political. */
export interface Region {
  id: number;
  name: string;
  counties: number[];
}

export interface Geography {
  version: number; // GEOGRAPHY_VERSION
  generator: string; // e.g. "atlas@ac75e21/geo-1" or "placeholder/geo-1"
  seed: number; // uint32
  width: number; // grid the county raster and coordinates use
  height: number;
  counties: County[];
  edges: Edge[]; // sorted by (a, b)
  regions: Region[];
  landmarks: Landmark[];
  /**
   * County id per grid cell, row-major, -1 for water. Optional for the
   * simulation (it never needs it); the renderer uses it to draw borders.
   */
  raster?: Int16Array;
}

// ---------------------------------------------------------------- projection

export type RelationKind = 'war' | 'feud' | 'alliance' | 'vassal' | 'marriage' | 'truce' | 'trade';

export interface ProjectedFaction {
  id: number;
  name: string;
  kind: 'family' | 'order' | 'company' | 'dynasty' | 'cult' | 'other';
  colour: string; // "#rrggbb"
  seat: number | null; // county of its seat
  isPlayer: boolean;
}

export interface ProjectedSettlement {
  id: number;
  county: number;
  name: string;
  kind: 'city' | 'town' | 'village' | 'order_hall' | 'fortress' | 'market' | 'ruin';
  population: number; // people, rounded as the player knows it
  owner: number | null; // faction id
}

/** Something moving between counties: drawn along the edges of `path`. */
export interface Mover {
  id: number;
  kind: 'army' | 'envoy' | 'caravan' | 'travellers' | 'traveller' | 'refugees';
  faction: number | null;
  path: number[]; // county ids, consecutive ones joined by an Edge
  progress: number; // 0..1000 along the whole path
}

/** Something happening in a county that the player's people can see from afar. */
export interface Omen {
  county: number;
  kind: 'rise' | 'death_of_a_great' | 'battle' | 'wonder' | 'disaster' | 'festival';
  intensity: number; // 1..3
}

/**
 * Something the player's faction has heard: seen by its own people (hops 0) or passed on as
 * rumour. It is what reached them, not what happened: the rank, the place, even the person
 * may be wrong. The same list a council weighs (news.ts), newest first.
 */
export interface HeardItem {
  id: number; // stable for the world's life
  kind: string; // what happened, as heard: "rise.4", "duel.high", "secluded", "journey.passed"…
  year: number; // when it is said to have happened
  heard: number; // the year it reached us
  county: number | null; // where it is said to have happened
  person: number | null; // whom it is about, if named
  faction: number | null; // whose they are; may be a faction not in `factions`
  rank: number | null; // the rank they seemed to be (0 .. the ruleset's top); null if unknown
  farBeyond: boolean; // seemed far beyond the one who saw them
  certainty: number; // 0..100
  hops: number; // 0 seen by our own people; more is hearsay
  text: string; // as it was told
}

/** What the player's faction knows about each county. */
export type Knowledge = 0 | 1 | 2 | 3; // 0 unknown (black) · 1 rumoured · 2 known · 3 watched now

/**
 * A choropleth the game defines (influence, face, known resources…).
 * The map draws any of these without knowing what they mean.
 */
export interface MapLayer {
  id: string;
  label: string;
  /** One value per county; null = no data. Numeric layers use 0..100. */
  values: (number | string | null)[];
  palette: 'sequential' | 'diverging' | 'categorical';
  legend: { value: number | string; label: string; colour?: string }[];
}

export interface MapProjection {
  year: number;
  term: number; // where in the year, in 24ths (0 = the start of spring; sim/clock.ts yearPart); drives the season on the map
  owners: (number | null)[]; // faction id per county, null = unclaimed
  factions: ProjectedFaction[];
  relations: { a: number; b: number; kind: RelationKind }[]; // only those the player knows
  settlements: ProjectedSettlement[];
  movers: Mover[];
  omens: Omen[];
  knowledge: Knowledge[]; // per county
  layers: MapLayer[];
  heard?: HeardItem[]; // what we heard lately, newest first; optional for the renderer
  focus?: { county: number } | null; // a request to fly the camera somewhere
}

// -------------------------------------------------------------------- events

/** What the map reports back. These are intents; the game decides what they mean. */
export type MapEvent =
  | { type: 'countyTap'; county: number }
  | { type: 'countyLongPress'; county: number }
  | { type: 'settlementTap'; settlement: number }
  | { type: 'moverTap'; mover: number }
  | { type: 'pick'; county: number; purpose: string } // in pick mode, e.g. choosing an envoy's destination
  | { type: 'cameraIdle'; zoomTier: 'orbital' | 'regional' | 'local' | 'district' };
