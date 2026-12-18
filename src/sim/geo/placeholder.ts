// A crude placeholder geography that honours the map contract
// (src/contracts/map.ts, docs/04 §2). It lets the simulation run before the
// map agent's real generator exists; when that passes its M1 tests, the
// simulation switches to it and nothing else changes.
//
// Integer math only, seeded, headless.

import type { BiomeId, County, Edge, Geography, Landmark, LandmarkKind, Region, Relief, RiverSize } from '../../contracts/map.ts';
import { GEOGRAPHY_VERSION } from '../../contracts/map.ts';
import { cursor, rand, isqrt, div, clamp } from '../util.ts';
import { placeName, regionName } from '../names.ts';

export interface PlaceholderOptions {
  width?: number;
  height?: number;
  counties?: number;
  regions?: number;
  landPercent?: number;
}

const N4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Smooth integer value noise in 0..1000 from a hashed lattice. */
function valueNoise(seed: number, level: string, x: number, y: number, cell: number): number {
  const gx = div(x, cell);
  const gy = div(y, cell);
  const fx = div((x - gx * cell) * 1000, cell);
  const fy = div((y - gy * cell) * 1000, cell);
  const at = (i: number, j: number) => rand(seed, 'GEO/noise', level, i, j) % 1001;
  const sx = div(fx * fx * (3000 - 2 * fx), 1000000); // smoothstep, 0..1000
  const sy = div(fy * fy * (3000 - 2 * fy), 1000000);
  const top = at(gx, gy) * (1000 - sx) + at(gx + 1, gy) * sx;
  const bottom = at(gx, gy + 1) * (1000 - sx) + at(gx + 1, gy + 1) * sx;
  return div(div(top * (1000 - sy) + bottom * sy, 1000), 1000);
}

function percentile(values: number[], pct: number): number {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[clamp(div(sorted.length * pct, 100), 0, sorted.length - 1)];
}

