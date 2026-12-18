import type { MapProjection, ProjectedSettlement } from '../contracts/map.ts';
import { createRng } from '../../vendor/atlas/src/core/rng.js';
import { intersectsRelief } from '../../vendor/atlas/src/renderer/webgl-renderer.js';
import { Atmosphere, hearths } from './atmosphere.ts';
import { district, distanceToStreet, unit, type Street } from './streets.ts';
import { centre, type Landscape, type Point } from './landscape.ts';
import { dwelling, models, type Building } from './models.ts';

export type Placement = {
  model: Building | keyof typeof models;
  x: number;
  z: number;
  y: number;
  yaw: number;
  size: number;
  tint: number;
  variant: number;
};
export interface InstanceBatch {
  mesh: Float32Array;
  rows: Float32Array;
  kind: number;
}
interface Camera {
  viewProj: Float32Array;
  distance: number;
  targetX: number;
  targetZ: number;
}

function ground(l: Landscape, x: number, z: number) {
  const t = l.world.terrain;
  return (
    Math.pow(
      Math.max(0, (t.sampleElevation(0.5 + x * 0.5, 0.5 + z * 0.5) - t.seaLevel) / (1 - t.seaLevel)),
      1.22,
    ) * 0.115
  );
}

// Plan in local units before submitting any geometry. Every facade has a
// street and a setback. The same lines reserve space, place doors and
// receive the pavement in the ground texture.
export function designTown(l: Landscape, s: ProjectedSettlement, watched: boolean) {
  const plan: Placement[] = [],
    streets: Street[] = [];
  if (s.population <= 0 || s.kind === 'ruin') return { plan, streets };
  const county = l.geo.counties[s.county],
    point = centre(l.geo, s.county);
  const cx = point.x * 2 - 1,
    cz = point.y * 2 - 1;
  const level = ground(l, cx, cz);
  const { local, rotate, turn } = district(l.geo.seed, s.county);
  const seed = l.geo.seed + '/site/' + s.id;
  const rng = createRng(seed),
    style = createRng(l.geo.seed + '/kiln/' + county.region);
  const tradition: Building[] = style.pick([
    ['lime', 'lime', 'plank', 'reed'],
    ['river', 'plank', 'river', 'lime'],
    ['reed', 'plank', 'reed', 'lime'],
  ]);
  const hall = s.kind === 'order_hall' || s.kind === 'fortress',
    city = s.kind === 'city';
  const count = Math.max(2, Math.min(106, Math.round(s.population / 1040)));
  const court = hall || (s.kind !== 'village' && count >= 10);
  const t = l.world.terrain;
  function world(p: Point) {
    const { x, y } = rotate(p);
    return { x: cx + x * unit, z: cz + y * unit };
  }
  function dry(p: Point) {
    const { x, z } = world(p);
    const u = 0.5 + x * 0.5,
      v = 0.5 + z * 0.5;
    return (
      l.ids[Math.floor(u * t.width) + Math.floor(v * t.height) * t.width] === s.county &&
      t.sampleRiver(u, v) < 0.12 &&
      Math.abs(ground(l, x, z) - level) < unit * 0.42
    );
  }
  function put(model: Placement['model'], x: number, y: number, size = 1, angle = 0, base = 0) {
    plan.push({
      model,
      ...world({ x, y }),
      y: level + base * unit,
      size: size * unit,
      yaw: turn + angle,
      tint: rng.range(0.87, 1.08),
      variant:
        rng.next() * (watched || (model in models && model !== 'awning' && model !== 'indigo') ? 1 : 0),
    });
  }
  if (court) {
    put('court', 0, 0);
    put(hall ? 'tower' : style.chance(0.42) ? 'lime' : 'hall', 0, -8, hall ? 1.32 : 1, 0, 0.32);
    put('gate', 0, 14.4, 1, 0, 0.19);
    for (const side of [-1, 1]) {
      put(style.pick(tradition), side * 11, 1, 0.76, (side * Math.PI) / 2, 0.22);
      put(side === 1 ? 'pine' : 'orchard', side * 6, 5, rng.range(8, 12), 0, 0.23);
    }
    put('well', -11, 18.3, 0.86);
    put('orchard', 13.5, 18.45, 12);
  } else {
    put(tradition[0], 0, -5);
    put('reed', 9, 3, 0.72, Math.PI / 2);
    put('orchard', -7, 4, 8);
  }

  // Follow the centreline at one local unit per sample. Only span a
  // channel when the entire crossing and both landings fit the shelf.
  const bridges: Point[] = [];
  function crossing(path: Point[]) {
    const chain: Point[] = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
      for (let j = 0; j < n; j++)
        chain.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n });
    }
    const wet = chain.map((p) => {
      const { x, z } = world(p);
      return t.sampleRiver(0.5 + x * 0.5, 0.5 + z * 0.5);
    });
    let start = 0;
    for (let i = 0; i < chain.length; i++) {
      if (wet[i] > 0.095) continue;
      if (
        i - start >= 9 &&
        wet[start] <= 0.095 &&
        dry(chain[i]) &&
        dry(chain[start]) &&
        wet.slice(start, i).some((d) => d > 0.57)
      ) {
        // Omit the shallow fringe leading around the corner of the
        // market. Only the open-water span needs an elevated deck.
        while (start < i - 4 && wet[start + 3] < 0.39) start++;
        const length = i - start;
        const bays = Math.round(length / 4);
        for (let j = 0; j < bays; j++) {
          const a = chain[start + Math.round((j * length) / bays)],
            b = chain[start + Math.round(((j + 1) * length) / bays)];
          const x = (a.x + b.x) * 0.5,
            y = (a.y + b.y) * 0.5;
          if (bridges.some((p) => Math.hypot(p.x - x, p.y - y) < 2.6)) continue;
          bridges.push({ x, y });
          put(
            'span',
            x,
            y,
            Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) / 4),
            Math.atan2(b.y - a.y, b.x - a.x),
            1.04 + 0.83 * Math.sin((Math.PI * (j + 0.5)) / bays),
          );
        }
      }
      start = i;
    }
  }
  const roads: Street[] = [];
  // Reserve every physical right of way. Only paint approaches known
  // to the current observer. This keeps the lots stable while scouting.
  for (const route of l.routes) {
    if (route.kind === 'sea' || (route.a !== s.county && route.b !== s.county)) continue;
    const points: Point[] = [];
    for (let i = 1; i < route.points.length; i++) {
      const p = local(route.points[route.a === s.county ? i : route.points.length - 1 - i], point);
      if (i === 1 && Math.hypot(p.x, p.y - 23) > 0.01) points.push({ x: 0, y: 23 });
      points.push(p);
      if (Math.hypot(p.x, p.y) > 144) break;
    }
    if (points.length < 2) continue;
    const street = { width: route.tier === 2 ? 2.45 : 3.85, points };
    roads.push(street);
    if (l.world.geopolitics.routes.includes(route)) streets.push(street);
  }

  const lots: (Point & { r: number })[] = [];
  if (court) lots.push({ x: -11, y: 18.3, r: 2.5 }, { x: 13.5, y: 18.45, r: 2.9 });
  const fronts: Street[] = [];
  function lane(width: number, ...line: number[][]) {
    const points = line.map(([x, y]) => ({ x, y }));
    if (!dry(points[0])) return;
    // Do not continue a suburban lane across a channel.
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2);
      for (let j = 1; j <= steps; j++) {
        const end = { x: a.x + ((b.x - a.x) * j) / steps, y: a.y + ((b.y - a.y) * j) / steps };
        if (!dry(end)) {
          points.splice(i, points.length - i, end);
          break;
        }
      }
    }
    const street = { points, width };
    fronts.push(street);
    streets.push(street);
    return street;
  }
  const span = Math.min(80, 34 + Math.sqrt(count) * 5);
  if (court) {
    lane(6, [0, 16], [0, 23]);
    const market = new Map<number, Street>();
    for (const sign of [-1, 1]) {
      const road = lane(
        5.3,
        [0, 23],
        [sign * 22, 23],
        [sign * 37, 23 + rng.range(-2, 3)],
        [sign * span, 23 + rng.range(-6, 8)],
      );
      if (road) market.set(sign, road);
    }
    for (const sign of [-1, 1])
      lane(3.35, [sign * 22, 23], [sign * 22, -21], [sign * rng.range(21, 27), -span * 0.78]);
    for (const sign of [-1, 1]) lane(3.5, [sign * 22, -21], [0, -21]);
    if (count > 16) {
      const offset = rng.pick([-1, 1]);
      for (const sign of [offset, -offset]) {
        const x = sign * rng.range(46, 53);
        const main = market.get(sign)?.points;
        if (!main || main.length < 4) continue;
        const start = main[Math.min(2, main.length - 1)];
        const end = main.at(-1)!;
        if (Math.abs(end.x) < Math.abs(x) || Math.abs(end.x - start.x) < 0.01) continue;
        const y = start.y + ((x - start.x) * (end.y - start.y)) / (end.x - start.x);
        lane(2.8, [x, y], [x + rng.range(-3, 4), -12], [x + rng.range(-5, 7), -span * rng.range(0.45, 0.84)]);
        lane(2.65, [x, y], [x + rng.range(-5, 5), span * rng.range(0.57, 0.98)]);
      }
      lane(3.65, [0, 23], [offset * 4, 45], [offset * 10, span * 0.97]);
      if (count > 34) {
        for (const sign of [-1, 1]) {
          lane(2.55, [offset * 4, 45], [sign * 28, 49], [sign * span * 0.8, rng.range(46, 58)]);
          lane(
            2.7,
            [sign * 22, -21],
            [sign * 39, rng.range(-23, -19)],
            [sign * span * 0.84, rng.range(-33, -17)],
          );
        }
      }
    }
  } else {
    lane(2.4, [0, 1], [0, 23]);
    for (const sign of [-1, 1]) lane(2.85, [0, 23], [sign * 19, 23], [sign * span, 23 + rng.range(-8, 8)]);
    if (count > 5) lane(2.3, [-19, 23], [-22, 2], [-27, -span * 0.6]);
  }
  function room(p: Point, r: number) {
    return (
      Math.hypot(p.x, p.y) + r < 103 &&
      Math.max(Math.abs(p.x), Math.abs(p.y)) > (court ? 16 : 10) + r &&
      dry(p) &&
      !lots.some((a) => (a.x - p.x) ** 2 + (a.y - p.y) ** 2 < (a.r + r) ** 2) &&
      !fronts.some((f) => distanceToStreet(p, f) < r) &&
      !roads.some((f) => distanceToStreet(p, f) < r)
    );
  }
  const service: Street[] = [];
  const backs: { p: Point; size: number; angle: number; kind: Building }[] = [];
  let built = 0;
  // Walk outward from the gate. Short, continuous terraces alternate
  // with open yards. A door always faces the tangent of its own lane.
  for (const street of [...fronts, ...roads]) {
    if (built >= count) break;
    const { points, width } = street;
    const market = court && width > 4;
    for (const side of [-1, 1]) {
      let along = rng.range(4.5, 7);
      for (let i = 1; i < points.length && built < count; i++) {
        const a = points[i - 1],
          b = points[i];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 0.1) continue;
        const dx = (b.x - a.x) / len,
          dy = (b.y - a.y) / len;
        const angle = Math.atan2(dy, dx) + (side > 0 ? Math.PI : 0);
        while (along < len && built < count) {
          const foot = { x: a.x + along * dx, y: a.y + along * dy };
          const size = rng.range(0.66, 0.88);
          const r = size * 6.9;
          const setback = r + width * 0.5 + (market ? 1.15 : rng.range(0.38, 2.4));
          const p = { x: foot.x - dy * side * setback, y: foot.y + dx * side * setback };
          if (!room(p, r) || !dry({ x: p.x - dy * side * 4, y: p.y + dx * side * 4 })) {
            along += 1.75;
            continue;
          }
          lots.push({ ...p, r });
          const kind: Building =
            city && (built === 0 || rng.chance(market ? 0.57 : 0.19)) ? 'loft' : rng.pick(tradition);
          const facing = angle + rng.range(-0.035, 0.035);
          put(kind, p.x, p.y, size, facing, 0.08);
          backs.push({ p, size, angle: facing, kind });
          if (market && kind !== 'reed') {
            put(rng.chance(0.51) ? 'awning' : 'indigo', p.x, p.y, size, facing, 0.08);
          } else if (rng.chance(0.73)) put('yard', p.x, p.y, size, facing, 0.07);
          service.push({ width: market ? 5.3 : 2.1, points: [p, foot] });
          built++;
          along += 2 * r + (court ? rng.range(0.6, 1.9) : rng.range(3, 8));
        }
        along -= len;
      }
    }
  }
  // Test rear plots after the frontages are occupied. Two small
  // reservations allow a narrow court along the full back wall.
  const craft = createRng(seed + '/joinery');
  const plaster = tradition.filter((m) => m === 'lime').length;
  for (const { p, size, angle, kind } of backs) {
    if (kind === 'lime' && craft.chance(0.42 + plaster * 0.21)) {
      put('firewall', p.x, p.y, size, angle, 0.08);
    }
    if (!craft.chance(0.65)) continue;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const rear = [-1, 1].map((side) => ({
      x: p.x + (side * 2.7 * c + 8.1 * s) * size,
      y: p.y + (side * 2.7 * s - 8.1 * c) * size,
    }));
    const r = 3.1 * size;
    const free = rear.every(
      (pt) =>
        dry(pt) &&
        lots.every((a) => (a.x === p.x && a.y === p.y) || Math.hypot(a.x - pt.x, a.y - pt.y) > a.r + r) &&
        !fronts.some((f) => distanceToStreet(pt, f) < r) &&
        !roads.some((f) => distanceToStreet(pt, f) < r) &&
        Math.max(Math.abs(pt.x), Math.abs(pt.y)) > (court ? 16 : 10) + r,
    );
    if (free) {
      for (const pt of rear) lots.push({ ...pt, r });
      put('workyard', p.x, p.y, size, angle, 0.05);
    }
  }
  // Patchwork follows the outer lanes. Reserve a whole paddy before
  // adding bunds so the field cannot swallow a neighbouring roof.
  const farm = createRng(seed + '/paddies');
  for (let i = 0; i < 60; i++) {
    const a = farm.range(0, 6.28),
      d = farm.range(count > 32 ? 62 : 37, 89);
    const yaw = farm.range(-0.32, 0.32),
      scale = farm.range(0.73, 1.05);
    for (let j = 0; j < 3; j++) {
      const x = Math.cos(a) * d - j * 16 * scale * Math.sin(yaw);
      const y = Math.sin(a) * d + j * 16 * scale * Math.cos(yaw);
      const r = scale * 10;
      if (!room({ x, y }, r) || !dry({ x: x - 6, y: y - 6 }) || !dry({ x: x + 6, y: y + 6 })) break;
      lots.push({ x, y, r: scale * 7.7 });
      put(i % 2 ? 'field' : 'terrace', x, y, scale, yaw, 0.12);
    }
  }
  for (let i = 0; i < 71; i++) {
    const a = rng.range(0, 6.28),
      d = rng.range(19, 98);
    const evergreen = rng.chance(0.58);
    for (let j = 0; j < 4; j++) {
      const x = d * Math.cos(a) + rng.range(-6, 6),
        y = d * Math.sin(a) + rng.range(-6, 6);
      if (!room({ x, y }, 1.6)) continue;
      lots.push({ x, y, r: 2.1 });
      put(evergreen ? 'pine' : 'orchard', x, y, rng.range(5.4, 15), a + j * 2.7);
    }
  }
  const bank = createRng(seed + '/reeds');
  for (let i = 0; i < 1300; i++) {
    const x = bank.range(-99, 99),
      y = bank.range(-99, 99);
    if (x * x + y * y > 99 * 99) continue;
    const at = world({ x, y });
    const depth = t.sampleRiver(0.5 + at.x * 0.5, 0.5 + at.z * 0.5);
    if (depth < 0.09 || depth > 0.32 || Math.abs(ground(l, at.x, at.z) - level) > unit * 0.23) continue;
    if (roads.some((f) => distanceToStreet({ x, y }, f) < 2)) continue;
    put('rushes', x, y, bank.range(0.58, 1.35), bank.range(-1.2, 1.2));
  }
  // These details must not consume RNG used by parcel layout.
  if (city && court) {
    put('lanterns', 0, 19.5, 1);
    plan.at(-1)!.variant = watched ? 1 : 0;
  }
  for (const street of roads) if (streets.includes(street)) crossing(street.points);
  plan.push(...hearths(plan, watched));
  return {
    plan,
    streets: [...streets, ...service].map(({ points, width }) => ({ points: points.map(rotate), width })),
  };
}

