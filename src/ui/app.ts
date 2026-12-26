// The plain screens: a viewer over `GameSession` (read-only views), the map view, saves and the
// voice layer. No art and no theme: plain HTML with a small stylesheet (app/styles.css), meant
// to be replaced by a project's own screens. What it shows is what the followed house knows.
//
// Zero direct reads of `w.people`, `w.factions`, `w.counties` or `w.chronicle` (tests/ui).
// Never mutates simulation state; never passes `Math.random()` into the world.

import type { HeardItem, MapEvent } from '../contracts/map.ts';
import type { HouseStory, HouseView, PersonCard, PersonView, TraitName } from '../contracts/screens.ts';
import type { Topic } from '../voice/types.ts';
import {
  bandWord,
  dateLabel,
  describeFeelings,
  escapeHtml,
  formatHeardMeta,
  formatPopulation,
  formatProvision,
  formatRank,
  formatStanding,
  HOUSE_KIND_LABELS,
  KNOWLEDGE_LABELS,
  OMEN_LABELS,
  RELATION_LABELS,
  ROLE_LABELS,
  SETTLEMENT_LABELS,
  SUCCESSION_LABELS,
  TIE_LABELS,
  TRAIT_LABELS,
  wantLabel,
} from './format.ts';
import { MapView } from '../map/map-view.ts';
import { GameSession, randomSeedText, type SpeakResult } from './session.ts';
import {
  AUTOSAVE_SLOT_ID,
  defaultBrowserStorage,
  deleteSaveSlot,
  getSaveSlotPayload,
  listSaveSlots,
  loadSettings,
  putSaveSlot,
  saveSettings,
  type StorageLike,
} from './storage.ts';
import type { AdvanceCondition, GameSnapshot, ScreenName, SimSpeed, TabName, UiSettings } from './types.ts';

const SPEED: Record<Exclude<SimSpeed, 0>, { ms: number; steps: number }> = {
  1: { ms: 900, steps: 1 },
  2: { ms: 260, steps: 1 },
  3: { ms: 130, steps: 3 },
};

const TRAITS: readonly TraitName[] = ['ambition', 'pride', 'prudence', 'ruthlessness', 'loyalty', 'greed', 'guile', 'zeal'];

const TABS: { id: TabName; label: string }[] = [
  { id: 'map', label: 'Map' },
  { id: 'house', label: 'Our house' },
  { id: 'people', label: 'People' },
  { id: 'houses', label: 'Houses' },
  { id: 'chronicle', label: 'Chronicle' },
];

type Detail = { kind: 'person'; id: number } | { kind: 'house'; id: number } | { kind: 'county'; id: number } | { kind: 'saves' } | { kind: 'settings' } | null;

const h = escapeHtml;

export class SimulatorApp {
  private readonly root: HTMLElement;
  private readonly session: GameSession;
  private readonly store: StorageLike;
  private settings: UiSettings;
  private mapView: MapView | null = null;

  private screen: ScreenName = 'menu';
  private tab: TabName = 'map';
  private speed: SimSpeed = 0;
  private timer: number | null = null;
  private seedText: string = randomSeedText();
  private beginning = false;
  private mapLayer: string | null = null;
  private selectedCounty: number | null = null;
  private peopleScope: 'ours' | 'known' = 'ours';
  private peopleSearch = '';
  private chronicleFilter: 'all' | 'seen' | 'heard' = 'all';
  private detail: Detail = null;
  private askTopic: Topic['kind'] = 'self';
  private askWords = '';
  private askBusy = false;
  private lastReply: { speaker: number; result: SpeakResult | null } | null = null;
  /** API keys for the model voice, kept for this session only (never saved). */
  private sessionEnv: Record<string, string | undefined> = {};
  private autosaveSeq = 0;
  private autosaveFailed = false;
  private statusTimer: number | null = null;

  constructor(root: HTMLElement, store: StorageLike = defaultBrowserStorage()) {
    this.root = root;
    this.store = store;
    this.session = new GameSession();
    this.settings = loadSettings(store);
  }

  mount(): void {
    this.root.innerHTML = this.shellHtml();
    this.applyTheme();
    this.mapView = new MapView(this.el<HTMLCanvasElement>('#map-canvas'), (ev) => this.onMapEvent(ev));
    this.mapView.setState({ theme: this.settings.theme, reducedMotion: this.settings.reducedMotion });
    this.bind();
    this.renderMenu();
    this.go('menu');
  }

  // ------------------------------------------------------------------ shell

