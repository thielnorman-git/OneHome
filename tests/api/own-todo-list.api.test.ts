import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/** A parent creates a task list of their own and keeps it: saving the own profile must not hit the admin-only check. */
describe('own task list of a parent profile', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: 'OwnList!2026' }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const api = (cookie: string) => ({
    hub: () => request(srv.baseUrl).get('/api/hub').set('Cookie', cookie),
    putLists: (todoLists: unknown[]) => request(srv.baseUrl).put('/api/hub').set('Cookie', cookie).send({ todoLists }),
    personal: (id: string, body: object) =>
      request(srv.baseUrl).patch(`/api/profiles/${id}/personal`).set('Cookie', cookie).send(body),
  });

  it('creates a list, assigns it to the own profile (200) and records the creator', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const a = api(parent);
    const lists = ((await a.hub()).body.hub?.todoLists ?? (await a.hub()).body.todoLists ?? []) as any[];
    const created = await a.putLists([...lists, { id: 'todo-list-own', name: 'Tinis Liste', color: '#06b6d4', items: [] }]);
    expect(created.status).toBe(200);

    const assigned = await a.personal('profile-parent', { assignedTodoListIds: ['todo-list-own'] });
    expect(assigned.status).toBe(200);
    const me = (assigned.body.profiles as any[]).find((p) => p.id === 'profile-parent');
    expect(me.assignedTodoListIds).toContain('todo-list-own');

    // The creator is set by the server
    const after = (await a.hub()).body;
    const own = ((after.hub?.todoLists ?? after.todoLists) as any[]).find((l) => l.id === 'todo-list-own');
    expect(own.createdByProfileId).toBe('profile-parent');

    // ... and can be taken off again
    const removed = await a.personal('profile-parent', { assignedTodoListIds: [] });
    expect(removed.status).toBe(200);
  });

  it('refuses to assign a list somebody else created and a creator set by the client', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const a = api(parent);
    const lists = ((await a.hub()).body.hub?.todoLists ?? (await a.hub()).body.todoLists ?? []) as any[];
    const foreign = lists.find((l) => l.id !== 'todo-list-own');
    expect(foreign, 'fixture has a list created by nobody').toBeTruthy();
    {
      const res = await a.personal('profile-parent', { assignedTodoListIds: [foreign.id] });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/Nur Administratoren/);
    }
    // A payload cannot claim a list: createdByProfileId is never taken from the client
    const forged = await a.putLists(
      lists.map((l) => ({ ...l, createdByProfileId: l.id === 'todo-list-own' ? l.createdByProfileId : 'profile-parent' }))
    );
    expect(forged.status).toBe(200);
    const targetId = lists.find((l) => l.id !== 'todo-list-own')?.id;
    if (targetId) {
      const res = await a.personal('profile-parent', { assignedTodoListIds: [targetId] });
      expect(res.status).toBe(403);
    }
  });

  it('a profile still cannot assign lists to somebody else', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const res = await api(parent).personal('profile-kid', { assignedTodoListIds: ['todo-list-own'] });
    expect(res.status).toBe(403);
  });
});
