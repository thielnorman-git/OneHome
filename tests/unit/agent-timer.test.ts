import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_TIMER_SECONDS, MIN_TIMER_SECONDS, parseAgentIntent, spokenDuration } from '../../shared/agent';
import { createKitchenTimer, type KitchenTimer } from '../../shared/kitchenTimer';
import { parseLocalIntent, parseTimerSeconds, type IntentContext } from '../../server/lib/agent/intents';
import { localFailure } from '../../server/lib/agent/router';
import { reply } from '../../server/lib/agent/templates';
import { createAudioCoordinator, RESUME_GUARD_MS } from '../../src/agent/audioCoordinator';
import {
  announceTimerExpiry,
  timerExpiredText,
  timerStatusText,
  timerStopPlan,
} from '../../src/agent/timerActions';

const ctx: IntentContext = { rooms: ['Wohnzimmer', 'Bad'], stations: ['Radio Eins'], stops: [], scenes: [] };
const parse = (text: string) => parseLocalIntent(text, ctx);
const intentOf = (text: string) => {
  const r = parse(text);
  return r && r.ok ? r.intent : r;
};

describe('timer: German durations', () => {
  it.each([
    ['Timer 5 Minuten', 300],
    ['Timer auf 10 Minuten', 600],
    ['Stell einen Timer für 3 Minuten', 180],
    ['Stell mir einen Timer auf fünf Minuten', 300],
    ['Timer auf zwanzig Minuten stellen', 1200],
    ['Timer fünfundzwanzig Minuten', 1500],
    ['Timer 30 Sekunden', 30],
    ['Stell einen Timer auf eine Minute', 60],
    ['Timer eine halbe Stunde', 1800],
    ['Timer eine Viertelstunde', 900],
    ['Timer anderthalb Stunden', 5400],
    ['Timer 1 Stunde 30 Minuten', 5400],
    ['Timer 1 Stunde und 15 Minuten', 4500],
    ['Timer 2 Minuten 30 Sekunden', 150],
    ['Stell die Eieruhr auf 8 Minuten', 480],
    ['Timer 1,5 Stunden', 5400],
    ['Timer 5', 300],
    ['Timer auf zehn', 600],
  ])('"%s" -> %i s', (text, seconds) => {
    expect(intentOf(text)).toEqual({ type: 'set_timer', seconds });
  });

  it('reads a duration without the timer word as null (it needs the word to be a command)', () => {
    expect(parse('in 5 Minuten')).toBeNull();
    expect(parseTimerSeconds('fünf minuten')).toBe(300);
    expect(parseTimerSeconds('nichts')).toBeNull();
  });
});

describe('timer: limits', () => {
  it('accepts the edges: 10 seconds and 3 hours', () => {
    expect(intentOf('Timer 10 Sekunden')).toEqual({ type: 'set_timer', seconds: MIN_TIMER_SECONDS });
    expect(intentOf('Timer 180 Minuten')).toEqual({ type: 'set_timer', seconds: MAX_TIMER_SECONDS });
    expect(intentOf('Timer 3 Stunden')).toEqual({ type: 'set_timer', seconds: MAX_TIMER_SECONDS });
  });

  it('refuses everything outside, with a spoken explanation and nothing started', () => {
    for (const text of ['Timer 5 Sekunden', 'Timer 181 Minuten', 'Timer 4 Stunden', 'Timer 0 Minuten']) {
      const r = parse(text);
      expect(r, text).toMatchObject({ ok: false, code: 'timer_out_of_range' });
      if (r && !r.ok) {
        const out = localFailure(r);
        expect(out.reply).toBe(reply.timerOutOfRange);
      }
    }
    expect(reply.timerOutOfRange).toBe('Einen Timer kann ich von 10 Sekunden bis 3 Stunden stellen.');
  });

  it('asks for the duration when there is none', () => {
    expect(parse('Stell einen Timer')).toMatchObject({ ok: false, code: 'timer_duration_missing' });
    expect(parse('Timer')).toMatchObject({ ok: false, code: 'timer_duration_missing' });
    expect(reply.timerDurationMissing).toMatch(/Für wie lange/);
  });

  it('validates what a model sends: seconds or minutes, in range, rounded; otherwise nothing', () => {
    expect(parseAgentIntent({ type: 'set_timer', seconds: 600 })).toEqual({ type: 'set_timer', seconds: 600 });
    expect(parseAgentIntent({ type: 'set_timer', minutes: 5 })).toEqual({ type: 'set_timer', seconds: 300 });
    expect(parseAgentIntent({ type: 'set_timer', seconds: 299.6 })).toEqual({ type: 'set_timer', seconds: 300 });
    for (const seconds of [0, 9, 10_801, -5, Number.NaN, '300', null]) {
      expect(parseAgentIntent({ type: 'set_timer', seconds }), String(seconds)).toBeNull();
    }
    expect(parseAgentIntent({ type: 'set_timer' })).toBeNull();
  });
});

