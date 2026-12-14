import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';

const PASSWORD = 'SqliteHub!2026';

describe('Household data in onehome.db (isolated server)', () => {
  let srv: IsolatedServer;
  let admin: string;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
        files: {
          'recipes.json': { recipes: [{ id: 'rec-old', title: 'Eintopf', ingredients: ['Linsen'], instructions: '' }] },
        },
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const recipeIds = async () =>
    (await request(srv.baseUrl).get('/api/recipes').set('Cookie', admin)).body.recipes.map((r: { id: string }) => r.id);

  it('keeps one recipe book for /api/hub and /api/recipes', async () => {
    const hub = (await request(srv.baseUrl).get('/api/hub').set('Cookie', admin)).body;
    expect(hub.savedRecipes.map((r: { id: string }) => r.id)).toEqual(['rec-old']);

    // A recipe written by hand arrives over PUT /api/hub ...
    const manual = { id: 'rec-manual', title: 'Pfannkuchen', ingredients: ['2 Eier'], instructions: '' };
    const put = await request(srv.baseUrl)
      .put('/api/hub')
      .set('Cookie', admin)
      .send({ savedRecipes: [manual, ...hub.savedRecipes] });
    expect(put.status).toBe(200);
    expect(await recipeIds()).toEqual(['rec-manual', 'rec-old']);

    // ... and survives the next change through the recipe routes
    const del = await request(srv.baseUrl).delete('/api/recipes/rec-old').set('Cookie', admin);
    expect(del.status).toBe(200);
    expect(await recipeIds()).toEqual(['rec-manual']);
    expect(readStored(srv.dataDir, 'recipes.json').recipes.map((r: { id: string }) => r.id)).toEqual(['rec-manual']);
  });

  it('stores changes in the database and leaves the imported JSON files as they were', async () => {
    const files = ['settings.json', 'recipes.json', 'profiles.json'];
    const read = () => Promise.all(files.map((name) => fs.readFile(path.join(srv.dataDir, name), 'utf8')));
    const before = await read();

    const added = await request(srv.baseUrl)
      .post('/api/devices/manual')
      .set('Cookie', admin)
      .send({ name: 'Drucker', ip: '192.168.178.222', category: 'printer' });
    expect([200, 201]).toContain(added.status);
    const item = await request(srv.baseUrl).post('/api/inventory').set('Cookie', admin).send({ name: 'Linsen' });
    expect(item.status).toBeLessThan(300);

    expect(readStored(srv.dataDir, 'hub.json').manualDevices.map((d: { ip: string }) => d.ip)).toContain('192.168.178.222');
    expect(readStored(srv.dataDir, 'inventory.json').items.map((i: { name: string }) => i.name)).toContain('Linsen');
    expect(await read()).toEqual(before);
    for (const name of ['hub.json', 'inventory.json']) {
      await expect(fs.access(path.join(srv.dataDir, name)), name).rejects.toThrow();
    }
  });
});
