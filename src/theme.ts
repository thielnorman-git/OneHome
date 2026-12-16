import type { ColorMode, DesignPreset, NavLayout } from '@shared/types';

export const VALID_DESIGN_PRESETS: DesignPreset[] = ['card_board', 'swiss_grid', 'classic'];
export const VALID_COLOR_MODES: ColorMode[] = ['light', 'dark', 'system'];
export const VALID_NAV_LAYOUTS: NavLayout[] = ['left', 'top'];

export const DEFAULT_DESIGN_PRESET: DesignPreset = 'card_board';
export const DEFAULT_COLOR_MODE: ColorMode = 'light';
export const DEFAULT_NAV_LAYOUT: NavLayout = 'left';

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

export function getInitialDesignPreset(): DesignPreset {
  try {
    return normalizeDesignPreset(localStorage.getItem('oh-design-preset'));
  } catch {
    return DEFAULT_DESIGN_PRESET;
  }
}

export function getInitialColorMode(): ColorMode {
  try {
    return normalizeColorMode(localStorage.getItem('oh-color-mode'));
  } catch {
    return DEFAULT_COLOR_MODE;
  }
}

export function getInitialNavLayout(): NavLayout {
  try {
    return normalizeNavLayout(localStorage.getItem('oh-nav-layout'));
  } catch {
    return DEFAULT_NAV_LAYOUT;
  }
}
