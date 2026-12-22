import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWeatherForecast, searchWeatherLocations } from '../../server/weather.js';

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

describe('weather requests with a stalled response body', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(stalledBody));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('forecast gives up after the timeout', async () => {
    const result = fetchWeatherForecast(
      { enabled: true, latitude: 52.5, longitude: 13.4, units: 'C', locationName: 'Berlin' },
      true
    );
    await vi.advanceTimersByTimeAsync(7000);
    await expect(result).resolves.toBeNull();
  });

  it('location search gives up after the timeout', async () => {
    const result = searchWeatherLocations('Berlin');
    await vi.advanceTimersByTimeAsync(6000);
    await expect(result).resolves.toEqual([]);
  });
});
