import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';

/** Signed-in flows through logic that lives outside the route handlers (rewards, device tracking). */

const PASSWORD = 'CoreServices!2026';
const KID = 'profile-kid';

describe('Core server services', () => {
  let srv: IsolatedServer;
  let admin: string;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: {
        settings: { ...createTestSettingsFixture({ adminPassword: PASSWORD }), calendars: [] },
        profiles,
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('awards points once a parent approves a task the child completed', async () => {
    const api = request(srv.baseUrl);
    const hub = (await api.get('/api/hub').set('Cookie', admin)).body;
    const list = hub.todoLists[0];
    const item = {
      id: 'task-award',
      title: 'Zimmer aufräumen (Test)',
      done: false,
      status: 'open',
      points: 10,
      requiresApproval: true,
      assignedUserIds: [KID],
      assignedToProfileId: KID,
    };
    const saved = await api
      .put('/api/hub')
      .set('Cookie', admin)
      .send({ todoLists: [{ ...list, items: [...list.items, item] }, ...hub.todoLists.slice(1)] });
    expect(saved.status).toBe(200);

    const kid = await loginAsProfile(srv, KID, '1234');
    const url = `/api/todos/${list.id}/items/${item.id}`;
    const completed = await api.post(`${url}/complete`).set('Cookie', kid).send({});
    expect(completed.body).toMatchObject({ ok: true, pendingApproval: true, pointsAwarded: 0 });

    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const approved = await api.post(`${url}/approve`).set('Cookie', parent).send({});
    expect(approved.body).toMatchObject({ ok: true, pointsAwarded: 10 });
    expect(approved.body.rewards.accounts[KID].points).toBe(10);

    const reopened = await api.post(`${url}/reopen`).set('Cookie', parent).send({});
    expect(reopened.status).toBe(200);
  });

  it('tracks a manual device through add, ignore, unignore and delete', async () => {
    const api = request(srv.baseUrl);
    const as = (method: 'get' | 'post' | 'delete', url: string) => api[method](url).set('Cookie', admin);
    const ip = '192.168.178.9';
    const ips = (body: { devices: Array<{ ip: string; status: string }> }) => body.devices.map((d) => d.ip);

    const added = await as('post', '/api/devices/manual').send({ name: 'Drucker', ip });
    expect(added.status).toBe(200);
    expect(added.body.devices).toContainEqual(expect.objectContaining({ ip, status: 'offline' }));
    expect((await as('get', '/api/snapshot')).body.stats.totalDevices).toBe(1);
    // A signed-out client learns nothing about the network, neither by request nor over the stream
    expect((await api.get('/api/snapshot')).body.stats.totalDevices).toBe(0);
    const abort = new AbortController();
    const stream = await fetch(`${srv.baseUrl}/api/events`, { signal: abort.signal });
    const reader = stream.body!.getReader();
    let text = '';
    while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
    abort.abort();
    const first = JSON.parse(text.split('\n').find((line) => line.startsWith('data: '))!.slice('data: '.length));
    expect(first.stats.totalDevices).toBe(0);
    expect(first.history).toEqual([]);
    for (const field of ['localIp', 'subnet', 'gatewayIp']) expect(first.scan).not.toHaveProperty(field);
    expect(first.scan.warnings).toEqual([]);
    expect(first.automations).toEqual([]);
    expect(first.automationLogs).toEqual([]);

    const ignored = await as('post', `/api/devices/manual-${ip}/ignore`).send({});
    expect(ignored.body.ignored).toEqual([ip]);
    expect(ips(ignored.body)).toEqual([]);

    const unignored = await as('post', '/api/devices/unignore').send({ id: ip });
    expect(unignored.body.ignored).toEqual([]);

    await as('post', '/api/devices/manual').send({ name: 'Drucker', ip });
    const removed = await as('delete', `/api/devices/manual-${ip}`);
    expect(ips(removed.body)).toEqual([]);
  });
});
