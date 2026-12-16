import { describe, expect, it } from 'vitest';
import {
  detectDeviceClass,
  resolveLayout,
  usesDrawerNav,
  type ViewportState,
} from '../../src/layoutConfig';
import {
  DEFAULT_COLOR_MODE,
  DEFAULT_DESIGN_PRESET,
  DEFAULT_NAV_LAYOUT,
  normalizeColorMode,
  normalizeDesignPreset,
  normalizeNavLayout,
} from '../../src/theme';

const vp = (width: number, height: number, coarsePointer = false): ViewportState => ({ width, height, coarsePointer });

describe('detectDeviceClass', () => {
  it('iPhone (390x844) ist mobile', () => {
    expect(detectDeviceClass(vp(390, 844, true))).toBe('mobile');
  });
  it('767 px mobile, 768 px tablet', () => {
    expect(detectDeviceClass(vp(767, 1000))).toBe('mobile');
    expect(detectDeviceClass(vp(768, 1024, true))).toBe('tablet');
  });
  it('iPad Hochformat (820x1180) ist tablet', () => {
    expect(detectDeviceClass(vp(820, 1180, true))).toBe('tablet');
  });
  it('iPad Querformat (1180x820, Touch) und Wanddisplay (1920x1080, Touch) sind kiosk', () => {
    expect(detectDeviceClass(vp(1180, 820, true))).toBe('kiosk');
    expect(detectDeviceClass(vp(1920, 1080, true))).toBe('kiosk');
  });
  it('Desktop mit Maus ab 1024 px ist desktop, auch bei 1920x1080', () => {
    expect(detectDeviceClass(vp(1024, 768))).toBe('desktop');
    expect(detectDeviceClass(vp(1440, 900))).toBe('desktop');
    expect(detectDeviceClass(vp(1920, 1080))).toBe('desktop');
  });
});

describe('usesDrawerNav & resolveLayout', () => {
  it('unter 1024 px immer Drawer', () => {
    expect(usesDrawerNav(vp(390, 844))).toBe(true);
    expect(usesDrawerNav(vp(1023, 600))).toBe(true);
    expect(resolveLayout(vp(390, 844, true)).drawer).toBe(true);
  });
  it('Hochformat unter der Desktop-Grenze nutzt den Drawer, Querformat nicht', () => {
    expect(usesDrawerNav(vp(1100, 1400))).toBe(true);
    expect(usesDrawerNav(vp(1180, 820, true))).toBe(false);
    expect(usesDrawerNav(vp(1920, 1080))).toBe(false);
    expect(resolveLayout(vp(1920, 1080, true))).toEqual({ deviceClass: 'kiosk', drawer: false });
  });
});

describe('3×2×3 Design-Normalisierung & Defaults', () => {
  it('Standard für neue Sessions ist Card Board + Seite + Hell', () => {
    expect(DEFAULT_DESIGN_PRESET).toBe('card_board');
    expect(DEFAULT_NAV_LAYOUT).toBe('left');
    expect(DEFAULT_COLOR_MODE).toBe('light');
    expect(normalizeDesignPreset(undefined)).toBe('card_board');
    expect(normalizeDesignPreset('unbekannt')).toBe('card_board');
    expect(normalizeNavLayout(undefined)).toBe('left');
    expect(normalizeColorMode(undefined)).toBe('light');
  });

  it('mappt Legacy-Presets sauber auf die 3 Ziel-Designs', () => {
    expect(normalizeDesignPreset('card_board')).toBe('card_board');
    expect(normalizeDesignPreset('swiss_grid')).toBe('swiss_grid');
    expect(normalizeDesignPreset('classic')).toBe('classic');
    expect(normalizeDesignPreset('daylight_pastel')).toBe('classic');
    expect(normalizeDesignPreset('default')).toBe('swiss_grid');
    expect(normalizeDesignPreset('kiosk_high_contrast')).toBe('swiss_grid');
  });
});
