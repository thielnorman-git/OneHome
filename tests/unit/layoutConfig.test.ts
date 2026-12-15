import { describe, expect, it } from 'vitest';
import {
  detectDeviceClass,
  navLayoutToShell,
  normalizeOverrideMode,
  normalizeShell,
  resolveLayout,
  shellForDeviceClass,
  shellToNavLayout,
  usesDrawerNav,
  type ViewportState,
} from '../../src/layoutConfig';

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

describe('shellForDeviceClass', () => {
  it('kiosk -> card-tabs, breiter Desktop -> bento-top, sonst sidebar-classic', () => {
    expect(shellForDeviceClass('kiosk', 1920)).toBe('card-tabs');
    expect(shellForDeviceClass('desktop', 1440)).toBe('bento-top');
    expect(shellForDeviceClass('desktop', 1280)).toBe('sidebar-classic');
    expect(shellForDeviceClass('tablet', 820)).toBe('sidebar-classic');
    expect(shellForDeviceClass('mobile', 390)).toBe('sidebar-classic');
  });
});

describe('usesDrawerNav', () => {
  it('unter 1024 px immer Drawer', () => {
    expect(usesDrawerNav(vp(390, 844))).toBe(true);
    expect(usesDrawerNav(vp(1023, 600))).toBe(true);
  });
  it('Hochformat unter der Desktop-Grenze nutzt den Drawer, Querformat nicht', () => {
    expect(usesDrawerNav(vp(1100, 1400))).toBe(true);
    expect(usesDrawerNav(vp(1180, 820, true))).toBe(false);
    expect(usesDrawerNav(vp(1920, 1080))).toBe(false);
  });
});

describe('NavLayout-Brücke', () => {
  it('bildet top/left ab, card-tabs hat keinen Gegenwert', () => {
    expect(shellToNavLayout('bento-top')).toBe('top');
    expect(shellToNavLayout('sidebar-classic')).toBe('left');
    expect(shellToNavLayout('card-tabs')).toBeNull();
    expect(navLayoutToShell('top')).toBe('bento-top');
    expect(navLayoutToShell('left')).toBe('sidebar-classic');
  });
});

describe('Normalisierung', () => {
  it('unbekannte Werte fallen auf sichere Standards zurück', () => {
    expect(normalizeShell('quatsch')).toBe('sidebar-classic');
    expect(normalizeShell(null)).toBe('sidebar-classic');
    expect(normalizeShell('card-tabs')).toBe('card-tabs');
    expect(normalizeOverrideMode('manual')).toBe('manual');
    expect(normalizeOverrideMode('x')).toBe('auto');
  });
});

describe('resolveLayout', () => {
  it('Auto liefert nur die Empfehlung, die neuen Shells bleiben aus', () => {
    const r = resolveLayout(vp(1920, 1080, true), 'auto', 'bento-top');
    expect(r.shell).toBe('card-tabs');
    expect(r.recommendedShell).toBe('card-tabs');
    expect(r.shellActive).toBe(false);
  });
  it('Manuell rendert die gewählte Shell, die Empfehlung bleibt sichtbar', () => {
    const r = resolveLayout(vp(1920, 1080, true), 'manual', 'bento-top');
    expect(r.shell).toBe('bento-top');
    expect(r.recommendedShell).toBe('card-tabs');
    expect(r.shellActive).toBe(true);
    expect(r.drawer).toBe(false);
  });
  it('schmaler Viewport schaltet im manuellen Modus auf den Drawer', () => {
    expect(resolveLayout(vp(390, 844, true), 'manual', 'card-tabs').drawer).toBe(true);
  });
});
