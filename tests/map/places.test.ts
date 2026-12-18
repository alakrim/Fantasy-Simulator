import test from 'node:test';
import assert from 'node:assert/strict';
import { GameSession } from '../../src/ui/session.ts';
import { buildLandscape, centre, applyProjection } from '../../src/map/landscape.ts';
import { designTown, planTown, Places } from '../../src/map/places.ts';
import { dwelling } from '../../src/map/models.ts';
import { MapCamera } from '../../vendor/atlas/src/renderer/camera.js';

function start() {
  const session = new GameSession();
  const { projection: p, ownHouse } = session.newWorld('Peony');
  const l = buildLandscape(session.getGeography()!);
  applyProjection(l, p, null);
  const seat = p.settlements.find((s) => s.county === ownHouse!.seat)!;
  return { l, p, seat };
}

// Settlement ids move with the world, so tests pick a town by what they need.
type Landscape = ReturnType<typeof buildLandscape>;
type Projection = ReturnType<typeof start>['p'];
const count = (l: Landscape, s: Projection['settlements'][number], models: string[]) => designTown(l, s, true).plan.filter((a) => models.includes(a.model)).length;
/** The biggest city with a market and no river crossing. */
const marketCity = (l: Landscape, p: Projection) =>
  p.settlements.filter((s) => s.kind === 'city' && count(l, s, ['span']) === 0 && count(l, s, ['awning', 'indigo']) >= 3).sort((a, b) => b.population - a.population || a.id - b.id)[0];
/** A town whose road crosses a river on trestles. */
const riverTown = (l: Landscape, p: Projection) => p.settlements.find((s) => count(l, s, ['span']) > 6)!;

test('Four Seasons places keep their footprint between observations and light only watched windows', () => {
  const { l, seat } = start();
  const known = planTown(l, seat, false),
    watched = planTown(l, seat, true);
  const layout = ({ variant, ...place }: (typeof known)[number]) => place;
  assert.deepEqual(known.map(layout), watched.map(layout));
  assert.ok(known.some((a) => a.model === 'court'));
  assert.ok(
    known
      .filter((a) => ['tower', 'hall', 'gate', 'lime', 'plank', 'reed', 'river'].includes(a.model))
      .every((a) => a.variant === 0),
  );
  assert.deepEqual(planTown(l, { ...seat, population: 0 }, true), []);
  assert.deepEqual(planTown(l, { ...seat, kind: 'ruin' }, true), []);
  const small = planTown(l, { ...seat, population: 1100, kind: 'village' }, true);
  const big = planTown(l, { ...seat, population: 84000, kind: 'city' }, true);
  assert.ok(!small.some((a) => a.model === 'court'));
  assert.ok(big.filter((a) => a.model === 'loft').length > 0);
  for (const detail of [false, true]) {
    const mesh = dwelling('lime', detail);
    assert.ok(mesh.some((v, i) => i % 6 === 3 && v < 0));
    assert.equal(mesh, dwelling('lime', detail));
  }
});

test('Instancing respects the family projection and camera distance', () => {
  const { l, p, seat } = start(),
    places = new Places(l),
    camera = new MapCamera();
  const { x: u, y: v } = centre(l.geo, seat.county);
  camera.resize(410, 800);
  camera.setState({ u, v, distance: 0.2, pitch: 1.2 }, { immediate: true });
  p.knowledge.fill(1);
  assert.deepEqual(places.visible(camera, p), []);
  p.knowledge[seat.county] = 3;
  const batches = places.visible(camera, p);
  assert.ok(batches.some((b) => b.kind === 0));
  for (const b of batches) {
    assert.ok(b.rows.every(Number.isFinite));
    assert.equal(b.rows.length % 8, 0);
    assert.equal(b.mesh.length % 18, 0);
  }
  p.knowledge.fill(0);
  assert.deepEqual(places.visible(camera, p), []);
  p.knowledge.fill(3);
  camera.setState({ distance: 2 }, { immediate: true });
  assert.deepEqual(places.visible(camera, p), []);
});

test('county roads reach the south gate, and market doors face a matching lane', async () => {
  const { district, unit } = await import('../../src/map/streets.ts');
  const { l, p } = start();
  const city = marketCity(l, p);
  const at = centre(l.geo, city.county);
  const { local } = district(l.geo.seed, city.county);
  for (const r of l.routes.filter((r) => r.a === city.county || r.b === city.county)) {
    const approach = local(r.a === city.county ? r.points[1] : r.points.at(-2)!, at);
    assert.ok(Math.hypot(approach.x, approach.y - 23) < 0.001);
  }
  const { plan, streets } = designTown(l, city, true);
  const shops = plan.filter((a) => a.model === 'awning' || a.model === 'indigo');
  assert.ok(shops.length >= 3);
  for (const a of shops) {
    const x = (a.x - at.x * 2 + 1) / unit,
      y = (a.z - at.y * 2 + 1) / unit;
    assert.ok(
      streets.some(({ points: [door, foot] }) => {
        if (Math.hypot(door.x - x, door.y - y) > 0.001) return false;
        const dx = foot.x - x,
          dy = foot.y - y;
        return (dy * Math.cos(a.yaw) - dx * Math.sin(a.yaw)) / Math.hypot(dx, dy) > 0.999;
      }),
    );
  }
  p.knowledge.fill(0);
  p.knowledge[city.county] = 3;
  applyProjection(l, p, null);
  const hidden = designTown(l, city, true);
  assert.deepEqual(hidden.plan, plan);
  assert.ok(hidden.streets.length < streets.length);
});