  private shellHtml(): string {
    return `
      <div class="status" id="status" role="status" aria-live="polite"></div>

      <section id="screen-menu" class="screen" aria-label="Menu">
        <h1>Fantasy Simulator</h1>
        <p class="muted">A simulated world of people, houses and land. You follow one house and see only what it knows.</p>
        <div class="row">
          <button id="btn-continue" type="button">Continue</button>
        </div>
        <h2>New world</h2>
        <div class="row">
          <label>Seed <input id="seed-input" type="text" value="${h(this.seedText)}" /></label>
          <button id="btn-roll" type="button">Random</button>
          <button id="btn-begin" type="button">Begin</button>
        </div>
        <p class="muted" id="seed-summary"></p>
        <div class="row">
          <button id="btn-menu-saves" type="button">Saves</button>
          <button id="btn-menu-settings" type="button">Settings</button>
        </div>
      </section>

      <section id="screen-story" class="screen" aria-label="Your house">
        <h1 id="story-title">The world turns</h1>
        <p class="muted" id="story-progress"></p>
        <div id="story-lines"></div>
        <button id="btn-story-enter" type="button" disabled>Please wait</button>
      </section>

      <section id="screen-game" class="screen" aria-label="World">
        <header class="bar">
          <strong id="hud-house">House</strong>
          <span id="hud-date"></span>
          <span class="spacer"></span>
          <span class="group" aria-label="Speed">
            <button data-speed="0" type="button" title="Pause (space)">Pause</button>
            <button data-speed="1" type="button">1×</button>
            <button data-speed="2" type="button">2×</button>
            <button data-speed="3" type="button">3×</button>
          </span>
          <span class="group" aria-label="Advance">
            <button data-until="tick" type="button" title="One tick">+tick</button>
            <button data-until="year" type="button" title="To the next year">+year</button>
            <button data-until="word" type="button" title="Until news reaches us (up to 5 years)">Until news</button>
          </span>
          <button id="btn-saves" type="button">Saves</button>
          <button id="btn-settings" type="button">Settings</button>
          <button id="btn-menu" type="button">Menu</button>
        </header>
        <nav class="tabs">${TABS.map((t) => `<button data-tab="${t.id}" type="button">${t.label}</button>`).join('')}</nav>
        <div id="ended" class="notice" hidden></div>
        <div class="layout">
          <main>
            <div id="tab-map" class="tab">
              <div class="row">
                <label>Layer <select id="map-layer"></select></label>
                <button id="btn-zoom-in" type="button">+</button>
                <button id="btn-zoom-out" type="button">−</button>
                <button id="btn-fit" type="button">Fit</button>
                <button id="btn-home" type="button">Home</button>
                <span class="muted" id="map-scale"></span>
              </div>
              <div class="map-wrap"><canvas id="map-canvas"></canvas></div>
              <div id="map-legend" class="muted"></div>
            </div>
            <div id="tab-house" class="tab"></div>
            <div id="tab-people" class="tab">
              <div class="row">
                <span class="group">
                  <button data-scope="ours" type="button">Ours</button>
                  <button data-scope="known" type="button">Known to us</button>
                </span>
                <input id="people-search" type="search" placeholder="Search names" />
              </div>
              <div id="people-list"></div>
            </div>
            <div id="tab-houses" class="tab"></div>
            <div id="tab-chronicle" class="tab">
              <div class="row group">
                <button data-cfilter="all" type="button">All</button>
                <button data-cfilter="seen" type="button">Seen by us</button>
                <button data-cfilter="heard" type="button">Hearsay</button>
              </div>
              <div id="chronicle-list"></div>
            </div>
          </main>
          <aside id="detail" hidden></aside>
        </div>
      </section>

      <aside id="menu-detail" hidden></aside>
      <input id="import-input" type="file" accept=".json,application/json" hidden />
    `;
  }

  private el<T extends HTMLElement = HTMLElement>(selector: string): T {
    const node = this.root.querySelector<T>(selector);
    if (!node) throw new Error(`Missing UI element: ${selector}`);
    return node;
  }

  private all<T extends HTMLElement = HTMLElement>(selector: string): T[] {
    return Array.from(this.root.querySelectorAll<T>(selector));
  }

