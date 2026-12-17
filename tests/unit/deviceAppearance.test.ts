import { describe, expect, it } from 'vitest';
import {
  DEVICE_APPEARANCE_STORAGE_KEY,
  clearDeviceAppearanceOverrides,
  getInitialColorMode,
  getInitialDesignPreset,
  getInitialNavLayout,
  hasDeviceAppearanceOverrides,
  readDeviceAppearanceOverrides,
  resolveEffectiveAppearance,
  saveDeviceAppearanceOverrides,
} from '../../src/theme.js';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('device-local shell & appearance preferences', () => {
  it('uses server Admin defaults as fallback when this device has no local overrides', () => {
    const storage = createMemoryStorage();
    expect(hasDeviceAppearanceOverrides(storage)).toBe(false);
    expect(readDeviceAppearanceOverrides(storage)).toEqual({});

    const resolved = resolveEffectiveAppearance(
      { designPreset: 'swiss_grid', colorMode: 'dark', navLayout: 'top' },
      readDeviceAppearanceOverrides(storage)
    );
    expect(resolved).toEqual({
      designPreset: 'swiss_grid',
      colorMode: 'dark',
      navLayout: 'top',
    });
  });

  it('keeps local per-device choices even when server Admin defaults differ', () => {
    const storage = createMemoryStorage();
    saveDeviceAppearanceOverrides({ designPreset: 'classic', colorMode: 'dark' }, storage);

    expect(hasDeviceAppearanceOverrides(storage)).toBe(true);
    expect(getInitialDesignPreset(storage)).toBe('classic');
    expect(getInitialColorMode(storage)).toBe('dark');

    // Partial override: designPreset + colorMode stay local, uncustomized navLayout falls back to server
    const resolved = resolveEffectiveAppearance(
      { designPreset: 'card_board', colorMode: 'light', navLayout: 'top' },
      readDeviceAppearanceOverrides(storage)
    );
    expect(resolved).toEqual({
      designPreset: 'classic',
      colorMode: 'dark',
      navLayout: 'top',
    });

    // Boot cache keys stay synced for index.html pre-paint script
    expect(storage.getItem('oh-design-preset')).toBe('classic');
    expect(storage.getItem('oh-color-mode')).toBe('dark');
  });

  it('ignores boot-cache-only keys as explicit overrides so fresh devices still follow server changes', () => {
    const storage = createMemoryStorage();
    storage.setItem('oh-design-preset', 'card_board');
    storage.setItem('oh-color-mode', 'light');
    storage.setItem('oh-nav-layout', 'left');

    expect(hasDeviceAppearanceOverrides(storage)).toBe(false);
    expect(readDeviceAppearanceOverrides(storage)).toEqual({});

    const resolved = resolveEffectiveAppearance(
      { designPreset: 'swiss_grid', colorMode: 'dark', navLayout: 'top' },
      readDeviceAppearanceOverrides(storage)
    );
    expect(resolved).toEqual({
      designPreset: 'swiss_grid',
      colorMode: 'dark',
      navLayout: 'top',
    });
  });

  it('restores server fallback cleanly when clearing device overrides', () => {
    const storage = createMemoryStorage();
    saveDeviceAppearanceOverrides({ designPreset: 'swiss_grid', navLayout: 'top', colorMode: 'dark' }, storage);
    expect(storage.getItem(DEVICE_APPEARANCE_STORAGE_KEY)).toBeTruthy();

    clearDeviceAppearanceOverrides(storage);
    expect(hasDeviceAppearanceOverrides(storage)).toBe(false);
    expect(getInitialDesignPreset(storage)).toBe('card_board');
    expect(getInitialNavLayout(storage)).toBe('left');
    expect(getInitialColorMode(storage)).toBe('light');
  });
});
