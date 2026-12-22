import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchStopDepartures } from '../../server/transitSocial.js';

/** Headers arrive at once, the body never does: only an abort ends it. */
function stalledBody(_url: unknown, init?: { signal?: AbortSignal }) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  } as unknown as Response);
}

describe('departures with a stalled response body', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // The native timeout signal ignores fake timers
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    vi.stubGlobal('fetch', vi.fn(stalledBody));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives up on every endpoint after its timeout', async () => {
    const result = fetchStopDepartures({ id: '900100003', name: 'Alexanderplatz' });
    await vi.advanceTimersByTimeAsync(2 * 9000);
    await expect(result).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
