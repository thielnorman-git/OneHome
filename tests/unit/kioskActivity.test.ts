import { describe, expect, it } from 'vitest';
import { createKitchenTimer } from '../../shared/kitchenTimer';
import { isMediaPlaying, kioskTimers } from '../../src/kioskActivity';

const media = (kind: string, extra: object = {}) =>
  ({ sessionActive: true, media: { kind, title: 'x', url: 'u' }, playingRadio: false, playingYouTube: false, ...extra }) as never;

describe('screensaver activity', () => {
  it('counts only playback that is known to run', () => {
    expect(isMediaPlaying(undefined)).toBe(false);
    expect(isMediaPlaying(media('radio'))).toBe(false);
    expect(isMediaPlaying(media('radio', { playingRadio: true }))).toBe(true);
    expect(isMediaPlaying(media('youtube', { playingYouTube: true }))).toBe(true);
    expect(isMediaPlaying(media('spotify', { playingSpotify: true }))).toBe(false);
    expect(isMediaPlaying(media('spotify', { playingSpotify: true, spotifyControlReady: true }))).toBe(true);
  });

  it('shows running and ringing timers, paused ones only when kept', () => {
    const running = createKitchenTimer(60_000, 'a', 1_000, 'run');
    const paused = { ...running, id: 'pause', status: 'paused' as const, endsAtMs: null };
    const ringing = { ...running, id: 'ring', endsAtMs: 500 };
    const silenced = { ...ringing, id: 'quiet', acknowledged: true };
    const all = [running, paused, ringing, silenced];
    expect(kioskTimers(all, 2_000).map((t) => t.id)).toEqual(['ring', 'run']);
    expect(kioskTimers(all, 2_000, 'pause').map((t) => t.id)).toEqual(['ring', 'run', 'pause']);
  });
});
