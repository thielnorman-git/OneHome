import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestProfilesFixture, createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

/**
 * Smart Home routes: discovery is admin only, and no response carries more of the snapshot than the
 * client may see. The Hue bridge and both calendars are a local mock. An accepted discovery request
 * is deliberately never sent: it would scan the real network of the machine running the tests.
 */

const PASSWORD = 'SmartHomeGuards!2026';
const SMART = 'profile-smart';

const ics = (title: string) => {
  const day = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    `UID:${title}`,
    `DTSTART:${day}T100000Z`,
    `DTEND:${day}T110000Z`,
    `SUMMARY:${title}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
};

function startMock(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    if (req.url?.endsWith('.ics')) {
      res.setHeader('Content-Type', 'text/calendar');
      res.end(ics(req.url.includes('own') ? 'Eigener Termin' : 'Fremder Termin'));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(req.method === 'PUT' ? '[{"success":{}}]' : '{}');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

describe('Smart Home route guards', () => {
  let mock: http.Server;
  let srv: IsolatedServer;
  let admin: string;
  let smart: string;
  let kid: string;
  let seedDir: string;

  beforeAll(async () => {
    mock = await startMock();
    const host = `127.0.0.1:${(mock.address() as AddressInfo).port}`;
    const calendar = (id: string, name: string) => ({
      id,
      name,
      type: 'google_ics',
      url: `http://${host}/${id}.ics`,
      enabled: true,
      color: '#2563eb',
    });
    const profiles = createTestProfilesFixture();
    const child = profiles.profiles.find((p) => p.id === 'profile-kid')!;
    profiles.profiles.push({
      ...child,
      id: SMART,
      name: 'Sam Smart',
      pinHash: hashTestPin('2468'),
      assignedCalendarIds: ['cal-own'],
      permissions: {
        ...child.permissions,
        canManageSmartHome: true,
        canControlSmartHome: true,
        // Members only reach assigned rooms
        allowedSmartHomeRooms: ['Flur'],
      },
      visibleModules: { ...child.visibleModules, smarthome: true },
    } as (typeof profiles.profiles)[number]);

    seedDir = mkdtempSync(path.join(tmpdir(), 'onehome-test-seed-'));
    const seed = path.join(seedDir, 'seed.json');
    writeFileSync(seed, JSON.stringify({ hueScenes: [{ id: 'scene-1', name: 'Abend', room: 'Flur', groupId: '1' }] }));

    srv = await startIsolatedServer({
      env: { ONEHOME_SEED_SMARTHOME_FILE: seed },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          hue: { enabled: true, bridgeIp: host, apiKey: 'test' },
          calendars: [calendar('cal-own', 'Eigen'), calendar('cal-other', 'Fremd')],
        },
        profiles,
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    smart = await loginAsProfile(srv, SMART, '2468');
    kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect((await request(srv.baseUrl).post('/api/calendars/sync').set('Cookie', admin)).status).toBe(200);
  });

  afterAll(async () => {
    await srv?.stop();
    mock?.close();
    if (seedDir) rmSync(seedDir, { recursive: true, force: true });
  });

  const discover = (url: string, cookie?: string) => {
    const req = request(srv.baseUrl).get(url);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  it.each(['/api/hue/discover', '/api/bosch/discover', '/api/bosch/discover?ip=192.168.1.10'])(
    'refuses %s to guests and profiles',
    async (url) => {
      for (const cookie of [undefined, kid, smart]) {
        const res = await discover(url, cookie);
        expect(res.status).toBe(403);
        expect(res.body).not.toHaveProperty('bridges');
        expect(res.body).not.toHaveProperty('controllers');
      }
    }
  );

  it.each([
    'ip=8.8.8.8',
    'ip=127.0.0.1',
    'ip=169.254.169.254',
    'ip=172.32.0.1',
    'ip=0.0.0.0',
    'ip=10.0.0.999',
    'ip=010.0.0.1',
    'ip=192.168.1.10:8443',
    'ip=evil.example',
    'ip=%5B::1%5D',
    'ip=192.168.1.10&ip=8.8.8.8',
  ])('rejects the Bosch discovery target %s', async (query) => {
    const res = await discover(`/api/bosch/discover?${query}`, admin);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/private IPv4/);
  });

  const titles = (snapshot: { calendarEvents: Array<{ title: string }> }) =>
    snapshot.calendarEvents.map((event) => event.title).sort();

  it.each([
    ['/api/hue/refresh', {}],
    ['/api/hue/scenes/scene-1/activate', { groupId: '1' }],
  ])('answers %s with the snapshot this client may see', async (url, body) => {
    const post = (cookie?: string) => {
      const req = request(srv.baseUrl).post(url);
      return (cookie ? req.set('Cookie', cookie) : req).send(body);
    };

    expect((await post()).status).toBe(403);
    expect((await post(kid)).status).toBe(403);

    const asAdmin = await post(admin);
    expect(asAdmin.status).toBe(200);
    expect(titles(asAdmin.body.snapshot)).toEqual(['Eigener Termin', 'Fremder Termin']);

    const asProfile = await post(smart);
    expect(asProfile.status).toBe(200);
    expect(titles(asProfile.body.snapshot)).toEqual(['Eigener Termin']);
    expect(asProfile.body.snapshot.calendarSources.map((s: { id: string }) => s.id)).toEqual(['cal-own']);
  });
});
