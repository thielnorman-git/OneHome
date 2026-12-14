import { describe, expect, it } from 'vitest';
import { applyBatteryResets, batteryPercent, type BatteryReset } from '../../shared/battery.js';
import type { SmartHomeEntity } from '../../shared/types.js';

const button = (level: number): SmartHomeEntity => ({
  id: 'hue-sensor-4',
  name: 'SmartButton Flo',
  source: 'hue',
  domain: 'sensor',
  room: 'Philips Hue',
  state: `${level}%`,
  numericValue: level,
  unit: '%',
  attributes: { batteryLevel: level, batteryKey: 'hue:aa' },
  controllable: false,
  lastUpdated: '2026-01-01T00:00:00.000Z',
});

const thermostat = (attributes: SmartHomeEntity['attributes']): SmartHomeEntity => ({
  ...button(0),
  id: 'bosch-dev-RoomClimateControl',
  source: 'bosch',
  domain: 'climate',
  state: 'heat',
  numericValue: 21,
  unit: '°C',
  attributes: { batteryKey: 'bosch:dev', reachable: true, ...attributes },
});

const reset = (reportedPct: number): BatteryReset => ({ at: '2026-02-01T10:00:00.000Z', reportedPct });

describe('battery replaced', () => {
  it('shows 100 % while the device still reports the old value', () => {
    const resets = { 'hue:aa': reset(5) };
    const first = applyBatteryResets([button(5)], resets);
    const [shown] = first.entities;
    expect([shown.state, shown.numericValue, batteryPercent(shown)]).toEqual(['100%', 100, 100]);
    expect(shown.attributes.batteryReplacedAt).toBe('2026-02-01T10:00:00.000Z');
    expect(first.expired).toEqual([]);
    // Applying it again to what is already shown changes nothing
    expect(applyBatteryResets(first.entities, resets)).toEqual(first);
    // Without the mark the reported value is back
    expect(applyBatteryResets(first.entities, {}).entities[0]).toEqual({
      ...button(5),
      attributes: { ...button(5).attributes, lowBattery: false },
    });
  });

  it('ends as soon as the device reports a new value', () => {
    const { entities, expired } = applyBatteryResets([button(93)], { 'hue:aa': reset(5) });
    expect(expired).toEqual(['hue:aa']);
    expect(entities).toEqual([button(93)]);
  });

  it('ends when a fault disappears, but not while the device is unreachable', () => {
    const resets = { 'bosch:dev': reset(15) };
    const low = thermostat({ batteryLevel: 15, lowBattery: true });
    const [shown] = applyBatteryResets([low], resets).entities;
    expect([shown.state, shown.numericValue, batteryPercent(shown), shown.attributes.lowBattery]).toEqual([
      'heat',
      21,
      100,
      false,
    ]);
    expect(applyBatteryResets([thermostat({ reachable: false })], resets).expired).toEqual([]);
    expect(applyBatteryResets([thermostat({})], resets).expired).toEqual(['bosch:dev']);
  });
});
