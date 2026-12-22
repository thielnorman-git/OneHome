import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWakeWordDevice } from '../../src/agent/wakeWordEngine';
import { createWakeWordMeter } from '../../src/agent/wakeWordMeter';
import { createWakeWordController, WakeWordError } from '../../src/agent/wakeWord';
import { diagnoseWakeWord, type WakeWordDiagnosisInput } from '../../src/agent/wakeWordDiagnostics';

const base: WakeWordDiagnosisInput = {
  available: true,
  screenDark: false,
  settingOn: true,
  voice: 'idle',
  wallDevice: true,
  tabVisible: true,
  state: 'listening',
  step: null,
  error: null,
  kiosk: false,
  fullyApi: false,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; wv)',
};
const code = (patch: Partial<WakeWordDiagnosisInput>) => diagnoseWakeWord({ ...base, ...patch }).code;

describe('wake word device and meter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes Fully by its JavaScript interface as well as by the user agent', () => {
    const input = { kiosk: false, userAgent: base.userAgent };
    vi.stubGlobal('window', {});
    expect(isWakeWordDevice(input)).toBe(false);
    vi.stubGlobal('window', { fully: null });
    expect(isWakeWordDevice(input)).toBe(false);
    vi.stubGlobal('window', { fully: {} });
    expect(isWakeWordDevice(input)).toBe(true);
  });

  it('reports level, best score, timing and lost chunks, then starts a new interval', () => {
    const meter = createWakeWordMeter();
    meter.received(new Float32Array([0.5, -0.5]));
    meter.received(new Float32Array([0.5, -0.5]));
    meter.dropped();
    meter.scored(0.3, 10, true);
    meter.scored(0.1, 30, false);
    expect(meter.flush()).toBe(
      'rms=0.5000 peak=0.5000 clipped=0 score=0.1000 scoreMax=0.3000 chunks=2 processed=2 warmup=1 dropped=1 pushMs=20/30'
    );
    expect(meter.flush()).toContain('rms=0.0000 peak=0.0000 clipped=0 score=0.0000 scoreMax=0.0000 chunks=0');
  });
});

describe('wake word diagnosis', () => {
  it('names the closed gate', () => {
    expect(code({ available: false })).toBe('agent_unavailable');
    expect(code({ settingOn: false })).toBe('disabled');
    expect(code({ voice: 'unavailable' })).toBe('voice_unavailable');
    expect(code({ wallDevice: false, state: 'off' })).toBe('not_kiosk');
    expect(diagnoseWakeWord({ ...base, wallDevice: false }).text).toContain(base.userAgent);
  });

  it('names the step of a start and the kind of failure', () => {
    expect(code({ state: 'starting', step: 'waiting_for_touch' })).toBe('starting:waiting_for_touch');
    expect(code({ state: 'no_model' })).toBe('no_model');
    expect(code({ state: 'error', error: new WakeWordError('wasm_error', new Error('boom')) })).toBe('wasm_error');
    expect(code({ state: 'error', error: new Error('x') })).toBe('engine_error');
    expect(code({ state: 'error', step: 'models', error: new TypeError('offline') })).toBe('load_error');
    expect(diagnoseWakeWord(base).normal).toBe(true);
  });

  it('the controller hands out every failure and the steps of the running start only', async () => {
    const errors: unknown[] = [];
    const steps: string[] = [];
    let stale: (() => void) | undefined;
    const controller = createWakeWordController({
      factory: (cb) => ({
        start: async () => {
          cb.onStep?.('mic');
          stale = () => cb.onStep?.('worklet');
          throw new WakeWordError('mic_error', 'busy');
        },
        stop: () => {},
      }),
      onWake: () => {},
      onStep: (s) => steps.push(s),
      onError: (e) => errors.push(e),
      setTimer: () => 0,
      clearTimer: () => {},
    });
    controller.update({ enabled: true, phase: 'idle' });
    await Promise.resolve();
    await Promise.resolve();
    stale?.();
    expect(steps).toEqual(['mic']);
    expect(errors).toHaveLength(1);
    controller.dispose();
  });
});
