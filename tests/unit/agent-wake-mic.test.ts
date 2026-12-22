import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWakeMicOverrides } from '../../src/agent/wakeWordDiagnostics';
import { createWakeWordMeter } from '../../src/agent/wakeWordMeter';

afterEach(() => vi.unstubAllGlobals());

function browser(search: string, store = new Map<string, string>()) {
  vi.stubGlobal('window', { location: { search } });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  return store;
}

describe('wake word microphone', () => {
  it('counts clipped samples per interval', () => {
    const meter = createWakeWordMeter();
    meter.received(Float32Array.from([0.5, 0.99, -1.02, 0.98]));
    expect(meter.flush()).toContain('clipped=2 ');
    expect(meter.flush()).toContain('clipped=0 ');
  });

  it('takes overrides only with wakeDebug, keeps them for the session and resets them with a plain debug URL', () => {
    browser('?wakeAgc=0');
    expect(readWakeMicOverrides()).toEqual({});
    const store = browser('?wakeDebug=1&wakeAgc=0&wakeEcho=0');
    expect(readWakeMicOverrides()).toEqual({ autoGainControl: false, echoCancellation: false });
    browser('', store);
    expect(readWakeMicOverrides()).toEqual({ autoGainControl: false, echoCancellation: false });
    browser('?wakeDebug=1', store);
    expect(readWakeMicOverrides()).toEqual({});
  });
});
