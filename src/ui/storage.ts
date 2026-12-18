// Local persistence for UI settings and save slots (browser localStorage or injected test store).
// Keys for optional AI voice are NEVER bundled or persisted to disk; if a user provides one in-session
// it stays strictly in memory / sessionStorage.

import type { SaveSlotMeta, UiSaveEnvelope, UiSettings } from './types.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const SETTINGS_KEY = 'sim.ui.settings.v1';
const INDEX_KEY = 'sim.ui.saves.index.v1';
const SLOT_PREFIX = 'sim.ui.saves.slot.v1.';
export const AUTOSAVE_SLOT_ID = 'autosave';
/** The most save slots kept; the oldest beyond it are deleted. */
const MAX_SLOTS = 16;

export const DEFAULT_UI_SETTINGS: UiSettings = {
  theme: 'day',
  reducedMotion: false,
  voiceMode: 'template',
};

export function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

export function defaultBrowserStorage(): StorageLike {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return createMemoryStorage();
}

export function loadSettings(store: StorageLike = defaultBrowserStorage()): UiSettings {
  try {
    const raw = store.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_UI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UiSettings>;
    return {
      theme: parsed.theme === 'night' ? 'night' : 'day',
      reducedMotion: Boolean(parsed.reducedMotion),
      voiceMode: parsed.voiceMode === 'model' ? 'model' : 'template',
    };
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function saveSettings(settings: UiSettings, store: StorageLike = defaultBrowserStorage()): void {
  try {
    store.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / private-mode storage failures gracefully.
  }
}

export function listSaveSlots(store: StorageLike = defaultBrowserStorage()): SaveSlotMeta[] {
  try {
    const raw = store.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is SaveSlotMeta => Boolean(s && typeof s.id === 'string' && typeof s.seedLabel === 'string'))
      .sort((a, b) => (a.isAuto ? -1 : b.isAuto ? 1 : b.savedAt.localeCompare(a.savedAt)));
  } catch {
    return [];
  }
}

function writeSaveIndex(slots: SaveSlotMeta[], store: StorageLike): void {
  store.setItem(INDEX_KEY, JSON.stringify(slots));
}

export function putSaveSlot(
  id: string,
  meta: Omit<SaveSlotMeta, 'id'>,
  payload: string,
  store: StorageLike = defaultBrowserStorage(),
): SaveSlotMeta {
  const entry: SaveSlotMeta = { id, ...meta };
  const before = listSaveSlots(store);
  const isNew = !before.some((s) => s.id === id);
  // Throws when storage is full: nothing changed, and the caller tells the player.
  store.setItem(SLOT_PREFIX + id, payload);
  const existing = before.filter((s) => s.id !== id);
  existing.unshift(entry);
  try {
    writeSaveIndex(existing.slice(0, MAX_SLOTS), store);
  } catch (err) {
    // A save no list points to could never be loaded or deleted: take it back out.
    if (isNew) store.removeItem(SLOT_PREFIX + id);
    throw err;
  }
  // Slots that fell off the list take their saves with them, or they would fill storage unseen.
  for (const dropped of existing.slice(MAX_SLOTS)) store.removeItem(SLOT_PREFIX + dropped.id);
  return entry;
}

export function getSaveSlotPayload(id: string, store: StorageLike = defaultBrowserStorage()): string | null {
  try {
    return store.getItem(SLOT_PREFIX + id);
  } catch {
    return null;
  }
}

export function deleteSaveSlot(id: string, store: StorageLike = defaultBrowserStorage()): void {
  try {
    store.removeItem(SLOT_PREFIX + id);
    const remaining = listSaveSlots(store).filter((s) => s.id !== id);
    writeSaveIndex(remaining, store);
  } catch {
    // Ignore storage failures.
  }
}

/** A save read from text: the engine's save as text (`simSave`) or compressed (`simSaveGz`, base64 gzip). */
export function parseSaveText(text: string): { simSave?: string; simSaveGz?: string; houseId?: number; seedLabel?: string; label?: string } {
  const parsed = JSON.parse(text) as Partial<UiSaveEnvelope> & { version?: number; world?: unknown };
  const meta = () => ({
    houseId: typeof parsed.houseId === 'number' ? parsed.houseId : undefined,
    seedLabel: typeof parsed.seedLabel === 'string' ? parsed.seedLabel : undefined,
    label: typeof parsed.label === 'string' ? parsed.label : undefined,
  });
  if (parsed && parsed.uiSaveVersion === 1 && typeof parsed.simSave === 'string') return { simSave: parsed.simSave, ...meta() };
  if (parsed && parsed.uiSaveVersion === 2 && typeof parsed.simSaveGz === 'string') return { simSaveGz: parsed.simSaveGz, ...meta() };
  // Also accept raw `saveWorld(w)` output directly for seamless compatibility with engine saves.
  if (parsed && typeof parsed.version === 'number' && parsed.world) {
    return { simSave: text };
  }
  throw new Error('Unrecognized save file format.');
}
