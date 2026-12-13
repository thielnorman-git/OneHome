import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Minimal local stand-in for the Bring! REST API (`/rest/v2`) used by isolated tests.
 * Never talks to the real Bring! service. Simulates:
 *  - access tokens that can be revoked (-> HTTP 401),
 *  - single-use refresh tokens that rotate on every refresh (like real OAuth refresh rotation),
 *  - a list endpoint that can be forced to fail (HTTP 500).
 */
export interface MockBringServer {
  /** Base URL to pass as `ONEHOME_BRING_API_BASE`. */
  baseUrl: string;
  state: {
    validAccessTokens: Set<string>;
    validRefreshTokens: Set<string>;
    tokenCounter: number;
    failListFetch: boolean;
    purchase: Array<{ name: string; specification: string }>;
    refreshCalls: number;
  };
  revokeAllAccessTokens: () => void;
  stop: () => Promise<void>;
}

export const MOCK_BRING_USER_UUID = 'mock-user-uuid';
export const MOCK_BRING_LIST_UUID = 'mock-list-uuid';

async function readBody(req: http.IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function startMockBringServer(options: {
  initialRefreshToken: string;
  purchase?: Array<{ name: string; specification: string }>;
}): Promise<MockBringServer> {
  const state: MockBringServer['state'] = {
    validAccessTokens: new Set<string>(),
    validRefreshTokens: new Set<string>([options.initialRefreshToken]),
    tokenCounter: 0,
    failListFetch: false,
    purchase: [...(options.purchase ?? [])],
    refreshCalls: 0,
  };

  const issueTokens = () => {
    state.tokenCounter += 1;
    const access = `mock-access-${state.tokenCounter}`;
    const refresh = `mock-refresh-${state.tokenCounter}`;
    state.validAccessTokens.add(access);
    state.validRefreshTokens.add(refresh);
    return { access, refresh };
  };

  const isAuthorized = (req: http.IncomingMessage) => {
    const header = req.headers.authorization ?? '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    return state.validAccessTokens.has(token);
  };

  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname.replace(/^\/rest\/v2/, '');

    if (req.method === 'POST' && p === '/bringauth/token') {
      state.refreshCalls += 1;
      const body = await readBody(req);
      const presented = body.get('refresh_token') ?? '';
      if (!state.validRefreshTokens.has(presented)) {
        json(res, 401, { error: 'invalid_grant' });
        return;
      }
      // Single-use rotation: the presented refresh token is consumed
      state.validRefreshTokens.delete(presented);
      const { access, refresh } = issueTokens();
      json(res, 200, { uuid: MOCK_BRING_USER_UUID, access_token: access, refresh_token: refresh });
      return;
    }

    if (req.method === 'POST' && p === '/bringauth') {
      json(res, 401, { error: 'password login disabled in mock' });
      return;
    }

    if (!isAuthorized(req)) {
      json(res, 401, { error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET' && p === `/bringusers/${MOCK_BRING_USER_UUID}/lists`) {
      json(res, 200, { lists: [{ listUuid: MOCK_BRING_LIST_UUID, name: 'OneHome' }] });
      return;
    }

    if (p === `/bringlists/${MOCK_BRING_LIST_UUID}`) {
      if (req.method === 'GET') {
        if (state.failListFetch) {
          json(res, 500, { error: 'mock failure' });
          return;
        }
        json(res, 200, { purchase: state.purchase, recently: [] });
        return;
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const add = body.get('purchase');
        const remove = body.get('remove');
        if (add) state.purchase.push({ name: add, specification: body.get('specification') ?? '' });
        if (remove) state.purchase = state.purchase.filter((i) => i.name !== remove);
        res.writeHead(204);
        res.end();
        return;
      }
    }

    json(res, 404, { error: 'not found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/rest/v2`,
    state,
    revokeAllAccessTokens: () => state.validAccessTokens.clear(),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** Bring! settings block pointing at the mock (stale access token, valid single-use refresh token). */
export function createMockBringSettings(initialRefreshToken: string) {
  return {
    enabled: true,
    authProvider: 'token',
    email: 'family@example.test',
    password: '',
    accessToken: 'mock-access-stale',
    refreshToken: initialRefreshToken,
    userUuid: MOCK_BRING_USER_UUID,
    listUuid: MOCK_BRING_LIST_UUID,
    listName: 'OneHome',
  };
}

/** Non-admin profile with shopping edit rights (the kiosk/family case that triggered the P1 bug). */
export function createParentShoppingProfile() {
  return {
    id: 'profile-parent',
    name: 'Paula Eltern',
    role: 'parent',
    color: '#f59e0b',
    initials: 'PE',
    avatarEmoji: '🛒',
    calendarIds: [],
    timetableSourceIds: [],
    todoListIds: [],
    permissions: {
      canAccessAdmin: false,
      canControlSmartHome: false,
      canViewCameras: false,
      canManageAutomations: false,
      canManageSettings: false,
      canManageFamily: false,
      canManageRewards: false,
      canEditCalendars: false,
      canEditTodos: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditInventory: true,
      canExitKiosk: false,
      canChangeOwnPin: false,
    },
    visibleModules: {
      overview: true,
      smarthome: false,
      calendars: true,
      timetables: false,
      transit: false,
      todos: true,
      meals: true,
      shopping: true,
      inventory: true,
      media: false,
      services: false,
      cameras: false,
      admin: false,
    },
  };
}
