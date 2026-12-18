import test from 'node:test';
import assert from 'node:assert/strict';
import { generateGeography } from '../../src/map/geography.ts';
import { buildLandscape, applyProjection, positionOf, centre, rasterOf } from '../../src/map/landscape.ts';
import { createMapWorld } from '../../src/map/adapter.ts';
import { saveWorld, loadWorld } from '../../src/engine/save.ts';
import { projectFor } from '../../src/sim/projection.ts';
import { createWorld } from '../../src/sim/world.ts';

test('loading a save preserves raster, renderer terrain and crossings, including legacy land', () => {
  for (const w of [createMapWorld('Peony'), createWorld(9)]) {
    const restored = loadWorld(saveWorld(w));
    const l = buildLandscape(restored.geo);
    assert.deepEqual(l.raster, w.geo.raster);
    assert.deepEqual(l.routes, buildLandscape(w.geo).routes);
    assert.ok(l.world.terrain.elevation.every(Number.isFinite));
    assert.ok(l.routes.every((r) => r.points.length >= 2));
    const optional = { ...w.geo, raster: undefined };
    const inferred = rasterOf(optional);
    for (const c of optional.counties) assert.equal(inferred[c.y * optional.width + c.x], c.id);
  }
});

test('families share the geography but switching observers clears stale roads, colours and selection masks', () => {
  const w = createMapWorld(7);
  const l = buildLandscape(w.geo);
  const p = projectFor(w, 0);
  const { a, b } = l.routes[0];
  p.knowledge.fill(0);
  p.knowledge[a] = 3;
  p.knowledge[b] = 2;
  p.owners[a] = p.factions[0].id;
  const { geopolitics: g, fogField } = l.world;
  assert.equal(applyProjection(l, p, null), 'political');
  assert.equal(g.routes.length, 1);
  assert.equal(applyProjection(l, p, null), 'none');
  const i = l.ids.indexOf(a);
  assert.ok(g.realmMap[i]);
  assert.equal(fogField[i], 1);
  const layer = p.layers[0];
  layer.values[a] = 85;
  applyProjection(l, p, layer.id);
  assert.ok(g.realmMap[i]);
  layer.values[a] = null;
  applyProjection(l, p, layer.id);
  assert.equal(g.realmMap[i], 0);
  const other = projectFor(w, 1);
  other.knowledge.fill(0);
  other.knowledge[b] = 1;
  applyProjection(l, other, null);
  assert.equal(g.routes.length, 0);
  assert.equal(g.realms.length, 0);
  assert.equal(fogField[i], 0);
  assert.ok(g.provinceMap.every((x) => x === 0));
  const rumour = fogField[l.ids.indexOf(b)];
  assert.ok(rumour > 0 && rumour < 0.5);
});

test('journey progress follows the same road in either direction and weights legs by days', () => {
  const g = generateGeography(3),
    l = buildLandscape(g);
  const { a, b } = l.routes[0];
  const next = l.routes.find((r) => r.a === b)!;
  const at = (path: number[], progress: number) =>
    positionOf(l, { id: 5, kind: 'traveller', faction: null, path, progress });
  assert.deepEqual(at([a, b], 0), centre(g, a));
  assert.deepEqual(at([b, a], 0), centre(g, b));
  assert.deepEqual(at([a, b], 500), at([b, a], 500));
  assert.deepEqual(at([a, b], 1000), centre(g, b));
  assert.equal(at([a, 999], 5), null);
  const road = l.routes[0],
    start = road.points[0];
  const firstStep = at([a, b], 1)!;
  assert.ok(
    Math.abs(Math.hypot(firstStep.x - start.x, firstStep.y - start.y) - road.distances.at(-1)! / 1000) <
      1e-10,
  );
  const progress = (1000 * l.routes[0].days) / (l.routes[0].days + next.days);
  assert.deepEqual(at([a, b, next.b], progress), centre(g, b));
});

test('river channels are seeded, keep sites dry and guide the road along the bank', async () => {
  const { followBanks } = await import('../../src/map/channels.ts');
  const geo = generateGeography(91);
  const t = buildLandscape(geo).world.terrain;
  assert.ok(t.flow);
  assert.equal(t.flow.bytes.length, t.flow.width * t.flow.height * 4);
  assert.ok(t.flow.bytes.some((x, i) => i % 4 === 3 && x > 128));
  assert.deepEqual(t.flow, buildLandscape(geo).world.terrain.flow);
  for (const c of geo.counties) {
    const p = centre(geo, c.id);
    assert.equal(t.sampleRiver(p.x, p.y), 0);
  }
  const route = Array.from({ length: 24 }, (_, i) => ({ x: 0.25 + 0.002 * i, y: 0.5 }));
  const wet = (x: number, y: number) => Number(x > 0.255 && x < 0.29 && Math.abs(y - 0.5) < 0.0025);
  const dry = followBanks(route, wet, () => 0.5);
  assert.deepEqual(dry[0], route[0]);
  assert.deepEqual(dry.at(-1), route.at(-1));
  assert.ok(dry.slice(4, -4).every((p) => !wet(p.x, p.y)));
});
