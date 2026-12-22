import { describe, expect, it } from 'vitest';
import { createOwnSpeechGuard, OWN_SPEECH_WINDOW_MS } from '../../src/agent/echoGuard';

describe('own speech guard: the window counts from the end of the speech', () => {
  const long = 'Morgen wird es in Berlin bewölkt bei zwölf Grad';

  it('knows a long answer again after it was remembered at its end', () => {
    let t = 0;
    const guard = createOwnSpeechGuard(() => t);
    guard.remember(long);
    t = OWN_SPEECH_WINDOW_MS + 10_000;
    expect(guard.isOwnSpeech('bewölkt bei zwölf Grad')).toBe(false);
    guard.remember(long);
    t += 2_000;
    expect(guard.isOwnSpeech('bewölkt bei zwölf Grad')).toBe(true);
  });

  it('a repeated line does not push out older ones', () => {
    const guard = createOwnSpeechGuard(() => 0);
    guard.remember('eins zwei drei vier');
    guard.remember('fünf sechs sieben acht');
    guard.remember(long);
    guard.remember(long);
    expect(guard.isOwnSpeech('eins zwei drei vier')).toBe(true);
  });
});
