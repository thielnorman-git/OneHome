import type { NavLayout } from '@shared/types';

/** Die drei Layout-Shells aus CLAUDE.md §8. */
export type LayoutShell = 'card-tabs' | 'bento-top' | 'sidebar-classic';
/** `auto`: Shell folgt der Geräteklasse (Vorschlag). `manual`: gewählte Shell wird gerendert. */
export type ShellOverrideMode = 'auto' | 'manual';
export type DeviceClass = 'mobile' | 'tablet' | 'kiosk' | 'desktop';

export interface ViewportState {
  width: number;
  height: number;
  /** Primärer Zeiger ist grob (Touch). */
  coarsePointer: boolean;
}

export const VALID_SHELLS: LayoutShell[] = ['card-tabs', 'bento-top', 'sidebar-classic'];
export const VALID_OVERRIDE_MODES: ShellOverrideMode[] = ['auto', 'manual'];

export const MOBILE_MAX_WIDTH = 768;
/** Unter dieser Breite (oder im Hochformat unter der Desktop-Grenze) navigiert der Hamburger-Drawer. */
export const DRAWER_MAX_WIDTH = 1024;
export const DESKTOP_MIN_WIDTH = 1440;

export const SHELL_STORAGE_KEY = 'oh-ui-shell';
export const SHELL_MODE_STORAGE_KEY = 'oh-ui-shell-mode';

export function normalizeShell(val?: string | null): LayoutShell {
  return VALID_SHELLS.includes(val as LayoutShell) ? (val as LayoutShell) : 'sidebar-classic';
}

export function normalizeOverrideMode(val?: string | null): ShellOverrideMode {
  return val === 'manual' ? 'manual' : 'auto';
}

/**
 * Geräteklasse aus Viewport und Zeigerart.
 * - mobile: < 768 px
 * - tablet: < 1024 px (auch iPad Hochformat)
 * - kiosk: Querformat, Touch, ab 1024 px (Wanddisplay 15,6", iPad Querformat)
 * - desktop: alles Übrige ab 1024 px
 */
export function detectDeviceClass(vp: ViewportState): DeviceClass {
  if (vp.width < MOBILE_MAX_WIDTH) return 'mobile';
  if (vp.width < DRAWER_MAX_WIDTH) return 'tablet';
  const landscape = vp.width > vp.height;
  if (landscape && vp.coarsePointer) return 'kiosk';
  return 'desktop';
}

/** Empfohlene Shell je Geräteklasse (Auto-Modus). */
export function shellForDeviceClass(cls: DeviceClass, width: number): LayoutShell {
  if (cls === 'kiosk') return 'card-tabs';
  if (cls === 'desktop' && width >= DESKTOP_MIN_WIDTH) return 'bento-top';
  return 'sidebar-classic';
}

/** Hamburger-Drawer statt fester Navigation: schmale Viewports und Hochformat unter der Desktop-Grenze. */
export function usesDrawerNav(vp: ViewportState): boolean {
  if (vp.width < DRAWER_MAX_WIDTH) return true;
  return vp.height > vp.width && vp.width < DESKTOP_MIN_WIDTH;
}

/** Brücke zu `NavLayout`: bento-top = oben, sidebar-classic = links. card-tabs hat keinen Gegenwert. */
export function shellToNavLayout(shell: LayoutShell): NavLayout | null {
  if (shell === 'bento-top') return 'top';
  if (shell === 'sidebar-classic') return 'left';
  return null;
}

export function navLayoutToShell(nav: NavLayout): LayoutShell {
  return nav === 'top' ? 'bento-top' : 'sidebar-classic';
}

export interface ResolvedLayout {
  deviceClass: DeviceClass;
  /** Wirksame Shell: im Auto-Modus der Vorschlag, im manuellen Modus die Wahl. */
  shell: LayoutShell;
  recommendedShell: LayoutShell;
  /** Nur im manuellen Modus werden die neuen Shells gerendert; Auto belässt die bisherige Oberfläche. */
  shellActive: boolean;
  drawer: boolean;
}

export function resolveLayout(
  vp: ViewportState,
  overrideMode: ShellOverrideMode,
  manualShell: LayoutShell
): ResolvedLayout {
  const deviceClass = detectDeviceClass(vp);
  const recommendedShell = shellForDeviceClass(deviceClass, vp.width);
  const manual = overrideMode === 'manual';
  return {
    deviceClass,
    recommendedShell,
    shell: manual ? manualShell : recommendedShell,
    shellActive: manual,
    drawer: usesDrawerNav(vp),
  };
}

export function readStoredShell(fallback: LayoutShell): LayoutShell {
  try {
    const raw = localStorage.getItem(SHELL_STORAGE_KEY);
    return raw ? normalizeShell(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function readStoredOverrideMode(): ShellOverrideMode {
  try {
    return normalizeOverrideMode(localStorage.getItem(SHELL_MODE_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function persistShellPrefs(shell: LayoutShell, mode: ShellOverrideMode): void {
  try {
    localStorage.setItem(SHELL_STORAGE_KEY, normalizeShell(shell));
    localStorage.setItem(SHELL_MODE_STORAGE_KEY, normalizeOverrideMode(mode));
  } catch {
    // ignore storage errors
  }
}

export function readViewport(): ViewportState {
  if (typeof window === 'undefined') return { width: 1440, height: 900, coarsePointer: false };
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    coarsePointer: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  };
}
