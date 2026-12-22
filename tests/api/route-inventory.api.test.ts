import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';

/**
 * Characterization test for the split of `server/index.ts`: every route registered there is called
 * without any session and pins its current status code and error text. A route that gets lost,
 * reordered or loses a guard while being moved shows up here.
 */

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Row = [method: Method, url: string, status: number, body?: object];

const KID = 'profile-kid';

/** One row per route of `server/index.ts`, in the order of registration. */
const ROUTES: Row[] = [
  ['GET', '/api/health', 200],
  ['POST', '/api/system/restart', 403, {}],
  ['GET', '/api/system/update-progress', 200],
  ['GET', '/api/system/update-status', 200],
  ['POST', '/api/system/update', 403, {}],
  ['GET', '/api/events', 200],
  ['GET', '/api/snapshot', 200],
  ['POST', '/api/scan', 403, {}],
  ['GET', '/api/kiosk/media', 200],
  ['GET', '/api/kiosk/media/files/kiosk-nope.jpg', 404],
  ['POST', '/api/kiosk/media', 403, {}],
  ['PUT', '/api/kiosk/media/reorder', 403, { orderedIds: [] }],
  ['PATCH', '/api/kiosk/media/nope', 403, {}],
  ['DELETE', '/api/kiosk/media/nope', 403],
  ['POST', '/api/calendars/events', 403, {}],
  ['DELETE', '/api/calendars/events/cal-x/cal-x-evt', 403],
  ['POST', '/api/calendars/sources', 403, {}],
  ['DELETE', '/api/calendars/sources/nope', 403],
  ['POST', '/api/calendars/sync', 200, {}],
  ['GET', '/api/webuntis/nope/export.ics', 404],
  ['POST', '/api/devices/nope/wol', 403, {}],
  ['POST', '/api/devices/nope/trust', 403, {}],
  ['PATCH', '/api/devices/nope', 403, {}],
  ['POST', '/api/google/auth-url', 400, {}],
  ['GET', '/api/google/oauth/callback', 200],
  ['POST', '/api/google/calendars/list', 200, {}],
  ['GET', '/api/hub', 200],
  ['PUT', '/api/hub', 403, {}],
  ['GET', '/api/rewards', 403],
  ['PUT', '/api/rewards/config', 403, {}],
  ['DELETE', '/api/rewards/items/nope', 403],
  ['POST', '/api/rewards/points/adjust', 403, {}],
  ['POST', '/api/rewards/streak/adjust', 403, {}],
  ['POST', '/api/rewards/chests/open', 403, {}],
  ['POST', '/api/rewards/direct/redeem', 403, {}],
  ['POST', '/api/rewards/vouchers/nope/fulfill', 403, {}],
  ['POST', '/api/todos/nope/items/nope/complete', 403, {}],
  ['POST', '/api/todos/nope/items/nope/approve', 403, {}],
  ['POST', '/api/todos/nope/items/nope/reject', 403, {}],
  ['POST', '/api/todos/nope/items/nope/reopen', 403, {}],
  ['DELETE', '/api/todos/nope/items/nope', 403, {}],
  ['GET', '/api/admin/todo-lists', 403],
  ['POST', '/api/todos/seed-defaults', 403, {}],
  ['GET', '/api/profiles', 200],
  ['POST', '/api/profiles', 403, { name: 'Rogue' }],
  ['PUT', '/api/profiles/reorder', 403, { orderedIds: [KID] }],
  ['PUT', '/api/profiles/nope', 404, {}],
  ['PATCH', '/api/profiles/nope/personal', 403, {}],
  ['DELETE', '/api/profiles/nope', 403],
  ['GET', '/api/profile-backgrounds/bg-nope.png', 404],
  ['POST', '/api/profiles/nope/background', 404, {}],
  ['DELETE', '/api/profiles/nope/background', 404],
  ['GET', '/api/profile-avatars/avatar-nope.png', 404],
  ['POST', '/api/profiles/nope/avatar', 404, {}],
  ['DELETE', '/api/profiles/nope/avatar', 404],
  ['POST', '/api/profiles/nope/verify-pin', 404, {}],
  ['GET', '/api/recipes/chefkoch/search', 200],
  ['GET', '/api/recipes/chefkoch/preview', 200],
  ['POST', '/api/recipes/chefkoch/import', 403, {}],
  ['POST', '/api/bring/lists', 403, {}],
  ['POST', '/api/bring/connect', 403, {}],
  ['POST', '/api/bring/disconnect', 403, {}],
  ['POST', '/api/bring/reconcile', 403, {}],
  ['GET', '/api/bring/lists', 403],
  ['GET', '/api/bring/lists/nope/items', 403],
  ['POST', '/api/bring/lists/nope/items', 403, {}],
  ['POST', '/api/bring/lists/nope/check', 403, {}],
  ['DELETE', '/api/bring/lists/nope/items', 403, {}],
  ['GET', '/api/inventory', 403],
  ['POST', '/api/inventory', 403, {}],
  ['PUT', '/api/inventory/nope', 403, {}],
  ['DELETE', '/api/inventory/nope', 403],
  ['POST', '/api/inventory/import-basics', 403, {}],
  ['POST', '/api/inventory/book', 403, {}],
  ['GET', '/api/catalog', 403],
  ['POST', '/api/catalog', 403, {}],
  ['PUT', '/api/catalog/nope', 403, {}],
  ['DELETE', '/api/catalog/nope', 403],
  ['POST', '/api/inventory/consume-recipe', 403, {}],
  ['GET', '/api/recipes', 403],
  ['PUT', '/api/recipes/nope', 403, {}],
  ['DELETE', '/api/recipes/nope', 403],
  ['POST', '/api/shopping-list/from-recipe', 403, {}],
  ['POST', '/api/bring/sync', 403, {}],
  ['POST', '/api/spotify/auth-url', 400, {}],
  ['GET', '/api/spotify/callback', 200],
  ['GET', '/api/spotify/library', 200],
  ['GET', '/api/spotify/token', 200],
  ['GET', '/api/spotify/context', 400],
  ['POST', '/api/spotify/disconnect', 200, {}],
  ['POST', '/api/youtube/disconnect', 403, {}],
  ['GET', '/api/youtube/library', 200],
  ['GET', '/api/media/search', 200],
  ['POST', '/api/media/resolve', 200, {}],
  ['PUT', '/api/settings', 403, {}],
  ['GET', '/api/agent/status', 403],
  ['POST', '/api/agent/toggle', 403, {}],
  ['POST', '/api/agent/chat', 403, {}],
  ['POST', '/api/agent/confirm', 403, {}],
  ['POST', '/api/agent/test', 403, {}],
  ['GET', '/api/agent/pending/nope', 403],
  ['GET', '/api/cameras', 403],
  ['GET', '/api/cameras/nope/live.mp4', 403],
  ['GET', '/api/cameras/nope/stream', 403],
  ['GET', '/api/cameras/nope/snapshot', 403],
  ['POST', '/api/cameras/nope/recording/start', 403, {}],
  ['POST', '/api/cameras/nope/recording/stop', 403, {}],
  ['GET', '/api/cameras/nope/recordings', 403],
  ['GET', '/api/cameras/nope/recordings/a.mp4', 403],
  ['DELETE', '/api/cameras/nope/recordings/a.mp4', 403],
  ['POST', '/api/cameras/nope/motion/toggle', 403, {}],
  ['GET', '/api/cameras/nope/motion/snapshots', 403],
  ['GET', '/api/cameras/nope/motion/snapshots/a.jpg', 403],
  ['DELETE', '/api/cameras/nope/motion/snapshots/a.jpg', 403],
  ['DELETE', '/api/cameras/nope/motion/snapshots', 403],
  ['POST', '/api/cameras/test', 403, {}],
  ['POST', '/api/devices/manual', 403, {}],
  ['DELETE', '/api/devices/nope', 403],
  ['GET', '/api/devices/ignored', 200],
  ['POST', '/api/devices/nope/ignore', 403, {}],
  ['POST', '/api/devices/unignore', 403, {}],
  ['POST', '/api/devices/cleanup', 403, {}],
  ['GET', '/api/cleanup/audit', 403],
  ['POST', '/api/cleanup/purge', 403, {}],
];

