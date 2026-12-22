import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAudioCoordinator, estimateSpeechMs, RESUME_GUARD_MS } from '../../src/agent/audioCoordinator';

/** A Web Speech API stand-in whose utterances end only when the test says so. */
function installSpeech() {
  const spoken: Array<{ text: string; end: () => void; fail: () => void }> = [];
  class FakeUtterance {
    lang = '';
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public text: string) {}
  }
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  vi.stubGlobal('window', {
    speechSynthesis: {
      cancel: vi.fn(),
      speak: (u: FakeUtterance) =>
        spoken.push({ text: u.text, end: () => u.onend?.(), fail: () => u.onerror?.() }),
    },
  });
  return spoken;
}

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
  const spoken = installSpeech();
  const audio = createAudioCoordinator({ pauseMedia: media.pause, resumeMedia: media.resume });
  return { media, spoken, audio };
}

describe('audio coordinator: one pause for the whole turn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (globalThis as { fully?: unknown }).fully;
  });

  it('pauses the radio at once when listening starts, before anything else', () => {
    const { media, audio } = setup();
    audio.holdMediaPause();
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(media.playing).toBe(false);
    expect(audio.isTurnActive()).toBe(true);
  });

  it('keeps the radio paused while thinking and speaking, resumes exactly once after the end plus the guard', async () => {
    const { media, spoken, audio } = setup();
    audio.holdMediaPause(); // listening
    audio.cancel(); // the answer request starts ("thinking"): voice off, pause stays
    expect(media.resume).not.toHaveBeenCalled();

    const done = audio.speak('Morgen wird es bewölkt.'); // speaking
    await vi.advanceTimersByTimeAsync(0);
    expect(spoken).toHaveLength(1);
    expect(media.resume).not.toHaveBeenCalled();

    // The voice ends: the speech is over, but the media stays away during the guard buffer
    spoken[0].end();
    await done;
    audio.releaseMediaPause();
    expect(media.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS - 1);
    expect(media.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(media.resume).toHaveBeenCalledTimes(1);
    expect(audio.isTurnActive()).toBe(false);

    // Nothing resumes a second time
    audio.releaseMediaPause();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('resumes after a speech error as well', async () => {
    const { media, spoken, audio } = setup();
    const done = audio.speak('Hallo');
    await vi.advanceTimersByTimeAsync(0);
    spoken[0].fail();
    await done;
    audio.releaseMediaPause();
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS);
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('a new turn inside the guard buffer takes the pending resume back', async () => {
    const { media, audio } = setup();
    audio.holdMediaPause();
    audio.releaseMediaPause();
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS - 100);
    audio.holdMediaPause();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(media.resume).not.toHaveBeenCalled();
    audio.releaseMediaPause({ immediate: true });
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('a second tap (abort) cuts the voice and resumes at once, once', async () => {
    const { media, spoken, audio } = setup();
    audio.holdMediaPause();
    const done = audio.speak('Ein langer Satz, der nie zu Ende gesprochen wird.');
    await vi.advanceTimersByTimeAsync(0);
    expect(spoken).toHaveLength(1);
    audio.abortTurn();
    await done;
    expect(media.resume).toHaveBeenCalledTimes(1);
    expect(audio.isSpeaking()).toBe(false);
    audio.abortTurn();
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('an empty or aborted recording ends the turn without a request: the radio comes back', () => {
    const { media, audio } = setup();
    audio.holdMediaPause();
    audio.releaseMediaPause({ immediate: true });
    expect(media.resume).toHaveBeenCalledTimes(1);
  });

  it('does not resume what the user had paused earlier', () => {
    const { media, audio } = setup();
    media.playing = false;
    audio.holdMediaPause();
    audio.releaseMediaPause({ immediate: true });
    expect(media.resume).not.toHaveBeenCalled();
  });

  it('play_radio / pause_media: the old radio is not restored after the speech', async () => {
    const { media, audio } = setup();
    audio.holdMediaPause();
    audio.overrideMedia(); // the agent starts another station itself
    audio.releaseMediaPause({ immediate: true });
    expect(media.resume).not.toHaveBeenCalled();
    expect(audio.isTurnActive()).toBe(false);
  });

  it('Fully Kiosk has no end event: the estimate keeps the radio away for the whole text', async () => {
    const { media, audio } = setup();
    const textToSpeech = vi.fn();
    (globalThis as { fully?: unknown }).fully = { textToSpeech, stopTextToSpeech: vi.fn() };
    const text = 'Heute stehen drei Termine an: zehn Uhr Zahnarzt, zwölf Uhr Mittagessen und fünfzehn Uhr Training.';
    let ended = false;
    const done = audio.speak(text).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(estimateSpeechMs(text) - 1);
    expect(ended).toBe(false);
    expect(media.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(ended).toBe(true);
    // Still held until the turn is released
    expect(media.resume).not.toHaveBeenCalled();
    audio.releaseMediaPause();
    await vi.advanceTimersByTimeAsync(RESUME_GUARD_MS);
    expect(media.resume).toHaveBeenCalledTimes(1);
    expect(textToSpeech).toHaveBeenCalledTimes(1);
    // Android spelling, not the BCP-47 tag (Fully answers "TTS failed or locale not available" to `de-DE`)
    expect(textToSpeech.mock.calls[0]?.[1]).toBe('de_DE');
  });

  it('estimates generously: start-up, 90 ms a character, punctuation and digits', () => {
    expect(estimateSpeechMs('Ja')).toBe(2_500);
    expect(estimateSpeechMs('x'.repeat(100))).toBe(10_200);
    expect(estimateSpeechMs('Um 10:30, dann.')).toBe(1_200 + 15 * 90 + 400 + 200 + 4 * 150);
    expect(estimateSpeechMs('x'.repeat(5_000))).toBe(90_000);
  });

  /** A Fully bridge with events: `emit` does what Fully does with the bound code string. */
  function installFully() {
    const bound: string[] = [];
    const stop = vi.fn();
    (globalThis as { fully?: unknown }).fully = {
      textToSpeech: vi.fn(),
      stopTextToSpeech: stop,
      bind: (event: string, code: string) => bound.push(`${event} ${code}`),
    };
    const emit = (event: 'start' | 'done' | 'error', id: string) =>
      (globalThis as unknown as { __onehomeTts: (e: string, i: string) => void }).__onehomeTts(event, id);
    return { bound, stop, emit };
  }
  const long = 'Ein Satz, der eine ganze Weile dauert, damit die Schätzung deutlich wird.';
  const track = (done: Promise<void>) => {
    const state = { ended: false };
    void done.then(() => (state.ended = true));
    return state;
  };

  it('Fully: the end event of the started utterance ends the speech, not the estimate, and nothing is stopped', async () => {
    const { audio } = setup();
    const { bound, stop, emit } = installFully();
    const state = track(audio.speak(long));
    await vi.advanceTimersByTimeAsync(0);
    expect(bound.map((b) => b.split(' ')[0])).toEqual(['ttsUtteranceStart', 'ttsUtteranceDone', 'ttsUtteranceError']);
    emit('done', 'old'); // a late event of an earlier utterance, before this one started
    emit('start', 'a');
    emit('done', 'old');
    // Longer than the estimate: the voice is running, so the turn waits for it
    await vi.advanceTimersByTimeAsync(estimateSpeechMs(long) + 1_000);
    expect(state.ended).toBe(false);
    emit('done', 'a');
    await vi.advanceTimersByTimeAsync(0);
    expect(state.ended).toBe(true);
    expect(stop).not.toHaveBeenCalled();
  });

  it('Fully: an error event ends the speech, a lost end event is caught by the net', async () => {
    const { audio } = setup();
    const { emit } = installFully();
    const failed = track(audio.speak(long));
    await vi.advanceTimersByTimeAsync(0);
    emit('start', 'a');
    emit('error', 'a');
    await vi.advanceTimersByTimeAsync(0);
    expect(failed.ended).toBe(true);

    const lost = track(audio.speak(long));
    await vi.advanceTimersByTimeAsync(0);
    emit('start', 'b');
    await vi.advanceTimersByTimeAsync(estimateSpeechMs(long) * 2 + 5_000);
    expect(lost.ended).toBe(true);
  });

  it('Fully: with ?wakeDebug=1 an event that arrives after the estimate still shows in the console', async () => {
    const { audio } = setup();
    Object.assign((globalThis as unknown as { window: object }).window, { location: { search: '?wakeDebug=1' } });
    vi.stubGlobal('sessionStorage', { setItem: vi.fn(), getItem: () => '1' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { emit } = installFully();
    void audio.speak(long);
    await vi.advanceTimersByTimeAsync(estimateSpeechMs(long));
    emit('done', 'late');
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain('[wake-word-diag] tts_bind ok');
    expect(lines).toContain('[wake-word-diag] tts_no_event, estimate reached');
    expect(lines).toContain('[wake-word-diag] tts_done id=late');
    warn.mockRestore();
  });

  it('Fully: reaching the estimate without any event never stops the voice', async () => {
    const { audio } = setup();
    const { stop } = installFully();
    const state = track(audio.speak(long));
    await vi.advanceTimersByTimeAsync(estimateSpeechMs(long));
    expect(state.ended).toBe(true);
    expect(stop).not.toHaveBeenCalled();
  });
});
