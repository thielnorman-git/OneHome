import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MediaPreset } from '@shared/types';
import type { MediaControllerHandle, MediaPlaybackSnapshot } from '../components/MediaPlayerView';

export type ActiveMediaSource = 'radio' | 'spotify' | 'youtube' | 'none';

export interface GlobalMediaPlaybackState extends MediaPlaybackSnapshot {
  activeSource: ActiveMediaSource;
  isPlaying: boolean;
  currentItem: MediaPreset | null;
  isPlayerPageActive: boolean;
}

interface MediaPlaybackContextValue {
  state: GlobalMediaPlaybackState;
  setPlayerPageActive: (active: boolean) => void;
  syncPlaybackState: (snapshot: MediaPlaybackSnapshot) => void;
  registerController: (controller: MediaControllerHandle | null) => void;
  registerOpenMediaView: (fn: (() => void) | null) => void;
  togglePlay: () => void;
  /** Pauses what is playing. Returns true only if it paused something (so the caller knows to resume later). */
  pause: () => boolean;
  /** Resumes a paused session. Returns true only if it resumed something. */
  resume: () => boolean;
  /** Starts a preset right away (radio station chosen by the agent). */
  playPreset: (preset: MediaPreset) => void;
  playPrevious: () => void;
  playNext: () => void;
  toggleMute: () => void;
  setVolume: (v: number) => void;
  stopAll: () => void;
  openMediaView: () => void;
}

const INITIAL_STATE: GlobalMediaPlaybackState = {
  activeSource: 'none',
  isPlaying: false,
  currentItem: null,
  isPlayerPageActive: false,
  sessionActive: false,
  media: null,
  playingRadio: false,
  playingYouTube: false,
  playingSpotify: false,
  spotifyControlReady: false,
  muted: false,
  volume: 0.85,
};

/**
 * Whether pause() may toggle the player. A Spotify embed whose control is not ready reports isPlaying: true as a
 * guess; toggling then could START a paused player, so the agent must not touch it.
 */
export function canPauseNow(s: Pick<GlobalMediaPlaybackState, 'sessionActive' | 'isPlaying' | 'activeSource' | 'spotifyControlReady'>): boolean {
  if (!s.sessionActive || !s.isPlaying) return false;
  if (s.activeSource === 'spotify' && !s.spotifyControlReady) return false;
  return true;
}

const MediaPlaybackContext = createContext<MediaPlaybackContextValue | null>(null);

export function MediaPlaybackProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GlobalMediaPlaybackState>(INITIAL_STATE);
  const controllerRef = useRef<MediaControllerHandle | null>(null);
  // Latest state for pause/resume, which are called from outside the render cycle (audio coordinator)
  const stateRef = useRef(state);
  stateRef.current = state;
  const openMediaViewRef = useRef<(() => void) | null>(null);

  const setPlayerPageActive = useCallback((active: boolean) => {
    setState((prev) => (prev.isPlayerPageActive === active ? prev : { ...prev, isPlayerPageActive: active }));
  }, []);

  const syncPlaybackState = useCallback((snapshot: MediaPlaybackSnapshot) => {
    const activeSource: ActiveMediaSource =
      snapshot.sessionActive && snapshot.media ? snapshot.media.kind : 'none';
    const isPlaying =
      activeSource === 'radio'
        ? Boolean(snapshot.playingRadio)
        : activeSource === 'youtube'
          ? Boolean(snapshot.playingYouTube)
          : activeSource === 'spotify'
            ? snapshot.spotifyControlReady
              ? Boolean(snapshot.playingSpotify)
              : true
            : false;

    setState((prev) => ({
      ...prev,
      ...snapshot,
      activeSource,
      isPlaying,
      currentItem: snapshot.sessionActive ? snapshot.media : null,
    }));
  }, []);

  const registerController = useCallback((controller: MediaControllerHandle | null) => {
    controllerRef.current = controller;
  }, []);

  const registerOpenMediaView = useCallback((fn: (() => void) | null) => {
    openMediaViewRef.current = fn;
  }, []);

  const togglePlay = useCallback(() => {
    controllerRef.current?.togglePlay();
  }, []);

  const pause = useCallback(() => {
    const s = stateRef.current;
    if (!canPauseNow(s)) return false;
    controllerRef.current?.togglePlay();
    return true;
  }, []);

  const resume = useCallback(() => {
    const s = stateRef.current;
    if (!s.sessionActive || s.isPlaying) return false;
    controllerRef.current?.togglePlay();
    return true;
  }, []);

  const playPreset = useCallback((preset: MediaPreset) => {
    controllerRef.current?.playPreset(preset);
  }, []);

  const playPrevious = useCallback(() => {
    controllerRef.current?.playPrevious();
  }, []);

  const playNext = useCallback(() => {
    controllerRef.current?.playNext();
  }, []);

  const toggleMute = useCallback(() => {
    controllerRef.current?.toggleMute();
  }, []);

  const setVolume = useCallback((v: number) => {
    controllerRef.current?.setVolume(v);
  }, []);

  const stopAll = useCallback(() => {
    controllerRef.current?.stopAll();
    // Immediately clear global playback state so the Mini-Player hides without waiting for an extra render tick
    setState((prev) => ({
      ...prev,
      activeSource: 'none',
      isPlaying: false,
      currentItem: null,
      sessionActive: false,
      media: null,
      playingRadio: false,
      playingYouTube: false,
      playingSpotify: false,
    }));
  }, []);

  const openMediaView = useCallback(() => {
    openMediaViewRef.current?.();
  }, []);

  const value = useMemo<MediaPlaybackContextValue>(
    () => ({
      state,
      setPlayerPageActive,
      syncPlaybackState,
      registerController,
      registerOpenMediaView,
      togglePlay,
      pause,
      resume,
      playPreset,
      playPrevious,
      playNext,
      toggleMute,
      setVolume,
      stopAll,
      openMediaView,
    }),
    [
      state,
      setPlayerPageActive,
      syncPlaybackState,
      registerController,
      registerOpenMediaView,
      togglePlay,
      pause,
      resume,
      playPreset,
      playPrevious,
      playNext,
      toggleMute,
      setVolume,
      stopAll,
      openMediaView,
    ]
  );

  return <MediaPlaybackContext.Provider value={value}>{children}</MediaPlaybackContext.Provider>;
}

export function useMediaPlayback(): MediaPlaybackContextValue {
  const ctx = useContext(MediaPlaybackContext);
  if (!ctx) {
    throw new Error('useMediaPlayback must be used inside MediaPlaybackProvider');
  }
  return ctx;
}