/**
 * Extra rows: routes that look the profile up before checking rights (404 before 403), and the
 * LAN proxy, which is mounted with `app.use`.
 */
const EXTRA: Row[] = [
  ['PUT', `/api/profiles/${KID}`, 403, {}],
  ['PATCH', `/api/profiles/${KID}/personal`, 403, {}],
  ['DELETE', `/api/profiles/${KID}`, 403],
  ['POST', `/api/profiles/${KID}/background`, 403, {}],
  ['DELETE', `/api/profiles/${KID}/background`, 403],
  ['POST', `/api/profiles/${KID}/avatar`, 403, {}],
  ['DELETE', `/api/profiles/${KID}/avatar`, 403],
  ['POST', `/api/profiles/${KID}/verify-pin`, 401, { pin: '0000' }],
  ['GET', '/api/lan-proxy/http%3A%2F%2F192.168.1.1/', 403],
];

/** A guest is a client without a session; claiming a profile by header must not change anything. */
const GUESTS: Array<[string, Record<string, string>]> = [
  ['without any session', {}],
  ['claiming the admin profile by header', { 'X-Active-Profile-Id': 'profile-admin' }],
];

describe('Route inventory of server/index.ts for guests', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      // No calendars and a dead GitHub API: no unguarded route may reach the internet from a test
      env: { ONEHOME_GITHUB_API_BASE: 'http://127.0.0.1:9' },
      fixtures: {
        settings: { ...createTestSettingsFixture({ adminPassword: 'Inventory!2026' }), calendars: [] },
        profiles,
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  async function call([method, url, , body]: Row, headers: Record<string, string>) {
    const abort = new AbortController();
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: abort.signal,
    });
    const type = (res.headers.get('content-type') ?? '').split(';')[0];
    let detail = type;
    // The SSE stream never ends; its headers are enough
    if (type !== 'text/event-stream') {
      const text = await res.text();
      if (type === 'application/json') {
        const json = JSON.parse(text) as { error?: string; code?: string };
        detail = [json.code, json.error].filter(Boolean).join(' | ') || 'json';
      } else if (/Cannot (GET|POST|PUT|PATCH|DELETE) /.test(text)) {
        detail = 'ROUTE MISSING';
      }
    }
    abort.abort();
    return { status: res.status, detail };
  }

  it('covers all 124 routes of server/index.ts', () => {
    expect(ROUTES).toHaveLength(124);
  });

  describe.each(GUESTS)('%s', (_label, headers) => {
    it('answers every route with its pinned status and error', async () => {
      const statuses: string[] = [];
      const expected: string[] = [];
      const details: Record<string, string> = {};
      for (const row of [...ROUTES, ...EXTRA]) {
        const [method, url, status] = row;
        const res = await call(row, headers);
        statuses.push(`${method} ${url} -> ${res.status}`);
        expected.push(`${method} ${url} -> ${status}`);
        details[`${method} ${url}`] = res.detail;
      }
      expect(statuses).toEqual(expected);
      expect(Object.values(details)).not.toContain('ROUTE MISSING');
      expect(details).toMatchSnapshot('details');
    });
  });
});