export function generatePlaceholderGeography(seed: number, options: PlaceholderOptions = {}): Geography {
  const W = options.width ?? 72;
  const H = options.height ?? 54;
  const wanted = options.counties ?? 75;
  const regionCount = options.regions ?? 3;
  const landPercent = options.landPercent ?? 78;
  const n = W * H;
  const idx = (x: number, y: number) => y * W + x;

  // ---- elevation: three octaves, sea pushed toward one random edge
  const c = cursor(seed, 'GEO/shape');
  const seaSide = c.below(4); // 0 east, 1 west, 2 south, 3 north
  const elev = new Int32Array(n);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let e = 4 * valueNoise(seed, 'a', x, y, 18) + 2 * valueNoise(seed, 'b', x, y, 9) + valueNoise(seed, 'c', x, y, 4);
      e = div(e, 7);
      const t = seaSide === 0 ? div(x * 1000, W) : seaSide === 1 ? div((W - 1 - x) * 1000, W) : seaSide === 2 ? div(y * 1000, H) : div((H - 1 - y) * 1000, H);
      e -= div(t * t, 4000); // up to -250 at the sea side
      const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (edge < 3) e -= (3 - edge) * 120;
      elev[idx(x, y)] = e;
    }
  const sea = percentile(Array.from(elev), 100 - landPercent);
  const land = new Uint8Array(n);
  for (let i = 0; i < n; i++) land[i] = elev[i] > sea ? 1 : 0;
  // Keep only the largest landmass, so the graph is connected without sea links.
  {
    const comp = new Int32Array(n).fill(-1);
    let best = -1;
    let bestSize = 0;
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (!land[i] || comp[i] >= 0) continue;
      const stack = [i];
      comp[i] = k;
      let size = 0;
      while (stack.length) {
        const cur = stack.pop()!;
        size++;
        const cx = cur % W;
        const cy = div(cur, W);
        for (const [dx, dy] of N4) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = idx(nx, ny);
          if (land[j] && comp[j] < 0) {
            comp[j] = k;
            stack.push(j);
          }
        }
      }
      if (size > bestSize) {
        bestSize = size;
        best = k;
      }
      k++;
    }
    for (let i = 0; i < n; i++) if (land[i] && comp[i] !== best) land[i] = 0;
  }
  const landCells: number[] = [];
  for (let i = 0; i < n; i++) if (land[i]) landCells.push(i);
  const landElev = landCells.map((i) => elev[i]);
  const hills = percentile(landElev, 55);
  const mountains = percentile(landElev, 80);
  const peaks = percentile(landElev, 94);
  const reliefOf = (i: number): Relief => (elev[i] >= peaks ? 3 : elev[i] >= mountains ? 2 : elev[i] >= hills ? 1 : 0);
  const metres = (i: number) => clamp(div((elev[i] - sea) * 3000, Math.max(1, peaks + 60 - sea)), 0, 4000);

  // ---- rivers: steepest descent from high cells to the sea
  const flow = new Int32Array(n);
  const sources = landCells.filter((i) => reliefOf(i) >= 2 && rand(seed, 'GEO/spring', i) % 100 < 6);
  for (const s of sources) {
    let cur = s;
    for (let step = 0; step < W + H; step++) {
      flow[cur]++;
      const cx = cur % W;
      const cy = div(cur, W);
      let next = -1;
      let lowest = elev[cur];
      for (const [dx, dy] of N4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = idx(nx, ny);
        if (elev[j] < lowest) {
          lowest = elev[j];
          next = j;
        }
      }
      if (next < 0 || !land[next]) break;
      cur = next;
    }
  }
  const riverSize = (i: number): RiverSize => (flow[i] >= 6 ? 3 : flow[i] >= 3 ? 2 : flow[i] >= 1 ? 1 : 0);

  // ---- climate
  const temperature = new Int32Array(n);
  const moisture = new Int32Array(n);
  const coldNorth = rand(seed, 'GEO/climate') % 2 === 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      const lat = coldNorth ? y : H - 1 - y;
      temperature[i] = clamp(15 + div(lat * 70, H) - div(metres(i), 60), 0, 100);
      moisture[i] = clamp(div(valueNoise(seed, 'm', x, y, 12), 10) + (flow[i] ? 20 : 0), 0, 100);
    }
  const BIOMES: BiomeId[] = ['deep_ocean', 'shallow_water', 'ice_sea', 'beach', 'marsh', 'grassland', 'temperate_forest', 'taiga', 'tundra', 'desert', 'jungle', 'highland', 'alpine_rock', 'snow_peak', 'volcanic_ash'];
  const biomeOf = (i: number): BiomeId => {
    const r = reliefOf(i);
    const t = temperature[i];
    const m = moisture[i];
    if (r === 3) return t < 25 ? 'snow_peak' : 'alpine_rock';
    if (r === 2) return 'highland';
    if (t < 20) return m > 45 ? 'taiga' : 'tundra';
    if (m > 82 && r === 0) return 'marsh';
    if (t > 70) return m > 55 ? 'jungle' : m < 25 ? 'desert' : 'grassland';
    if (m < 22) return 'desert';
    return m > 50 ? 'temperate_forest' : 'grassland';
  };

  // ---- counties: spaced seeds, then growth that prefers low ground (ridges become borders)
  const minGap2 = div(landCells.length * 55, wanted * 100); // squared distance between seeds
  const seeds: number[] = [];
  const pick = cursor(seed, 'GEO/counties');
  for (let attempt = 0; attempt < wanted * 60 && seeds.length < wanted; attempt++) {
    const cand = landCells[pick.below(landCells.length)];
    const x = cand % W;
    const y = div(cand, W);
    if (seeds.every((s) => (s % W - x) ** 2 + (div(s, W) - y) ** 2 >= minGap2)) seeds.push(cand);
  }
  seeds.sort((a, b) => a - b); // row-major: stable ids by position
  const owner = new Int32Array(n).fill(-1);
  const dist = new Int32Array(n).fill(0x3fffffff);
  // Bucket queue Dijkstra; cost of entering a cell grows with relief.
  const buckets: number[][] = [];
  const push = (d: number, cell: number) => (buckets[d] ??= []).push(cell);
  seeds.forEach((s, k) => {
    owner[s] = k;
    dist[s] = 0;
    push(0, s);
  });
  for (let d = 0; d < buckets.length; d++) {
    const b = buckets[d];
    if (!b) continue;
    for (let q = 0; q < b.length; q++) {
      const cur = b[q];
      if (dist[cur] !== d) continue;
      const cx = cur % W;
      const cy = div(cur, W);
      for (const [dx, dy] of N4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = idx(nx, ny);
        if (!land[j]) continue;
        const nd = d + 2 + 2 * reliefOf(j) + (riverSize(j) >= 2 ? 2 : 0);
        if (nd < dist[j] || (nd === dist[j] && owner[cur] < owner[j])) {
          dist[j] = nd;
          owner[j] = owner[cur];
          push(nd, j);
        }
      }
    }
  }

  // ---- county facts
  const k = seeds.length;
  const cells: number[][] = Array.from({ length: k }, () => []);
  for (const i of landCells) if (owner[i] >= 0) cells[owner[i]].push(i);
  const counties: County[] = [];
  const landmarks: Landmark[] = [];
  const names = new Set<string>();
  for (let id = 0; id < k; id++) {
    const list = cells[id];
    let sx = 0;
    let sy = 0;
    let se = 0;
    let st = 0;
    let sm = 0;
    let sr = 0;
    let coastal = false;
    let river: RiverSize = 0;
    const mix: Partial<Record<BiomeId, number>> = {};
    for (const i of list) {
      sx += i % W;
      sy += div(i, W);
      se += metres(i);
      st += temperature[i];
      sm += moisture[i];
      sr += reliefOf(i);
      const rs = riverSize(i);
      if (rs > river) river = rs;
      const b = biomeOf(i);
      mix[b] = (mix[b] ?? 0) + 1;
      const cx = i % W;
      const cy = div(i, W);
      for (const [dx, dy] of N4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && !land[idx(nx, ny)]) coastal = true;
      }
    }
    const a = list.length;
    // The label point is the county's own cell nearest its centroid.
    const mx = div(sx, a);
    const my = div(sy, a);
    let centre = list[0];
    for (const i of list) if ((i % W - mx) ** 2 + (div(i, W) - my) ** 2 < (centre % W - mx) ** 2 + (div(centre, W) - my) ** 2) centre = i;
    let dominant: BiomeId = 'grassland';
    let dominantCount = -1;
    const biomeMix: Partial<Record<BiomeId, number>> = {};
    for (const b of BIOMES) {
      const cnt = mix[b] ?? 0;
      if (!cnt) continue;
      biomeMix[b] = div(cnt * 100, a);
      if (cnt > dominantCount) {
        dominant = b;
        dominantCount = cnt;
      }
    }
    const relief = clamp(div(sr * 10 + 5 * a, 10 * a), 0, 3) as Relief;
    const moist = div(sm, a);
    const temp = div(st, a);
    const forestShare = (biomeMix.temperate_forest ?? 0) + (biomeMix.taiga ?? 0) + (biomeMix.jungle ?? 0);
    const fertility = clamp(70 - relief * 18 + (river ? 10 + river * 5 : 0) + (coastal ? 5 : 0) - (biomeMix.desert ?? 0) - div(biomeMix.tundra ?? 0, 2) - div(Math.abs(moist - 55), 3) - div(Math.abs(temp - 55), 3), 3, 100);
    let name = '';
    for (let t = 0; !name || names.has(name); t++) name = placeName(seed, 'county', id, t);
    names.add(name);
    const county: County = {
      id,
      name,
      region: 0,
      x: centre % W,
      y: div(centre, W),
      area: a,
      elevation: div(se, a),
      relief,
      biome: dominant,
      biomeMix,
      temperature: temp,
      moisture: moist,
      fertility,
      forest: clamp(forestShare, 0, 100),
      minerals: clamp(10 + relief * 25 + (rand(seed, 'GEO/ore', id) % 15), 0, 100),
      coastal,
      river,
      lake: false,
      landmarks: [],
    };
    // Landmarks: the county's highest point if it is a peak, plus rarer features.
    const lc = cursor(seed, 'GEO/landmarks', id);
    const add = (kind: LandmarkKind, cell: number) => {
      const lm: Landmark = { id: `lm-${landmarks.length}`, kind, county: id, x: cell % W, y: div(cell, W) };
      landmarks.push(lm);
      county.landmarks.push(lm.id);
    };
    let high = list[0];
    for (const i of list) if (elev[i] > elev[high]) high = i;
    if (reliefOf(high) === 3) add('peak', high);
    if (relief >= 2 && lc.chance(30)) add('cave', lc.pick(list));
    if (relief >= 1 && lc.chance(15)) add('hot_spring', lc.pick(list));
    if (river >= 2 && relief >= 1 && lc.chance(35)) add('waterfall', lc.pick(list.filter((i) => flow[i] > 0)));
    if (relief >= 2 && lc.chance(20)) add('gorge', lc.pick(list));
    if (forestShare >= 60 && lc.chance(30)) add('ancient_forest', lc.pick(list));
    if (relief >= 2 && temp > 50 && lc.chance(6)) add('volcano', high);
    counties.push(county);
  }

  // ---- edges
  const border = new Map<number, { cells: number; mountain: number; river: number }>();
  for (const i of landCells) {
    const a = owner[i];
    const cx = i % W;
    const cy = div(i, W);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= W || ny >= H) continue;
      const j = idx(nx, ny);
      const b = owner[j];
      if (!land[j] || b === a || b < 0 || a < 0) continue;
      const key = Math.min(a, b) * 65536 + Math.max(a, b);
      const e = border.get(key) ?? { cells: 0, mountain: 0, river: 0 };
      e.cells++;
      if (reliefOf(i) >= 2 && reliefOf(j) >= 2) e.mountain++;
      if (riverSize(i) >= 2 || riverSize(j) >= 2) e.river++;
      border.set(key, e);
    }
  }
  const edges: Edge[] = [];
  for (const [key, e] of [...border.entries()].sort((p, q) => p[0] - q[0])) {
    const a = Math.floor(key / 65536);
    const b = key % 65536;
    const ca = counties[a];
    const cb = counties[b];
    const d = isqrt((ca.x - cb.x) ** 2 + (ca.y - cb.y) ** 2);
    const kind = e.mountain * 2 > e.cells ? 'pass' : e.river * 2 > e.cells ? 'river' : 'land';
    const terrain = 2 + ca.relief + cb.relief + (kind === 'pass' ? 3 : 0);
    edges.push({ a, b, kind, days: Math.max(1, div(d * terrain, 4)), border: e.cells });
  }

  // ---- regions (circuits): grow from far-apart counties, one county at a time each
  const adj: number[][] = Array.from({ length: k }, () => []);
  for (const e of edges) {
    adj[e.a].push(e.b);
    adj[e.b].push(e.a);
  }
  // Each circuit is a breadth-first chunk grown from the far end of what is
  // left, so circuits are contiguous and about the same size.
  const hops = (from: number, allowed: (id: number) => boolean): number[] => {
    const d = new Array(k).fill(-1);
    d[from] = 0;
    const q = [from];
    for (let qi = 0; qi < q.length; qi++) for (const nb of adj[q[qi]].slice().sort((p, r) => p - r)) if (d[nb] < 0 && allowed(nb)) (d[nb] = d[q[qi]] + 1), q.push(nb);
    return d;
  };
  const regionOf = new Int32Array(k).fill(-1);
  const R = Math.min(regionCount, k);
  let anchor = 0;
  for (let r = 0; r < R - 1; r++) {
    const free = (id: number) => regionOf[id] < 0;
    const dA = hops(anchor, () => true);
    let start = -1;
    for (let id = 0; id < k; id++) if (free(id) && (start < 0 || dA[id] > dA[start])) start = id;
    const d = hops(start, free);
    const order = [...Array(k).keys()].filter((id) => d[id] >= 0).sort((p, q) => d[p] - d[q] || p - q);
    for (const id of order.slice(0, div(k, R))) regionOf[id] = r;
    anchor = start;
  }
  for (let id = 0; id < k; id++) if (regionOf[id] < 0) regionOf[id] = R - 1;
  // Fold stray pieces of a circuit into the neighbouring circuit they touch most.
  for (let r = 0; r < R; r++) {
    const members = [...Array(k).keys()].filter((id) => regionOf[id] === r);
    const comps: number[][] = [];
    const seen = new Set<number>();
    for (const m of members) {
      if (seen.has(m)) continue;
      const dd = hops(m, (id) => regionOf[id] === r);
      const comp = members.filter((id) => dd[id] >= 0);
      comp.forEach((id) => seen.add(id));
      comps.push(comp);
    }
    comps.sort((p, q) => q.length - p.length || p[0] - q[0]);
    for (const comp of comps.slice(1)) {
      const touch = new Array(R).fill(0);
      for (const id of comp) for (const nb of adj[id]) if (regionOf[nb] !== r) touch[regionOf[nb]]++;
      let to = 0;
      for (let t = 1; t < R; t++) if (touch[t] > touch[to]) to = t;
      for (const id of comp) regionOf[id] = to;
    }
  }
  const regions: Region[] = Array.from({ length: R }, (_, r) => ({ id: r, name: regionName(seed, r), counties: [] as number[] }));
  for (let id = 0; id < k; id++) {
    const r = regionOf[id] < 0 ? 0 : regionOf[id];
    counties[id].region = r;
    regions[r].counties.push(id);
  }

  const raster = new Int16Array(n).fill(-1);
  for (const i of landCells) raster[i] = owner[i];
  return { version: GEOGRAPHY_VERSION, generator: 'placeholder/geo-1', seed: seed >>> 0, width: W, height: H, counties, edges, regions, landmarks, raster };
}
