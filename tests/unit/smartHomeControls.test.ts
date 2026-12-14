import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartHomeEntity } from '../../shared/types.js';
import { createControlStore, groupBrightness, patchFor, sceneLights } from '../../src/smartHomeControls.js';

const lamp = (id: string, value: number, state = 'on'): SmartHomeEntity => ({
  id: `hue-${id}`,
  entityId: id,
  name: `Lamp ${id}`,
  source: 'hue',
  domain: 'light',
  room: 'Living Room',
  state,
  numericValue: value,
  attributes: { reachable: true },
  controllable: true,
  lastUpdated: '2026-01-01T00:00:00.000Z',
});

describe('optimistic smart home controls', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const store = () => createControlStore({ debounceMs: 200, holdMs: 1000 });

  const brightness = (controls: ReturnType<typeof store>, value: number, send: () => Promise<boolean | void>) =>
    controls.change({
      slot: 'hue-1:set_brightness',
      lane: 'hue-1',
      patches: [{ id: 'hue-1', numericValue: value }],
      send,
    });

  const shown = (controls: ReturnType<typeof store>, server = lamp('1', 40)) => controls.apply([server])[0];

  it('shows a change at once and sends only the last value of a drag', async () => {
    const controls = store();
    const sent: number[] = [];
    for (const value of [50, 60, 70]) {
      brightness(controls, value, async () => void sent.push(value));
      expect(shown(controls).numericValue).toBe(value);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual([70]);
  });

  it('sends at once when the control is released', async () => {
    const controls = store();
    const send = vi.fn(async () => true);
    brightness(controls, 80, send);
    controls.commit('hue-1:set_brightness');
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    controls.commit('hue-1:set_brightness');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps one request per device and skips values that were overtaken', async () => {
    const controls = store();
    const sent: number[] = [];
    let finish: () => void = () => {};
    const send = (value: number) => () =>
      new Promise<void>((resolve) => {
        sent.push(value);
        finish = resolve;
      });

    brightness(controls, 10, send(10));
    controls.commit('hue-1:set_brightness');
    brightness(controls, 20, send(20));
    await vi.advanceTimersByTimeAsync(200);
    brightness(controls, 30, send(30));
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toEqual([10]);

    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([10, 30]);
    expect(shown(controls).numericValue).toBe(30);
  });

  it('holds the value against older snapshots and then follows the server again', async () => {
    const controls = store();
    brightness(controls, 90, async () => true);
    await vi.advanceTimersByTimeAsync(200);
    await vi.advanceTimersByTimeAsync(900);
    expect(shown(controls).numericValue).toBe(90);
    await vi.advanceTimersByTimeAsync(200);
    expect(shown(controls).numericValue).toBe(40);
  });

  it('returns to the server value when the change is rejected or fails', async () => {
    const controls = store();
    brightness(controls, 90, async () => false);
    await vi.advanceTimersByTimeAsync(200);
    expect(shown(controls).numericValue).toBe(40);

    brightness(controls, 90, async () => {
      throw new Error('offline');
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(shown(controls).numericValue).toBe(40);
  });

  it('sends a waiting value before a later tap on the same device', async () => {
    const controls = store();
    const sent: string[] = [];
    brightness(controls, 70, async () => void sent.push('brightness'));
    controls.change({
      slot: 'hue-1:power',
      lane: 'hue-1',
      patches: [{ id: 'hue-1', state: 'off' }],
      immediate: true,
      send: async () => void sent.push('off'),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['brightness', 'off']);
    expect(shown(controls).state).toBe('off');
  });

  it('gives up held values when a scene sets the lamps anew', async () => {
    const controls = store();
    brightness(controls, 90, async () => true);
    await vi.advanceTimersByTimeAsync(200);
    controls.release(['hue-1']);
    expect(shown(controls).numericValue).toBe(40);
  });

  it('dims the lamps of a scene as one group', () => {
    const lamps = [lamp('1', 20), lamp('2', 60), lamp('3', 100, 'off')];
    expect(sceneLights(lamps, ['1', '2']).map((l) => l.id)).toEqual(['hue-1', 'hue-2']);
    expect(groupBrightness(lamps)).toBe(40);
    expect(groupBrightness([lamps[2]])).toBe(0);
  });

  it('predicts what a thermostat will show', () => {
    const climate: SmartHomeEntity = { ...lamp('9', 20, 'off'), domain: 'climate', source: 'bosch' };
    expect(patchFor(climate, { action: 'set_temperature', value: 22 })).toMatchObject({ state: 'heat', numericValue: 22 });
    expect(patchFor(climate, { action: 'set_schedule', schedule: 'BOOST' }).attributes).toEqual({
      activeSchedule: 'BOOST',
      boostMode: true,
    });
    expect(patchFor(climate, { action: 'set_mode', mode: 'AUTOMATIC' }).attributes).toEqual({
      operationMode: 'AUTOMATIC',
    });
  });
});