export function planTown(l: Landscape, s: ProjectedSettlement, watched: boolean) {
  return designTown(l, s, watched).plan;
}

function grove(l: Landscape, id: number) {
  const t = l.world.terrain,
    county = l.geo.counties[id];
  const rng = createRng(l.geo.seed + '/grove/' + id);
  const point = centre(l.geo, id);
  const trees: Placement[] = [];
  // The travelling lane must remain clear even before its far end is
  // discovered. Clip segments to this grove once at generation time.
  const paths: Street[] = [];
  for (const { points, kind } of l.routes) {
    if (kind === 'sea') continue;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (Math.abs(a.x - point.x) > 0.109 || Math.abs(a.y - point.y) > 0.109) continue;
      paths.push({ points: [a, b], width: 0.0011 });
    }
  }
  for (let i = 0; i < 112; i++) {
    const u = point.x + rng.range(-0.09, 0.09),
      v = point.y + rng.range(-0.09, 0.09);
    if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
    const k = Math.floor(u * t.width) + Math.floor(v * t.height) * t.width;
    if (l.ids[k] !== id || !rng.chance(0.12 + t.vegetation[k] * 0.88)) continue;
    for (let j = 0; j < 12; j++) {
      const x = u * 2 - 1 + rng.range(-0.014, 0.014),
        z = v * 2 - 1 + rng.range(-0.014, 0.014);
      const b = Math.floor((x + 1) * 0.5 * t.width) + Math.floor((z + 1) * 0.5 * t.height) * t.width;
      if (
        l.ids[b] !== id ||
        t.riverFlux[b] > 0.12 ||
        t.vegetation[b] < 0.17 ||
        Math.hypot(x + 1 - point.x * 2, z + 1 - point.y * 2) < 0.021
      )
        continue;
      const y = ground(l, x, z);
      if (y < 0.001 || y > 0.052 || t.sampleRiver((x + 1) * 0.5, (z + 1) * 0.5) > 0.08) continue;
      const uv = { x: (x + 1) * 0.5, y: (z + 1) * 0.5 };
      if (
        paths.some((street) => {
          const a = street.points[0];
          if (Math.abs(a.x - uv.x) > 0.012 || Math.abs(a.y - uv.y) > 0.012) return false;
          return distanceToStreet(uv, street) < 0.00027;
        })
      )
        continue;
      const deciduous = t.temperature[b] > 0.31 && rng.chance(0.16 + county.moisture / 250);
      trees.push({
        model: deciduous ? 'orchard' : 'pine',
        x,
        z,
        y,
        yaw: rng.range(0, 6.28),
        size: rng.range(0.0024, 0.0059),
        tint: rng.range(0.63, 1.21),
        variant: rng.next(),
      });
    }
  }
  return trees;
}

