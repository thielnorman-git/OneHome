import { EventEmitter } from 'node:events';
import https from 'node:https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchBoschEntities } from '../../server/boschSmartHome.js';
import { deriveCapabilities, diagnoseDevices } from '../../shared/deviceCapabilities.js';
import type { IntegrationSettings } from '../../shared/types.js';

const settings = {
  boschSmartHome: { enabled: true, controllerIp: '192.0.2.1', clientCertPem: 'cert', clientKeyPem: 'key' },
} as IntegrationSettings;

const data: Record<string, unknown> = {
  '/smarthome/rooms': [{ id: 'hz_1', name: 'Kinderzimmer Max Ben' }],
  '/smarthome/devices': [
    { id: 'trv', name: 'Thermostat', roomId: 'hz_1', status: 'AVAILABLE' },
    { id: 'plug', name: 'Stecker', roomId: 'hz_1', status: 'AVAILABLE', deviceModel: 'PSM' },
    { id: 'rollo', name: 'Rollladen', roomId: 'hz_1', status: 'AVAILABLE' },
    { id: 'contact', name: 'Fensterkontakt', roomId: 'hz_1', status: 'AVAILABLE' },
    { id: 'motion', name: 'Bewegungsmelder', roomId: 'hz_1', status: 'AVAILABLE' },
  ],
  '/smarthome/services': [
    { id: 'RoomClimateControl', deviceId: 'trv', state: { setpointTemperature: 22, operationMode: 'MANUAL', boostMode: false, ventilationMode: true } },
    { id: 'TemperatureLevel', deviceId: 'trv', state: { temperature: 19.46 } },
    { id: 'ValveTappet', deviceId: 'trv', state: { position: 42.4 } },
    { id: 'HumidityLevel', deviceId: 'trv', state: { humidity: 51.2 } },
    { id: 'ChildLock', deviceId: 'trv', state: { childLock: 'ON' } },
    { id: 'BatteryLevel', deviceId: 'trv', state: { percentage: 78 } },
    { id: 'PowerSwitch', deviceId: 'plug', state: { switchState: 'ON' } },
    { id: 'PowerMeter', deviceId: 'plug', state: { powerConsumption: 84.26, energyConsumption: 12400 } },
    { id: 'ShutterControl', deviceId: 'rollo', state: { level: 0.6 } },
    { id: 'ShutterContact', deviceId: 'contact', state: { value: 'OPEN' } },
    { id: 'LatestMotion', deviceId: 'motion', state: { latestMotionDetected: new Date().toISOString() } },
    { id: 'Illuminance', deviceId: 'motion', state: { illuminance: 120 } },
  ],
};

function mockController() {
  vi.spyOn(https, 'request').mockImplementation(((
    options: https.RequestOptions,
    onResponse: (res: EventEmitter & { statusCode: number }) => void
  ) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void };
    req.end = () => {
      const res = Object.assign(new EventEmitter(), { statusCode: 200 });
      onResponse(res);
      res.emit('data', Buffer.from(JSON.stringify(data[String(options.path)])));
      res.emit('end');
    };
    return req;
  }) as unknown as typeof https.request);
}

afterEach(() => vi.restoreAllMocks());

describe('Bosch capability parsing', () => {
  it('reads valve, window, humidity, child lock and mode of a thermostat', async () => {
    mockController();
    const { entities } = await fetchBoschEntities(settings);
    const climate = entities.find((x) => x.domain === 'climate')!;
    expect(climate.attributes).toMatchObject({
      valvePosition: 42,
      valve: '42%',
      windowOpen: true,
      humidity: 51,
      childLock: true,
      mode: 'MANUAL',
      targetTemperature: 22,
      temperature: 19.5,
    });
    expect(deriveCapabilities(climate)).toEqual(['Thermostat', 'Valve', 'WindowContact', 'Humidity', 'ChildLock', 'Battery']);
  });

  it('reads power and energy of a plug, the level of a shutter, contact and motion', async () => {
    mockController();
    const { entities } = await fetchBoschEntities(settings);
    const plug = entities.find((x) => x.entityId === 'plug::PowerSwitch')!;
    expect(plug.attributes).toMatchObject({ powerWatts: 84.3, energyKwh: 12.4 });
    expect(deriveCapabilities(plug)).toEqual(['OnOff', 'PowerMeter']);

    const rollo = entities.find((x) => x.domain === 'cover')!;
    expect(rollo.attributes.shutterLevel).toBe(60);
    expect(deriveCapabilities(rollo)).toContain('Shutter');

    const contact = entities.find((x) => x.entityId === 'contact::ShutterContact')!;
    expect(contact.attributes).toMatchObject({ contact: 'OPEN', windowOpen: true });

    const motion = entities.find((x) => x.entityId === 'motion::LatestMotion')!;
    expect(motion.state).toBe('motion');
    expect(motion.attributes).toMatchObject({ motion: true, lux: 120 });
    expect(deriveCapabilities(motion)).toEqual(['Motion']);
  });

  it('lists one diagnosis row per physical device with all of its capabilities', async () => {
    mockController();
    const { entities } = await fetchBoschEntities(settings);
    const rows = diagnoseDevices(entities);
    const thermostat = rows.filter((r) => r.name === 'Thermostat');
    expect(thermostat).toHaveLength(1);
    expect(thermostat[0].capabilities).toEqual(expect.arrayContaining(['Thermostat', 'Valve', 'Humidity', 'Temperature']));
    expect(thermostat[0].reachable).toBe(true);
  });
});