test('trestles require an observed crossing and disappear with the approach road', () => {
  const { l, p } = start();
  const seat = riverTown(l, p);
  const deck = designTown(l, seat, true).plan.filter((a) => a.model === 'span');
  assert.ok(deck.length > 6);
  assert.ok(deck.some((a) => l.world.terrain.sampleRiver(0.5 + a.x * 0.5, 0.5 + a.z * 0.5) > 0.7));
  p.knowledge.fill(0);
  p.knowledge[seat.county] = 3;
  applyProjection(l, p, null);
  assert.equal(designTown(l, seat, true).plan.filter((a) => a.model === 'span').length, 0);
});

test('stepped gables sit on lime houses and workyards join existing plots', () => {
  const { l, p } = start();
  const city = marketCity(l, p);
  const plan = planTown(l, city, true);
  for (const detail of ['firewall', 'workyard']) {
    const parts = plan.filter((a) => a.model === detail);
    assert.ok(parts.length > 0);
    for (const a of parts)
      assert.ok(
        plan.some(
          (b) =>
            (detail === 'firewall'
              ? b.model === 'lime'
              : ['plank', 'reed', 'river', 'lime', 'loft'].includes(b.model)) &&
            a.x === b.x &&
            a.z === b.z &&
            a.size === b.size &&
            a.yaw === b.yaw,
        ),
      );
  }
});

test('Air washes follow visible architecture and lose signs of habitation outside live coverage', async () => {
  const { airKinds, airMeshes } = await import('../../vendor/atlas/src/renderer/air.js');
  const { models } = await import('../../src/map/models.ts');
  const { l, p } = start(),
    places = new Places(l),
    camera = new MapCamera();
  const county = marketCity(l, p).county;
  const { x: u, y: v } = centre(l.geo, county);
  camera.resize(720, 730);
  camera.minDistance = 0.013;
  camera.goalTargetY = planTown(
    l,
    p.settlements.find((s) => s.county === county)!,
    true,
  )[0].y;
  camera.setState({ u, v, distance: 0.043, pitch: 0.7, yaw: -0.31 }, { immediate: true });
  p.knowledge.fill(0);
  p.knowledge[county] = 3;
  const solid = places.visible(camera, p);
  const stack = solid.find((b) => b.mesh === models.chimney)!;
  const air = (kind: number) => places.air.find((b) => b.kind === kind);
  const steam = air(airKinds.steam)!;
  assert.ok(air(airKinds.curl));
  assert.ok(air(airKinds.glow));
  assert.ok(stack && steam);
  for (let i = 0; i < steam.rows.length; i += 8) {
    const sameLip = stack.rows.some(
      (_, j) =>
        j % 8 === 0 &&
        steam.rows[i] === stack.rows[j] &&
        steam.rows[i + 1] === stack.rows[j + 1] &&
        steam.rows[i + 2] === stack.rows[j + 2],
    );
    assert.ok(sameLip);
  }
  const first = places.air;
  places.visible(camera, p);
  assert.deepEqual(places.air, first);
  for (const [name, limit] of Object.entries({ curl: 3, steam: 9, leaf: 9, glow: 28, ripple: 5 })) {
    const k = name as keyof typeof airKinds;
    const batch = air(airKinds[k]);
    if (!batch) continue;
    assert.equal(batch.mesh, airMeshes[k]);
    assert.ok(batch.rows.length <= limit * 8 && batch.rows.every(Number.isFinite));
  }
  p.knowledge[county] = 2;
  const remembered = places.visible(camera, p);
  assert.ok(remembered.some((b) => b.mesh === models.chimney));
  assert.ok(!air(airKinds.steam) && !air(airKinds.glow));
  for (const b of remembered)
    if (b.mesh === models.awning || b.mesh === models.indigo)
      assert.ok(b.rows.every((n, i) => i % 8 !== 7 || n === 0));
  p.knowledge.fill(1);
  places.visible(camera, p);
  assert.deepEqual(places.air, []);
});

test('A gust stays with its canopy during a pan and releases it on loss of visibility', async () => {
  const { Atmosphere } = await import('../../src/map/atmosphere.ts');
  const tree = {
    model: 'pine' as const,
    x: 0.31,
    y: 0.01,
    z: -0.28,
    yaw: 0,
    size: 0.004,
    tint: 1,
    variant: 0.7,
  };
  const first = new Atmosphere();
  first.add(tree, 0.12, -0.43, 0.5, true);
  const moved = new Atmosphere(first.anchors);
  const next = { ...tree, x: 0.26 };
  moved.add(next, 0.12, -0.42, 0.42, true);
  moved.add(tree, 0.12, 0.01, 0.49, true);
  assert.equal(moved.anchors[0], tree);
  assert.deepEqual(moved.batches()[0].rows, first.batches()[0].rows);
  const hidden = new Atmosphere(moved.anchors);
  assert.deepEqual(hidden.batches(), []);
  assert.deepEqual(hidden.anchors, []);
});