// One cache per geography. The observer determines what may be submitted.
// Camera motion changes instance buffers only. Wind and seasons are uniforms.
export class Places {
  air: InstanceBatch[] = [];
  wash: ReturnType<typeof paintGround> | null = null;
  private gustAnchors: (Placement | undefined)[] = [];
  private groves = new Map<number, Placement[]>();
  private towns = new Map<number, { key: string } & ReturnType<typeof designTown>>();
  private landscape: Landscape;
  constructor(landscape: Landscape) {
    this.landscape = landscape;
  }
  visible(camera: Camera, p: MapProjection): InstanceBatch[] {
    this.air = [];
    const atmosphere = new Atmosphere(this.gustAnchors);
    let nearest = 0.026;
    let site: ({ x: number; z: number } & ReturnType<typeof designTown>) | null = null;
    if (camera.distance > 1.15) {
      this.wash = null;
      this.gustAnchors = [];
      return [];
    }
    const l = this.landscape,
      groups = new Map<Float32Array, { kind: number; rows: number[] }>();
    const m = camera.viewProj;
    // A clip plane is a row of the projection matrix plus or minus
    // the W row. Bound each instance in both portrait and landscape.
    const clipX = Math.hypot(m[0], m[4], m[8]) + 1,
      clipY = Math.hypot(m[1], m[5], m[9]) + 1;
    let trees = 0;
    const shade: number[] = [];
    const add = (a: Placement, watched: boolean, forest = false) => {
      const { x, y, z } = a;
      const model = a.model;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0 || w > 1.12) return;
      const tree = model === 'pine' || model === 'orchard';
      const scale = tree ? 1.32 : model === 'court' || model === 'tower' ? 26 : model === 'loft' ? 17 : 14;
      const radius = scale * a.size;
      if (
        Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + clipX * radius ||
        Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + clipY * radius
      )
        return;
      if (w > 0.145 && (model === 'span' || model === 'lanterns')) return;
      if (
        w > 0.12 &&
        (model === 'chimney' ||
          model === 'workyard' ||
          model === 'firewall' ||
          model === 'rushes' ||
          model === 'well' ||
          model === 'yard' ||
          model === 'awning' ||
          model === 'indigo')
      )
        return;
      if (tree && ++trees > 1850) return;
      atmosphere.add(
        a,
        w,
        (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
        (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
        watched,
      );
      if (forest && w < 0.45) shade.push(x, y, z, a.size, 1, 0, 1, a.variant);
      const crop = model === 'field' || model === 'terrace';
      const kind = tree
        ? model === 'pine'
          ? 1
          : 2
        : crop
          ? 3
          : model === 'fieldEdge' || model === 'terraceEdge' || model === 'rushes'
            ? 4
            : 0;
      const mesh =
        tree && (w > 0.31 || a.size < w * 0.014)
          ? model === 'pine'
            ? models.pineFar
            : models.orchardFar
          : tree && (a.size < w * 0.052 || w > 0.084)
            ? model === 'pine'
              ? models.pineMid
              : models.orchardMid
            : model in models
              ? models[model as keyof typeof models]
              : dwelling(
                  model as Building,
                  w < 0.031 && Math.hypot(x - camera.targetX, z - camera.targetZ) < 0.006,
                );
      let group = groups.get(mesh);
      if (!group) {
        group = { kind, rows: [] };
        groups.set(mesh, group);
      }
      group.rows.push(x, y, z, a.size, Math.cos(a.yaw), Math.sin(a.yaw), a.tint, a.variant);
      if (crop && w < 0.17) add({ ...a, model: model === 'field' ? 'fieldEdge' : 'terraceEdge' }, watched);
    };
    for (const s of p.settlements) {
      const id = s.county;
      if (!(p.knowledge[id] >= 2)) continue;
      const at = centre(l.geo, id),
        x = at.x * 2 - 1,
        z = at.y * 2 - 1;
      if (!intersectsRelief(m, x - 0.21, z - 0.21, x + 0.21, z + 0.21, 0.13)) continue;
      if (camera.distance < 0.49 && intersectsRelief(m, x - 0.024, z - 0.024, x + 0.024, z + 0.024, 0.13)) {
        const key = [
          s.id,
          s.kind,
          Math.round(s.population / 1040),
          s.population > 0,
          p.knowledge[id],
          l.world.geopolitics.routes
            .filter((r) => r.a === id || r.b === id)
            .map((r) => r.a + '-' + r.b)
            .join(','),
        ].join('/');
        let town = this.towns.get(id);
        if (town?.key !== key) {
          town = { key, ...designTown(l, s, p.knowledge[id] === 3) };
          this.towns.set(id, town);
        }
        const distance = Math.hypot(x - camera.targetX, z - camera.targetZ);
        if (camera.distance < 0.19 && distance < nearest && town.plan.length) {
          nearest = distance;
          site = { x, z, ...town };
        }
        for (const a of town.plan) add(a, p.knowledge[id] === 3);
      }
      if (!this.groves.has(id)) this.groves.set(id, grove(l, id));
      for (const a of this.groves.get(id)!) add(a, p.knowledge[id] === 3, true);
    }
    if (!site) this.wash = null;
    else if (this.wash?.plan !== site.plan && typeof document !== 'undefined')
      this.wash = paintGround(site.x, site.z, site.plan, site.streets);
    this.gustAnchors = atmosphere.anchors;
    this.air = atmosphere.batches();
    if (shade.length) groups.set(models.shade, { kind: 5, rows: shade });
    return [...groups].map(([mesh, { kind, rows }]) => ({ mesh, kind, rows: new Float32Array(rows) }));
  }
}

// Ground pigment, contact shadows and lamp pools share one small texture.
// Paint when entering a site or changing its plan, never per frame.
function paintGround(x: number, z: number, plan: Placement[], streets: Street[]) {
  const canvas = document.createElement('canvas');
  const side = 768;
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const span = unit * 270;
  ctx.translate(side / 2, side / 2);
  ctx.scale(side / 270, side / 270);

  function dab(x: number, y: number, w: number, h: number, colour: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(w, h);
    const fade = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
    fade.addColorStop(0, colour);
    fade.addColorStop(1, '#000000');
    ctx.fillStyle = fade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const rng = createRng('wash');
  // Render the soft bare verge first, then the continuous core. Building
  // shadows and individual stones use the other two pigment channels.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [extra, green] of [
    [3.8, 41],
    [1.9, 86],
    [0.85, 148],
    [0, 209],
  ]) {
    for (const { points, width } of streets) {
      ctx.strokeStyle = 'rgb(0,' + (width >= 5 && extra === 0 ? 255 : green) + ',0)';
      ctx.beginPath();
      for (const { x, y } of points) ctx.lineTo(x, y);
      ctx.lineWidth = width + extra;
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation = 'lighter';
  for (const street of streets) {
    for (let i = 1; i < street.points.length; i++) {
      const a = street.points[i - 1],
        b = street.points[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
      for (const side of [-1, 1]) {
        for (let x = 0; x < len; x += rng.range(0.65, 1.9)) {
          const size = rng.range(0.28, 0.65);
          const y = side * (street.width * 0.5 + rng.range(-0.45, 0.4));
          ctx.fillStyle = rng.chance(0.38) ? '#460000' : '#152300';
          ctx.fillRect(x, y, size * 1.6, size);
        }
      }
      if (street.width >= 5) {
        for (let x = 0.15; x < len; x += 1.55) {
          ctx.fillStyle = '#760000';
          ctx.fillRect(x, -2.04, 0.31, 4.08);
          ctx.fillRect(x, -0.12, 1.56, 0.28);
          ctx.fillRect(x, -2.11, 1.55, 0.28);
          ctx.fillRect(x, 1.89, 1.55, 0.28);
        }
      }
      ctx.restore();
    }
  }
  for (const a of plan) {
    if (a.model === 'chimney' || a.model === 'span' || a.model === 'rushes' || a.model === 'firewall')
      continue;
    const dx = (a.x - x) / unit,
      dz = (a.z - z) / unit;
    ctx.save();
    ctx.translate(dx, dz);
    ctx.rotate(a.yaw);
    ctx.scale(a.size / unit, a.size / unit);
    if (a.model === 'pine' || a.model === 'orchard') {
      dab(0.1, -0.05, 0.41, 0.42, '#ba0000');
      dab(
        0.52 * Math.cos(a.yaw) - 0.31 * Math.sin(a.yaw),
        -0.31 * Math.cos(a.yaw) - 0.52 * Math.sin(a.yaw),
        0.54,
        0.48,
        '#aa0000',
      );
    } else if (a.model === 'yard' || a.model === 'well' || a.model === 'indigo' || a.model === 'awning') {
      dab(0, a.model === 'well' ? 0 : 5, 5, 3, '#770000');
    } else if (a.model === 'workyard') {
      dab(1, -6, 9, 7, '#962d00');
    } else if (a.model === 'lanterns') {
      if (a.variant > 0.35) dab(0, 0, 9, 6, '#000077');
    } else if (a.model === 'court') {
      dab(1, -2, 26, 23, '#bc3a00');
      ctx.fillStyle = '#7d0000';
      ctx.fillRect(-14, -16, 31, 30);
    } else if (a.model === 'field' || a.model === 'terrace') {
      dab(0, 0, 16, 15, '#875800');
    } else {
      dab(0, 0, 16, 13, '#1a6900');
      dab(3, -2, 11, 8, '#e90000');
      ctx.fillStyle = '#750000';
      const height = a.model === 'loft' ? 11 : 7;
      const dx = height * (0.51 * Math.cos(a.yaw) - 0.35 * Math.sin(a.yaw));
      const dz = height * (-0.35 * Math.cos(a.yaw) - 0.51 * Math.sin(a.yaw));
      ctx.fillRect(dx - 6, dz - 4.5, 12, 9);
      dab(0, 6, 6, 8, '#004900');
      if (a.variant > 0.35) dab(0, 4, 13, 10, '#00006c');
      for (let j = 0; j < 20; j++) dab(rng.range(-9, 9), rng.range(-8, 8), rng.range(0.35, 2), 1, '#242000');
    }
    ctx.restore();
  }
  return { x, z, plan, canvas, span, streets: true };
}
