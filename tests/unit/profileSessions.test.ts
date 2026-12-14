import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProfileSessionStore, PROFILE_SESSION_IDLE_MS } from '../../server/profileSessions.js';
import { createPinGuard, PIN_ATTEMPTS_PER_LOCK } from '../../server/pinGuard.js';
import { closeDatabases, openDatabase } from '../../server/db/connection.js';
import { writeProfiles } from '../../server/db/repo.js';

const DAY = 24 * 60 * 60 * 1000;

/** Sessions belong to profiles (foreign key), so every temp data dir gets two of them. */
const PROFILES = [
  { id: 'p1', name: 'Eins', role: 'member' },
  { id: 'p2', name: 'Zwei', role: 'member' },
] as any[];

const tempFile = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-test-sessions-'));
  writeProfiles(openDatabase(dir), PROFILES);
  return path.join(dir, 'profile-sessions.json');
};

afterEach(() => {
  vi.useRealTimers();
  closeDatabases();
});

describe('profile session store', () => {
  it('keeps sessions across a restart', async () => {
    const file = await tempFile();
    const token = await createProfileSessionStore(file).issue('p1');
    expect(createProfileSessionStore(file).resolve(token)).toBe('p1');
  });

  it('ends the sessions of a deleted profile', async () => {
    const file = await tempFile();
    const store = createProfileSessionStore(file);
    const gone = await store.issue('p1');
    const stays = await store.issue('p2');

    writeProfiles(openDatabase(path.dirname(file)), [PROFILES[1]]);

    expect(store.resolve(gone)).toBeUndefined();
    expect(store.resolve(stays)).toBe('p2');
  });

  it('ends an unused session after the idle time and extends a used one', async () => {
    const file = await tempFile();
    vi.useFakeTimers({ toFake: ['Date'] });
    const store = createProfileSessionStore(file);
    const used = await store.issue('p1');
    const unused = await store.issue('p2');

    expect(store.renew(used)).toBe(false); // written back at most once a day
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(store.renew(used)).toBe(true);

    vi.setSystemTime(Date.now() + PROFILE_SESSION_IDLE_MS - DAY);
    expect(store.resolve(used)).toBe('p1');
    expect(store.resolve(unused)).toBeUndefined();
    await store.revoke(used); // waits for the pending writes
  });

  it('revokes all sessions of a profile except the one to keep', async () => {
    const store = createProfileSessionStore(await tempFile());
    const keep = await store.issue('p1');
    const other = await store.issue('p1');
    const bystander = await store.issue('p2');
    await store.revokeProfile('p1', keep);
    expect(store.resolve(keep)).toBe('p1');
    expect(store.resolve(other)).toBeUndefined();
    expect(store.resolve(bystander)).toBe('p2');
  });
});

describe('PIN guard', () => {
  it('locks longer with every further series of wrong PINs', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const guard = createPinGuard();
    const failSeries = () => {
      for (let i = 0; i < PIN_ATTEMPTS_PER_LOCK; i++) guard.recordFailure('p1');
    };

    failSeries();
    expect(guard.retryAfterSeconds('p1')).toBe(5 * 60);
    expect(guard.retryAfterSeconds('p2')).toBe(0);

    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(guard.retryAfterSeconds('p1')).toBe(0);
    failSeries();
    expect(guard.retryAfterSeconds('p1')).toBe(15 * 60);

    guard.reset('p1');
    expect(guard.retryAfterSeconds('p1')).toBe(0);
  });
});
