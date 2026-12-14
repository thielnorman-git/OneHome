import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';

const ADMIN_PASSWORD = 'StrongPassword!2026';
const KID = 'profile-kid';
const PARENT = 'profile-parent';

/**
 * Write permissions must be enforced server-side (CLAUDE.md §2/§3.4), not only hidden in the UI:
 * a member that can SEE shopping/inventory but lacks canEditShopping/canEditInventory gets 403.
 */
describe('Hub / inventory / catalog write permissions (isolated server)', () => {
  let srv: IsolatedServer;
  let adminCookie: string;

  const readDiskHub = async () =>
    readStored(srv.dataDir, 'hub.json') as {
      shoppingList?: Array<{ id: string; name: string; checked?: boolean }>;
    };

  const sessionCookies: Record<string, string> = {};
  const asProfile = (profileId: string) => ({
    put: (url: string) => request(srv.baseUrl).put(url).set('Cookie', sessionCookies[profileId]),
    post: (url: string) => request(srv.baseUrl).post(url).set('Cookie', sessionCookies[profileId]),
    get: (url: string) => request(srv.baseUrl).get(url).set('Cookie', sessionCookies[profileId]),
    del: (url: string) => request(srv.baseUrl).delete(url).set('Cookie', sessionCookies[profileId]),
  });

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    // Real-world case: the kid may SEE shopping & pantry but must not change them
    const kid = profiles.profiles.find((p) => p.id === KID)!;
    kid.visibleModules = { ...kid.visibleModules, shopping: true, inventory: true };
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);

    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
        profiles,
      },
    });

    sessionCookies[KID] = await loginAsProfile(srv, KID, '1234');
    sessionCookies[PARENT] = await loginAsProfile(srv, PARENT, '4321');

    const login = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ password: ADMIN_PASSWORD });
    expect(login.status).toBe(200);
    const cookies: string[] = ([] as string[]).concat(login.headers['set-cookie'] ?? []);
    adminCookie = cookies.map((c) => c.split(';')[0]).join('; ');
    expect(adminCookie).toContain('oh_admin_session=');

    // Seed a shopping list + inventory item + catalog entry as admin
    const seed = await request(srv.baseUrl)
      .put('/api/hub')
      .set('Cookie', adminCookie)
      .send({ shoppingList: [{ id: 'item-milk', name: 'Milch', checked: false, quantity: '1 L' }] });
    expect(seed.status).toBe(200);
    const inv = await request(srv.baseUrl)
      .post('/api/inventory')
      .set('Cookie', adminCookie)
      .send({ name: 'Nudeln', quantity: 1, unit: 'Packung' });
    expect([200, 201]).toContain(inv.status);
    const cat = await request(srv.baseUrl).post('/api/catalog').set('Cookie', adminCookie).send({ name: 'Reis' });
    expect([200, 201]).toContain(cat.status);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('PUT /api/hub: member without canEditShopping cannot change the shopping list (403, disk untouched)', async () => {
    const before = await readDiskHub();
    const res = await asProfile(KID)
      .put('/api/hub')
      .send({ shoppingList: [{ id: 'item-milk', name: 'Milch', checked: true, quantity: '1 L' }] });
    expect(res.status).toBe(403);
    expect(String(res.body.error)).toContain('shoppingList');
    const after = await readDiskHub();
    expect(after.shoppingList).toEqual(before.shoppingList);
    expect(after.shoppingList?.find((i) => i.id === 'item-milk')?.checked).toBe(false);
  });

  it('PUT /api/hub: unchanged fields in a partial payload still pass for the member', async () => {
    const current = await asProfile(KID).get('/api/hub');
    expect(current.status).toBe(200);
    const res = await asProfile(KID).put('/api/hub').send({ shoppingList: current.body.shoppingList });
    expect(res.status).toBe(200);
  });

  it('PUT /api/hub: meal and device fields are guarded as well', async () => {
    const meals = await asProfile(KID)
      .put('/api/hub')
      .send({ mealCalendar: { '2026-12-14': { breakfast: '', lunch: 'Pizza', dinner: '' } } });
    expect(meals.status).toBe(403);

    const kidDevices = await asProfile(KID)
      .put('/api/hub')
      .send({ knownDevices: [{ mac: 'AA:BB:CC:DD:EE:FF', name: 'Spy' }] });
    expect(kidDevices.status).toBe(403);

    // Parent may edit shopping, but devices stay admin-only
    const parentDevices = await asProfile(PARENT)
      .put('/api/hub')
      .send({ knownDevices: [{ mac: 'AA:BB:CC:DD:EE:FF', name: 'Spy' }] });
    expect(parentDevices.status).toBe(403);
  });

  it('PUT /api/hub: parent with canEditShopping and admin may change the shopping list', async () => {
    const parent = await asProfile(PARENT)
      .put('/api/hub')
      .send({ shoppingList: [{ id: 'item-milk', name: 'Milch', checked: true, quantity: '1 L' }] });
    expect(parent.status).toBe(200);
    expect((await readDiskHub()).shoppingList?.find((i) => i.id === 'item-milk')?.checked).toBe(true);

    const admin = await request(srv.baseUrl)
      .put('/api/hub')
      .set('Cookie', adminCookie)
      .send({ knownDevices: [{ mac: '11:22:33:44:55:66', name: 'Kiosk' }] });
    expect(admin.status).toBe(200);
  });

  it('inventory & catalog: member may read but not write', async () => {
    const list = await asProfile(KID).get('/api/inventory');
    expect(list.status).toBe(200);
    const itemId = (list.body.items as Array<{ id: string }>)[0]?.id;
    expect(itemId).toBeTruthy();

    expect((await asProfile(KID).post('/api/inventory').send({ name: 'Zucker' })).status).toBe(403);
    expect((await asProfile(KID).put(`/api/inventory/${itemId}`).send({ quantity: 5 })).status).toBe(403);
    expect((await asProfile(KID).del(`/api/inventory/${itemId}`)).status).toBe(403);
    expect((await asProfile(KID).post('/api/inventory/import-basics').send({})).status).toBe(403);
    expect(
      (await asProfile(KID).post('/api/inventory/book').send({ items: [{ name: 'Milch' }] })).status
    ).toBe(403);

    const catalog = await asProfile(KID).get('/api/catalog');
    expect(catalog.status).toBe(200);
    const entries = catalog.body.entries as Array<{ id: string }>;
    const entryId = entries[0]?.id;
    expect(entryId).toBeTruthy();
    expect((await asProfile(KID).post('/api/catalog').send({ name: 'Mehl' })).status).toBe(403);
    expect((await asProfile(KID).del(`/api/catalog/${entryId}`)).status).toBe(403);
    const catalogAfter = await asProfile(KID).get('/api/catalog');
    expect(catalogAfter.body.entries).toEqual(entries);

    const after = await asProfile(KID).get('/api/inventory');
    expect(after.body.items).toEqual(list.body.items);
  });

  it('shopping-list/from-recipe requires canEditShopping', async () => {
    const res = await asProfile(KID)
      .post('/api/shopping-list/from-recipe')
      .send({ ingredients: ['200 g Mehl'] });
    expect(res.status).toBe(403);
  });

  it('parent with canEditShopping may book purchases into the pantry', async () => {
    const res = await asProfile(PARENT)
      .post('/api/inventory/book')
      .send({ items: [{ name: 'Milch', quantity: '1 L' }] });
    expect(res.status).toBe(200);
  });
});
