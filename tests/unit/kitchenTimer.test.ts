import { describe, expect, it } from 'vitest';
import {
  acknowledgeKitchenTimer,
  adjustKitchenTimer,
  createKitchenTimer,
  formatTimerClock,
  getTimerProgress,
  getTimerRemainingMs,
  isTimerFinished,
  pauseKitchenTimer,
  reconcileKitchenTimers,
  resetKitchenTimer,
  resumeKitchenTimer,
  sortKitchenTimers,
} from '../../shared/kitchenTimer.js';

describe('kitchenTimer pure logic', () => {
  const T0 = 1_700_000_000_000;

  it('creates a running timer and tracks remaining time via timestamps', () => {
    const t = createKitchenTimer(5 * 60_000, '  Nudeln  ', T0, 't1');
    expect(t.name).toBe('Nudeln');
    expect(t.status).toBe('running');
    expect(getTimerRemainingMs(t, T0)).toBe(300_000);
    expect(getTimerRemainingMs(t, T0 + 12_500)).toBe(287_500);
    expect(isTimerFinished(t, T0 + 299_999)).toBe(false);
    expect(isTimerFinished(t, T0 + 300_000)).toBe(true);
    expect(getTimerRemainingMs(t, T0 + 350_000)).toBe(0);
  });

  it('pauses, resumes, and resets accurately', () => {
    const t = createKitchenTimer(120_000, 'Ofen', T0, 't1');
    const paused = pauseKitchenTimer(t, T0 + 30_000);
    expect(paused.status).toBe('paused');
    expect(paused.endsAtMs).toBeNull();
    expect(getTimerRemainingMs(paused, T0 + 999_000)).toBe(90_000);

    const resumed = resumeKitchenTimer(paused, T0 + 100_000);
    expect(resumed.status).toBe('running');
    expect(getTimerRemainingMs(resumed, T0 + 110_000)).toBe(80_000);

    const reset = resetKitchenTimer(resumed);
    expect(reset.status).toBe('paused');
    expect(reset.remainingMs).toBe(120_000);
    expect(reset.endsAtMs).toBeNull();
    expect(getTimerProgress(reset, T0)).toBe(1);
  });

  it('adjusts remaining duration and clamps at zero', () => {
    const t = createKitchenTimer(60_000, 'Tee', T0, 't1');
    const plus = adjustKitchenTimer(t, 60_000, T0 + 10_000);
    expect(plus.status).toBe('running');
    expect(getTimerRemainingMs(plus, T0 + 10_000)).toBe(110_000);
    expect(plus.durationMs).toBe(110_000);

    const zeroed = adjustKitchenTimer(plus, -500_000, T0 + 10_000);
    expect(zeroed.status).toBe('finished');
    expect(zeroed.remainingMs).toBe(0);
    expect(zeroed.endsAtMs).toBeNull();

    // Adding time to a finished timer restarts it
    const restarted = adjustKitchenTimer(zeroed, 60_000, T0 + 20_000);
    expect(restarted.status).toBe('running');
    expect(getTimerRemainingMs(restarted, T0 + 20_000)).toBe(60_000);
  });

  it('reconciles expired running timers and reports newly finished IDs once', () => {
    const a = createKitchenTimer(10_000, 'A', T0, 'a');
    const b = createKitchenTimer(30_000, 'B', T0, 'b');
    const r1 = reconcileKitchenTimers([a, b], T0 + 15_000);
    expect(r1.newlyFinishedIds).toEqual(['a']);
    expect(r1.timers[0].status).toBe('finished');
    expect(r1.timers[1].status).toBe('running');

    const r2 = reconcileKitchenTimers(r1.timers, T0 + 20_000);
    expect(r2.newlyFinishedIds).toEqual([]);
  });

  it('formats durations as MM:SS and H:MM:SS rounding partial seconds up', () => {
    expect(formatTimerClock(0)).toBe('00:00');
    expect(formatTimerClock(1)).toBe('00:01');
    expect(formatTimerClock(999)).toBe('00:01');
    expect(formatTimerClock(1000)).toBe('00:01');
    expect(formatTimerClock(65_000)).toBe('01:05');
    expect(formatTimerClock(3600_000)).toBe('1:00:00');
    expect(formatTimerClock(3661_000)).toBe('1:01:01');
  });

  it('sorts timers by urgency: ringing -> running soonest -> paused -> acknowledged', () => {
    const ringing = reconcileKitchenTimers([createKitchenTimer(5_000, 'Ringing', T0, 'ring')], T0 + 6_000).timers[0];
    const acked = acknowledgeKitchenTimer(
      reconcileKitchenTimers([createKitchenTimer(5_000, 'Ack', T0, 'ack')], T0 + 6_000).timers[0]
    );
    const paused = pauseKitchenTimer(createKitchenTimer(10_000, 'Paused', T0, 'pause'), T0 + 1_000);
    const soon = createKitchenTimer(20_000, 'Soon', T0, 'soon');
    const later = createKitchenTimer(60_000, 'Later', T0, 'later');

    const ordered = sortKitchenTimers([acked, later, paused, soon, ringing], T0 + 6_000);
    expect(ordered.map((x) => x.id)).toEqual(['ring', 'soon', 'later', 'pause', 'ack']);
  });
});
