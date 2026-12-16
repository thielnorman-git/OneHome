export type DeviceClass = 'mobile' | 'tablet' | 'kiosk' | 'desktop';

export interface ViewportState {
  width: number;
  height: number;
  /** Primärer Zeiger ist grob (Touch). */
  coarsePointer: boolean;
}

export const MOBILE_MAX_WIDTH = 768;
/** Unter dieser Breite (oder im Hochformat unter der Desktop-Grenze) navigiert der Hamburger-Drawer. */
export const DRAWER_MAX_WIDTH = 1024;
export const DESKTOP_MIN_WIDTH = 1440;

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

/** Hamburger-Drawer statt fester Navigation: schmale Viewports und Hochformat unter der Desktop-Grenze. */
export function usesDrawerNav(vp: ViewportState): boolean {
  if (vp.width < DRAWER_MAX_WIDTH) return true;
  return vp.height > vp.width && vp.width < DESKTOP_MIN_WIDTH;
}

export interface ResolvedLayout {
  deviceClass: DeviceClass;
  drawer: boolean;
}

export function resolveLayout(vp: ViewportState): ResolvedLayout {
  return {
    deviceClass: detectDeviceClass(vp),
    drawer: usesDrawerNav(vp),
  };
}

export function readViewport(): ViewportState {
  if (typeof window === 'undefined') return { width: 1440, height: 900, coarsePointer: false };
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    coarsePointer: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  };
}