describe('timer: stop and status', () => {
  it('stops', () => {
    for (const text of ['Timer stoppen', 'Stopp den Timer', 'Timer abbrechen', 'Brich den Timer ab', 'Timer aus', 'Lösch den Timer']) {
      expect(intentOf(text), text).toEqual({ type: 'stop_timer' });
    }
  });

  it('asks for the remaining time', () => {
    for (const text of ['Wie lange läuft der Timer noch', 'Wie viel Zeit ist auf dem Timer', 'Läuft ein Timer', 'Restzeit Timer']) {
      expect(intentOf(text), text).toEqual({ type: 'timer_status' });
    }
  });

  it('does not touch other commands', () => {
    expect(intentOf('Licht im Wohnzimmer aus')).toMatchObject({ type: 'set_light' });
    expect(intentOf('Musik aus')).toEqual({ type: 'pause_media' });
    expect(intentOf('Was kannst du')).toEqual({ type: 'help' });
  });

  it('says what it did, from the timers of the device', () => {
    const now = 1_000_000;
    const running = createKitchenTimer(300_000, 'a', now, 'a');
    const second = createKitchenTimer(900_000, 'b', now, 'b');
    expect(timerStatusText([], now)).toBe('Es läuft gerade kein Timer.');
    expect(timerStatusText([running], now + 100_000)).toBe('Der Timer läuft noch 3 Minuten 20 Sekunden.');
    expect(timerStatusText([second, running], now)).toBe('Es laufen 2 Timer. Der nächste läuft noch 5 Minuten.');

    expect(timerStopPlan([], now)).toMatchObject({ removeIds: [], text: 'Es läuft gerade kein Timer.' });
    expect(timerStopPlan([running], now)).toMatchObject({ removeIds: ['a'], text: 'Okay, Timer gestoppt.' });
    expect(timerStopPlan([running, second], now)).toMatchObject({ removeIds: ['a', 'b'], text: 'Okay, 2 Timer gestoppt.' });
    // A ringing timer is silenced first and nothing else is touched
    const ringing: KitchenTimer = { ...running, status: 'finished', remainingMs: 0, endsAtMs: null };
    expect(timerStopPlan([ringing, second], now)).toMatchObject({ acknowledgeRinging: true, removeIds: [] });
  });
});

describe('timer: spoken forms', () => {
  it('spells durations', () => {
    expect(spokenDuration(300)).toBe('5 Minuten');
    expect(spokenDuration(60)).toBe('1 Minute');
    expect(spokenDuration(90)).toBe('1 Minute 30 Sekunden');
    expect(spokenDuration(45)).toBe('45 Sekunden');
    expect(spokenDuration(5400)).toBe('1 Stunde 30 Minuten');
    expect(reply.timerSet(300)).toBe('Okay, Timer auf 5 Minuten gestellt.');
  });

  it('announces the expiry', () => {
    expect(timerExpiredText(300_000)).toBe('Dein 5-Minuten-Timer ist abgelaufen.');
    expect(timerExpiredText(30_000)).toBe('Dein 30-Sekunden-Timer ist abgelaufen.');
    expect(timerExpiredText(3_600_000)).toBe('Dein 1-Stunden-Timer ist abgelaufen.');
    expect(timerExpiredText(90_000)).toBe('Dein Timer über 1 Minute 30 Sekunden ist abgelaufen.');
  });
});

describe('timer: expiry through the media pause bracket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const media = { playing: true, pause: vi.fn(), resume: vi.fn() };
    media.pause.mockImplementation(() => {
      const was = media.playing;
      media.playing = false;
      return was;
    });
    media.resume.mockImplementation(() => {
      media.playing = true;
      return true;
    });
    const audio = createAudioCoordinator({ pauseMedia: media.pause, resumeMedia: media.resume });
    const stopAlarm = vi.fn();
    const spoken: string[] = [];
    // `speakLine` of the hook: speak, then release (the music comes back after the guard buffer)
    const speak = async (text: string) => {
      spoken.push(text);
      audio.releaseMediaPause();
    };
    return { media, audio, stopAlarm, spoken, speak };
  }

  it('pauses the radio, silences the alarm for the voice, says it, and resumes the radio exactly once', async () => {
    const { media, audio, stopAlarm, spoken, speak } = setup();
    const done = await announceTimerExpiry(
      { holdMediaPause: () => audio.holdMediaPause(), stopAlarm, canSpeak: () => true, speak },
      { durationMs: 300_000 }
    );
    expect(done).toBe(true);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(stopAlarm).toHaveBeenCalledTimes(1);
    expect(spoken).toEqual(['Dein 5-Minuten-Timer ist abgelaufen.']);
    // Not before the guard buffer is over
    expect(media.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS);
    expect(media.resume).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('leaves radio that the user had paused alone', async () => {
    const { media, audio, stopAlarm, speak } = setup();
    media.playing = false;
    await announceTimerExpiry(
      { holdMediaPause: () => audio.holdMediaPause(), stopAlarm, canSpeak: () => true, speak },
      { durationMs: 60_000 }
    );
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS + 100);
    expect(media.resume).not.toHaveBeenCalled();
  });

  it('without any voice on the device: no pause, no silenced alarm - the kitchen alarm is the signal', async () => {
    const { media, audio, stopAlarm, spoken, speak } = setup();
    const done = await announceTimerExpiry(
      { holdMediaPause: () => audio.holdMediaPause(), stopAlarm, canSpeak: () => false, speak },
      { durationMs: 60_000 }
    );
    expect(done).toBe(false);
    expect(media.pause).not.toHaveBeenCalled();
    expect(stopAlarm).not.toHaveBeenCalled();
    expect(spoken).toEqual([]);
  });
});
