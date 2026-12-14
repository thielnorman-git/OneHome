import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'SystemUpdate!2026';
const BUILD_COMMIT = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('System update status and progress', () => {
  let srv: IsolatedServer;
  let github: http.Server;
  let remoteSha = BUILD_COMMIT;
  const githubRequests: string[] = [];

  beforeAll(async () => {
    github = http.createServer((req, res) => {
      githubRequests.push(req.url ?? '');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ sha: remoteSha, commit: { message: 'mock: latest\n\nbody' } }));
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
    srv = await startIsolatedServer({
      env: {
        BUILD_COMMIT,
        ONEHOME_GITHUB_API_BASE: `http://127.0.0.1:${(github.address() as AddressInfo).port}`,
      },
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
    github?.close();
  });

  beforeEach(async () => {
    remoteSha = BUILD_COMMIT;
    for (const name of ['.update-requested', '.update-running', '.update-worker-ready', '.update-last-result.json']) {
      await fs.rm(path.join(srv.dataDir, name), { force: true });
    }
  });

  const writeData = (name: string, content: string) => fs.writeFile(path.join(srv.dataDir, name), content, 'utf8');
  const progress = () => request(srv.baseUrl).get('/api/system/update-progress');

  it('reports the running commit on /api/health', async () => {
    const res = await request(srv.baseUrl).get('/api/health');
    expect(res.body).toMatchObject({ ok: true, commit: '1111111' });
  });

  it('offers an update only when GitHub has another commit', async () => {
    const current = await request(srv.baseUrl).get('/api/system/update-status');
    expect(current.body).toMatchObject({ currentCommit: '1111111', remoteCommit: '1111111', updateAvailable: false });

    remoteSha = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const outdated = await request(srv.baseUrl).get('/api/system/update-status');
    expect(outdated.body).toMatchObject({
      currentCommit: '1111111',
      remoteCommit: '2222222',
      updateAvailable: true,
      latestMessage: 'mock: latest',
    });
    expect(githubRequests).toContain('/repos/thielnorman-git/OneHome/commits/main');
  });

  it('reflects the host watcher files and ignores a stale running marker', async () => {
    expect((await progress()).body).toMatchObject({
      commit: '1111111',
      hostWatcherReady: false,
      updatePending: false,
      updateRunning: false,
    });

    await writeData('.update-worker-ready', 'now');
    await writeData('.update-running', 'now');
    const running = (await progress()).body;
    expect(running).toMatchObject({ hostWatcherReady: true, updateRunning: true });
    expect(Date.parse(running.startedAt)).not.toBeNaN();

    const stale = new Date(Date.now() - 5 * 60_000);
    await fs.utimes(path.join(srv.dataDir, '.update-running'), stale, stale);
    expect((await progress()).body.updateRunning).toBe(false);
  });

  it('hands the log tail of a failed update to admin sessions only', async () => {
    await writeData(
      '.update-last-result.json',
      JSON.stringify({ ok: false, finishedAt: '2026-01-01T10:00:00Z', message: 'failed', logTail: 'npm ERR! boom\n' })
    );
    const admin = await loginAsAdmin(srv, PASSWORD);

    for (const route of ['/api/system/update-progress', '/api/system/update-status']) {
      const guest = await request(srv.baseUrl).get(route);
      expect(guest.body.lastUpdateResult).toMatchObject({ ok: false, message: 'failed' });
      expect(guest.body.lastUpdateResult.logTail).toBeUndefined();

      const unlocked = await request(srv.baseUrl).get(route).set('Cookie', admin);
      expect(unlocked.body.lastUpdateResult.logTail).toBe('npm ERR! boom\n');
    }
  });

  it('queues a trigger file for the host watcher', async () => {
    expect((await request(srv.baseUrl).post('/api/system/update')).status).toBe(403);

    const admin = await loginAsAdmin(srv, PASSWORD);
    const res = await request(srv.baseUrl).post('/api/system/update').set('Cookie', admin).send({});
    expect(res.body).toMatchObject({ ok: true, mode: 'host_trigger', started: false });
    expect((await progress()).body.updatePending).toBe(true);
  });
});
