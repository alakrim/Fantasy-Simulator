// Strict read-only boundary between Screens and the live simulation (docs/16-screens-brief.md).
//
// Rules enforced here:
// - Never reads `w.people`, `w.factions`, `w.counties`, `w.chronicle`, `w.laws`, or `w.treasures`.
// - All people, house, map and rumour data come strictly from `src/sim/views.ts` and `src/sim/projection.ts`.
// - Never mutates world state directly; stepping goes through `step()`, persistence through `saveWorld`/`loadWorld`.
// - Leaves `isPlayer` untouched until simulation player acts (docs/14 B5) exist.

import type { Geography } from '../contracts/map.ts';
import type { HouseStory, HouseView, PersonView } from '../contracts/screens.ts';
import { houseStory, prehistory, startingHouse, startYears } from '../sim/start.ts';
import { createMapWorld } from '../map/adapter.ts';
import { step, TICKS_PER_YEAR } from '../sim/step.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../sim/tuning.ts';
import type { World } from '../sim/types.ts';
import { houseView, housesKnownTo, peopleKnownTo, personView, rosterOf } from '../sim/views.ts';
import { heardBy, projectFor } from '../sim/projection.ts';
import { base64ToBytes, bytesToBase64, loadCompressed, loadWorld, saveCompressed, saveWorld } from '../engine/save.ts';
import { createVoiceSession, decideSpeech, frameFor, speak } from '../voice/index.ts';
import type { SpeakerFrame, SpeechDecision, Topic, VoiceReply, VoiceSession } from '../voice/types.ts';
import { parseSaveText } from './storage.ts';
import type { AdvanceCondition, AdvanceResult, GameSnapshot, SeedPreview, UiSaveEnvelope, VoiceMode } from './types.ts';

export const PRESET_SEEDS: readonly string[] = [
  'Crimson Winter',
  'Jade Moon',
  'Ashen Peak',
  'Rain Over North Gorge',
  'Silent Pine',
  'Mist of Red Cliff',
  'Cold Dew Valley',
  'Autumn Lantern',
  'Broken Reed Pass',
  'Gilded Crane',
];

