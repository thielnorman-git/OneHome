import { describe, it, expect } from 'vitest';
import { createWallDisplaySleep } from '../../server/lib/wallDisplaySleep.js';
import { FullyKioskError } from '../../server/lib/fullyKiosk.js';
import { DEFAULT_WALL_DISPLAY, type WallDisplaySettings } from '../../shared/wallDisplay.js';
import type { KioskSleepSchedule } from '../../shared/types.js';

const CONFIG: WallDisplaySettings = { ...DEFAULT_WALL_DISPLAY, enabled: true, host: '192.168.1.50', password: 'pw' };
const SCHEDULE: KioskSleepSchedule = { enabled: true, startTime: '23:00', endTime: '06:00', wakeGraceMinutes: 5 };
const at = (h: number, m = 0) => new Date(2026, 0, 14, h, m).getTime(); // a Wednesday

function setup(overrides: { config?: Partial<WallDisplaySettings>; schedule?: Partial<KioskSleepSchedule>; fail?: () => boolean } = {}) {
  const sent: boolean[] = [];
  let clock = at(12);
  const config = { ...CONFIG, ...overrides.config };
  const schedule = { ...SCHEDULE, ...overrides.schedule };
  const sleep = createWallDisplaySleep({
    getSchedule: () => schedule,
    getConfig: () => config,
    setScreen: async (_cfg, on) => {
      if (overrides.fail?.()) throw new FullyKioskError('unreachable', 'down');
      sent.push(on);
    },
    now: () => clock,
  });
  return { sleep, sent, config, schedule, setClock: (t: number) => (clock = t) };
}

