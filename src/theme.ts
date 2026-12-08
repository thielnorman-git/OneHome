import type { ColorMode, DesignPreset, NavLayout, TabStyle } from '@shared/types';

export const VALID_DESIGN_PRESETS: DesignPreset[] = [
  'default',
  'kiosk_high_contrast',
  'warm_family_soft',
  'compact_dense',
  'daylight_pastel',
];

export const VALID_COLOR_MODES: ColorMode[] = ['system', 'light', 'dark'];
export const VALID_NAV_LAYOUTS: NavLayout[] = ['top', 'left'];
export const VALID_TAB_STYLES: TabStyle[] = ['classic', 'pills', 'compact'];

export function normalizeDesignPreset(val?: string): DesignPreset {
  return VALID_DESIGN_PRESETS.includes(val as DesignPreset) ? (val as DesignPreset) : 'default';
}

export function normalizeColorMode(val?: string): ColorMode {
  return VALID_COLOR_MODES.includes(val as ColorMode) ? (val as ColorMode) : 'dark';
}

export function normalizeNavLayout(val?: string): NavLayout {
  return VALID_NAV_LAYOUTS.includes(val as NavLayout) ? (val as NavLayout) : 'top';
}

export function normalizeTabStyle(val?: string): TabStyle {
  return VALID_TAB_STYLES.includes(val as TabStyle) ? (val as TabStyle) : 'classic';
}

export function resolveColorMode(mode: ColorMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function applyThemeToDocument(preset: DesignPreset, colorMode: ColorMode): 'light' | 'dark' {
  const safePreset = normalizeDesignPreset(preset);
  const safeMode = normalizeColorMode(colorMode);
  const resolved: 'light' | 'dark' =
    safePreset === 'daylight_pastel' ? 'light' : resolveColorMode(safeMode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.themePreset = safePreset;
    root.dataset.colorMode = resolved;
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

export function persistNavPrefsToStorage(navLayout: NavLayout, tabStyle: TabStyle): void {
  try {
    localStorage.setItem('oh-nav-layout', normalizeNavLayout(navLayout));
    localStorage.setItem('oh-tab-style', normalizeTabStyle(tabStyle));
  } catch {
    // ignore storage errors
  }
}

export function getInitialDesignPreset(): DesignPreset {
  try {
    return normalizeDesignPreset(localStorage.getItem('oh-design-preset') ?? undefined);
  } catch {
    return 'default';
  }
}

export function getInitialColorMode(): ColorMode {
  try {
    return normalizeColorMode(localStorage.getItem('oh-color-mode') ?? undefined);
  } catch {
    return 'dark';
  }
}

export function getInitialNavLayout(): NavLayout {
  try {
    return normalizeNavLayout(localStorage.getItem('oh-nav-layout') ?? undefined);
  } catch {
    return 'top';
  }
}

export function getInitialTabStyle(): TabStyle {
  try {
    return normalizeTabStyle(localStorage.getItem('oh-tab-style') ?? undefined);
  } catch {
    return 'classic';
  }
}
