import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetSpeechUnlockForTests, unlockSpeech } from '../../src/agent/audioCoordinator';
import { createOwnSpeechGuard } from '../../src/agent/echoGuard';
import { canPauseNow } from '../../src/context/MediaPlaybackContext';

describe('own speech guard (the assistant overheard by its own microphone)', () => {
  const answer = 'Heute ist es sonnig bei 21 Grad, am Abend wird es etwas kühler.';

  it('recognizes its own answer, also when the recognizer drops or garbles a word', () => {
    const g = createOwnSpeechGuard();
    g.remember(answer);
    expect(g.isOwnSpeech(answer)).toBe(true);
    expect(g.isOwnSpeech('heute ist es sonnig bei 21 Grad am Abend wird es kühler')).toBe(true);
    expect(g.isOwnSpeech('ist es sonnig bei 21 Grad')).toBe(true);
  });

  it('never swallows a real command, short or long', () => {
    const g = createOwnSpeechGuard();
    g.remember('Das Licht im Wohnzimmer ist jetzt aus.');
    // Reuses words of the answer, but is a command
    expect(g.isOwnSpeech('Licht aus')).toBe(false);
    expect(g.isOwnSpeech('Licht im Wohnzimmer wieder an')).toBe(false);
    expect(g.isOwnSpeech('Und im Kinderzimmer bitte auch')).toBe(false);
    expect(g.isOwnSpeech('Wie wird das Wetter morgen')).toBe(false);
  });

  it('forgets after 20 seconds and on clear', () => {
    let t = 1_000;
    const g = createOwnSpeechGuard(() => t);
    g.remember(answer);
    t += 19_000;
    expect(g.isOwnSpeech(answer)).toBe(true);
    t += 2_000;
    expect(g.isOwnSpeech(answer)).toBe(false);
    g.remember(answer);
    g.clear();
    expect(g.isOwnSpeech(answer)).toBe(false);
  });

  it('knows nothing before anything was spoken', () => {
    expect(createOwnSpeechGuard().isOwnSpeech(answer)).toBe(false);
  });
});

describe('unlocking the voice for iOS', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetSpeechUnlockForTests();
  });

  function install(opts: { userActivation?: boolean | null } = {}) {
    const spoken: Array<{ text: string; volume: number }> = [];
    class FakeUtterance {
      volume = 1;
      constructor(public text: string) {}
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('window', { speechSynthesis: { speak: (u: FakeUtterance) => spoken.push({ text: u.text, volume: u.volume }) } });
    if (opts.userActivation !== null && opts.userActivation !== undefined) {
      vi.stubGlobal('navigator', { userActivation: { isActive: opts.userActivation } });
    }
    return spoken;
  }

  it('speaks one silent utterance inside the tap, only once per page', () => {
    const spoken = install({ userActivation: true });
    unlockSpeech();
    unlockSpeech();
    expect(spoken).toEqual([{ text: ' ', volume: 0 }]);
  });

  it('does nothing outside a tap and keeps the chance for the next one', () => {
    const spoken = install({ userActivation: false });
    unlockSpeech();
    expect(spoken).toHaveLength(0);
    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    unlockSpeech();
    expect(spoken).toHaveLength(1);
  });

  it('does nothing on the wall display (native voice) and without Web Speech', () => {
    const spoken = install({ userActivation: true });
    (globalThis as { fully?: unknown }).fully = { textToSpeech: () => {} };
    unlockSpeech();
    delete (globalThis as { fully?: unknown }).fully;
    expect(spoken).toHaveLength(0);
    vi.stubGlobal('window', {});
    expect(() => unlockSpeech()).not.toThrow();
  });
});

describe('the agent pauses only what it can really pause', () => {
  const base = { sessionActive: true, isPlaying: true, activeSource: 'radio' as const, spotifyControlReady: false };

  it('pauses a playing radio or YouTube session', () => {
    expect(canPauseNow(base)).toBe(true);
    expect(canPauseNow({ ...base, activeSource: 'youtube' })).toBe(true);
  });

  it('does not touch nothing-playing or no session', () => {
    expect(canPauseNow({ ...base, isPlaying: false })).toBe(false);
    expect(canPauseNow({ ...base, sessionActive: false })).toBe(false);
  });

  it('does not toggle a Spotify embed whose state is only a guess (it could start a paused player)', () => {
    expect(canPauseNow({ ...base, activeSource: 'spotify', spotifyControlReady: false })).toBe(false);
    expect(canPauseNow({ ...base, activeSource: 'spotify', spotifyControlReady: true })).toBe(true);
  });
});