  private say(msg: string): void {
    const s = this.el('#status');
    s.textContent = msg;
    s.classList.add('show');
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => s.classList.remove('show'), 3000);
  }

  private applyTheme(): void {
    document.documentElement.dataset.theme = this.settings.theme === 'night' ? 'dark' : 'light';
  }

  private go(screen: ScreenName): void {
    this.screen = screen;
    for (const s of this.all('.screen')) s.classList.toggle('active', s.id === `screen-${screen}`);
    if (screen !== 'game') this.setSpeed(0);
    if (screen === 'game') this.mapView?.resize();
  }

  private bind(): void {
    window.addEventListener('resize', () => this.mapView?.resize());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.detail) this.closeDetail();
      if (this.screen === 'game' && e.key === ' ' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? '')) {
        e.preventDefault();
        this.setSpeed(this.speed === 0 ? 1 : 0);
      }
    });

    // Menu
    this.el('#btn-continue').addEventListener('click', () => void this.continueLatest());
    this.el('#btn-roll').addEventListener('click', () => {
      this.seedText = randomSeedText();
      this.el<HTMLInputElement>('#seed-input').value = this.seedText;
      this.renderMenu();
    });
    this.el<HTMLInputElement>('#seed-input').addEventListener('change', (e) => {
      this.seedText = (e.target as HTMLInputElement).value.trim() || randomSeedText();
      this.renderMenu();
    });
    this.el('#btn-begin').addEventListener('click', () => void this.begin(this.el<HTMLInputElement>('#seed-input').value.trim() || this.seedText));
    this.el('#btn-menu-saves').addEventListener('click', () => this.openDetail({ kind: 'saves' }));
    this.el('#btn-menu-settings').addEventListener('click', () => this.openDetail({ kind: 'settings' }));

    // Game bar
    for (const b of this.all<HTMLButtonElement>('[data-speed]')) b.addEventListener('click', () => this.setSpeed(Number(b.dataset.speed) as SimSpeed));
    for (const b of this.all<HTMLButtonElement>('[data-until]')) b.addEventListener('click', () => this.advance(b.dataset.until as AdvanceCondition));
    for (const b of this.all<HTMLButtonElement>('[data-tab]')) b.addEventListener('click', () => this.setTab(b.dataset.tab as TabName));
    this.el('#btn-saves').addEventListener('click', () => this.openDetail({ kind: 'saves' }));
    this.el('#btn-settings').addEventListener('click', () => this.openDetail({ kind: 'settings' }));
    this.el('#btn-menu').addEventListener('click', () => {
      void this.autosave();
      this.renderMenu();
      this.go('menu');
    });

    // Map
    this.el<HTMLSelectElement>('#map-layer').addEventListener('change', (e) => {
      this.mapLayer = (e.target as HTMLSelectElement).value || null;
      this.syncMap(false);
    });
    this.el('#btn-zoom-in').addEventListener('click', () => this.mapView?.zoomBy(1.25));
    this.el('#btn-zoom-out').addEventListener('click', () => this.mapView?.zoomBy(0.8));
    this.el('#btn-fit').addEventListener('click', () => this.mapView?.fitToKnown());
    this.el('#btn-home').addEventListener('click', () => {
      const snap = this.session.snapshot();
      if (snap) this.mapView?.visitSettlement(this.homeCounty(snap));
    });

    // People and chronicle
    for (const b of this.all<HTMLButtonElement>('[data-scope]'))
      b.addEventListener('click', () => {
        this.peopleScope = b.dataset.scope as 'ours' | 'known';
        this.renderPeople();
      });
    this.el<HTMLInputElement>('#people-search').addEventListener('input', (e) => {
      this.peopleSearch = (e.target as HTMLInputElement).value.trim().toLowerCase();
      this.renderPeople();
    });
    for (const b of this.all<HTMLButtonElement>('[data-cfilter]'))
      b.addEventListener('click', () => {
        this.chronicleFilter = b.dataset.cfilter as 'all' | 'seen' | 'heard';
        this.renderChronicle();
      });

    // Links anywhere: data-person, data-house, data-county
    this.root.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-person],[data-house],[data-county]');
      if (!t || !this.root.contains(t) || this.screen !== 'game') return;
      if (t.dataset.person !== undefined) this.openDetail({ kind: 'person', id: Number(t.dataset.person) });
      else if (t.dataset.house !== undefined) this.openDetail({ kind: 'house', id: Number(t.dataset.house) });
      else if (t.dataset.county !== undefined) this.openDetail({ kind: 'county', id: Number(t.dataset.county) });
    });

    this.el<HTMLInputElement>('#import-input').addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const snap = await this.session.importSaveAny(String(reader.result ?? ''));
          void this.autosave();
          this.closeDetail();
          this.enter(snap);
          this.say(`Loaded ${snap.ownHouse?.name ?? 'a world'}, year ${snap.year}.`);
        } catch (err) {
          this.say(err instanceof Error ? err.message : 'Could not read that file.');
        }
      };
      reader.readAsText(file);
      input.value = '';
    });
  }

  // ------------------------------------------------------------------ menu and story

  private renderMenu(): void {
    const p = this.session.previewSeed(this.seedText);
    this.el('#seed-summary').textContent = `Seed "${p.seedLabel}": ${p.countyCount} counties in ${p.regionCount} regions, ${p.houses.length} houses at the start.`;
    const slots = listSaveSlots(this.store);
    const c = this.el<HTMLButtonElement>('#btn-continue');
    c.disabled = slots.length === 0;
    c.textContent = slots.length ? `Continue: ${slots[0].houseName}, year ${slots[0].year}` : 'Continue (no saves yet)';
  }

  private async continueLatest(): Promise<void> {
    const slot = listSaveSlots(this.store)[0];
    const payload = slot ? getSaveSlotPayload(slot.id, this.store) : null;
    if (!payload) return;
    try {
      this.enter(await this.session.importSaveAny(payload));
    } catch {
      this.say('That save could not be read.');
    }
  }

  /** Begin a world: years run, the seed picks a house, and its story is told (src/sim/start.ts). */
  private async begin(seed: string): Promise<void> {
    if (this.beginning) return;
    this.beginning = true;
    const enter = this.el<HTMLButtonElement>('#btn-story-enter');
    enter.disabled = true;
    enter.textContent = 'Please wait';
    this.el('#story-title').textContent = 'The world turns';
    this.el('#story-lines').innerHTML = '';
    this.go('story');
    try {
      const { snap, story } = await this.session.beginWorld(seed, (year, of) => {
        this.el('#story-progress').textContent = `Year ${year} of ${of}…`;
      });
      this.renderStory(story, snap.seedLabel);
      enter.disabled = false;
      enter.onclick = () => {
        void this.autosave();
        this.enter(snap);
      };
    } catch (err) {
      this.say(err instanceof Error ? err.message : 'The world could not be made.');
      this.go('menu');
    } finally {
      this.beginning = false;
    }
  }

  private renderStory(story: HouseStory | null, seed: string): void {
    this.el('#story-title').textContent = story ? story.name : 'Your house';
    this.el('#story-progress').textContent = `Seed ${seed}`;
    this.el('#story-lines').innerHTML = (story?.lines ?? []).map((l) => `<p>${h(l)}</p>`).join('');
    this.el('#btn-story-enter').textContent = story ? `Enter as ${story.name}` : 'Enter the world';
  }

  private enter(_snap: GameSnapshot): void {
    this.mapLayer = null;
    this.selectedCounty = null;
    this.detail = null;
    this.lastReply = null;
    this.go('game');
    this.setTab('map');
    this.syncMap(true);
    this.refresh();
  }

  // ------------------------------------------------------------------ time

  private setSpeed(next: SimSpeed): void {
    this.speed = next;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    for (const b of this.all<HTMLButtonElement>('[data-speed]')) b.classList.toggle('active', Number(b.dataset.speed) === next);
    if (next === 0) return;
    const { ms, steps } = SPEED[next];
    this.timer = window.setInterval(() => {
      if (this.screen !== 'game' || !this.session.hasWorld()) return this.setSpeed(0);
      this.session.stepMany(steps);
      this.afterAdvance();
    }, ms);
  }

  private advance(cond: AdvanceCondition): void {
    this.setSpeed(0);
    const res = this.session.advanceUntil(cond);
    if (cond === 'word') this.say(res.reason);
    this.afterAdvance();
  }

  private afterAdvance(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    if (snap.tickOfYear === 0) void this.autosave();
    this.refresh();
  }

  /** Redraw what is on screen. */
  private refresh(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    this.el('#hud-house').textContent = snap.ownHouse?.name ?? `House ${snap.houseId}`;
    this.el('#hud-date').textContent = dateLabel(snap.year, snap.term);
    const ended = this.el('#ended');
    ended.hidden = !snap.ownHouse?.ended;
    if (snap.ownHouse?.ended) {
      const others = this.session.getActiveHouses().filter((x) => x.id !== snap.houseId).slice(0, 8);
      ended.innerHTML = `Our house has ended. Follow another: ${others.map((x) => `<button type="button" data-follow="${x.id}">${h(x.name)}</button>`).join(' ')}`;
      for (const b of Array.from(ended.querySelectorAll<HTMLButtonElement>('[data-follow]')))
        b.addEventListener('click', () => {
          const s = this.session.followHouse(Number(b.dataset.follow));
          if (s) this.enter(s);
        });
    }
    this.syncMap(false);
    this.renderTab();
    if (this.detail && this.detail.kind !== 'saves' && this.detail.kind !== 'settings') this.renderDetail();
  }

  // ------------------------------------------------------------------ tabs

  private setTab(next: TabName): void {
    this.tab = next;
    for (const b of this.all<HTMLButtonElement>('[data-tab]')) b.classList.toggle('active', b.dataset.tab === next);
    for (const t of this.all('.tab')) t.classList.toggle('active', t.id === `tab-${next}`);
    if (next === 'map') this.mapView?.resize();
    this.renderTab();
  }

  private renderTab(): void {
    if (this.tab === 'house') this.renderOwnHouse();
    else if (this.tab === 'people') this.renderPeople();
    else if (this.tab === 'houses') this.renderHouses();
    else if (this.tab === 'chronicle') this.renderChronicle();
  }

  // ---- map

  /** Our seat if we know it, else a settlement we watch. */
  private homeCounty(snap: GameSnapshot): number | undefined {
    const seat = snap.ownHouse?.seat;
    if (seat != null && snap.projection.knowledge[seat] >= 2) return seat;
    return snap.projection.settlements.find((s) => snap.projection.knowledge[s.county] === 3)?.county;
  }

  private syncMap(fit: boolean): void {
    const snap = this.session.snapshot();
    const geo = this.session.getGeography();
    if (!snap || !geo || !this.mapView) return;
    this.mapView.setState({
      geo,
      projection: snap.projection,
      home: snap.ownHouse?.seat ?? null,
      theme: this.settings.theme,
      activeLayerId: this.mapLayer,
      selectedCounty: this.selectedCounty,
    });
    if (fit) this.mapView.fitToKnown();
    const select = this.el<HTMLSelectElement>('#map-layer');
    const options = [{ id: '', label: 'Terrain' }, { id: 'political', label: 'Houses' }, ...snap.projection.layers.map((l) => ({ id: l.id, label: l.label }))];
    const html = options.map((o) => `<option value="${h(o.id)}"${(this.mapLayer ?? '') === o.id ? ' selected' : ''}>${h(o.label)}</option>`).join('');
    if (select.innerHTML !== html) select.innerHTML = html;
    const layer = this.mapLayer ? snap.projection.layers.find((l) => l.id === this.mapLayer) : null;
    this.el('#map-legend').textContent = layer ? layer.legend.map((x) => x.label).join(' · ') : '';
    const { total } = this.mapView.getScaleBar();
    this.el('#map-scale').textContent = `scale: ${total} per bar`;
  }

  private onMapEvent(ev: MapEvent): void {
    if (ev.type === 'countyTap' || ev.type === 'settlementTap') {
      this.selectedCounty = ev.type === 'countyTap' ? ev.county : ev.settlement;
      this.syncMap(false);
      this.openDetail({ kind: 'county', id: this.selectedCounty });
    } else if (ev.type === 'moverTap') {
      if (this.session.getPersonView(ev.mover)) this.openDetail({ kind: 'person', id: ev.mover });
      else this.say('A traveller we do not know.');
    }
  }

  // ---- our house

  private renderOwnHouse(): void {
    const snap = this.session.snapshot();
    const box = this.el('#tab-house');
    if (!snap?.ownHouse) {
      box.innerHTML = '<p class="muted">No house followed.</p>';
      return;
    }
    const o = snap.ownHouse;
    const prov = o.provision !== null ? formatProvision(o.provision) : null;
    box.innerHTML = `
      <h2>${h(o.name)}</h2>
      ${this.houseFacts(o)}
      ${prov ? `<p>Stores: ${prov.label}</p>` : ''}
      <h3>Members (${snap.roster.length})</h3>
      ${this.peopleTable(snap.roster)}
    `;
  }

  private houseFacts(o: HouseView): string {
    const rows: [string, string][] = [
      ['Kind', HOUSE_KIND_LABELS[o.kind]],
      ['Head', o.head ? this.personLink(o.head) : 'unknown'],
    ];
    if (o.heir) rows.push(['Heir', this.personLink(o.heir)]);
    if (o.succession) rows.push(['Succession', SUCCESSION_LABELS[o.succession]]);
    if (o.members !== null) rows.push(['Members', String(o.members)]);
    if (o.wealth !== null) rows.push(['Wealth', String(o.wealth)]);
    rows.push(['Seat', o.seat !== null ? this.countyLink(o.seat) : 'unknown']);
    rows.push(['Land we know of', o.counties.length ? o.counties.map((c) => this.countyLink(c)).join(', ') : 'none']);
    rows.push(['Strongest', formatRank(o.strongest).text]);
    if (!o.ours) {
      rows.push(['Relation', o.relation ? RELATION_LABELS[o.relation] : 'none']);
      rows.push(['Standing with us', formatStanding(o.standing).text]);
      rows.push(['Ended', o.ended === null ? 'unknown' : o.ended ? 'yes' : 'no']);
    }
    return `<table class="facts">${rows.map(([k, v]) => `<tr><th>${h(k)}</th><td>${v}</td></tr>`).join('')}</table>`;
  }

  // ---- people

  private renderPeople(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    for (const b of this.all<HTMLButtonElement>('[data-scope]')) b.classList.toggle('active', b.dataset.scope === this.peopleScope);
    let list = this.peopleScope === 'ours' ? snap.roster : snap.knownPeople;
    if (this.peopleSearch) list = list.filter((p) => p.name.toLowerCase().includes(this.peopleSearch));
    this.el('#people-list').innerHTML = `<p class="muted">${list.length} people</p>${this.peopleTable(list.slice(0, 300))}`;
  }

  private peopleTable(list: PersonCard[]): string {
    if (!list.length) return '<p class="muted">No one.</p>';
    const houses = this.houseNames();
    return `<table class="list"><thead><tr><th>Name</th><th>Age</th><th>Rank</th><th>House</th><th>Role</th><th></th></tr></thead><tbody>${list
      .map((p) => {
        const r = formatRank(p.rank);
        const house = p.house !== null && p.houseKnown ? this.houseLink(p.house, houses.get(p.house)) : p.houseKnown ? 'none' : '?';
        const state = p.alive === false ? 'dead' : p.away ?? '';
        return `<tr><td>${this.personLink(p)}</td><td>${p.age ?? '?'}</td><td title="${h(r.sourceLine)}">${h(r.short)}</td><td>${house}</td><td>${p.role ? ROLE_LABELS[p.role] : ''}</td><td class="muted">${h(state)}</td></tr>`;
      })
      .join('')}</tbody></table>`;
  }

  // ---- houses

  private renderHouses(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    const list = snap.knownHouses;
    this.el('#tab-houses').innerHTML = `<table class="list"><thead><tr><th>House</th><th>Kind</th><th>Head</th><th>Strongest</th><th>Relation</th><th>Standing</th></tr></thead><tbody>${list
      .map(
        (x) =>
          `<tr><td><span class="swatch" style="background:${h(x.colour)}"></span>${this.houseLink(x.id, x.name)}${x.ours ? ' (us)' : ''}${x.ended ? ' (ended)' : ''}</td><td>${HOUSE_KIND_LABELS[x.kind]}</td><td>${x.head ? this.personLink(x.head) : '?'}</td><td>${h(formatRank(x.strongest).short)}</td><td>${x.relation ? RELATION_LABELS[x.relation] : ''}</td><td>${h(formatStanding(x.standing).text)}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  }

  // ---- chronicle: what our house has seen and heard

  private renderChronicle(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    for (const b of this.all<HTMLButtonElement>('[data-cfilter]')) b.classList.toggle('active', b.dataset.cfilter === this.chronicleFilter);
    let items = snap.heard.slice().sort((a, b) => b.heard - a.heard || b.year - a.year || b.id - a.id);
    if (this.chronicleFilter === 'seen') items = items.filter((x) => x.hops === 0);
    if (this.chronicleFilter === 'heard') items = items.filter((x) => x.hops > 0);
    this.el('#chronicle-list').innerHTML = items.length ? `<ul class="chronicle">${items.slice(0, 300).map((x) => this.heardRow(x)).join('')}</ul>` : '<p class="muted">Nothing has reached us yet.</p>';
  }

  private heardRow(x: HeardItem): string {
    const m = formatHeardMeta(x);
    const links = [x.person !== null ? `<button type="button" class="link" data-person="${x.person}">who</button>` : '', x.county !== null ? `<button type="button" class="link" data-county="${x.county}">where</button>` : ''].join(' ');
    // The line itself says who told it and how sure it is (docs/19); the exact figures stay in the tooltip.
    const exact = `${m.source}${x.certainty < 100 ? `, ${x.certainty}% sure` : ''}`;
    return `<li title="${h(exact)}"><span class="muted">Year ${x.year}${x.heard !== x.year ? ` (heard ${x.heard})` : ''} · ${h(m.category)}</span><br/>${h(x.text)} ${links}</li>`;
  }

  // ------------------------------------------------------------------ detail panel

  private openDetail(d: NonNullable<Detail>): void {
    if (d.kind === 'person' && (this.detail?.kind !== 'person' || this.detail.id !== d.id)) {
      this.askTopic = 'self';
      this.askWords = '';
    }
    this.detail = d;
    this.renderDetail();
  }

  private closeDetail(): void {
    this.detail = null;
    this.selectedCounty = null;
    this.el('#detail').hidden = true;
    this.el('#menu-detail').hidden = true;
    if (this.screen === 'game') this.syncMap(false);
  }

  private renderDetail(): void {
    const d = this.detail;
    const panel = this.screen === 'game' ? this.el('#detail') : this.el('#menu-detail');
    if (!d) return;
    let body = '';
    if (d.kind === 'person') body = this.personHtml(d.id);
    else if (d.kind === 'house') body = this.houseHtml(d.id);
    else if (d.kind === 'county') body = this.countyHtml(d.id);
    else if (d.kind === 'saves') body = this.savesHtml();
    else body = this.settingsHtml();
    panel.innerHTML = `<div class="row"><span class="spacer"></span><button type="button" id="btn-close-detail">Close</button></div>${body}`;
    panel.hidden = false;
    panel.querySelector('#btn-close-detail')?.addEventListener('click', () => this.closeDetail());
    if (d.kind === 'person') this.bindAsk(panel, d.id);
    if (d.kind === 'saves') this.bindSaves(panel);
    if (d.kind === 'settings') this.bindSettings(panel);
  }

  private personHtml(id: number): string {
    const p: PersonView | null = this.session.getPersonView(id);
    if (!p) return '<p class="muted">We know nothing of them.</p>';
    const r = formatRank(p.rank);
    const houses = this.houseNames();
    const facts: [string, string][] = [
      ['Age', p.age === null ? 'unknown' : String(p.age)],
      ['Alive', p.alive === null ? 'unknown' : p.alive ? 'yes' : 'no'],
      ['Rank', `${h(r.text)} <span class="muted">(${h(r.sourceLine)})</span>`],
      ['House', p.house !== null && p.houseKnown ? this.houseLink(p.house, houses.get(p.house)) : p.houseKnown ? 'none' : 'unknown'],
    ];
    if (p.role) facts.push(['Role', ROLE_LABELS[p.role]]);
    if (p.away) facts.push(['Away', p.away]);
    if (p.marks.length) facts.push(['Known as', p.marks.map((m) => h(m.label)).join(', ')]);
    const temperament = p.temperament ? `<h3>Temperament</h3><p>${TRAITS.map((t) => `${TRAIT_LABELS[t]}: ${bandWord(p.temperament![t])}`).join(' · ')}</p>` : '';
    const wants = p.wants && p.wants.length ? `<h3>Wants</h3><ul>${p.wants.map((w) => `<li>${h(wantLabel(w.kind))}</li>`).join('')}</ul>` : '';
    const ties = p.ties.length ? `<h3>Ties</h3><ul>${p.ties.map((t) => `<li>${TIE_LABELS[t.kind]}: ${this.personLink({ id: t.person, name: t.name })}${t.alive === false ? ' (dead)' : ''}</li>`).join('')}</ul>` : '';
    const feelings = p.feelings.length
      ? `<h3>Feelings</h3><ul>${p.feelings
          .slice(0, 8)
          .map((f) => {
            const other = f.from === p.id ? f.to : f.from;
            const dir = f.from === p.id ? 'for' : 'from';
            return `<li>${dir} ${this.personLink({ id: other, name: this.session.getPersonView(other)?.name ?? `#${other}` })}: ${describeFeelings(f.feelings).map((c) => h(c.label)).join(', ')}</li>`;
          })
          .join('')}</ul>`
      : '';
    const heard = p.heard.length ? `<h3>Heard of them</h3><ul class="chronicle">${p.heard.slice(0, 8).map((x) => this.heardRow(x)).join('')}</ul>` : '';
    return `
      <h2>${h(p.name)}</h2>
      <table class="facts">${facts.map(([k, v]) => `<tr><th>${h(k)}</th><td>${v}</td></tr>`).join('')}</table>
      ${temperament}${wants}${ties}${feelings}${heard}
      ${p.alive !== false ? this.askHtml(p) : ''}
    `;
  }

  private askHtml(p: PersonView): string {
    const topics: { id: Topic['kind']; label: string }[] = [
      { id: 'self', label: 'About themselves' },
      { id: 'faction', label: 'About their house' },
      { id: 'place', label: 'About our seat' },
      { id: 'news', label: 'Any news' },
      { id: 'laws', label: 'How the world works' },
    ];
    const reply = this.lastReply && this.lastReply.speaker === p.id ? this.lastReply.result : null;
    return `
      <h3>Ask ${h(p.name)}</h3>
      <div class="row">
        <select id="ask-topic">${topics.map((t) => `<option value="${t.id}"${t.id === this.askTopic ? ' selected' : ''}>${t.label}</option>`).join('')}</select>
        <input id="ask-words" type="text" placeholder="Your words (optional)" value="${h(this.askWords)}" />
        <button id="btn-ask" type="button"${this.askBusy ? ' disabled' : ''}>${this.askBusy ? 'Asking…' : 'Ask'}</button>
      </div>
      ${reply ? `<blockquote>${h(reply.reply.line)}</blockquote><p class="muted">Tone: ${h(reply.reply.tone ?? '')} · voice: ${h(reply.reply.source)}</p>` : ''}
    `;
  }

  private bindAsk(panel: HTMLElement, speaker: number): void {
    panel.querySelector<HTMLSelectElement>('#ask-topic')?.addEventListener('change', (e) => (this.askTopic = (e.target as HTMLSelectElement).value as Topic['kind']));
    panel.querySelector<HTMLInputElement>('#ask-words')?.addEventListener('input', (e) => (this.askWords = (e.target as HTMLInputElement).value));
    panel.querySelector('#btn-ask')?.addEventListener('click', () => void this.ask(speaker));
  }

  private async ask(speaker: number): Promise<void> {
    const snap = this.session.snapshot();
    if (!snap || this.askBusy) return;
    const pv = this.session.getPersonView(speaker);
    const topic: Topic =
      this.askTopic === 'faction'
        ? { kind: 'faction', factionId: pv?.house ?? snap.houseId }
        : this.askTopic === 'place'
          ? { kind: 'place', countyId: snap.ownHouse?.seat ?? snap.projection.settlements[0]?.county ?? 0 }
          : this.askTopic === 'news'
            ? { kind: 'news' }
            : this.askTopic === 'laws'
              ? { kind: 'laws' }
              : { kind: 'self' };
    this.askBusy = true;
    this.renderDetail();
    try {
      const result = await this.session.speakWith(speaker, topic, { mode: this.settings.voiceMode, askerWords: this.askWords, env: this.sessionEnv });
      this.lastReply = { speaker, result };
      if (!result) this.say('They will not speak with us.');
    } catch (err) {
      this.say(err instanceof Error ? err.message : 'They could not answer.');
    } finally {
      this.askBusy = false;
      if (this.detail?.kind === 'person' && this.detail.id === speaker) this.renderDetail();
    }
  }

  private houseHtml(id: number): string {
    const o = this.session.getHouseView(id);
    if (!o) return '<p class="muted">We know nothing of that house.</p>';
    return `<h2><span class="swatch" style="background:${h(o.colour)}"></span>${h(o.name)}</h2>${this.houseFacts(o)}`;
  }

  private countyHtml(id: number): string {
    const snap = this.session.snapshot();
    if (!snap) return '';
    const p = snap.projection;
    const k = p.knowledge[id] ?? 0;
    const name = this.session.getGeography()?.counties[id]?.name ?? `County ${id}`;
    if (k === 0) return `<h2>Unknown land</h2><p class="muted">No one of ours has been here or heard of it.</p>`;
    const s = p.settlements.find((x) => x.county === id) ?? null;
    const owner = p.owners[id] != null ? p.factions.find((f) => f.id === p.owners[id]) ?? null : null;
    const rows: [string, string][] = [
      ['What we know', KNOWLEDGE_LABELS[k]],
      ['Held by', owner ? this.houseLink(owner.id, owner.name) : 'no one we know of'],
    ];
    if (s) rows.push(['Settlement', `${h(s.name)}: ${SETTLEMENT_LABELS[s.kind]}, about ${formatPopulation(s.population)} people`]);
    for (const layer of p.layers) {
      const v = layer.values[id];
      if (v !== null && v !== undefined) rows.push([layer.label, h(String(v))]);
    }
    const omens = p.omens.filter((o) => o.county === id).map((o) => OMEN_LABELS[o.kind]);
    if (omens.length) rows.push(['Signs', h(omens.join(', '))]);
    const heard = snap.heard.filter((x) => x.county === id).slice(0, 6);
    return `
      <h2>${h(s?.name ?? name)}</h2>
      <table class="facts">${rows.map(([a, b]) => `<tr><th>${h(a)}</th><td>${b}</td></tr>`).join('')}</table>
      ${heard.length ? `<h3>Heard of here</h3><ul class="chronicle">${heard.map((x) => this.heardRow(x)).join('')}</ul>` : ''}
    `;
  }

  // ---- saves and settings

  private savesHtml(): string {
    const slots = listSaveSlots(this.store);
    const can = this.session.hasWorld();
    return `
      <h2>Saves</h2>
      ${can ? '<div class="row"><input id="save-label" type="text" placeholder="Label (optional)" /><button id="btn-save-new" type="button">Save</button><button id="btn-export" type="button">Export file</button></div>' : ''}
      <div class="row"><button id="btn-import" type="button">Import file</button></div>
      ${
        slots.length
          ? `<table class="list"><tbody>${slots
              .map(
                (s) =>
                  `<tr><td>${h(s.label)}<br/><span class="muted">${h(s.houseName)}, year ${s.year} · ${h(s.seedLabel)} · ${h(new Date(s.savedAt).toLocaleString())}</span></td><td><button type="button" data-load="${h(s.id)}">Load</button> <button type="button" data-delete="${h(s.id)}">Delete</button></td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="muted">No saves yet.</p>'
      }
    `;
  }

  private bindSaves(panel: HTMLElement): void {
    panel.querySelector('#btn-save-new')?.addEventListener('click', () => void this.saveNew(panel.querySelector<HTMLInputElement>('#save-label')?.value ?? ''));
    panel.querySelector('#btn-export')?.addEventListener('click', () => this.exportFile());
    panel.querySelector('#btn-import')?.addEventListener('click', () => this.el<HTMLInputElement>('#import-input').click());
    for (const b of Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-load]')))
      b.addEventListener('click', async () => {
        const payload = getSaveSlotPayload(b.dataset.load!, this.store);
        if (!payload) return;
        try {
          const snap = await this.session.importSaveAny(payload);
          this.closeDetail();
          this.enter(snap);
        } catch {
          this.say('That save could not be read.');
        }
      });
    for (const b of Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-delete]')))
      b.addEventListener('click', () => {
        deleteSaveSlot(b.dataset.delete!, this.store);
        this.renderDetail();
        if (this.screen === 'menu') this.renderMenu();
      });
  }

  private async saveNew(label: string): Promise<void> {
    const snap = this.session.snapshot();
    if (!snap) return;
    try {
      const payload = await this.session.exportSaveCompact(label);
      putSaveSlot(
        `slot-${Date.now()}`,
        { label: label.trim() || `${snap.ownHouse?.name ?? 'House'}, year ${snap.year}`, seedLabel: snap.seedLabel, year: snap.year, term: snap.term, houseId: snap.houseId, houseName: snap.ownHouse?.name ?? `House ${snap.houseId}`, savedAt: new Date().toISOString() },
        payload,
        this.store,
      );
      this.say('Saved.');
      this.renderDetail();
    } catch {
      this.say('Could not save: storage may be full.');
    }
  }

  private exportFile(): void {
    const snap = this.session.snapshot();
    if (!snap) return;
    const blob = new Blob([this.session.exportSave()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${snap.seedLabel.replace(/[^\w-]+/g, '_')}-year-${snap.year}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  private async autosave(): Promise<void> {
    const snap = this.session.snapshot();
    if (!snap) return;
    // Compression finishes later; if a newer autosave began meanwhile, this one is not written.
    const seq = ++this.autosaveSeq;
    try {
      const payload = await this.session.exportSaveCompact('Autosave');
      if (seq !== this.autosaveSeq) return;
      putSaveSlot(
        AUTOSAVE_SLOT_ID,
        { label: 'Autosave', seedLabel: snap.seedLabel, year: snap.year, term: snap.term, houseId: snap.houseId, houseName: snap.ownHouse?.name ?? `House ${snap.houseId}`, savedAt: new Date().toISOString(), isAuto: true },
        payload,
        this.store,
      );
      this.autosaveFailed = false;
    } catch {
      if (!this.autosaveFailed) this.say('Autosave failed: storage is full. Delete an old save.');
      this.autosaveFailed = true;
    }
  }

  private settingsHtml(): string {
    const s = this.settings;
    return `
      <h2>Settings</h2>
      <table class="facts">
        <tr><th>Colours</th><td><button id="btn-theme" type="button">${s.theme === 'night' ? 'Dark' : 'Light'}</button></td></tr>
        <tr><th>Reduced motion</th><td><button id="btn-motion" type="button">${s.reducedMotion ? 'On' : 'Off'}</button></td></tr>
        <tr><th>Voice</th><td><button id="btn-voice" type="button">${s.voiceMode === 'model' ? 'Language model' : 'Templates (offline)'}</button></td></tr>
      </table>
      <h3>Model keys (this session only, never saved)</h3>
      <div class="row"><input id="key-or" type="password" placeholder="OpenRouter key" value="${h(this.sessionEnv.OPENROUTER_API_KEY ?? '')}" /></div>
      <div class="row"><input id="key-ng" type="password" placeholder="NanoGPT key" value="${h(this.sessionEnv.NANOGPT_API_KEY ?? '')}" /></div>
    `;
  }

  private bindSettings(panel: HTMLElement): void {
    const save = () => {
      saveSettings(this.settings, this.store);
      this.applyTheme();
      this.mapView?.setState({ theme: this.settings.theme, reducedMotion: this.settings.reducedMotion });
      this.renderDetail();
    };
    panel.querySelector('#btn-theme')?.addEventListener('click', () => {
      this.settings = { ...this.settings, theme: this.settings.theme === 'night' ? 'day' : 'night' };
      save();
    });
    panel.querySelector('#btn-motion')?.addEventListener('click', () => {
      this.settings = { ...this.settings, reducedMotion: !this.settings.reducedMotion };
      save();
    });
    panel.querySelector('#btn-voice')?.addEventListener('click', () => {
      this.settings = { ...this.settings, voiceMode: this.settings.voiceMode === 'model' ? 'template' : 'model' };
      save();
    });
    panel.querySelector<HTMLInputElement>('#key-or')?.addEventListener('change', (e) => (this.sessionEnv.OPENROUTER_API_KEY = (e.target as HTMLInputElement).value.trim() || undefined));
    panel.querySelector<HTMLInputElement>('#key-ng')?.addEventListener('change', (e) => (this.sessionEnv.NANOGPT_API_KEY = (e.target as HTMLInputElement).value.trim() || undefined));
  }

  // ------------------------------------------------------------------ links

  private houseNames(): Map<number, string> {
    const snap = this.session.snapshot();
    return new Map((snap?.knownHouses ?? []).map((x) => [x.id, x.name]));
  }

  private personLink(p: { id: number; name: string }): string {
    return `<button type="button" class="link" data-person="${p.id}">${h(p.name)}</button>`;
  }

  private houseLink(id: number, name: string | undefined): string {
    return `<button type="button" class="link" data-house="${id}">${h(name ?? `House ${id}`)}</button>`;
  }

  private countyLink(id: number): string {
    const name = this.session.getGeography()?.counties[id]?.name ?? `County ${id}`;
    return `<button type="button" class="link" data-county="${id}">${h(name)}</button>`;
  }
}
