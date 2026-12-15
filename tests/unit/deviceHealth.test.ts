import { describe, expect, it } from 'vitest';
import { applyBatteryResets } from '../../shared/battery.js';
import { deviceBatteries } from '../../shared/deviceHealth.js';
import type { SmartHomeEntity } from '../../shared/types.js';

const reading = (
  service: string,
  attributes: SmartHomeEntity['attributes'],
  controllable = false
): SmartHomeEntity => ({
  id: `bosch-trv-${service}`,
  name: controllable ? 'Thermostat' : `Thermostat (${service.replace(/Level$/, '')})`,
  source: 'bosch',
  domain: controllable ? 'climate' : 'sensor',
  room: 'Bad',
  state: '1',
  attributes: { batteryKey: 'bosch:trv', service, ...attributes },
  controllable,
  lastUpdated: '2026-01-01T00:00:00.000Z',
});

const listed = (entities: SmartHomeEntity[]) =>
  deviceBatteries(entities).map(({ entity, batteryPct }) => [entity.id, entity.name, batteryPct]);

describe('batteries per device', () => {
  it('lists a device with several readings once, under its own name', () => {
    const entities = [
      reading('TemperatureLevel', { batteryLevel: 15, lowBattery: true }),
      reading('HeatingThermostat', { batteryLevel: 15, lowBattery: true }, true),
      reading('HumidityLevel', { batteryLevel: 15, lowBattery: true }),
    ];
    expect(listed(entities)).toEqual([['bosch-trv-HeatingThermostat', 'Thermostat', 15]]);
    expect(deviceBatteries(entities)[0].entity.attributes.lowBattery).toBe(true);
  });

  it('keeps the lowest level and its warning, and drops the reading suffix', () => {
    const entities = [
      reading('HeatingThermostat', { batteryLevel: 80 }, true),
      reading('TemperatureLevel', { lowBattery: true }),
      reading('HumidityLevel', {}),
    ];
    expect(listed(entities)).toEqual([['bosch-trv-TemperatureLevel', 'Thermostat', 10]]);
  });

  it('keeps separate devices apart and leaves out those without a battery', () => {
    const other = { ...reading('TemperatureLevel', { batteryLevel: 90, batteryKey: 'bosch:other' }), id: 'other' };
    const mains = { ...reading('PowerMeter', { batteryKey: 'bosch:plug' }), id: 'plug' };
    const entities = [reading('HeatingThermostat', { batteryLevel: 40 }, true), other, mains];
    expect(deviceBatteries(entities).map((b) => b.batteryPct)).toEqual([40, 90]);
  });

  it('shows a replaced battery as one entry at 100 %', () => {
    const { entities } = applyBatteryResets(
      [reading('TemperatureLevel', { batteryLevel: 5 }), reading('HeatingThermostat', { batteryLevel: 5 }, true)],
      { 'bosch:trv': { at: '2026-02-01T10:00:00.000Z', reportedPct: 5 } }
    );
    const [only, ...rest] = deviceBatteries(entities);
    expect(rest).toEqual([]);
    expect([only.batteryPct, only.entity.attributes.batteryReplacedAt]).toEqual([100, '2026-02-01T10:00:00.000Z']);
  });
});
