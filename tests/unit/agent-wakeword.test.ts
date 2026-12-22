import { describe, expect, it } from 'vitest';
import {
  createWakeWordController,
  WAKE_WORD_HOLD_OFF_MS,
  WAKE_WORD_MAX_FAILURES,
  WAKE_WORD_RELEASE_REARM_MS,
  WAKE_WORD_RESTART_DELAY_MS,
  WAKE_WORD_RETRY_BASE_MS,
  type WakeWordCallbacks,
  type WakeWordDetector,
  type WakeWordDetectorFactory,
  type WakeWordPhase,
  type WakeWordState,
} from '../../src/agent/wakeWord';
import { isWakeWordDevice, resolveWakeWordFactory } from '../../src/agent/wakeWordEngine';

/** A manual clock and timer queue, so nothing waits in real time. */
function clock() {
  let t = 1_000;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      id += 1;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    pending: () => timers.size,
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        t = Math.max(t, next[1].at);
        next[1].fn();
      }
      t = end;
    },
  };
}

interface FakeDetector extends WakeWordDetector {
  started: number;
  stopped: number;
  callbacks: WakeWordCallbacks;
  running: boolean;
}

function setup(opts: { startFails?: () => boolean; noModel?: boolean } = {}) {
  const c = clock();
  const detectors: FakeDetector[] = [];
  const states: WakeWordState[] = [];
  const wakes: string[] = [];
  // Order of events as seen by the outside: was the microphone already free when the hit callback ran?
  const runningAtWake: boolean[] = [];
  const factory: WakeWordDetectorFactory = (callbacks) => {
    if (opts.noModel) return null;
    const d: FakeDetector = {
      started: 0,
      stopped: 0,
      callbacks,
      running: false,
      async start() {
        d.started += 1;
        if (opts.startFails?.()) throw new Error('microphone busy');
        d.running = true;
      },
      stop() {
        d.stopped += 1;
        d.running = false;
      },
    };
    detectors.push(d);
    return d;
  };
  const ctl = createWakeWordController({
    factory,
    onWake: () => {
      wakes.push('hit');
      runningAtWake.push(detectors.some((d) => d.running));
    },
    onState: (s) => states.push(s),
    now: c.now,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
  const flush = () => Promise.resolve().then(() => Promise.resolve());
  const set = async (enabled: boolean, phase: WakeWordPhase) => {
    ctl.update({ enabled, phase });
    await flush();
  };
  const live = () => detectors.filter((d) => d.running);
  return { c, ctl, detectors, states, wakes, runningAtWake, set, flush, live };
}

describe('wake word controller', () => {
  it('stays silent while it is not allowed', async () => {
    const s = setup();
    await s.set(false, 'idle');
    expect(s.ctl.state()).toBe('off');
    expect(s.detectors).toHaveLength(0);
  });

  it('listens when allowed and idle, and the notice state is `listening`', async () => {
    const s = setup();
    await s.set(true, 'idle');
    expect(s.detectors).toHaveLength(1);
    expect(s.ctl.state()).toBe('listening');
  });

  it('a hit releases the microphone BEFORE the callback (the recognizer needs it) and reports the hit', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.detectors[0].callbacks.onWake();
    expect(s.wakes).toEqual(['hit']);
    expect(s.runningAtWake).toEqual([false]);
    expect(s.detectors[0].stopped).toBe(1);
    expect(s.ctl.state()).toBe('suspended');
  });

  it('the microphone is closed while the answer is spoken', async () => {
    const s = setup();
    await s.set(true, 'idle');
    await s.set(true, 'speaking');
    s.c.advance(10_000);
    await s.flush();
    expect(s.live()).toHaveLength(0);
    expect(s.ctl.state()).toBe('suspended');
  });

  it('release() frees the microphone at once; without a turn the detector comes back', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.ctl.release();
    expect(s.live()).toHaveLength(0);
    expect(s.detectors[0].stopped).toBe(1);
    s.c.advance(WAKE_WORD_RELEASE_REARM_MS);
    await s.flush();
    expect(s.live()).toHaveLength(1);
  });

  it('release() cancels a start that is still running, and a turn that follows keeps it closed', async () => {
    const s = setup();
    s.ctl.update({ enabled: true, phase: 'idle' });
    s.ctl.release();
    await s.flush();
    expect(s.ctl.state()).toBe('suspended');
    await s.set(true, 'listening');
    s.c.advance(10_000);
    await s.flush();
    expect(s.detectors).toHaveLength(1);
  });

  it('does not run during listening and thinking, and comes back after the pause when idle again', async () => {
    const s = setup();
    await s.set(true, 'idle');
    await s.set(true, 'listening');
    expect(s.live()).toHaveLength(0);
    expect(s.ctl.state()).toBe('suspended');
    await s.set(true, 'thinking');
    expect(s.live()).toHaveLength(0);
    await s.set(true, 'speaking');
    expect(s.live()).toHaveLength(0);
    await s.set(true, 'idle');
    // Not at once: the voice / recognizer lets go of the audio device first
    expect(s.live()).toHaveLength(0);
    s.c.advance(WAKE_WORD_RESTART_DELAY_MS);
    await s.flush();
    expect(s.live()).toHaveLength(1);
    expect(s.ctl.state()).toBe('listening');
  });

  it('one word never fires twice: hold-off after a hit, then it listens again if nothing else happened', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.detectors[0].callbacks.onWake();
    // A late event of the stopped detector is ignored
    s.detectors[0].callbacks.onWake();
    expect(s.wakes).toHaveLength(1);
    s.c.advance(WAKE_WORD_HOLD_OFF_MS - 1);
    expect(s.detectors).toHaveLength(1);
    s.c.advance(WAKE_WORD_RESTART_DELAY_MS + 1);
    await s.flush();
    expect(s.detectors).toHaveLength(2);
    expect(s.ctl.state()).toBe('listening');
  });

  it('after a hit the phase changes to listening: it stays quiet until the turn is over', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.detectors[0].callbacks.onWake();
    await s.set(true, 'listening');
    s.c.advance(10_000);
    await s.flush();
    expect(s.live()).toHaveLength(0);
    await s.set(true, 'idle');
    s.c.advance(WAKE_WORD_RESTART_DELAY_MS);
    await s.flush();
    expect(s.live()).toHaveLength(1);
  });

  it('turning it off (setting, sleep mode, hidden tab) stops the microphone at once and cancels pending starts', async () => {
    const s = setup();
    await s.set(true, 'idle');
    await s.set(false, 'idle');
    expect(s.live()).toHaveLength(0);
    expect(s.ctl.state()).toBe('off');
    // A hit pending in the old detector no longer does anything
    s.detectors[0].callbacks.onWake();
    expect(s.wakes).toHaveLength(0);
    expect(s.c.pending()).toBe(0);
  });

  it('a microphone that cannot be opened is retried with growing pauses, then it gives up', async () => {
    const s = setup({ startFails: () => true });
    await s.set(true, 'idle');
    for (let i = 1; i < WAKE_WORD_MAX_FAILURES; i++) {
      expect(s.ctl.state()).toBe('starting');
      s.c.advance(WAKE_WORD_RETRY_BASE_MS * i);
      await s.flush();
    }
    expect(s.ctl.state()).toBe('error');
    const attempts = s.detectors.length;
    expect(attempts).toBe(WAKE_WORD_MAX_FAILURES);
    // No endless loop: nothing is scheduled any more
    s.c.advance(600_000);
    await s.flush();
    expect(s.detectors).toHaveLength(attempts);
  });

  it('error ends with a fresh start (setting toggled) or retry()', async () => {
    let broken = true;
    const s = setup({ startFails: () => broken });
    await s.set(true, 'idle');
    for (let i = 1; i < WAKE_WORD_MAX_FAILURES; i++) {
      s.c.advance(WAKE_WORD_RETRY_BASE_MS * i);
      await s.flush();
    }
    expect(s.ctl.state()).toBe('error');
    broken = false;
    s.ctl.retry();
    await s.flush();
    expect(s.ctl.state()).toBe('listening');

    broken = true;
    await s.set(false, 'idle');
    await s.set(true, 'idle');
    expect(['starting', 'error']).toContain(s.ctl.state());
  });

  it('a failure after a successful start (track ended) restarts it the same way', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.detectors[0].callbacks.onFailure(new Error('track ended'));
    expect(s.live()).toHaveLength(0);
    expect(s.ctl.state()).toBe('starting');
    s.c.advance(WAKE_WORD_RETRY_BASE_MS);
    await s.flush();
    expect(s.ctl.state()).toBe('listening');
  });

  it('no engine / model: it says so and never retries', async () => {
    const s = setup({ noModel: true });
    await s.set(true, 'idle');
    expect(s.ctl.state()).toBe('no_model');
    s.c.advance(600_000);
    await s.set(true, 'speaking');
    expect(s.ctl.state()).toBe('no_model');
    expect(s.c.pending()).toBe(0);
  });

  it('a start that finishes after it was switched off does not open the microphone state again', async () => {
    const s = setup();
    s.ctl.update({ enabled: true, phase: 'idle' });
    s.ctl.update({ enabled: false, phase: 'idle' });
    await s.flush();
    expect(s.ctl.state()).toBe('off');
  });

  it('dispose stops everything', async () => {
    const s = setup();
    await s.set(true, 'idle');
    s.ctl.dispose();
    expect(s.live()).toHaveLength(0);
    expect(s.c.pending()).toBe(0);
  });
});

