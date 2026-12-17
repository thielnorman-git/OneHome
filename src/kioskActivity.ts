/** What deserves a chip on the screensaver: audible playback and timers that count down or ring. */
import { isTimerFinished, sortKitchenTimers, type KitchenTimer } from '@shared/kitchenTimer';
import type { MediaPlaybackSnapshot } from './components/MediaPlayerView';

/** Unlike the mini player this never assumes playback: a Spotify embed without controls stays hidden. */
export function isMediaPlaying(state: MediaPlaybackSnapshot | undefined): boolean {
  if (!state?.sessionActive || !state.media) return false;
  if (state.media.kind === 'radio') return state.playingRadio;
  if (state.media.kind === 'youtube') return state.playingYouTube;
  return Boolean(state.spotifyControlReady && state.playingSpotify);
}

/**
 * Running and ringing timers, the most urgent first. `keepId` is a timer paused on the screensaver
 * itself, which stays so it can be resumed there.
 */
export function kioskTimers(timers: KitchenTimer[], nowMs: number, keepId?: string | null): KitchenTimer[] {
  return sortKitchenTimers(timers, nowMs).filter((timer) =>
    isTimerFinished(timer, nowMs) ? !timer.acknowledged : timer.status === 'running' || timer.id === keepId
  );
}
