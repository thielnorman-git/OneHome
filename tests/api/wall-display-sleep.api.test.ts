import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockFullyKiosk, type MockFullyKiosk } from '../helpers/mockFullyKiosk.js';

const PASSWORD = 'StrongPassword!2026';
const FULLY_PASSWORD = 'fully-sleep-pw';

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** A sleep window that contains "now" in the server's local time (overnight windows are fine). */
function windowAroundNow() {
  const now = Date.now();
  return { startTime: hhmm(new Date(now - 60 * 60_000)), endTime: hhmm(new Date(now + 2 * 60 * 60_000)) };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Polls until the condition holds (instead of guessing how long a tick takes); gives up after `timeoutMs`. */
async function waitFor(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!condition() && Date.now() < until) await sleep(50);
}

describe('Wall display sleep mode: schedule and button share one mechanism', () => {
  let srv: IsolatedServer;
  let mock: MockFullyKiosk;
  let admin: string;

  const api = (method: 'get' | 'post' | 'put', path: string, cookie?: string) => {
    const r = request(srv.baseUrl)[method](path);
    return cookie ? r.set('Cookie', cookie) : r;
  };
  const count = (cmd: string) => mock.calls.filter((c) => c.cmd === cmd).length;
  const setSchedule = async (patch: object) => {
    const current = (await api('get', '/api/settings', admin)).body;
    const res = await api('put', '/api/settings', admin).send({
      ...current,
      dashboardPrefs: { ...current.dashboardPrefs, kioskSleepSchedule: { ...current.dashboardPrefs.kioskSleepSchedule, ...patch } },
    });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    mock = await startMockFullyKiosk(FULLY_PASSWORD);
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as never);
    srv = await startIsolatedServer({
      env: { ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK: '1', ONEHOME_WALL_SLEEP_TICK_MS: '150' },
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
    await mock?.stop();
  });

  it('without Fully Kiosk the schedule runs through untouched: nothing reaches a display, the sleep call says 409', async () => {
    await setSchedule({ enabled: true, ...windowAroundNow(), weekendSeparate: false, wakeGraceMinutes: 5 });
    await sleep(700);
    expect(mock.calls).toHaveLength(0);
    const res = await api('post', '/api/display/sleep', admin).send({ active: true });
    expect(res.status).toBe(409);
    expect((await api('get', '/api/health')).status).toBe(200);
    expect(mock.calls).toHaveLength(0);
  });

  it('enabling Fully Kiosk inside the window: screenOff exactly once, no repeat on later ticks', async () => {
    const cfg = await api('put', '/api/display/config', admin).send({ enabled: true, host: '127.0.0.1', port: mock.port, password: FULLY_PASSWORD });
    expect(cfg.status).toBe(200);
    await waitFor(() => count('screenOff') >= 1);
    expect(count('screenOff')).toBe(1);
    expect(count('screenOn')).toBe(0);
    await sleep(700); // several more ticks: it must not be sent again
    expect(count('screenOff')).toBe(1);
  });

  it('waking on the wall display sends screenOn once and the next ticks do not switch it off again', async () => {
    const res = await api('post', '/api/display/sleep', admin).send({ active: false });
    expect(res.status).toBe(200);
    expect(count('screenOn')).toBe(1);
    await sleep(900);
    expect(count('screenOn')).toBe(1);
    expect(count('screenOff')).toBe(1);
  });

  it('the button sends screenOff once, even when pressed twice', async () => {
    expect((await api('post', '/api/display/sleep', admin).send({ active: true })).body).toMatchObject({ ok: true, sleeping: true, sent: true });
    expect((await api('post', '/api/display/sleep', admin).send({ active: true })).body).toMatchObject({ ok: true, sent: false });
    expect(count('screenOff')).toBe(2);
    await sleep(500);
    expect(count('screenOff')).toBe(2);
  });

  it('a manual sleep survives switching the schedule off and ends only with a wake', async () => {
    await api('post', '/api/display/sleep', admin).send({ active: false });
    await api('post', '/api/display/sleep', admin).send({ active: true });
    const offBefore = count('screenOff');
    await setSchedule({ enabled: false });
    await sleep(600);
    expect(count('screenOff')).toBe(offBefore); // manual sleep keeps it asleep
    await api('post', '/api/display/sleep', admin).send({ active: false });
    expect(count('screenOn')).toBeGreaterThanOrEqual(3);
  });

  it('validates the body and keeps guests, children and PIN-less profiles out', async () => {
    expect((await api('post', '/api/display/sleep', admin).send({ active: 'yes' })).status).toBe(400);
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await api('post', '/api/display/sleep', parent).send({ active: false })).status).toBe(200);
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const pinless = await loginAsProfile(srv, 'profile-admin');
    const before = mock.calls.length;
    for (const cookie of [undefined, kid, pinless]) {
      expect((await api('post', '/api/display/sleep', cookie).send({ active: true })).status).toBe(403);
    }
    expect(mock.calls.length).toBe(before);
  });

  it('an unreachable display: the call reports it, the server stays healthy and the display is commanded after it is back', async () => {
    await api('put', '/api/display/config', admin).send({ port: 1 });
    const res = await api('post', '/api/display/sleep', admin).send({ active: true });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('unreachable');
    expect(JSON.stringify(res.body)).not.toContain(FULLY_PASSWORD);
    expect((await api('get', '/api/health')).status).toBe(200);
    const offBefore = count('screenOff');
    await api('put', '/api/display/config', admin).send({ port: mock.port });
    await waitFor(() => count('screenOff') >= offBefore + 1); // a tick retries the pending screenOff
    await sleep(500); // and then it is not repeated
    expect(count('screenOff')).toBe(offBefore + 1);
    expect(srv.getLogs()).not.toContain(FULLY_PASSWORD);
  }, 20_000);
});
