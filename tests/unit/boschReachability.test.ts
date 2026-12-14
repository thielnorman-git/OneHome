import { EventEmitter } from 'node:events';
import https from 'node:https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchBoschEntities } from '../../server/boschSmartHome.js';
import { unreachableDevices } from '../../shared/deviceHealth.js';
import type { IntegrationSettings } from '../../shared/types.js';

const settings = {
  boschSmartHome: { enabled: true, controllerIp: '192.0.2.1', clientCertPem: 'cert', clientKeyPem: 'key' },
} as IntegrationSettings;

/** Answers the controller requests from memory; nothing leaves the process. */
function mockController(status: string | undefined, quality: string) {
  const data: Record<string, unknown> = {
    '/smarthome/rooms': [{ id: 'hz_1', name: 'Bad' }],
    '/smarthome/devices': [{ id: 'trv', name: 'Thermostat', roomId: 'hz_1', status }],
    '/smarthome/services': [
      { id: 'HeatingThermostat', deviceId: 'trv', state: { setpointTemperature: 21, operationMode: 'MANUAL' } },
      { id: 'TemperatureLevel', deviceId: 'trv', state: { temperature: 19.5 } },
      { id: 'CommunicationQuality', deviceId: 'trv', state: { quality } },
    ],
  };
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

const load = async (status: string | undefined, quality: string) => {
  mockController(status, quality);
  const { entities, warning } = await fetchBoschEntities(settings);
  expect(warning).toBeUndefined();
  return entities;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Bosch reachability', () => {
  it.each(['UNKNOWN', 'BAD', 'GOOD'])('keeps an AVAILABLE device with quality %s online', async (quality) => {
    const entities = await load('AVAILABLE', quality);
    expect(entities.map((e) => [e.state, e.attributes.reachable])).toEqual([
      ['heat', true],
      ['19.5', true],
    ]);
    expect(unreachableDevices(entities)).toEqual([]);
  });

  it.each([
    ['UNAVAILABLE', 'UNKNOWN'],
    ['UNDEFINED', 'GOOD'],
    [undefined, 'BAD'],
  ])('marks status %s with quality %s as unavailable', async (status, quality) => {
    const entities = await load(status, quality);
    expect(entities.map((e) => [e.state, e.attributes.reachable])).toEqual([
      ['unavailable', false],
      ['unavailable', false],
    ]);
  });

  it('counts an offline device once, under its own name', async () => {
    const entities = await load('UNAVAILABLE', 'UNKNOWN');
    expect(entities).toHaveLength(2);
    expect(unreachableDevices(entities).map((e) => [e.name, e.domain])).toEqual([['Thermostat', 'climate']]);
    // Without a controllable entity the service suffix is dropped
    expect(unreachableDevices(entities.filter((e) => !e.controllable)).map((e) => e.name)).toEqual(['Thermostat']);
  });
});
