import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentReplyTimeoutMs } from '../../shared/agent';
import { createFollowUpWindow } from '../../src/agent/followUp';
import { createWakeWordController, type WakeWordDetectorCallbacks } from '../../src/agent/wakeWord';

afterEach(() => vi.useRealTimers());

describe('follow-up window: speaking holds the deadline', () => {
  const setup = () => {
    vi.useFakeTimers();
    const deps = { listen: vi.fn(), stop: vi.fn(), onSilentClose: vi.fn() };
    return { deps, window: createFollowUpWindow(deps) };
  };

  it('stays open past the deadline and still closes when the recognizer ends without a result', () => {
    const { deps, window } = setup();
    window.open();
    vi.advanceTimersByTime(4_000);
    window.hold();
    vi.advanceTimersByTime(20_000);
    expect(window.isOpen()).toBe(true);
    expect(deps.stop).not.toHaveBeenCalled();
    window.ended();
    expect(deps.onSilentClose).toHaveBeenCalledTimes(1);
  });

  it('cannot reopen a closed window', () => {
    const { window } = setup();
    window.open();
    vi.advanceTimersByTime(5_000);
    window.hold();
    expect(window.isOpen()).toBe(false);
  });
});

describe('wake word readiness', () => {
  it('passes the report of the running detector on, not that of a stopped one', () => {
    const made: WakeWordDetectorCallbacks[] = [];
    const onReady = vi.fn();
    const c = createWakeWordController({
      factory: (callbacks) => {
        made.push(callbacks);
        return { start: () => Promise.resolve(), stop: () => {} };
      },
      onWake: () => {},
      onReady,
    });
    c.update({ enabled: true, phase: 'idle' });
    made[0].onReady?.();
    expect(onReady).toHaveBeenCalledTimes(1);
    c.update({ enabled: true, phase: 'speaking' });
    made[0].onReady?.();
    expect(onReady).toHaveBeenCalledTimes(1);
    c.dispose();
  });
});

describe('reply timeout from the configured model limits', () => {
  it('is at least 25 s and grows with higher limits', () => {
    expect(agentReplyTimeoutMs(8_000, 6_000)).toBe(25_000);
    expect(agentReplyTimeoutMs(0, 0)).toBe(25_000);
    expect(agentReplyTimeoutMs(60_000, 0)).toBe(125_000);
    expect(agentReplyTimeoutMs(30_000, 20_000)).toBe(75_000);
  });
});
