// UI state, settings, save metadata and read-only snapshot types for the plain screens (docs/16-screens-brief.md).
// Erasable TypeScript only: runs natively in Node 22 and strips cleanly for browser/Capacitor.

import type { HeardItem, MapProjection } from '../contracts/map.ts';
import type { HouseView, PersonCard } from '../contracts/screens.ts';

/** Light ('day') or dark ('night') colours. */
export type Theme = 'day' | 'night';
export type ScreenName = 'menu' | 'story' | 'game';
export type TabName = 'map' | 'house' | 'people' | 'houses' | 'chronicle';
export type SimSpeed = 0 | 1 | 2 | 3;
export type VoiceMode = 'template' | 'model';
export type AdvanceCondition = 'tick' | 'year' | 'omen' | 'word' | 'rise';

export interface UiSettings {
  theme: Theme;
  reducedMotion: boolean;
  voiceMode: VoiceMode;
}

export interface SaveSlotMeta {
  id: string;
  label: string;
  seedLabel: string;
  year: number;
  term: number;
  houseId: number;
  houseName: string;
  savedAt: string;
  isAuto?: boolean;
}

export interface UiSaveEnvelope {
  /** 1: `simSave` holds the engine's save text. 2: `simSaveGz` holds it compressed (gzip, base64; docs/11 E5). */
  uiSaveVersion: 1 | 2;
  seedLabel: string;
  houseId: number;
  houseName: string;
  label: string;
  savedAt: string;
  simSave?: string;
  simSaveGz?: string;
}

/**
 * Everything a screen renders for the followed house. Produced strictly through
 * `src/sim/views.ts` and `src/sim/projection.ts` — never direct world internals.
 */
export interface GameSnapshot {
  seedLabel: string;
  seedNumber: number;
  year: number;
  tick: number;
  /** Ticks since the year began (0 to ticks-per-year - 1). */
  tickOfYear: number;
  term: number;
  houseId: number;
  ownHouse: HouseView | null;
  roster: PersonCard[];
  knownPeople: PersonCard[];
  knownHouses: HouseView[];
  projection: MapProjection;
  heard: HeardItem[];
}

export interface AdvanceResult {
  ticksAdvanced: number;
  matched: boolean;
  reason: string;
}

export interface SeedPreview {
  seedLabel: string;
  houses: HouseView[];
  countyCount: number;
  regionCount: number;
}