describe('wake word device and engine seam', () => {
  it('only the wall display (kiosk mode or the Fully user agent) listens', () => {
    expect(isWakeWordDevice({ kiosk: true, userAgent: 'Mozilla/5.0 (iPad)' })).toBe(true);
    expect(isWakeWordDevice({ kiosk: false, userAgent: 'Mozilla/5.0 (Linux; Android 13) FullyKioskBrowser/1.57' })).toBe(true);
    expect(isWakeWordDevice({ kiosk: false, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari' })).toBe(false);
    expect(isWakeWordDevice({ kiosk: false, userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' })).toBe(false);
  });

  it('the engine of this build is openWakeWord: it always builds a detector (a missing model shows up at start)', () => {
    const d = resolveWakeWordFactory()({ onWake() {}, onFailure() {} });
    expect(d).not.toBeNull();
    expect(typeof d!.start).toBe('function');
  });
});

describe('wake word setting', () => {
  it('is off by default and only a literal true turns it on', async () => {
    const { normalizeAgentSettings } = await import('../../shared/agent');
    expect(normalizeAgentSettings(undefined).wakeWordEnabled).toBe(false);
    expect(normalizeAgentSettings({ wakeWordEnabled: 'true' }).wakeWordEnabled).toBe(false);
    expect(normalizeAgentSettings({ wakeWordEnabled: true }).wakeWordEnabled).toBe(true);
  });
});
