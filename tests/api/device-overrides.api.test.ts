import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startIsolatedServer, loginAsAdmin, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'Devices!2026';

/** Edited devices survive the rebuild of the list that adding another manual device triggers. */
describe('Manual devices keep their overrides', () => {
  let srv: IsolatedServer;
  let cookie: string;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          calendars: [],
          customSubnet: '192.0.2.0/24',
          // Renamed before the device had a MAC: the override still sits under the IP
          deviceOverrides: { '192.0.2.40': { category: 'iot', customName: 'Sensor Flur' } },
        },
        profiles: createTestProfilesFixture(),
        hub: {
          manualDevices: [
            {
              id: 'manual-192.0.2.40',
              name: 'Sensor',
              ip: '192.0.2.40',
              mac: 'AA:BB:CC:00:00:40',
              category: 'unknown',
              addedAt: new Date().toISOString(),
            },
          ],
        },
      },
    });
    cookie = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const as = (method: 'get' | 'post' | 'patch' | 'delete', url: string) =>
    request(srv.baseUrl)[method](url).set('Cookie', cookie);
  const add = (name: string, ip: string, mac?: string) => as('post', '/api/devices/manual').send({ name, ip, mac });
  const device = async (ip: string) =>
    (await as('get', '/api/snapshot')).body.devices.find((d: { ip: string }) => d.ip === ip);

  it('keeps name, category and trust after another device is added', async () => {
    expect((await add('Druckaer', '192.0.2.20', 'aa:bb:cc:00:00:20')).status).toBe(200);
    await as('patch', '/api/devices/manual-192.0.2.20').send({ customName: 'Drucker', category: 'printer' });
    await as('post', '/api/devices/manual-192.0.2.20/trust');

    await add('Zweites', '192.0.2.21');

    expect(await device('192.0.2.20')).toMatchObject({ hostname: 'Drucker', category: 'printer', trusted: true });
  });

  it('keeps an IP-keyed name when only the category of a device with MAC changes', async () => {
    expect(await device('192.0.2.40')).toMatchObject({ hostname: 'Sensor Flur', category: 'iot' });

    await as('patch', '/api/devices/manual-192.0.2.40').send({ category: 'smarthome' });
    await add('Drittes', '192.0.2.22');

    expect(await device('192.0.2.40')).toMatchObject({ hostname: 'Sensor Flur', category: 'smarthome' });
  });

  it('takes the newly typed name when the same address is added again', async () => {
    await as('delete', '/api/devices/manual-192.0.2.20');
    await add('Neuer Drucker', '192.0.2.20', 'aa:bb:cc:00:00:20');

    expect(await device('192.0.2.20')).toMatchObject({ hostname: 'Neuer Drucker', category: 'unknown' });
  });
});
