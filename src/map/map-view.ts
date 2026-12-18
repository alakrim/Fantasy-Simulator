import { Places, type InstanceBatch } from './places.ts';
import type { Geography, MapEvent, MapProjection } from '../contracts/map.ts';
import { MapCamera as AtlasCamera } from '../../vendor/atlas/src/renderer/camera.js';
import { WebGLMapRenderer } from '../../vendor/atlas/src/renderer/webgl-renderer.js';
import { CanvasMapRenderer } from '../../vendor/atlas/src/renderer/canvas-renderer.js';
import { MAP_STYLES } from '../../vendor/atlas/src/styles/themes.js';
import {
  applyProjection,
  buildLandscape,
  centre,
  positionOf,
  type Landscape,
  type Point,
} from './landscape.ts';

export interface MapCamera {
  cx: number;
  cy: number;
  zoom: number;
}
export interface MapState {
  geo?: Geography | null;
  projection?: MapProjection | null;
  reducedMotion?: boolean;
  home?: number | null;
  theme?: 'day' | 'night';
  activeLayerId?: string | null;
  selectedCounty?: number | null;
}
type Hit = Point & { r: number; halfWidth?: number; county: number; event: MapEvent };
/** The ATLAS look the map is drawn in (vendor/atlas/src/styles/themes.js): a neutral one; a project may choose its own. */
const MAP_STYLE = 'parchment';

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class MapView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onEvent: (ev: MapEvent) => void;
  private base = document.createElement('canvas');
  private renderer: WebGLMapRenderer | CanvasMapRenderer | null = null;
  private camera = Object.assign(new AtlasCamera(), { flat: false });
  private places: Places | null = null;
  private batches: InstanceBatch[] = [];
  private reduceMotion = false;
  private get still() {
    return this.reduceMotion || this.reduced.matches;
  }
  private land: Landscape | null = null;
  private projection: MapProjection | null = null;
  private layer: string | null = null;
  private home: number | null = null;
  private selected: number | null = null;
  private theme: 'day' | 'night' = 'day';
  private initialized = false;
  private frame = 0;
  private last = 0;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private dirty = true;
  private pendingIdle = false;
  private hits: Hit[] = [];
  private pointers = new Map<number, Point>();
  private start: Point | null = null;
  private press = 0;
  private events = new AbortController();
  private observer: ResizeObserver;
  private originalStyle: string;

  constructor(canvas: HTMLCanvasElement, onEvent: (ev: MapEvent) => void) {
    this.canvas = canvas;
    this.onEvent = onEvent;
    this.ctx = canvas.getContext('2d')!;
    this.originalStyle = canvas.style.cssText;
    canvas.style.position = 'relative';
    canvas.style.touchAction = 'none';
    this.camera.minDistance = 0.013;
    this.bindInput();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.reduced.addEventListener('change', () => this.draw(), { signal: this.events.signal });
    document.addEventListener('visibilitychange', () => this.draw(), { signal: this.events.signal });
  }

  private init() {
    try {
      this.renderer = new WebGLMapRenderer(this.base, {
        quality: 'medium',
        flowTexture: true,
        onContextRestored: () => this.draw(),
      });
    } catch {
      this.base = document.createElement('canvas');
      this.renderer = new CanvasMapRenderer(this.base);
      this.camera.flat = true;
    }
    this.base.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    this.base.setAttribute('aria-hidden', 'true');
    this.base.dataset.atlas = this.camera.flat ? 'canvas' : 'webgl2';
    this.canvas.before(this.base);
  }

  setState(opts: MapState) {
    const changed = opts.geo !== undefined && opts.geo !== this.land?.geo;
    if (changed) {
      this.land = opts.geo ? buildLandscape(opts.geo) : null;
      this.places = this.land ? new Places(this.land) : null;
      this.batches = [];
      this.projection = null;
      this.selected = null;
      this.home = null;
      this.initialized = false;
    }
    const oldFocus = this.projection?.focus?.county;
    if (opts.projection !== undefined) this.projection = opts.projection;
    if (opts.activeLayerId !== undefined) this.layer = opts.activeLayerId;
    if (opts.selectedCounty !== undefined) this.selected = opts.selectedCounty;
    if (opts.reducedMotion !== undefined) this.reduceMotion = opts.reducedMotion;
    if (opts.home !== undefined) this.home = opts.home;
    if (opts.theme !== undefined) this.theme = opts.theme;
    this.hits = [];
    if (!this.land || !this.projection) {
      this.base.hidden = true;
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const update = applyProjection(this.land, this.projection, this.layer);
    if (!this.renderer) this.init();
    const renderer = this.renderer!;
    if (renderer.world !== this.land.world) renderer.setWorld(this.land.world);
    else if (update === 'political') renderer.refreshPolitical();
    else if (update === 'palette') renderer.refreshDiplomacy();
    this.base.hidden = false;
    if (!this.initialized) this.resize();
    const focus = this.projection.focus?.county;
    if (focus != null && focus !== oldFocus) this.focusCounty(focus);
    this.draw();
  }

  resize() {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    if (!w || !h || !this.renderer) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.renderer.resize(w, h, Math.min(dpr, 1.5), this.still);
    this.camera.resize(w, h);
    this.camera.maxDistance = 3.35 * Math.max(1, h / w);
    if (!this.initialized) this.fitToKnown();
    this.draw();
  }

  fitToKnown() {
    if (!this.land || !this.projection || !this.canvas.clientWidth) return;
    const g = this.land.geo,
      c = this.camera;
    const known = g.counties.filter((a) => this.projection!.knowledge[a.id] >= 1);
    const points = (known.length ? known : g.counties).map((a) => centre(g, a.id));
    const xs = points.map((a) => a.x),
      ys = points.map((a) => a.y);
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...ys),
      bottom = Math.max(...ys);
    const span = Math.max(((right - left + 0.14) * c.height) / c.width, bottom - top + 0.17);
    c.setState(
      {
        u: (left + right) / 2,
        v: (top + bottom) / 2,
        distance: (span * 1.1) / Math.tan(c.fov / 2),
        pitch: 1.32,
        yaw: 0,
      },
      { immediate: true },
    );
    this.initialized = true;
    this.move(true);
  }

  visitSettlement(county = this.home) {
    if (county == null || !this.land || (this.projection?.knowledge[county] ?? 0) < 2) return;
    const { x: u, y: v } = centre(this.land.geo, county);
    this.camera.setState({ u, v, distance: this.camera.flat ? 0.27 : 0.041, pitch: 0.73, yaw: -0.31 });
    this.move();
  }

  focusCounty(id: number) {
    if (!this.land?.geo.counties[id] || !this.projection?.knowledge[id]) return;
    const { x: u, y: v } = centre(this.land.geo, id);
    this.camera.setState({ u, v, distance: Math.min(0.38, this.camera.goalDistance), pitch: 0.95 });
    this.move();
  }

  zoomBy(factor: number) {
    if (factor > 0 && Number.isFinite(factor)) {
      this.camera.zoomByFactor(1 / factor);
      this.move();
    }
  }

  /** A scale bar for the current zoom: `total` in the map's distance unit (45 to a county's width; a project names it), `barPx` its length on screen. */
  getScaleBar() {
    const c = this.camera,
      g = this.land?.geo;
    const span = g
      ? Math.sqrt(g.counties.reduce((n, a) => n + a.area, 0) / g.counties.length / (g.width * g.height))
      : 0.1;
    const perPx = (45 * c.distance * Math.tan(c.fov / 2)) / (c.height * span);
    const total =
      [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 90, 120, 180, 240, 360, 600, 900].find(
        (v) => v >= perPx * 76,
      ) ?? 900;
    return { total, barPx: Math.round(total / perPx) };
  }

  private get relief() {
    return this.camera.flat ? 0 : 0.115;
  }

  private move(immediate = false) {
    const c = this.camera,
      t = this.land?.world.terrain;
    if (!t) return;
    const { u, v } = c.getState();
    const z = t.sampleElevation(u, v);
    c.goalTargetY = Math.pow(Math.max(0, (z - t.seaLevel) / (1 - t.seaLevel)), 1.22) * this.relief;
    if (immediate || this.still) {
      c.setState({}, { immediate: true });
    }
    this.pendingIdle = true;
    this.draw();
  }

  draw() {
    this.dirty = true;
    this.schedule();
  }

  private schedule() {
    if (
      !this.frame &&
      this.initialized &&
      !document.hidden &&
      !this.events.signal.aborted &&
      this.projection &&
      this.land
    )
      this.frame = requestAnimationFrame((time) => this.render(time));
  }

  private render(time: number) {
    this.frame = 0;
    if (!this.land || !this.projection || !this.renderer || document.hidden || !this.canvas.clientWidth)
      return;
    const c = this.camera,
      refresh = this.dirty || c.isMoving;
    if (refresh) {
      c.step((time - this.last) / 1000);
      // Snap the last subpixel so terrain and the cached overlay stop together.
      if (!c.isMoving) c.setState({}, { immediate: true });
    }
    this.last = time;
    const night = this.theme === 'night';
    const selected = this.selected;
    if (refresh) this.batches = !c.flat && !this.layer ? this.places!.visible(c, this.projection) : [];
    this.renderer.render(c, {
      instances: this.batches,
      air: c.flat || this.layer ? null : this.places?.air,
      groundWash: this.layer ? null : this.places?.wash,
      roadMinWidth: this.layer ? 0.0005 : 0.000168,
      styleId: MAP_STYLE,
      mapMode: this.layer ? 'political' : 'terrain',
      solarTerm: this.projection.term,
      windAngle: 0.45,
      windSpeed: this.still ? 0 : 0.88,
      timeOfDay: night ? 21 : 15.5,
      reliefMultiplier: 0.115 / MAP_STYLES[MAP_STYLE].reliefScale,
      showBorders: true,
      showRoutes: true,
      elapsedSec: this.still ? 0 : time / 1000,
      showClouds: true,
      cloudDensity: 0.43,
      showWeather: false,
      fogOfWar: true,
      selectedProvinceIndex:
        selected != null && selected < 255 && this.projection.knowledge[selected] >= 2 ? selected + 1 : 0,
    });
    if (refresh) {
      this.dirty = false;
      this.overlay(this.land, this.projection, night);
    }
    if (this.pendingIdle && !c.isMoving && !this.pointers.size) {
      this.pendingIdle = false;
      this.onEvent({
        type: 'cameraIdle',
        zoomTier:
          c.distance < 0.22
            ? 'district'
            : c.distance < 0.7
              ? 'local'
              : c.distance < 2
                ? 'regional'
                : 'orbital',
      });
    }
    if (c.isMoving || (!c.flat && !this.still)) this.schedule();
  }

  private overlay(l: Landscape, p: MapProjection, night: boolean) {
    const c = this.camera,
      ctx = this.ctx,
      t = l.world.terrain;
    ctx.clearRect(0, 0, c.width, c.height);
    this.hits = [];
    if (night && c.flat) {
      ctx.fillStyle = '#06133480';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    const project = ({ x, y }: Point) =>
      c.projectUVToScreen(x, y, t.sampleElevation(x, y), t.seaLevel, this.relief);
    const ink = '#192e2a',
      paper = '#ffedbe';
    const dot = (at: Point, r: number, fill: string, stroke = paper) => {
      ctx.beginPath();
      ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };
    const labels: { x: number; y: number; w: number }[] = [];
    const labelBudget = Math.max(4, Math.floor((c.width * c.height) / (Math.min(4, c.distance) * 9000)));
    const markers = p.settlements
      .filter((s) => p.knowledge[s.county] >= 2)
      .map((s) => project(centre(l.geo, s.county)))
      .filter((pt) => pt?.visible);
    ctx.font = '600 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const seats = new Map(p.factions.filter((f) => f.seat != null).map((f) => [f.seat, f]));
    const priority = (id: number) =>
      id === this.selected ? 10 : id === this.home ? 9 : p.knowledge[id] * 2 + Number(seats.has(id));
    const towns = p.settlements
      .filter((s) => p.knowledge[s.county] >= 2)
      .sort((a, b) => priority(b.county) - priority(a.county) || b.population - a.population);
    for (const s of towns) {
      const id = s.county;
      const at = project(centre(l.geo, id));
      if (!at?.visible) continue;
      const selected = id === this.selected,
        watched = p.knowledge[id] === 3;
      const colour = p.factions.find((f) => f.id === s.owner)?.colour ?? ink;
      const near = !c.flat && !this.layer && c.distance < 0.42 && s.population > 0 && s.kind !== 'ruin';
      if (!near) {
        if (selected) dot(at, 14, '#f1bb5238', '#ffd064');
        dot(at, watched ? 7 : 4, colour, selected ? '#ffd064' : paper);
        if (watched) dot(at, 2, paper);
        if (seats.has(id) || id === this.home) {
          ctx.save();
          ctx.translate(at.x, at.y);
          ctx.rotate(Math.PI / 4);
          ctx.strokeStyle = id === this.home ? '#ffcd52' : ink;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(-7, -7, 14, 14);
          ctx.restore();
        }
      }
      // Screens currently interprets a settlement ID as its county ID.
      const event: MapEvent =
        s.id === id ? { type: 'settlementTap', settlement: s.id } : { type: 'countyTap', county: id };
      this.hits.push({ ...at, r: 22, county: id, event });
      if (near && c.distance < 0.14) continue;
      if (labels.length >= labelBudget && !selected) continue;
      const w = ctx.measureText(s.name).width + 14,
        x = at.x;
      if (!selected && (x - w / 2 < 3 || x + w / 2 > c.width - 3)) continue;
      const offset = near ? Math.min(96, (0.026 * c.height) / c.distance) : 19;
      const y = [at.y + offset, at.y - offset].find(
        (yy) =>
          yy > 12 &&
          yy < c.height - 12 &&
          !labels.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 15 && Math.abs(b.y - yy) < 42) &&
          !markers.some((m) => Math.abs(m.x - x) < w / 2 + 6 && Math.abs(m.y - yy) < 17),
      );
      if (y == null) continue;
      labels.push({ x, y, w });
      this.hits.push({ x, y, r: 11, halfWidth: w / 2, county: id, event });
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = night ? '#122124' : '#fff4d8';
      ctx.lineWidth = 3.4;
      ctx.strokeText(s.name, x, y);
      ctx.fillStyle = selected ? '#a1341a' : night ? paper : ink;
      ctx.fillText(s.name, x, y);
      ctx.restore();
    }
    for (const omen of p.omens) {
      if (!p.knowledge[omen.county] || omen.kind === 'battle') continue;
      const at = project(centre(l.geo, omen.county));
      if (!at?.visible) continue;
      dot(
        at,
        12 + omen.intensity * 3,
        'transparent',
        omen.kind === 'death_of_a_great' ? '#cac9de' : '#f4b24c',
      );
    }
    for (const m of p.movers) {
      const where = positionOf(l, m);
      if (!where) continue;
      const at = project(where);
      if (!at?.visible) continue;
      const id =
        l.raster[Math.floor(where.y * l.geo.height) * l.geo.width + Math.floor(where.x * l.geo.width)];
      if (m.faction === null && p.knowledge[id] !== 3) continue;
      dot(at, 6, m.faction === null ? '#738380' : '#ba4d30');
      this.hits.push({
        ...at,
        r: 22,
        county: id,
        event: { type: 'moverTap', mover: m.faction === null ? -1 : m.id },
      });
    }
  }

  private tap(pt: Point, long = false) {
    if (!this.land || !this.projection) return;
    const hit = this.hits
      .filter((h) =>
        h.halfWidth
          ? Math.abs(pt.x - h.x) <= h.halfWidth && Math.abs(pt.y - h.y) <= h.r
          : distance(h, pt) <= h.r,
      )
      .sort(
        (a, b) =>
          Number(!!b.halfWidth) - Number(!!a.halfWidth) ||
          Number(b.event.type === 'moverTap') - Number(a.event.type === 'moverTap') ||
          distance(a, pt) - distance(b, pt),
      )[0];
    if (hit && !long) {
      if (hit.event.type === 'settlementTap' && this.camera.distance > 1) this.focusCounty(hit.county);
      this.onEvent(hit.event);
      return;
    }
    const { geo, raster, world } = this.land;
    const uv = this.camera.screenToTerrain(pt.x, pt.y, world.terrain, this.relief);
    if (!uv) return;
    const county =
      hit?.county ??
      raster[
        Math.min(geo.height - 1, Math.floor(uv.v * geo.height)) * geo.width +
          Math.min(geo.width - 1, Math.floor(uv.u * geo.width))
      ];
    if (this.projection.knowledge[county])
      this.onEvent({ type: long ? 'countyLongPress' : 'countyTap', county });
  }

  private bindInput() {
    const el = this.canvas,
      opts = { signal: this.events.signal };
    const point = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const cancel = () => {
      clearTimeout(this.press);
      this.start = null;
    };
    el.addEventListener(
      'pointerdown',
      (e) => {
        cancel();
        el.setPointerCapture(e.pointerId);
        const pt = point(e);
        this.pointers.set(e.pointerId, pt);
        if (this.pointers.size === 1 && e.button === 0) {
          this.start = pt;
          this.press = window.setTimeout(() => {
            cancel();
            this.tap(pt, true);
          }, 550);
        }
      },
      opts,
    );
    el.addEventListener(
      'pointermove',
      (e) => {
        const prev = this.pointers.get(e.pointerId);
        if (!prev) return;
        const pt = point(e),
          dx = pt.x - prev.x,
          dy = pt.y - prev.y;
        if (this.start && distance(this.start, pt) < 6) return;
        cancel();
        this.pointers.set(e.pointerId, pt);
        const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          this.camera.zoomByFactor(
            Math.max(2, distance(other, prev)) / Math.max(2, distance(other, pt)),
            (pt.x + other.x) / 2,
            (pt.y + other.y) / 2,
          );
          const angle =
            Math.atan2(pt.y - other.y, pt.x - other.x) - Math.atan2(prev.y - other.y, prev.x - other.x);
          if (!this.camera.flat && distance(other, pt) > 28)
            this.camera.goalYaw += Math.atan2(Math.sin(angle), Math.cos(angle));
          this.camera.panByScreenDelta(dx / 2, dy / 2);
        } else if (e.buttons === 2 || e.shiftKey) this.camera.orbitByScreenDelta(dx, dy);
        else this.camera.panByScreenDelta(dx, dy);
        this.move();
      },
      opts,
    );
    const finish = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      const tap = this.start && e.type === 'pointerup' && distance(this.start, point(e)) < 6;
      cancel();
      if (tap) this.tap(point(e));
      this.draw();
    };
    el.addEventListener('pointerup', finish, opts);
    el.addEventListener('pointercancel', finish, opts);
    el.addEventListener('lostpointercapture', finish, opts);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const pt = point(e);
        this.camera.zoomByFactor(Math.exp(Math.sign(e.deltaY) * 0.18), pt.x, pt.y);
        this.move();
      },
      { ...opts, passive: false },
    );
  }

  destroy() {
    this.events.abort();
    this.observer.disconnect();
    clearTimeout(this.press);
    cancelAnimationFrame(this.frame);
    this.renderer?.dispose();
    this.base.remove();
    this.canvas.style.cssText = this.originalStyle;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
