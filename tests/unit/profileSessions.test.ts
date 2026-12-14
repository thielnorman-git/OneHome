import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProfileSessionStore, PROFILE_SESSION_IDLE_MS } from '../../server/profileSessions.js';
import { createPinGuard, PIN_ATTEMPTS_PER_LOCK } from '../../server/pinGuard.js';

const DAY = 24 * 60 * 60 * 1000;

const tempFile = async () =>
  path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-test-sessions-')), 'profile-sessions.json');

afterEach(() => {
  vi.useRealTimers();
});

describe('profile session store', () => {
  it('keeps sessions across a restart', async () => {
    const file = await tempFile();
    const token = await createProfileSessionStore(file).issue('p1');
    expect(createProfileSessionStore(file).resolve(token)).toBe('p1');
  });

  it('starts empty on an unreadable file instead of failing', async () => {
    const file = await tempFile();
    await fs.writeFile(file, '{ broken', 'utf8');
    expect(createProfileSessionStore(file).resolve('anything')).toBeUndefined();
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
