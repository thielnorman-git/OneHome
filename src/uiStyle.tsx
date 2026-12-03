import { createContext, useContext } from 'react';

/**
 * UI design style:
 *  - 'swiss'   → Technical / Swiss Grid (sharp 2px geometry, zinc canvas, gold & neon accents)
 *  - 'classic' → Original OneHome look (rounded cards, slate canvas, cyan accents)
 *
 * The choice is persisted per family profile (falls back to a device-wide default),
 * so every family member can pick their favourite design on the same device.
 */
export type UiStyle = 'swiss' | 'classic';

const STORAGE_KEY = 'oh-ui-style';
const GLOBAL_KEY = '__global';
const LAST_KEY = '__last';

type UiStyleMap = Record<string, UiStyle | undefined>;

function normalizeUiStyle(val: unknown): UiStyle | undefined {
  return val === 'classic' || val === 'swiss' ? val : undefined;
}

function readMap(): UiStyleMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: UiStyleMap = {};
    for (const [k, v] of Object.entries(parsed)) out[k] = normalizeUiStyle(v);
    return out;
  } catch {
    return {};
  }
}

function writeMap(map: UiStyleMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/** Style used before the active profile is known (last applied style → device default → swiss). */
export function getInitialUiStyle(): UiStyle {
  const map = readMap();
  return map[LAST_KEY] ?? map[GLOBAL_KEY] ?? 'swiss';
}

/** Style for a specific family profile (or the device-wide default when no profile is active). */
export function getStoredUiStyle(profileId?: string | null): UiStyle {
  const map = readMap();
  if (profileId && map[profileId]) return map[profileId] as UiStyle;
  return map[GLOBAL_KEY] ?? map[LAST_KEY] ?? 'swiss';
}

export function storeUiStyle(profileId: string | null | undefined, style: UiStyle): void {
  const map = readMap();
  map[profileId || GLOBAL_KEY] = style;
  map[LAST_KEY] = style;
  writeMap(map);
}

export function applyUiStyleToDocument(style: UiStyle): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.uiStyle = style;
}

// Apply the last used style immediately at module load to avoid a flash of the wrong design.
if (typeof document !== 'undefined') {
  applyUiStyleToDocument(getInitialUiStyle());
}

export const UiStyleContext = createContext<UiStyle>('swiss');

export function useUiStyle(): UiStyle {
  return useContext(UiStyleContext);
}
