// E3: Save and load a world (docs/11-engine-brief.md §2 E3).
//
// Browser-safe (zero Node imports). Preserves every part of World state, including
// geography (`w.geo`) and news (`w.news`). Omits `w.living` from the serialized people
// payload and stores only `livingIds` so people are never duplicated and `loadWorld`
// restores exact object references (`loaded.living[i] === loaded.people[id]`), even
// for mid-year saves before tick 0 prunes newly dead people.
// Caches keyed by `w.geo` (src/sim/reach.ts WeakMaps) are never saved and rebuild on demand.
//
// E5: a compressed form (`saveCompressed`, `loadCompressed`) with the standard gzip streams,
// which Node 22 and phone web views both have, and `autosaveDue` for the game loop. The map's
// county raster is saved as a plain list and comes back as an `Int16Array`; older saves that
// wrote it as an object with numeric keys still load.

import type { World } from '../sim/types.ts';
import { TICKS_PER_YEAR } from '../sim/types.ts';

export const SAVE_VERSION = 1;

export interface SaveEnvelope {
  version: number;
  livingIds: number[];
  world: Omit<World, 'living'>;
}

/** Serialize a world to a versioned JSON string without mutating `w`. */
export function saveWorld(w: World): string {
  const { living, ...rest } = w;
  // A typed array would be written as an object with numeric keys; a list is less than half the size.
  const raster = rest.geo?.raster;
  const world = raster && ArrayBuffer.isView(raster) ? { ...rest, geo: { ...rest.geo, raster: Array.from(raster) } } : rest;
  const payload: SaveEnvelope = {
    version: SAVE_VERSION,
    livingIds: living.map((p) => p.id),
    world: world as Omit<World, 'living'>,
  };
  return JSON.stringify(payload);
}

/** The county raster as the map made it, from a list (this format) or numeric keys (older saves). */
function restoreRaster(world: World): void {
  const geo = world.geo as World['geo'] & { raster?: unknown };
  const raw = geo.raster;
  if (raw === undefined || raw === null || raw instanceof Int16Array) return;
  const n = geo.width * geo.height;
  if (!Number.isInteger(n) || n <= 0 || typeof raw !== 'object') throw new Error('Invalid save file: unreadable county raster');
  const cells = raw as ArrayLike<unknown> & Record<string, unknown>;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const v = Array.isArray(raw) ? raw[i] : cells[i];
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`Invalid save file: county raster cell ${i} is not a whole number`);
    out[i] = v;
  }
  geo.raster = out;
}

/** Parse a versioned save string and reconstruct a live `World` with intact `w.living` references. */
export function loadWorld(text: string): World {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid save file: malformed JSON (${err instanceof Error ? err.message : String(err)})`);
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid save file: expected a JSON object');
  }

  const env = raw as Partial<SaveEnvelope>;
  if (typeof env.version !== 'number') {
    throw new Error('Invalid save file: missing numeric version');
  }
  if (env.version !== SAVE_VERSION) {
    throw new Error(`Unsupported save version: got ${env.version}, expected ${SAVE_VERSION}`);
  }
  if (!Array.isArray(env.livingIds)) {
    throw new Error('Invalid save file: missing livingIds array');
  }
  if (!env.world || typeof env.world !== 'object' || Array.isArray(env.world)) {
    throw new Error('Invalid save file: missing world object');
  }

  const world = env.world as World;
  if (!Array.isArray(world.people) || !Array.isArray(world.factions) || !Array.isArray(world.counties)) {
    throw new Error('Invalid save file: world is missing core arrays (people, factions, counties)');
  }
  if (!world.geo || !Array.isArray(world.geo.counties) || !Array.isArray(world.geo.edges)) {
    throw new Error('Invalid save file: world is missing geography (geo)');
  }

  const living = new Array(env.livingIds.length);
  for (let i = 0; i < env.livingIds.length; i++) {
    const id = env.livingIds[i];
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= world.people.length) {
      throw new Error(`Invalid save file: livingIds[${i}] = ${String(id)} is out of range`);
    }
    const person = world.people[id];
    if (!person || person.id !== id) {
      throw new Error(`Invalid save file: people[${id}] does not match id ${id}`);
    }
    living[i] = person;
  }

  restoreRaster(world);
  world.living = living;
  return world;
}

// ------------------------------------------------------------------ E5: compressed saves

/** Bytes through a compression stream, start to end. */
async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const done = writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close());
  done.catch(() => {}); // a bad input fails on both sides; the reading side reports it
  const out = new Uint8Array(await new Response(stream.readable).arrayBuffer());
  await done;
  return out;
}

/**
 * A save as gzip bytes. The world is read at once, before anything is awaited, so a world
 * that goes on running while the bytes are compressed is saved as it was when this was called.
 */
export function saveCompressed(w: World): Promise<Uint8Array> {
  const text = new TextEncoder().encode(saveWorld(w));
  return through(text, new CompressionStream('gzip'));
}

/** A world back from `saveCompressed` bytes. */
export async function loadCompressed(bytes: Uint8Array): Promise<World> {
  let text: string;
  try {
    text = new TextDecoder().decode(await through(bytes, new DecompressionStream('gzip')));
  } catch (err) {
    throw new Error(`Invalid save file: not a compressed save (${err instanceof Error ? err.message : String(err)})`);
  }
  return loadWorld(text);
}

/** True at the turn of each year (the tick that ends a year), and never before the first year has run. */
export function autosaveDue(w: World): boolean {
  return w.tick > 0 && w.tick % TICKS_PER_YEAR === 0;
}

/** Bytes as base64 text, for storage that keeps only text (a browser's localStorage). */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes back from `bytesToBase64` text. */
export function base64ToBytes(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
