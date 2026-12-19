import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * The calendar builds its task entries from `GET /api/hub`. A profile with the task module gets the
 * open task with its plain `YYYY-MM-DD` due date (no time zone shift possible); a profile whose task
 * module is locked gets no list at all.
 */
describe('tasks reach the calendar only for profiles that hold the task module', () => {
  let srv: IsolatedServer;
  const today = new Date().toLocaleDateString('sv-SE');

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const kid = profiles.profiles.find((p) => p.id === 'profile-kid') as Record<string, any>;
    const sibling = {
      ...kid,
      id: 'profile-locked',
      name: 'Ben Gesperrt',
      permissions: { ...kid.permissions, canViewTodos: false },
    };
    profiles.profiles.push(sibling as never);
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'CalTasks!2026' }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('due', [], { dueDate: today, points: 0, requiresApproval: false }),
                feedbackTask('daily', [], { dueDate: today, recurrence: 'daily', points: 0, requiresApproval: false }),
                feedbackTask('paid', [], { dueDate: today, recurrence: 'daily', points: 5, requiresApproval: true }),
              ],
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('delivers the open task with its due date to a profile with the module', async () => {
    const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', cookie);
    expect(hub.status).toBe(200);
    const item = hub.body.todoLists[0].items.find((i: { id: string }) => i.id === 'due');
    expect(item.dueDate).toBe(today);
    expect(item.done).not.toBe(true);
  });

  it('does not leak any task to a profile with a locked task module', async () => {
    const cookie = await loginAsProfile(srv, 'profile-locked', '1234');
    const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', cookie);
    expect(hub.status).toBe(200);
    expect(hub.body.todoLists).toEqual([]);
    expect(JSON.stringify(hub.body)).not.toContain('Aufgabe due');
  });

  describe('repeating tasks are ticked off per day', () => {
    const day = (offset: number) => {
      const d = new Date(`${today}T12:00:00`);
      d.setDate(d.getDate() + offset);
      return d.toLocaleDateString('sv-SE');
    };
    const tick = (cookie: string, itemId: string, date: string, done: boolean) =>
      request(srv.baseUrl).post(`/api/todos/list/items/${itemId}/occurrence`).set('Cookie', cookie).send({ date, done });
    const stored = async (cookie: string) => {
      const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', cookie);
      return hub.body.todoLists[0].items.find((i: { id: string }) => i.id === 'daily');
    };

    it('ticks exactly one day, survives a reload, untick removes it, other days stay untouched', async () => {
      const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
      expect((await tick(cookie, 'daily', day(1), true)).status).toBe(200);
      let item = await stored(cookie);
      expect(Object.keys(item.occurrenceDone)).toEqual([day(1)]);
      // The series and every other day stay as they are
      expect(item.done).not.toBe(true);
      expect(item.dueDate).toBe(today);

      expect((await tick(cookie, 'daily', day(3), true)).status).toBe(200);
      expect(Object.keys((await stored(cookie)).occurrenceDone).sort()).toEqual([day(1), day(3)]);

      expect((await tick(cookie, 'daily', day(1), false)).status).toBe(200);
      item = await stored(cookie);
      expect(Object.keys(item.occurrenceDone)).toEqual([day(3)]);
    });

    it('a whole-list save from an admin keeps the ticks (server-written field)', async () => {
      const { loginAsAdmin } = await import('../helpers/testServer.js');
      const admin = await loginAsAdmin(srv, 'CalTasks!2026');
      const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', admin);
      const lists = hub.body.todoLists.map((l: any) => ({
        ...l,
        items: l.items.map((i: any) => ({ ...i, occurrenceDone: undefined })),
      }));
      const save = await request(srv.baseUrl).put('/api/hub').set('Cookie', admin).send({ todoLists: lists });
      expect(save.status).toBe(200);
      expect(Object.keys((await stored(admin)).occurrenceDone)).toEqual([day(3)]);
    });

    it('refuses tasks with points or approval and one-off tasks', async () => {
      const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
      const paid = await tick(cookie, 'paid', today, true);
      expect(paid.status).toBe(409);
      expect(paid.body.code).toBe('occurrence_not_supported');
      expect((await tick(cookie, 'due', today, true)).status).toBe(409);
      expect((await tick(cookie, 'daily', 'not-a-date', true)).status).toBe(400);
    });

    it('guests cannot tick, a locked task module sees nothing', async () => {
      const guest = await request(srv.baseUrl)
        .post('/api/todos/list/items/daily/occurrence')
        .send({ date: today, done: true });
      expect(guest.status).toBe(403);
      const locked = await loginAsProfile(srv, 'profile-locked', '1234');
      expect((await tick(locked, 'daily', today, true)).status).toBe(404);
    });
  });});