/** A fresh seed for a new world: chosen outside the simulation, which is deterministic given it. */
export function randomSeedText(): string {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

/** Safely call `houseView(w, id, id)` without throwing when `id` is past the last house. */
function safeOwnHouseView(w: World, id: number, T: Tuning): HouseView | null {
  try {
    return houseView(w, id, id, T);
  } catch {
    return null;
  }
}

/**
 * List every living house in a world strictly through `houseView(w, id, id)` —
 * never reading `w.factions` directly.
 */
export function listActiveHouses(w: World, T: Tuning = DEFAULT_SIM_TUNING): HouseView[] {
  const out: HouseView[] = [];
  for (let id = 0; ; id++) {
    const view = safeOwnHouseView(w, id, T);
    if (!view) break;
    if (!view.ended) out.push(view);
  }
  return out;
}

export interface SpeakResult {
  frame: SpeakerFrame;
  decision: SpeechDecision;
  reply: VoiceReply;
}

export class GameSession {
  private world: World | null = null;
  private viewerHouseId = 0;
  private cachedSnapshot: GameSnapshot | null = null;
  private voiceSession: VoiceSession;
  private readonly tuning: Tuning;

  constructor(T: Tuning = DEFAULT_SIM_TUNING) {
    this.tuning = T;
    this.voiceSession = createVoiceSession(T);
  }

  hasWorld(): boolean {
    return this.world !== null;
  }

  getHouseId(): number {
    return this.viewerHouseId;
  }

  /** Deterministically preview starting houses for a seed on the New World screen. */
  previewSeed(seedText: string): SeedPreview {
    const clean = seedText.trim() || PRESET_SEEDS[0];
    const w = createMapWorld(clean, { tuning: this.tuning });
    const houses = listActiveHouses(w, this.tuning);
    return {
      seedLabel: w.seedText,
      houses,
      countyCount: w.geo.counties.length,
      regionCount: w.geo.regions.length,
    };
  }

  /** Create a fresh world from `seedText` and follow `houseId` without enabling `isPlayer`. */
  newWorld(seedText: string, houseId = 0): GameSnapshot {
    const clean = seedText.trim() || PRESET_SEEDS[0];
    const w = createMapWorld(clean, { tuning: this.tuning });
    const houses = listActiveHouses(w, this.tuning);
    const chosen = houses.find((h) => h.id === houseId) ?? houses[0];
    this.world = w;
    this.viewerHouseId = chosen ? chosen.id : 0;
    this.voiceSession = createVoiceSession(this.tuning);
    this.cachedSnapshot = null;
    return this.snapshot()!;
  }

  /**
   * Begin a world the way a game begins (docs/16): it runs its years before the player arrives,
   * then the seed decides which family they belong to, and that family's story is told.
   * Yields to the screen between years so it can show progress.
   */
  async beginWorld(seedText: string, onYear?: (year: number, of: number) => void): Promise<{ snap: GameSnapshot; story: HouseStory | null }> {
    const clean = seedText.trim() || randomSeedText();
    const w = createMapWorld(clean, { tuning: this.tuning });
    const of = startYears(this.tuning);
    onYear?.(w.year, of);
    for (const year of prehistory(w, this.tuning)) {
      onYear?.(year, of);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const house = startingHouse(w, this.tuning);
    this.world = w;
    this.viewerHouseId = house >= 0 ? house : 0;
    this.voiceSession = createVoiceSession(this.tuning);
    this.cachedSnapshot = null;
    return { snap: this.snapshot()!, story: houseStory(w, this.viewerHouseId, this.tuning) };
  }

  /** The followed house's story as it knows it, today. */
  storyOfHouse(): HouseStory | null {
    return this.world ? houseStory(this.world, this.viewerHouseId, this.tuning) : null;
  }

  /** Switch which house's eyes the UI views the world through (read-only observer switch). */
  followHouse(houseId: number): GameSnapshot | null {
    if (!this.world) return null;
    const target = safeOwnHouseView(this.world, houseId, this.tuning);
    if (!target) return null;
    this.viewerHouseId = houseId;
    this.cachedSnapshot = null;
    return this.snapshot();
  }

  /** Advance the simulation by one deterministic tick (10 days). */
  stepOne(): GameSnapshot | null {
    if (!this.world) return null;
    step(this.world, this.tuning);
    this.cachedSnapshot = null;
    return this.snapshot();
  }

  /** Advance by `count` ticks deterministically. */
  stepMany(count: number): GameSnapshot | null {
    if (!this.world) return null;
    const n = Math.max(0, Math.floor(count));
    for (let i = 0; i < n; i++) step(this.world, this.tuning);
    this.cachedSnapshot = null;
    return this.snapshot();
  }

  /**
   * Step tick-by-tick until `cond` occurs in what our followed house observes,
   * bounded by `maxTicks` so the UI never freezes.
   */
  advanceUntil(cond: AdvanceCondition, maxTicks = TICKS_PER_YEAR * 5): AdvanceResult {
    if (!this.world) return { ticksAdvanced: 0, matched: false, reason: 'No active world.' };
    if (cond === 'tick') {
      this.stepOne();
      return { ticksAdvanced: 1, matched: true, reason: 'Advanced 1 tick.' };
    }

    const startSnap = this.snapshot()!;
    const startYear = startSnap.year;
    const seenHeardIds = new Set(startSnap.heard.map((h) => h.id));
    const startOmenKey = startSnap.projection.omens.map((o) => `${o.county}:${o.kind}:${o.intensity}`).join('|');

    let ticks = 0;
    const limit = cond === 'year' ? TICKS_PER_YEAR : Math.max(1, maxTicks);

    while (ticks < limit) {
      step(this.world, this.tuning);
      ticks++;
      this.cachedSnapshot = null;

      if (cond === 'year') {
        if (this.world.year > startYear) {
          return { ticksAdvanced: ticks, matched: true, reason: `Reached Year ${this.world.year}.` };
        }
        continue;
      }

      // Check only what our house knows / hears — never hidden truth!
      const heard = heardBy(this.world, this.viewerHouseId, this.tuning);
      const newItems = heard.filter((h) => !seenHeardIds.has(h.id));

      if (cond === 'word' && newItems.length > 0) {
        return { ticksAdvanced: ticks, matched: true, reason: newItems[0].text };
      }

      if (cond === 'rise') {
        const risen = newItems.find((h) => h.kind === 'rise' || h.kind.startsWith('rise.'));
        if (risen) return { ticksAdvanced: ticks, matched: true, reason: risen.text };
      }

      if (cond === 'omen') {
        const proj = projectFor(this.world, this.viewerHouseId, this.tuning);
        const key = proj.omens.map((o) => `${o.county}:${o.kind}:${o.intensity}`).join('|');
        if (proj.omens.length > 0 && key !== startOmenKey) {
          return { ticksAdvanced: ticks, matched: true, reason: `Omen sighted in Year ${proj.year}.` };
        }
      }
    }

    return {
      ticksAdvanced: ticks,
      matched: false,
      reason: `Advanced ${ticks} tick${ticks === 1 ? '' : 's'} with no matching report.`,
    };
  }

  /** Read-only snapshot strictly from `views.ts` and `projection.ts`. */
  snapshot(): GameSnapshot | null {
    if (!this.world) return null;
    if (this.cachedSnapshot) return this.cachedSnapshot;

    const w = this.world;
    const v = this.viewerHouseId;
    const ownHouse = houseView(w, v, v, this.tuning);
    const roster = rosterOf(w, v, this.tuning);
    const knownPeople = peopleKnownTo(w, v, this.tuning);
    const knownHouses = housesKnownTo(w, v, this.tuning);
    const projection = projectFor(w, v, this.tuning);
    const heard = projection.heard ?? heardBy(w, v, this.tuning);

    this.cachedSnapshot = {
      seedLabel: w.seedText,
      seedNumber: w.seed,
      year: w.year,
      tick: w.tick,
      tickOfYear: w.tick % TICKS_PER_YEAR,
      term: projection.term,
      houseId: v,
      ownHouse,
      roster,
      knownPeople,
      knownHouses,
      projection,
      heard,
    };
    return this.cachedSnapshot;
  }

  getGeography(): Geography | null {
    return this.world ? this.world.geo : null;
  }

  getPersonView(personId: number): PersonView | null {
    if (!this.world) return null;
    return personView(this.world, this.viewerHouseId, personId, this.tuning);
  }

  getHouseView(targetHouseId: number): HouseView | null {
    if (!this.world) return null;
    return houseView(this.world, this.viewerHouseId, targetHouseId, this.tuning);
  }

  /** List all currently living houses (used only when a followed house has ended so the viewer can follow another). */
  getActiveHouses(): HouseView[] {
    if (!this.world) return [];
    return listActiveHouses(this.world, this.tuning);
  }

  /**
   * Ask someone a question via `src/voice`: the simulation decides what they know,
   * keep back or bend; template voice runs offline by default, optional AI voice only if enabled.
   */
  async speakWith(
    speakerId: number,
    topic: Topic,
    opts: {
      mode?: VoiceMode;
      askerWords?: string;
      env?: Record<string, string | undefined>;
      fetch?: typeof fetch;
    } = {},
  ): Promise<SpeakResult | null> {
    if (!this.world) return null;
    const snap = this.snapshot();
    if (!snap) return null;

    // Verify through views that our house actually knows this speaker and pick our asker from views.
    const knownSpeaker = personView(this.world, this.viewerHouseId, speakerId, this.tuning);
    if (!knownSpeaker || knownSpeaker.alive === false) return null;
    const askerId = snap.ownHouse?.head?.id ?? snap.roster[0]?.id;
    if (askerId === undefined) return null;

    // Resolve Person references solely to hand into `src/voice` (never read onto any screen).
    const speakerRef = this.world.people[speakerId];
    const askerRef = this.world.people[askerId];
    if (!speakerRef || !askerRef) return null;

    const frame = frameFor(this.world, this.tuning, speakerRef, askerRef, topic);
    const decision = decideSpeech(this.world, this.tuning, frame);
    const reply = await speak(
      frame,
      decision,
      {
        mode: opts.mode ?? 'template',
        session: this.voiceSession,
        askerWords: opts.askerWords,
        ai: {
          env: opts.env,
          fetch: opts.fetch,
        },
      },
      this.tuning,
    );
    return { frame, decision, reply };
  }

  /** Export the live world wrapped with UI metadata (using `src/engine/save.ts`). */
  exportSave(label?: string): string {
    if (!this.world) throw new Error('No active world to save.');
    const envelope: UiSaveEnvelope = { ...this.saveHead(label), uiSaveVersion: 1, simSave: saveWorld(this.world) };
    return JSON.stringify(envelope);
  }

  /** What a save says of itself, without the world. */
  private saveHead(label?: string): Omit<UiSaveEnvelope, 'uiSaveVersion' | 'simSave' | 'simSaveGz'> {
    const snap = this.snapshot()!;
    const houseName = snap.ownHouse?.name ?? `House ${this.viewerHouseId}`;
    return {
      seedLabel: snap.seedLabel,
      houseId: this.viewerHouseId,
      houseName,
      label: label?.trim() || `${houseName} · Year ${snap.year}`,
      savedAt: new Date().toISOString(),
    };
  }

  /**
   * A save for the app's own storage: the engine's compressed save (docs/11 E5) in a small envelope,
   * about a seventh of `exportSave`. The world is read when this is called, before anything is awaited.
   */
  async exportSaveCompact(label?: string): Promise<string> {
    if (!this.world) throw new Error('No active world to save.');
    const head = this.saveHead(label);
    const bytes = await saveCompressed(this.world);
    const envelope: UiSaveEnvelope = { ...head, uiSaveVersion: 2, simSaveGz: bytesToBase64(bytes) };
    return JSON.stringify(envelope);
  }

  /** Load any save this app has written: compressed (version 2), plain (version 1), or the engine's raw text. */
  async importSaveAny(text: string): Promise<GameSnapshot> {
    const parsed = parseSaveText(text);
    if (parsed.simSaveGz === undefined) return this.importSave(text);
    return this.adoptLoaded(await loadCompressed(base64ToBytes(parsed.simSaveGz)), parsed.houseId);
  }

  /** Replace the active world completely from either a UI save envelope or a raw `saveWorld` JSON string. */
  importSave(text: string): GameSnapshot {
    const parsed = parseSaveText(text);
    if (parsed.simSave === undefined) throw new Error('This save is compressed: load it with importSaveAny.');
    return this.adoptLoaded(loadWorld(parsed.simSave), parsed.houseId);
  }

  private adoptLoaded(loaded: World, savedHouse: number | undefined): GameSnapshot {
    const active = listActiveHouses(loaded, this.tuning);
    let houseId = savedHouse;
    if (houseId === undefined || !safeOwnHouseView(loaded, houseId, this.tuning)) {
      houseId = active[0]?.id ?? 0;
    }
    this.world = loaded;
    this.viewerHouseId = houseId;
    this.voiceSession = createVoiceSession(this.tuning);
    this.cachedSnapshot = null;
    return this.snapshot()!;
  }
}
