import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMER_RING_DURATION_SEC,
  DEFAULT_TIMER_TONE,
  DEFAULT_TIMER_VOLUME,
  KITCHEN_TIMER_RING_DURATIONS,
  KITCHEN_TIMER_TONES,
  acknowledgeKitchenTimer,
  adjustKitchenTimer,
  createKitchenTimer,
  formatTimerClock,
  getKitchenTimerTone,
  getTimerProgress,
  getTimerRemainingMs,
  isTimerFinished,
  normalizeTimerRingDuration,
  normalizeTimerSoundSettings,
  normalizeTimerTone,
  normalizeTimerVolume,
  pauseKitchenTimer,
  reconcileKitchenTimers,
  resetKitchenTimer,
  resumeKitchenTimer,
  sortKitchenTimers,
  volumeToGain,
  stableTimerOrder,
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

describe('kitchenTimer sound settings & normalization', () => {
  it('exposes expected defaults and options', () => {
    expect(DEFAULT_TIMER_TONE).toBe('classic');
    expect(DEFAULT_TIMER_VOLUME).toBe(75);
    expect(DEFAULT_TIMER_RING_DURATION_SEC).toBe(20);
    expect(KITCHEN_TIMER_TONES.length).toBeGreaterThanOrEqual(5);
    expect(KITCHEN_TIMER_TONES.map((t) => t.id)).toEqual(['classic', 'bell', 'double', 'melody', 'digital']);
    expect([...KITCHEN_TIMER_RING_DURATIONS]).toEqual([10, 20, 30, 0]);
  });

  it('normalizes tone IDs with fallback to default', () => {
    expect(normalizeTimerTone('bell')).toBe('bell');
    expect(normalizeTimerTone('melody')).toBe('melody');
    expect(normalizeTimerTone('unknown')).toBe(DEFAULT_TIMER_TONE);
    expect(normalizeTimerTone(null)).toBe(DEFAULT_TIMER_TONE);
    expect(normalizeTimerTone(42)).toBe(DEFAULT_TIMER_TONE);
    expect(getKitchenTimerTone('double').loopIntervalMs).toBeGreaterThan(0);
  });

  it('normalizes and clamps volume into 0..100', () => {
    expect(normalizeTimerVolume(0)).toBe(0);
    expect(normalizeTimerVolume(50)).toBe(50);
    expect(normalizeTimerVolume(100)).toBe(100);
    expect(normalizeTimerVolume(-15)).toBe(0);
    expect(normalizeTimerVolume(150)).toBe(100);
    expect(normalizeTimerVolume(42.6)).toBe(43);
    expect(normalizeTimerVolume('')).toBe(DEFAULT_TIMER_VOLUME);
    expect(normalizeTimerVolume(undefined)).toBe(DEFAULT_TIMER_VOLUME);
    expect(normalizeTimerVolume(Number.NaN)).toBe(DEFAULT_TIMER_VOLUME);
  });

  it('normalizes ring duration to allowed values (10, 20, 30, 0)', () => {
    expect(normalizeTimerRingDuration(10)).toBe(10);
    expect(normalizeTimerRingDuration(20)).toBe(20);
    expect(normalizeTimerRingDuration(30)).toBe(30);
    expect(normalizeTimerRingDuration(0)).toBe(0);
    expect(normalizeTimerRingDuration(15)).toBe(DEFAULT_TIMER_RING_DURATION_SEC);
    expect(normalizeTimerRingDuration(-5)).toBe(DEFAULT_TIMER_RING_DURATION_SEC);
    expect(normalizeTimerRingDuration('abc')).toBe(DEFAULT_TIMER_RING_DURATION_SEC);
  });

  it('normalizes partial or malformed sound settings objects', () => {
    expect(normalizeTimerSoundSettings(null)).toEqual({
      enabled: true,
      tone: 'classic',
      volume: 75,
      ringDurationSec: 20,
    });
    expect(
      normalizeTimerSoundSettings({ enabled: false, tone: 'melody', volume: 90, ringDurationSec: 0 })
    ).toEqual({
      enabled: false,
      tone: 'melody',
      volume: 90,
      ringDurationSec: 0,
    });
    expect(
      normalizeTimerSoundSettings({ enabled: 'yes', tone: 'invalid', volume: 999, ringDurationSec: 99 })
    ).toEqual({
      enabled: true,
      tone: 'classic',
      volume: 100,
      ringDurationSec: 20,
    });
  });

  it('maps volume to gain monotonically and respects maxGain', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(100, 0.3)).toBeCloseTo(0.3, 5);
    expect(volumeToGain(30)).toBeLessThan(volumeToGain(70));
    expect(volumeToGain(70)).toBeLessThan(volumeToGain(100));
  });
});

describe('parallel timers', () => {
  const t0 = 1_000_000;
  const pair = () => [
    createKitchenTimer(480_000, 'Nudeln', t0, 'a'),
    createKitchenTimer(510_000, 'Ofen', t0, 'b'),
  ];

  it('adds time to the chosen timer only and leaves the order alone', () => {
    const timers = pair();
    const first = stableTimerOrder(null, timers, t0);
    const next = timers.map((t) => (t.id === 'a' ? adjustKitchenTimer(t, 60_000, t0) : t));
    expect(next[0].endsAtMs).toBe(t0 + 540_000);
    expect(next[1]).toBe(timers[1]);
    // By remaining time "a" would now come second
    expect(stableTimerOrder(first, next, t0).ids).toEqual(['a', 'b']);
    expect(stableTimerOrder(first, [pauseKitchenTimer(next[0], t0), next[1]], t0).ids).toEqual(['a', 'b']);
  });

  it('sorts anew when a timer is added or starts to ring', () => {
    const timers = pair();
    const first = stableTimerOrder(null, timers, t0);
    const more = [...timers, createKitchenTimer(60_000, 'Ei', t0, 'c')];
    expect(stableTimerOrder(first, more, t0).ids).toEqual(['c', 'a', 'b']);
    const ringing = [adjustKitchenTimer(timers[0], 60_000, t0), timers[1]];
    expect(stableTimerOrder(first, ringing, t0 + 520_000).ids).toEqual(['b', 'a']);
  });
});
