import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const ADMIN_PASSWORD = 'StrongPassword!2026';

/** Rezept übernehmen -> Einkaufsliste -> einkaufen -> Warenbestand in Handelsgrößen. */
describe('Recipe ingredients to shopping list and pantry (isolated server)', () => {
  let srv: IsolatedServer;
  let cookie: string;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
        profiles: createTestProfilesFixture(),
      },
    });
    const login = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ password: ADMIN_PASSWORD });
    cookie = ([] as string[])
      .concat(login.headers['set-cookie'] ?? [])
      .map((c) => c.split(';')[0])
      .join('; ');
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const post = (url: string, body: object) => request(srv.baseUrl).post(url).set('Cookie', cookie).send(body);

  it('lists only buyable products and books common package sizes', async () => {
    const added = await post('/api/shopping-list/from-recipe', {
      ingredients: ['500 ml Salzwasser', 'etwas Salz und Pfeffer', '1 Löffel Senf', '25 Gr Butter', '3 Zwiebeln'],
    });
    expect(added.status).toBe(200);
    // Die Beispieleintraege der Fixture bleiben aussen vor
    const list = (added.body.shoppingList as Array<{ id: string; name: string; quantity?: string }>).filter((i) =>
      i.id.startsWith('shop-rec-')
    );
    expect(list.map((i) => [i.name, i.quantity])).toEqual([
      ['Senf', undefined],
      ['Butter', undefined],
      ['Zwiebeln', '3'],
    ]);

    // Nochmal übernehmen (auch in anderer Schreibweise) legt nichts doppelt an
    const again = await post('/api/shopping-list/from-recipe', {
      ingredients: [],
      selectedItems: [{ name: '1 Zwiebel' }, { name: '2 EL Butter' }],
    });
    expect(again.body.addedCount).toBe(0);

    const booked = await post('/api/inventory/book', { items: list });
    expect(booked.status).toBe(200);
    const stock = Object.fromEntries(
      (booked.body.items as Array<{ name: string; quantity: number; unit: string; trackingMode: string }>).map((i) => [
        i.name,
        i.trackingMode === 'staple' ? 'Basis' : `${i.quantity} ${i.unit}`,
      ])
    );
    expect(stock).toEqual({ Senf: 'Basis', Butter: '250 g', Zwiebeln: '3 Stk.' });
  });
});
