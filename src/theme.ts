import type { ColorMode, DesignPreset, NavLayout } from '@shared/types';

export const VALID_DESIGN_PRESETS: DesignPreset[] = ['card_board', 'swiss_grid', 'classic'];
export const VALID_COLOR_MODES: ColorMode[] = ['light', 'dark', 'system'];
export const VALID_NAV_LAYOUTS: NavLayout[] = ['left', 'top'];

export const DEFAULT_DESIGN_PRESET: DesignPreset = 'card_board';
export const DEFAULT_COLOR_MODE: ColorMode = 'light';
export const DEFAULT_NAV_LAYOUT: NavLayout = 'left';

/**
 * Per-device explicit UI shell/appearance overrides (stored strictly in this browser's localStorage).
 * Separate from the fast boot-cache keys (`oh-design-preset`, `oh-color-mode`, `oh-nav-layout`) so
 * uncustomized devices still follow the server's Admin fallback defaults, while customized devices
 * keep their own choice permanently.
 */
export const DEVICE_APPEARANCE_STORAGE_KEY = 'oh-device-appearance';

export interface DeviceAppearanceOverrides {
  designPreset?: DesignPreset;
  colorMode?: ColorMode;
  navLayout?: NavLayout;
}

export interface EffectiveAppearance {
  designPreset: DesignPreset;
  colorMode: ColorMode;
  navLayout: NavLayout;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeDesignPreset(val?: string | null): DesignPreset {
  if (val === 'card_board' || val === 'swiss_grid' || val === 'classic') return val;
  // Legacy preset mapping for existing installations
  if (val === 'daylight_pastel') return 'classic';
  if (
    val === 'default' ||
    val === 'kiosk_high_contrast' ||
    val === 'warm_family_soft' ||
    val === 'compact_dense'
  ) {
    return 'swiss_grid';
  }
  return DEFAULT_DESIGN_PRESET;
}

export function normalizeColorMode(val?: string | null): ColorMode {
  return VALID_COLOR_MODES.includes(val as ColorMode) ? (val as ColorMode) : DEFAULT_COLOR_MODE;
}

export function normalizeNavLayout(val?: string | null): NavLayout {
  return VALID_NAV_LAYOUTS.includes(val as NavLayout) ? (val as NavLayout) : DEFAULT_NAV_LAYOUT;
}

export function resolveColorMode(mode: ColorMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function readDeviceAppearanceOverrides(storage: StorageLike | null = getDefaultStorage()): DeviceAppearanceOverrides {
  if (!storage) return {};
  try {
    const raw = storage.getItem(DEVICE_APPEARANCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: DeviceAppearanceOverrides = {};
    if (typeof parsed.designPreset === 'string' && parsed.designPreset.trim() !== '') {
      out.designPreset = normalizeDesignPreset(parsed.designPreset);
    }
    if (typeof parsed.colorMode === 'string' && parsed.colorMode.trim() !== '') {
      out.colorMode = normalizeColorMode(parsed.colorMode);
    }
    if (typeof parsed.navLayout === 'string' && parsed.navLayout.trim() !== '') {
      out.navLayout = normalizeNavLayout(parsed.navLayout);
    }
    return out;
  } catch {
    return {};
  }
}

export function hasDeviceAppearanceOverrides(storage: StorageLike | null = getDefaultStorage()): boolean {
  return Object.keys(readDeviceAppearanceOverrides(storage)).length > 0;
}

export function saveDeviceAppearanceOverrides(
  patch: DeviceAppearanceOverrides,
  storage: StorageLike | null = getDefaultStorage()
): DeviceAppearanceOverrides {
  const prev = readDeviceAppearanceOverrides(storage);
  const next: DeviceAppearanceOverrides = { ...prev };
  if (patch.designPreset !== undefined) next.designPreset = normalizeDesignPreset(patch.designPreset);
  if (patch.colorMode !== undefined) next.colorMode = normalizeColorMode(patch.colorMode);
  if (patch.navLayout !== undefined) next.navLayout = normalizeNavLayout(patch.navLayout);
  if (storage) {
    try {
      storage.setItem(DEVICE_APPEARANCE_STORAGE_KEY, JSON.stringify(next));
      if (next.designPreset) storage.setItem('oh-design-preset', next.designPreset);
      if (next.colorMode) storage.setItem('oh-color-mode', next.colorMode);
      if (next.navLayout) storage.setItem('oh-nav-layout', next.navLayout);
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function clearDeviceAppearanceOverrides(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(DEVICE_APPEARANCE_STORAGE_KEY);
    storage.removeItem('oh-design-preset');
    storage.removeItem('oh-color-mode');
    storage.removeItem('oh-nav-layout');
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves the effective appearance for this device:
 * explicit per-device overrides always take precedence over the server's Admin fallback defaults.
 */
export function resolveEffectiveAppearance(
  serverDefaults?: Partial<EffectiveAppearance> | null,
  overrides: DeviceAppearanceOverrides = {}
): EffectiveAppearance {
  return {
    designPreset: normalizeDesignPreset(overrides.designPreset ?? serverDefaults?.designPreset),
    colorMode: normalizeColorMode(overrides.colorMode ?? serverDefaults?.colorMode),
    navLayout: normalizeNavLayout(overrides.navLayout ?? serverDefaults?.navLayout),
  };
}

export function applyThemeToDocument(preset: DesignPreset, colorMode: ColorMode): 'light' | 'dark' {
  const safePreset = normalizeDesignPreset(preset);
  const safeMode = normalizeColorMode(colorMode);
  const resolved: 'light' | 'dark' = resolveColorMode(safeMode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.themePreset = safePreset;
    root.dataset.colorMode = resolved;
    root.dataset.theme = resolved;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
  }
  try {
    // Boot cache for index.html pre-paint script (does NOT create a per-device override)
    localStorage.setItem('oh-design-preset', safePreset);
    localStorage.setItem('oh-color-mode', safeMode);
  } catch {
    // ignore storage errors
  }
  return resolved;
}

export function persistNavPrefsToStorage(navLayout: NavLayout): void {
  try {
    localStorage.setItem('oh-nav-layout', normalizeNavLayout(navLayout));
  } catch {
    // ignore storage errors
  }
}

export function getInitialDesignPreset(storage: StorageLike | null = getDefaultStorage()): DesignPreset {
  const overrides = readDeviceAppearanceOverrides(storage);
  if (overrides.designPreset) return overrides.designPreset;
  try {
    return normalizeDesignPreset(storage?.getItem('oh-design-preset'));
  } catch {
    return DEFAULT_DESIGN_PRESET;
  }
}

export function getInitialColorMode(storage: StorageLike | null = getDefaultStorage()): ColorMode {
  const overrides = readDeviceAppearanceOverrides(storage);
  if (overrides.colorMode) return overrides.colorMode;
  try {
    return normalizeColorMode(storage?.getItem('oh-color-mode'));
  } catch {
    return DEFAULT_COLOR_MODE;
  }
}

export function getInitialNavLayout(storage: StorageLike | null = getDefaultStorage()): NavLayout {
  const overrides = readDeviceAppearanceOverrides(storage);
  if (overrides.navLayout) return overrides.navLayout;
  try {
    return normalizeNavLayout(storage?.getItem('oh-nav-layout'));
  } catch {
    return DEFAULT_NAV_LAYOUT;
  }
}
