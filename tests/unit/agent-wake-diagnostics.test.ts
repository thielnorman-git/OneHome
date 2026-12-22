import { describe, expect, it } from 'vitest';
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
