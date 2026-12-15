import { describe, expect, it } from 'vitest';
import { hexToHs, hsToPoint, hsvToHex, kelvinToHex, pointToHs } from '../../src/colorWheel';
import { deviceValueBadges } from '../../src/deviceValues';
import { deriveCapabilities } from '../../shared/deviceCapabilities';
import { createControlStore, patchFor } from '../../src/smartHomeControls';
import type { SmartHomeEntity } from '../../shared/types';

const entity = (extra: Partial<SmartHomeEntity>): SmartHomeEntity => ({
  id: 'x',
  name: 'X',
  source: 'bosch',
  domain: 'climate',
  room: 'Bad',
  state: 'heat',
  attributes: {},
  controllable: true,
  lastUpdated: '',
  ...extra,
});

describe('colour wheel', () => {
  it('converts between hex and hue/saturation', () => {
    expect(hsvToHex(0, 1)).toBe('#ff0000');
    expect(hsvToHex(120, 1)).toBe('#00ff00');
    expect(hsvToHex(240, 1)).toBe('#0000ff');
    expect(hsvToHex(0, 0)).toBe('#ffffff');
    expect(hexToHs('#00ff00')).toEqual({ h: 120, s: 1 });
    expect(hexToHs('nope')).toEqual({ h: 0, s: 0 });
  });

  it('reads the pointer position: top is red, right is yellow-green, the rim is full saturation', () => {
    expect(pointToHs(50, 0, 100)).toEqual({ h: 0, s: 1 });
    expect(pointToHs(100, 50, 100)).toEqual({ h: 90, s: 1 });
    expect(pointToHs(50, 50, 100).s).toBe(0);
    // Outside the disc is clamped to the rim
    expect(pointToHs(200, 50, 100).s).toBe(1);
  });

  it('puts the marker where the pointer was', () => {
    const point = hsToPoint(pointToHs(100, 50, 100));
    expect(point.left).toBeCloseTo(100, 3);
    expect(point.top).toBeCloseTo(50, 3);
  });

  it('draws warm temperatures reddish and cold ones bluish', () => {
    const warm = kelvinToHex(2000);
    const cold = kelvinToHex(6500);
    expect(parseInt(warm.slice(1, 3), 16)).toBeGreaterThan(parseInt(warm.slice(5, 7), 16));
    expect(parseInt(cold.slice(5, 7), 16)).toBeGreaterThan(200);
  });
});

describe('device value badges', () => {
  it('shows valve, window, humidity and child lock for a thermostat', () => {
    const labels = deviceValueBadges(
      entity({ attributes: { valvePosition: 42, windowOpen: true, humidity: 51, childLock: true } }),
      'de'
    ).map((b) => b.label);
    expect(labels).toEqual(['Ventil 42 %', 'Fenster offen', 'Feuchte 51 %', 'Kindersicherung']);
  });

  it('shows power and energy of a plug, the level of a shutter and an open contact', () => {
    expect(deviceValueBadges(entity({ domain: 'switch', attributes: { powerWatts: 84.3, energyKwh: 12.4 } }), 'en').map((b) => b.label)).toEqual([
      '84.3 W',
      '12.4 kWh',
    ]);
    expect(deviceValueBadges(entity({ domain: 'cover', numericValue: 60, attributes: { shutterLevel: 60 } }), 'de')[0].label).toBe('Behang 60 %');
    expect(deviceValueBadges(entity({ domain: 'binary_sensor', attributes: { contact: 'OPEN' } }), 'de')[0]).toMatchObject({ label: 'Offen', tone: 'warn' });
  });

  it('shows nothing for a plain lamp', () => {
    expect(deviceValueBadges(entity({ domain: 'light', attributes: {} }), 'de')).toEqual([]);
  });
});

describe('capabilities', () => {
  it('lists what a Hue lamp reports and derives the rest', () => {
    expect(deriveCapabilities(entity({ source: 'hue', domain: 'light', attributes: { capabilities: 'Dimming,Color,ColorTemp' } }))).toEqual(['Dimming', 'Color', 'ColorTemp']);
    expect(deriveCapabilities(entity({ domain: 'light', attributes: { supportsColorTemp: true } }))).toEqual(['OnOff', 'ColorTemp']);
  });
});

describe('colour controls stay on screen while a request runs', () => {
  const lamp = entity({ id: 'hue-1', source: 'hue', domain: 'light', state: 'on', attributes: { hexColor: '#ff0000', colorTempK: 2700 } });

  it('shows a new colour and temperature at once and holds them against an older snapshot', async () => {
    const store = createControlStore({ debounceMs: 5, holdMs: 50 });
    let release: () => void = () => {};
    const sent: unknown[] = [];
    store.change({
      slot: 'hue-1:set_color',
      lane: 'hue-1',
      patches: [patchFor(lamp, { action: 'set_color', hexColor: '#00ff00' })],
      send: () =>
        new Promise<boolean>((resolve) => {
          sent.push('color');
          release = () => resolve(true);
        }),
    });
    store.change({
      slot: 'hue-1:set_color_temp',
      lane: 'hue-1',
      patches: [patchFor(lamp, { action: 'set_color_temp', colorTempK: 5000 })],
      send: async () => {
        sent.push('ct');
        return true;
      },
    });
    // Before anything was sent the new values are on screen, over the old server value
    expect(store.apply([lamp])[0].attributes).toMatchObject({ hexColor: '#00ff00', colorTempK: 5000 });
    await new Promise((r) => setTimeout(r, 20));
    // The colour request is under way: a stale snapshot must not undo it, and the lane sends one request at a time
    expect(sent).toEqual(['color']);
    expect(store.apply([lamp])[0].attributes.hexColor).toBe('#00ff00');
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toEqual(['color', 'ct']);
    expect(store.apply([lamp])[0].attributes).toMatchObject({ hexColor: '#00ff00', colorTempK: 5000 });
    // Held for a moment after success, then the server value rules again
    await new Promise((r) => setTimeout(r, 120));
    expect(store.apply([lamp])[0].attributes.hexColor).toBe('#ff0000');
  });

  it('goes back to the server value when the request is rejected', async () => {
    const store = createControlStore({ debounceMs: 1, holdMs: 1000 });
    store.change({
      slot: 'hue-1:set_color',
      lane: 'hue-1',
      patches: [patchFor(lamp, { action: 'set_color', hexColor: '#00ff00' })],
      immediate: true,
      send: async () => false,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(store.apply([lamp])[0].attributes.hexColor).toBe('#ff0000');
  });
});