describe('wall display sleep state machine', () => {
  it('schedule start sends screenOff once, schedule end sends screenOn once, repeated ticks send nothing', async () => {
    const t = setup();
    await t.sleep.tick();
    expect(t.sent).toEqual([]); // awake at noon: nothing to send, the display is not woken needlessly
    t.setClock(at(23, 0));
    await t.sleep.tick();
    await t.sleep.tick();
    await t.sleep.tick();
    expect(t.sent).toEqual([false]);
    t.setClock(at(3, 0) + 86_400_000);
    await t.sleep.tick();
    expect(t.sent).toEqual([false]);
    t.setClock(at(6, 0) + 86_400_000);
    await t.sleep.tick();
    await t.sleep.tick();
    expect(t.sent).toEqual([false, true]);
  });

  it('the button sends screenOff once and wake sends screenOn once', async () => {
    const t = setup();
    expect((await t.sleep.enter()).result).toBe('sent');
    expect((await t.sleep.enter()).result).toBe('unchanged');
    await t.sleep.tick();
    expect(t.sent).toEqual([false]);
    expect((await t.sleep.wake()).result).toBe('sent');
    expect((await t.sleep.wake()).result).toBe('unchanged');
    expect(t.sent).toEqual([false, true]);
  });

  it('a manual wake inside the sleep window is not switched off again by the next tick, only after the grace period', async () => {
    const t = setup();
    t.setClock(at(23, 30));
    await t.sleep.tick();
    expect(t.sent).toEqual([false]);
    await t.sleep.wake();
    expect(t.sent).toEqual([false, true]);
    t.setClock(at(23, 33));
    await t.sleep.tick();
    await t.sleep.tick();
    expect(t.sent).toEqual([false, true]); // still within the 5 minute grace
    t.setClock(at(23, 36));
    await t.sleep.tick();
    expect(t.sent).toEqual([false, true, false]); // the window still applies afterwards
  });

  it('a manual sleep outside the window is also released by a wake and the schedule is not blocked at night', async () => {
    const t = setup();
    await t.sleep.enter();
    await t.sleep.wake();
    t.setClock(at(23, 10) + 10 * 60_000);
    await t.sleep.tick();
    expect(t.sent).toEqual([false, true, false]);
  });

  it('without Fully Kiosk (off or not configured) nothing is sent and nothing fails', async () => {
    for (const config of [{ enabled: false }, { host: '' }, { password: '' }]) {
      const t = setup({ config });
      t.setClock(at(23, 30));
      expect((await t.sleep.tick()).result).toBe('inactive');
      expect((await t.sleep.enter()).result).toBe('inactive');
      expect((await t.sleep.wake()).result).toBe('inactive');
      expect(t.sent).toEqual([]);
    }
  });

  it('an unreachable display is reported, keeps the state and is retried by the next tick', async () => {
    let down = true;
    const t = setup({ fail: () => down });
    t.setClock(at(23, 30));
    const first = await t.sleep.tick();
    expect(first).toMatchObject({ result: 'error', code: 'unreachable', sleeping: true });
    expect(t.sleep.state().lastError).toBe('unreachable');
    down = false;
    expect((await t.sleep.tick()).result).toBe('sent');
    expect((await t.sleep.tick()).result).toBe('unchanged');
    expect(t.sent).toEqual([false]);
    expect(t.sleep.state().lastError).toBeNull();
  });

  it('a disabled schedule sends nothing, enabling it later inside the window sends screenOff', async () => {
    const t = setup({ schedule: { enabled: false } });
    t.setClock(at(23, 30));
    await t.sleep.tick();
    expect(t.sent).toEqual([]);
    t.schedule.enabled = true;
    await t.sleep.tick();
    expect(t.sent).toEqual([false]);
  });

  describe('3 hours off ("Pause") and the sleep inhibitor', () => {
    it('a 3 hour pause sets pausedUntil and keeps the schedule from sending screenOff; the pause ends by itself', async () => {
      const t = setup();
      t.setClock(at(21, 30));
      await t.sleep.setPaused(true);
      expect(t.sleep.state().pausedUntil).toBe(at(21, 30) + 3 * 3_600_000);
      t.setClock(at(23, 30)); // inside the sleep window, still inside the pause
      await t.sleep.tick();
      expect(t.sent).toEqual([]);
      t.setClock(at(0, 31) + 86_400_000); // pause over (00:30), window still open
      await t.sleep.tick();
      expect(t.sent).toEqual([false]);
      expect(t.sleep.state().pausedUntil).toBeNull();
    });

    it('Play lifts the pause at once, so the schedule sleeps again in the window', async () => {
      const t = setup();
      t.setClock(at(23, 30));
      await t.sleep.setPaused(true);
      await t.sleep.tick();
      expect(t.sent).toEqual([]);
      await t.sleep.setPaused(false);
      expect(t.sent).toEqual([false]);
      expect(t.sleep.state().pausedUntil).toBeNull();
    });

    it('pausing while asleep by schedule wakes the display', async () => {
      const t = setup();
      t.setClock(at(23, 30));
      await t.sleep.tick();
      await t.sleep.setPaused(true);
      expect(t.sent).toEqual([false, true]);
    });

    it('an active timer / recipe / music keeps the display awake, with a short buffer afterwards', async () => {
      const t = setup();
      t.setClock(at(22, 59));
      await t.sleep.setInhibited(true);
      t.setClock(at(23, 0) + 30_000);
      await t.sleep.tick();
      expect(t.sent).toEqual([]); // heartbeat (2 min) still holds
      t.setClock(at(23, 2));
      await t.sleep.setInhibited(true); // next heartbeat
      await t.sleep.setInhibited(false); // activity ended: 5 minute buffer
      t.setClock(at(23, 6));
      await t.sleep.tick();
      expect(t.sent).toEqual([]);
      t.setClock(at(23, 8));
      await t.sleep.tick();
      expect(t.sent).toEqual([false]);
    });

    it('a stopped heartbeat does not hold the display awake forever', async () => {
      const t = setup();
      t.setClock(at(23, 0));
      await t.sleep.setInhibited(true);
      await t.sleep.tick();
      expect(t.sent).toEqual([]);
      t.setClock(at(23, 3));
      await t.sleep.tick();
      expect(t.sent).toEqual([false]);
    });

    it('neither pause nor inhibitor overrides the manual "Ruhemodus jetzt"', async () => {
      const t = setup();
      await t.sleep.setPaused(true);
      await t.sleep.setInhibited(true);
      expect((await t.sleep.enter()).result).toBe('sent');
      expect(t.sent).toEqual([false]);
    });
  });
});
