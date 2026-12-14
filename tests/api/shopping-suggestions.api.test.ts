import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';
import { createMockBringSettings, startMockBringServer, type MockBringServer } from '../helpers/mockBringServer.js';

const PASSWORD = 'Suggestions!2026';
const REFRESH = 'mock-refresh-suggestions';
const BASE = '/api/shopping-suggestions';

describe('Children suggest, parents and admins approve (isolated server + Bring! mock)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;
  let kid: string;
  let sibling: string;
  let parent: string;

  const api = (cookie: string) => ({
    get: (url: string) => request(srv.baseUrl).get(url).set('Cookie', cookie),
    post: (url: string, body: object = {}) => request(srv.baseUrl).post(url).set('Cookie', cookie).send(body),
    put: (url: string, body: object) => request(srv.baseUrl).put(url).set('Cookie', cookie).send(body),
    del: (url: string) => request(srv.baseUrl).delete(url).set('Cookie', cookie),
  });
  const bringNames = () => bring.state.purchase.map((i) => i.name);
  const householdList = async () =>
    (
      readStored(srv.dataDir, 'hub.json') as {
        shoppingList: Array<{ name: string; quantity?: string; createdByName?: string; syncedWithBring?: boolean }>;
      }
    ).shoppingList;

  beforeAll(async () => {
    bring = await startMockBringServer({ initialRefreshToken: REFRESH });
    const profiles = createTestProfilesFixture();
    const child = profiles.profiles.find((p) => p.id === 'profile-kid')!;
    // The role decides: even a set shopping right must not let a child write
    child.permissions.canEditShopping = true;
    profiles.profiles.push(
      { ...child, id: 'profile-sibling', name: 'Ben Kind', pinHash: hashTestPin('2222') },
      {
        ...child,
        id: 'profile-noshop',
        name: 'Mia Kind',
        pinHash: hashTestPin('3333'),
        permissions: { ...child.permissions, canViewShopping: false },
      },
      createParentShoppingProfile() as (typeof profiles.profiles)[number]
    );
    srv = await startIsolatedServer({
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          bring: createMockBringSettings(REFRESH),
        },
        profiles,
        hub: { shoppingList: [] },
      },
    });
    kid = await loginAsProfile(srv, 'profile-kid', '1234');
    sibling = await loginAsProfile(srv, 'profile-sibling', '2222');
    parent = await loginAsProfile(srv, 'profile-parent', '4321');
  });

  afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  it('gives a child no direct way onto the household list or into Bring!', async () => {
    const item = { id: 'x', name: 'Cola', checked: false, category: 'Drinks', addedAt: new Date().toISOString() };
    for (const res of [
      await api(kid).put('/api/hub', { shoppingList: [item] }),
      await api(kid).post('/api/bring/sync', { items: [{ name: 'Cola' }] }),
      await api(kid).post('/api/bring/reconcile'),
      await api(kid).post('/api/shopping-list/from-recipe', { ingredients: ['Cola'] }),
      await api(kid).post('/api/inventory/book', { items: [{ name: 'Cola' }] }),
    ]) {
      expect(res.status).toBe(403);
    }
    expect(bringNames()).toEqual([]);
  });

  it('stores a suggestion locally with the author from the session', async () => {
    const res = await api(kid).post(BASE, {
      name: '  Gummibärchen ',
      quantity: '1 Tüte',
      profileId: 'profile-parent',
      profileName: 'Paula Eltern',
      createdAt: '2000-01-01T00:00:00.000Z',
    });
    expect(res.status).toBe(200);
    expect(res.body.suggestions).toHaveLength(1);
    expect(res.body.suggestions[0]).toMatchObject({
      name: 'Gummibärchen',
      quantity: '1 Tüte',
      profileId: 'profile-kid',
      profileName: 'Lina Kind',
    });
    expect(Date.parse(res.body.suggestions[0].createdAt)).toBeGreaterThan(Date.parse('2026-01-01'));
    expect(await householdList()).toEqual([]);
    expect(bringNames()).toEqual([]);
  });

  it('keeps suggestions private between children and closed to guests', async () => {
    const [own] = (await api(kid).get(BASE)).body.suggestions;
    expect((await api(sibling).get(BASE)).body.suggestions).toEqual([]);
    expect((await api(sibling).del(`${BASE}/${own.id}`)).status).toBe(404);
    expect((await api(sibling).post(`${BASE}/${own.id}/approve`)).status).toBe(403);
    expect((await api(kid).post(`${BASE}/${own.id}/approve`)).status).toBe(403);
    expect((await request(srv.baseUrl).get(BASE)).status).toBe(403);
    expect((await request(srv.baseUrl).post(BASE).send({ name: 'Cola' })).status).toBe(403);
    expect((await api(parent).get(BASE)).body.suggestions).toHaveLength(1);
  });

  it('puts an approved suggestion with edited text on the household list and into Bring!, once', async () => {
    const [own] = (await api(parent).get(BASE)).body.suggestions;
    const res = await api(parent).post(`${BASE}/${own.id}/approve`, { name: 'Fruchtgummi', quantity: '' });
    expect(res.status).toBe(200);
    expect(res.body.bring).toEqual({ ok: true });
    expect(res.body.suggestions).toEqual([]);
    expect(await householdList()).toMatchObject([
      { name: 'Fruchtgummi', createdByName: 'Lina Kind', syncedWithBring: true },
    ]);
    expect((await householdList())[0].quantity).toBeUndefined();
    expect(bringNames()).toEqual(['Fruchtgummi']);
    expect((await api(parent).post(`${BASE}/${own.id}/approve`)).status).toBe(404);
  });

  it('lets a child withdraw and a parent reject without touching any list', async () => {
    const first = (await api(kid).post(BASE, { name: 'Chips' })).body.suggestions[0];
    expect((await api(kid).del(`${BASE}/${first.id}`)).body.suggestions).toEqual([]);
    const second = (await api(kid).post(BASE, { name: 'Limo' })).body.suggestions[0];
    expect((await api(parent).del(`${BASE}/${second.id}`)).body.suggestions).toEqual([]);
    expect(bringNames()).toEqual(['Fruchtgummi']);
  });

  it('lets an admin session approve; the item stays listed when Bring! fails', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    const [open] = (await api(sibling).post(BASE, { name: 'Kakao' })).body.suggestions;
    bring.state.failListFetch = true;
    const res = await api(admin).post(`${BASE}/${open.id}/approve`);
    bring.state.failListFetch = false;
    expect(res.status).toBe(200);
    expect(res.body.bring.ok).toBe(false);
    expect((await householdList()).map((i) => i.name)).toEqual(['Fruchtgummi', 'Kakao']);
    expect((await api(admin).get(BASE)).body.suggestions).toEqual([]);
  });

  it('keeps the catalog category unless the item is renamed, and drops unknown values', async () => {
    const suggest = async (name: string, category: unknown) => {
      const res = await api(kid).post(BASE, { name, category });
      return (res.body.suggestions as Array<{ id: string; name: string; category?: string }>).find((s) => s.name === name)!;
    };
    const kept = await suggest('Studentenfutter', 'Pantry');
    const renamed = await suggest('Eis am Stiel', 'Frozen');
    const bogus = await suggest('Zahnpasta', '__proto__');
    expect(kept.category).toBe('Pantry');
    expect(bogus.category).toBeUndefined();

    await api(parent).post(`${BASE}/${kept.id}/approve`, { name: kept.name });
    await api(parent).post(`${BASE}/${renamed.id}/approve`, { name: 'Vollmilch' });
    await api(parent).del(`${BASE}/${bogus.id}`);
    const list = (await householdList()) as unknown as Array<{ name: string; category: string }>;
    expect(list.find((i) => i.name === 'Studentenfutter')?.category).toBe('Pantry');
    expect(list.find((i) => i.name === 'Vollmilch')?.category).toBe('Dairy');
  });

  it('refuses suggestions of a child without access to the shopping module', async () => {
    const noShop = await loginAsProfile(srv, 'profile-noshop', '3333');
    expect((await api(noShop).post(BASE, { name: 'Cola' })).status).toBe(403);
    expect((await api(parent).get(BASE)).body.suggestions).toEqual([]);
  });
});
