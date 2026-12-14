import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import {
  createMockBringSettings,
  MOCK_BRING_LIST_UUID,
  MOCK_BRING_SECOND_LIST_NAME,
  MOCK_BRING_SECOND_LIST_UUID,
  startMockBringServer,
  type MockBringServer,
} from '../helpers/mockBringServer.js';

const PASSWORD = 'BringLists!2026';
const INITIAL_REFRESH = 'mock-refresh-lists';

describe('Bring! list selection for admins (isolated server + local Bring! mock)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;
  let admin: string;

  const readDiskBring = async () => {
    const raw = await fs.readFile(path.join(srv.dataDir, 'settings.json'), 'utf8');
    return (JSON.parse(raw) as { bring: Record<string, string> }).bring;
  };
  const post = (url: string, body: object) => request(srv.baseUrl).post(url).set('Cookie', admin).send(body);

  beforeAll(async () => {
    bring = await startMockBringServer({ initialRefreshToken: INITIAL_REFRESH });
    srv = await startIsolatedServer({
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          bring: createMockBringSettings(INITIAL_REFRESH),
        },
        profiles: createTestProfilesFixture(),
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  it('keeps a refreshed token when selecting a list fails afterwards, and reports the error', async () => {
    bring.state.failListsFetch = true;
    const res = await post('/api/bring/connect', { listUuid: MOCK_BRING_SECOND_LIST_UUID });
    bring.state.failListsFetch = false;

    expect(res.body.ok).toBe(false);
    expect(res.body.error).toContain('HTTP 500');
    const disk = await readDiskBring();
    expect(bring.state.validRefreshTokens.has(disk.refreshToken)).toBe(true);
    expect(disk.listUuid).toBe(MOCK_BRING_LIST_UUID);
  });

  it('loads both lists with the stored tokens and saves the selected one', async () => {
    const lists = await post('/api/bring/lists', {});
    expect(lists.body.ok).toBe(true);
    expect((lists.body.lists as Array<{ name: string }>).map((l) => l.name)).toEqual([
      'OneHome',
      MOCK_BRING_SECOND_LIST_NAME,
    ]);

    const selected = await post('/api/bring/connect', { listUuid: MOCK_BRING_SECOND_LIST_UUID });
    expect(selected.body.ok).toBe(true);
    const disk = await readDiskBring();
    expect(disk.listUuid).toBe(MOCK_BRING_SECOND_LIST_UUID);
    expect(disk.listName).toBe(MOCK_BRING_SECOND_LIST_NAME);
  });

  it('ignores Bring! tokens sent to PUT /api/settings, e.g. from a form loaded before a rotation', async () => {
    const loaded = await request(srv.baseUrl).get('/api/settings').set('Cookie', admin);
    bring.revokeAllAccessTokens();
    expect((await post('/api/bring/lists', {})).body.ok).toBe(true);
    const rotated = await readDiskBring();
    expect(rotated.refreshToken).not.toBe(loaded.body.bring.refreshToken);

    for (const stale of [
      loaded.body.bring,
      { accessToken: 'forged-access', refreshToken: 'forged-refresh', userUuid: 'forged-uuid' },
    ]) {
      const res = await request(srv.baseUrl)
        .put('/api/settings')
        .set('Cookie', admin)
        .send({ ...loaded.body, bring: { ...loaded.body.bring, ...stale, listName: 'Renamed' } });
      expect(res.status).toBe(200);
      const disk = await readDiskBring();
      expect(disk.accessToken).toBe(rotated.accessToken);
      expect(disk.refreshToken).toBe(rotated.refreshToken);
      expect(disk.userUuid).toBe(rotated.userUuid);
      // Everything else in the block is still saved
      expect(disk.listName).toBe('Renamed');
    }
  });

  it('works on another list for an admin without touching the household list', async () => {
    expect((await post('/api/bring/connect', { listUuid: MOCK_BRING_LIST_UUID })).body.ok).toBe(true);
    bring.state.purchase = [{ name: 'Milch', specification: '' }];
    const url = `/api/bring/lists/${MOCK_BRING_SECOND_LIST_UUID}`;
    const readItems = async () => (await request(srv.baseUrl).get(`${url}/items`).set('Cookie', admin)).body.items;

    expect((await request(srv.baseUrl).get(`${url}/items`)).status).toBe(403);
    expect((await request(srv.baseUrl).post(`${url}/check`).send({ name: 'Grillkohle' })).status).toBe(403);

    await post(`${url}/items`, { items: [{ name: 'Grillkohle' }, { name: 'Senf', quantity: '1' }] });
    expect(await readItems()).toEqual([
      { name: 'Grillkohle', specification: '' },
      { name: 'Senf', specification: '1' },
    ]);
    expect((await post(`${url}/check`, { name: 'Grillkohle' })).body.ok).toBe(true);
    await request(srv.baseUrl).delete(`${url}/items`).set('Cookie', admin).send({ name: 'Senf' });
    expect(await readItems()).toEqual([]);
    expect(bring.state.secondRecently).toEqual(['Grillkohle']);

    // A list override on the household routes is ignored
    await post('/api/bring/reconcile', { listUuid: MOCK_BRING_SECOND_LIST_UUID });
    await post('/api/bring/sync', { items: [{ name: 'Brot' }], listUuid: MOCK_BRING_SECOND_LIST_UUID });
    expect(bring.state.secondPurchase).toEqual([]);
    // Reconcile and send went to the household list
    expect(bring.state.purchase.map((i) => i.name)).toEqual(expect.arrayContaining(['Milch', 'Brot']));
    expect((await readDiskBring()).listUuid).toBe(MOCK_BRING_LIST_UUID);

    const unknown = await request(srv.baseUrl).get('/api/bring/lists/does-not-exist/items').set('Cookie', admin);
    expect(unknown.body.ok).toBe(false);
    expect(unknown.body.error).toContain('HTTP 404');
  });

  it('checks a newly sent password instead of answering with the stored account', async () => {
    const res = await post('/api/bring/connect', { email: 'other@example.test', password: 'wrong' });
    expect(res.body.ok).toBe(false);
    expect(res.body.lists).toEqual([]);
    expect((await readDiskBring()).email).toBe('family@example.test');
  });
});
