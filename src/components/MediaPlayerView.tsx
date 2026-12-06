import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Disc3,
  ExternalLink,
  Library,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Tv,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  DashboardPrefs,
  FamilyProfile,
  MediaBackgroundMode,
  MediaLibraryResponse,
  MediaPreset,
  MediaSearchResult,
  SpotifySettings,
  YouTubeSettings,
} from '@shared/types';
import {
  disconnectSpotifyApi,
  disconnectYouTubeApi,
  fetchSpotifyLibraryApi,
  fetchSpotifyTokenApi,
  fetchYouTubeLibraryApi,
  resolveMediaUrlApi,
  searchMediaApi,
} from '../api';
import { useI18n } from '../i18n';

export interface MediaPlaybackSnapshot {
  sessionActive: boolean;
  media: MediaPreset | null;
  playingRadio: boolean;
  playingYouTube: boolean;
  playingSpotify?: boolean;
  spotifyControlReady?: boolean;
  muted: boolean;
  volume: number;
}

export interface MediaControllerHandle {
  togglePlay: () => void;
  toggleMute: () => void;
  setVolume: (v: number) => void;
  stopAll: () => void;
}

interface MediaPlayerViewProps {
  presets: MediaPreset[];
  activeProfile?: FamilyProfile | null;
  externalPlayRequest?: { kind: 'spotify' | 'youtube'; title: string; url: string; nonce: number } | null;
  spotify?: SpotifySettings;
  youtube?: YouTubeSettings;
  mediaAccounts?: DashboardPrefs['mediaAccounts'];
  backgroundMode?: MediaBackgroundMode;
  isViewVisible?: boolean;
  controllerRef?: React.MutableRefObject<MediaControllerHandle | null>;
  onPlaybackStateChange?: (state: MediaPlaybackSnapshot) => void;
  onSavePresets: (next: MediaPreset[]) => Promise<void>;
  onUpdateMediaAccounts?: (next: NonNullable<DashboardPrefs['mediaAccounts']>) => Promise<void>;
  onOpenMyProfile?: () => void;
}

const STARTER_PRESETS: Record<'spotify' | 'youtube', MediaPreset[]> = {
  spotify: [
    {
      id: 'starter-sp-lofi',
      kind: 'spotify',
      title: 'Lofi Beats',
      subtitle: 'Spotify Focus & Entspannung',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn',
    },
    {
      id: 'starter-sp-hits-de',
      kind: 'spotify',
      title: 'Top Hits Deutschland',
      subtitle: 'Spotify Charts DE',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DX4jP4eebSWR9',
    },
    {
      id: 'starter-sp-chill',
      kind: 'spotify',
      title: 'Chill Hits',
      subtitle: 'Spotify Entspannt durch den Tag',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DX4WYpdgoIcn6',
    },
    {
      id: 'starter-sp-cooking',
      kind: 'spotify',
      title: 'Jazz in the Background',
      subtitle: 'Küche, Abendessen & Lounge',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWV7EzJMK2FUI',
    },
    {
      id: 'starter-sp-deutschrap',
      kind: 'spotify',
      title: 'Deutschrap Brandneu',
      subtitle: 'Spotify Hip-Hop DE',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DX36edUJpD76c',
    },
    {
      id: 'starter-sp-workout',
      kind: 'spotify',
      title: 'Power Workout',
      subtitle: 'Energie & Sport',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DX76Wlfdnj7AP',
    },
  ],
  youtube: [
    {
      id: 'starter-yt-lofi',
      kind: 'youtube',
      title: 'Lofi Girl — Beats to Relax/Study',
      subtitle: 'YouTube Live Radio',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    },
    {
      id: 'starter-yt-jazz',
      kind: 'youtube',
      title: 'Relaxing Jazz & Fireplace',
      subtitle: 'YouTube Ambient & Kamin',
      url: 'https://www.youtube.com/watch?v=Dx5qFachd3A',
    },
    {
      id: 'starter-yt-synth',
      kind: 'youtube',
      title: 'Synthwave Radio — Chill / Gaming',
      subtitle: 'YouTube 24/7 Live Stream',
      url: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
    },
    {
      id: 'starter-yt-nature',
      kind: 'youtube',
      title: '4K Nature & Relaxing Music',
      subtitle: 'YouTube Wohnzimmer-Ambiente',
      url: 'https://www.youtube.com/watch?v=BHACKCNDMW8',
    },
  ],
};

interface SpotifyEmbedController {
  loadUri: (uri: string) => void;
  togglePlay: () => void;
  pause: () => void;
  resume: () => void;
  destroy?: () => void;
  addListener: (
    event: string,
    cb: (e: { data?: { isPaused?: boolean; isBuffering?: boolean; duration?: number; position?: number } }) => void
  ) => void;
}

interface SpotifyIFrameAPI {
  createController: (
    element: HTMLElement,
    options: { uri: string; width?: string | number; height?: string | number; theme?: string },
    callback: (controller: SpotifyEmbedController) => void
  ) => void;
}

declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: SpotifyIFrameAPI) => void;
    __onehomeSpotifyIframeApi?: SpotifyIFrameAPI;
  }
}

let spotifyIframeApiPromise: Promise<SpotifyIFrameAPI | null> | null = null;

function loadSpotifyIFrameAPI(): Promise<SpotifyIFrameAPI | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.__onehomeSpotifyIframeApi) return Promise.resolve(window.__onehomeSpotifyIframeApi);
  if (spotifyIframeApiPromise) return spotifyIframeApiPromise;

  spotifyIframeApiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (api: SpotifyIFrameAPI | null) => {
      if (settled) return;
      settled = true;
      if (api) window.__onehomeSpotifyIframeApi = api;
      resolve(api);
    };

    const timer = window.setTimeout(() => finish(null), 5000);
    const prevReady = window.onSpotifyIframeApiReady;
    window.onSpotifyIframeApiReady = (api) => {
      window.clearTimeout(timer);
      prevReady?.(api);
      finish(api);
    };

    const existing = document.querySelector('script[src="https://open.spotify.com/embed/iframe-api/v1"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://open.spotify.com/embed/iframe-api/v1';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timer);
        finish(null);
      };
      document.head.appendChild(script);
    }
  });

  return spotifyIframeApiPromise;
}

function toSpotifyUri(raw: string): string | null {
  try {
    const trimmed = raw.trim();
    const uriMatch = trimmed.match(/^spotify:(track|album|playlist|artist|episode|show):([a-zA-Z0-9]+)$/i);
    if (uriMatch) {
      return `spotify:${uriMatch[1].toLowerCase()}:${uriMatch[2]}`;
    }
    const u = new URL(trimmed);
    if (!u.hostname.includes('spotify.com')) return null;
    const cleanPath = u.pathname.replace(/^\/intl-[a-z-]+/i, '').replace(/^\/embed/i, '');
    const pathMatch = cleanPath.match(/^\/(track|album|playlist|artist|episode|show)\/([a-zA-Z0-9]+)/i);
    if (!pathMatch) return null;
    return `spotify:${pathMatch[1].toLowerCase()}:${pathMatch[2]}`;
  } catch {
    return null;
  }
}

function toSpotifyEmbedUrl(raw: string): string | null {
  try {
    const trimmed = raw.trim();
    const uriMatch = trimmed.match(/^spotify:(track|album|playlist|artist|episode|show):([a-zA-Z0-9]+)$/i);
    if (uriMatch) {
      return `https://open.spotify.com/embed/${uriMatch[1].toLowerCase()}/${uriMatch[2]}?utm_source=generator&theme=0`;
    }
    const u = new URL(trimmed);
    if (!u.hostname.includes('spotify.com')) return null;
    if (u.pathname.startsWith('/embed/')) return u.toString();
    const cleanPath = u.pathname.replace(/^\/intl-[a-z-]+/i, '');
    return `https://open.spotify.com/embed${cleanPath}?utm_source=generator&theme=0`;
  } catch {
    return null;
  }
}

function toYouTubeEmbedUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const origin =
      typeof window !== 'undefined' && window.location.origin.startsWith('http')
        ? window.location.origin
        : '';
    let videoId = '';
    const listId = u.searchParams.get('list') ?? '';
    if (u.hostname.includes('youtu.be')) {
      videoId = u.pathname.replace('/', '').split('/')[0];
    } else if (u.hostname.includes('youtube.com')) {
      if (u.pathname.startsWith('/embed/')) {
        u.searchParams.set('enablejsapi', '1');
        if (origin) u.searchParams.set('origin', origin);
        return u.toString();
      }
      if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/live/')) {
        videoId = u.pathname.split('/')[2] ?? '';
      } else {
        videoId = u.searchParams.get('v') ?? '';
      }
    }
    if (videoId) {
      const qs = new URLSearchParams({ autoplay: '1', rel: '0', enablejsapi: '1' });
      if (origin) qs.set('origin', origin);
      if (listId) qs.set('list', listId);
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${qs.toString()}`;
    }
    if (listId) {
      const qs = new URLSearchParams({ list: listId, autoplay: '1', enablejsapi: '1' });
      if (origin) qs.set('origin', origin);
      return `https://www.youtube.com/embed/videoseries?${qs.toString()}`;
    }
    return null;
  } catch {
    return null;
  }
}

export function MediaPlayerView({
  presets,
  activeProfile,
  externalPlayRequest,
  backgroundMode = 'mini_player',
  isViewVisible = true,
  controllerRef,
  onPlaybackStateChange,
  onSavePresets,
  onOpenMyProfile,
}: MediaPlayerViewProps) {
  const { t, lang } = useI18n();
  const [activeTab, setActiveTab] = useState<'radio' | 'spotify' | 'youtube'>('spotify');
  const [mediaSubTab, setMediaSubTab] = useState<'player' | 'library' | 'search'>('player');
  const [rightPanelTab, setRightPanelTab] = useState<'library' | 'presets'>('library');
  const [libRefreshMessage, setLibRefreshMessage] = useState<string | null>(null);
  const [presetScope, setPresetScope] = useState<'all' | 'personal'>('all');
  const [saveAsPersonal, setSaveAsPersonal] = useState(true);
  const [activePreset, setActivePreset] = useState<MediaPreset | null>(
    () => presets.find((p) => p.kind === 'spotify' && !p.profileId) ?? presets.find((p) => p.kind === 'spotify') ?? STARTER_PRESETS.spotify[0]
  );
  const [playingRadio, setPlayingRadio] = useState(false);
  const [radioSessionActive, setRadioSessionActive] = useState(false);
  const [playingYouTube, setPlayingYouTube] = useState(true);
  const [playingSpotify, setPlayingSpotify] = useState(false);
  const [spotifyControlReady, setSpotifyControlReady] = useState(false);
  const [spotifyApiFallback, setSpotifyApiFallback] = useState(false);
  /** True when the embed reports ~30s track durations => Spotify serves previews only (no logged-in session / no DRM). */
  const [spotifyPreviewOnly, setSpotifyPreviewOnly] = useState(false);
  const [spotifyReloadNonce, setSpotifyReloadNonce] = useState(0);
  const spotifyReloadSeenRef = useRef(0);
  /** EME/Widevine (full-length Spotify playback) is only available in secure contexts (HTTPS or localhost). */
  const insecureContext = typeof window !== 'undefined' && window.isSecureContext === false;
  const [embedSessionActive, setEmbedSessionActive] = useState(false);
  const [embedStopped, setEmbedStopped] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.75);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const youtubeIframeRef = useRef<HTMLIFrameElement>(null);
  const spotifyIframeRef = useRef<HTMLIFrameElement>(null);
  const spotifyHostRef = useRef<HTMLDivElement>(null);
  const spotifyControllerRef = useRef<SpotifyEmbedController | null>(null);
  const spotifyLoadedUriRef = useRef<string | null>(null);
  const userPausedRadioRef = useRef(false);
  const radioSessionActiveRef = useRef(false);
  const activeTabRef = useRef<'radio' | 'spotify' | 'youtube'>('spotify');
  const radioReconnectTimerRef = useRef<number | null>(null);
  const radioStallTimerRef = useRef<number | null>(null);
  const radioReconnectAttemptsRef = useRef(0);

  useEffect(() => {
    radioSessionActiveRef.current = radioSessionActive;
  }, [radioSessionActive]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const activeProfileName = activeProfile ? activeProfile.displayName || activeProfile.name : '';
  const personalSpotifyUrl = activeProfile?.personalSettings?.spotifyUrl?.trim();
  const personalYoutubeUrl = activeProfile?.personalSettings?.youtubeUrl?.trim();
  const spotifyProfileConnected = Boolean(activeProfile?.personalSettings?.spotifyConnected);
  const spotifyProfileProvider = activeProfile?.personalSettings?.spotifyProvider;
  const youtubeProfileConnected = Boolean(activeProfile?.personalSettings?.youtubeConnected);

  useEffect(() => {
    if (!activeProfile) {
      setPresetScope('all');
    }
  }, [activeProfile]);

  useEffect(() => {
    if (!externalPlayRequest) return;
    playPreset({
      id: `profile-${externalPlayRequest.kind}-${externalPlayRequest.nonce}`,
      kind: externalPlayRequest.kind,
      title: externalPlayRequest.title,
      subtitle: activeProfile ? `${activeProfile.displayName || activeProfile.name}` : undefined,
      url: externalPlayRequest.url,
    });
  }, [externalPlayRequest?.nonce]);

  // Unified Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'radio' | 'spotify' | 'youtube'>('all');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<MediaSearchResult[]>([]);
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const [libraryFilter, setLibraryFilter] = useState('');

  // Account Libraries (loaded automatically if backend has synced library)
  const [spotifyLib, setSpotifyLib] = useState<MediaLibraryResponse | null>(null);
  const [youtubeLib, setYoutubeLib] = useState<MediaLibraryResponse | null>(null);
  const [loadingLib, setLoadingLib] = useState(false);

  // Spotify Web Playback SDK (Full-Track playback when OAuth token + HTTPS/localhost is active)
  const [spotifySdkReady, setSpotifySdkReady] = useState(false);
  const [spotifySdkDeviceId, setSpotifySdkDeviceId] = useState<string | null>(null);
  const [spotifySdkPaused, setSpotifySdkPaused] = useState(true);
  const [spotifySdkTrack, setSpotifySdkTrack] = useState<{
    name: string;
    artists: string;
    artwork?: string;
  } | null>(null);
  const spotifySdkPlayerRef = useRef<{
    connect: () => Promise<boolean>;
    disconnect: () => void;
    togglePlay: () => Promise<void>;
    setVolume: (v: number) => Promise<void>;
  } | null>(null);
  const spotifySdkTokenRef = useRef<string | null>(null);

  const handleDisconnectActiveService = async () => {
    if (activeTab === 'spotify') {
      await disconnectSpotifyApi();
      spotifySdkPlayerRef.current?.disconnect();
      spotifySdkPlayerRef.current = null;
      spotifySdkTokenRef.current = null;
      setSpotifySdkReady(false);
      setSpotifySdkDeviceId(null);
      setSpotifyLib({ ok: true, connected: false, sections: [] });
    } else if (activeTab === 'youtube') {
      await disconnectYouTubeApi();
      setYoutubeLib({ ok: true, connected: false, sections: [] });
    }
    setLibRefreshStatus(lang === 'de' ? 'Verknüpfung getrennt' : 'Account disconnected');
  };

  // Quick Direct URL Play & Preset form
  const [quickUrl, setQuickUrl] = useState('');
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');

  const loadLibraries = useCallback(async (forceEmbedReload = false) => {
    setLoadingLib(true);
    try {
      const [sp, yt, tok] = await Promise.all([
        fetchSpotifyLibraryApi().catch(() => null),
        fetchYouTubeLibraryApi().catch(() => null),
        fetchSpotifyTokenApi().catch(() => null),
      ]);
      if (sp) setSpotifyLib(sp);
      if (yt) setYoutubeLib(yt);
      if (tok?.connected && tok.accessToken) {
        spotifySdkTokenRef.current = tok.accessToken;
      } else {
        spotifySdkTokenRef.current = null;
      }
      if (forceEmbedReload) {
        setSpotifyPreviewOnly(false);
        setSpotifyReloadNonce((n) => n + 1);
        const nowStr = new Date().toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLibRefreshStatus(lang === 'de' ? `Aktualisiert (${nowStr})` : `Updated (${nowStr})`);
      }
    } finally {
      setLoadingLib(false);
    }
  }, [lang]);

  // Initialize Spotify Web Playback SDK when OAuth token & secure context are available
  useEffect(() => {
    if (typeof window === 'undefined' || !window.isSecureContext) return;
    if (!spotifyLib?.connected && !spotifySdkTokenRef.current) return;
    if (spotifySdkPlayerRef.current) return;

    let cancelled = false;
    const initPlayer = () => {
      if (cancelled || spotifySdkPlayerRef.current) return;
      const SpotifyGlobal = (window as unknown as {
        Spotify?: {
          Player: new (opts: {
            name: string;
            getOAuthToken: (cb: (token: string) => void) => void;
            volume?: number;
          }) => {
            connect: () => Promise<boolean>;
            disconnect: () => void;
            togglePlay: () => Promise<void>;
            setVolume: (v: number) => Promise<void>;
            addListener: (ev: string, cb: (data: unknown) => void) => void;
          };
        };
      }).Spotify;
      if (!SpotifyGlobal?.Player) return;

      const player = new SpotifyGlobal.Player({
        name: 'OneHome Hub',
        getOAuthToken: (cb) => {
          void fetchSpotifyTokenApi().then((r) => {
            if (r.connected && r.accessToken) {
              spotifySdkTokenRef.current = r.accessToken;
              cb(r.accessToken);
            } else if (spotifySdkTokenRef.current) {
              cb(spotifySdkTokenRef.current);
            }
          });
        },
        volume: 0.75,
      });

      player.addListener('ready', (data) => {
        const devId = (data as { device_id?: string })?.device_id;
        if (devId && !cancelled) {
          setSpotifySdkDeviceId(devId);
          setSpotifySdkReady(true);
          setSpotifyPreviewOnly(false);
        }
      });
      player.addListener('not_ready', () => {
        if (!cancelled) setSpotifySdkReady(false);
      });
      player.addListener('player_state_changed', (state) => {
        if (cancelled || !state) return;
        const st = state as {
          paused?: boolean;
          track_window?: {
            current_track?: {
              name?: string;
              artists?: Array<{ name?: string }>;
              album?: { images?: Array<{ url?: string }> };
            };
          };
        };
        setSpotifySdkPaused(Boolean(st.paused));
        setPlayingSpotify(!st.paused);
        const tr = st.track_window?.current_track;
        if (tr?.name) {
          setSpotifySdkTrack({
            name: tr.name,
            artists: (tr.artists ?? []).map((a) => a.name).filter(Boolean).join(', '),
            artwork: tr.album?.images?.[0]?.url,
          });
        }
      });

      spotifySdkPlayerRef.current = player;
      void player.connect();
    };

    const existing = document.getElementById('oh-spotify-web-sdk');
    if ((window as unknown as { Spotify?: unknown }).Spotify) {
      initPlayer();
    } else {
      (window as unknown as { onSpotifyWebPlaybackSDKReady?: () => void }).onSpotifyWebPlaybackSDKReady =
        initPlayer;
      if (!existing) {
        const script = document.createElement('script');
        script.id = 'oh-spotify-web-sdk';
        script.src = 'https://sdk.scdn.co/spotify-player.js';
        script.async = true;
        document.body.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [spotifyLib?.connected]);

  const setLibRefreshStatus = (msg: string) => {
    setLibRefreshMessage(msg);
    window.setTimeout(() => setLibRefreshMessage(null), 3500);
  };

  useEffect(() => {
    void loadLibraries(false);
  }, [loadLibraries, activeProfile?.id]);

  useEffect(() => {
    if (isViewVisible) {
      void loadLibraries(false);
    }
  }, [isViewVisible, loadLibraries]);

  const spotifyAccountConnected = Boolean(spotifyLib?.connected || spotifyProfileConnected);
  const youtubeAccountConnected = Boolean(youtubeLib?.connected || youtubeProfileConnected);
  const spotifyAccountLabel =
    spotifyLib?.accountName || (spotifyProfileConnected ? activeProfileName : '');
  const youtubeAccountLabel =
    youtubeLib?.accountName || (youtubeProfileConnected ? activeProfileName : '');

  const personalPresetsForTab = useMemo(
    () =>
      activeProfile
        ? presets.filter((p) => p.kind === activeTab && p.profileId === activeProfile.id)
        : [],
    [presets, activeTab, activeProfile]
  );

  const familyPresetsForTab = useMemo(
    () => presets.filter((p) => p.kind === activeTab && !p.profileId),
    [presets, activeTab]
  );

  const profileStartPreset = useMemo<MediaPreset | null>(() => {
    if (!activeProfile) return null;
    if (activeTab === 'spotify' && personalSpotifyUrl) {
      if (personalPresetsForTab.some((p) => p.url === personalSpotifyUrl)) return null;
      return {
        id: `profile-start-spotify-${activeProfile.id}`,
        kind: 'spotify',
        title: activeProfile.personalSettings?.spotifyLabel || (lang === 'de' ? 'Mein Spotify-Favorit' : 'My Spotify Favorite'),
        subtitle: `${activeProfileName} · ${lang === 'de' ? 'Profil-Favorit' : 'Profile Favorite'}`,
        url: personalSpotifyUrl,
        profileId: activeProfile.id,
      };
    }
    if (activeTab === 'youtube' && personalYoutubeUrl) {
      if (personalPresetsForTab.some((p) => p.url === personalYoutubeUrl)) return null;
      return {
        id: `profile-start-youtube-${activeProfile.id}`,
        kind: 'youtube',
        title: activeProfile.personalSettings?.youtubeLabel || (lang === 'de' ? 'Mein YouTube-Favorit' : 'My YouTube Favorite'),
        subtitle: `${activeProfileName} · ${lang === 'de' ? 'Profil-Favorit' : 'Profile Favorite'}`,
        url: personalYoutubeUrl,
        profileId: activeProfile.id,
      };
    }
    return null;
  }, [activeProfile, activeProfileName, activeTab, personalSpotifyUrl, personalYoutubeUrl, personalPresetsForTab, lang]);

  const savedForTab = useMemo(() => {
    if (!activeProfile) return familyPresetsForTab;
    if (presetScope === 'personal') return personalPresetsForTab;
    return [...personalPresetsForTab, ...familyPresetsForTab];
  }, [activeProfile, presetScope, personalPresetsForTab, familyPresetsForTab]);

  const currentMedia = useMemo(() => {
    if (
      activePreset &&
      activePreset.kind === activeTab &&
      (!activePreset.profileId || activePreset.profileId === activeProfile?.id)
    ) {
      return activePreset;
    }
    if (profileStartPreset) return profileStartPreset;
    if (savedForTab.length > 0) return savedForTab[0];
    if (activeTab === 'spotify') return STARTER_PRESETS.spotify[0];
    if (activeTab === 'youtube') return STARTER_PRESETS.youtube[0];
    return null;
  }, [activePreset, activeTab, activeProfile?.id, profileStartPreset, savedForTab]);

  const sendYouTubeCmd = useCallback((func: string, args: unknown[] = []) => {
    try {
      youtubeIframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }),
        '*'
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, []);

  const initYouTubeIframeBridge = useCallback(() => {
    const win = youtubeIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), '*');
    } catch {
      // ignore cross-origin postMessage errors
    }
    const syncVolume = () => {
      sendYouTubeCmd(muted || volume === 0 ? 'mute' : 'unMute');
      sendYouTubeCmd('setVolume', [Math.round(volume * 100)]);
    };
    window.setTimeout(syncVolume, 250);
    window.setTimeout(syncVolume, 900);
  }, [muted, volume, sendYouTubeCmd]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (typeof ev.origin === 'string' && !ev.origin.includes('youtube.com') && !ev.origin.includes('youtube-nocookie.com')) {
        return;
      }
      let payload: unknown = ev.data;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;
      const msg = payload as {
        event?: string;
        info?: { playerState?: number; muted?: boolean; volume?: number } | number;
      };
      if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        if (msg.info === 1) setPlayingYouTube(true);
        else if (msg.info === 2 || msg.info === 0) setPlayingYouTube(false);
        return;
      }
      if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
        if (typeof msg.info.playerState === 'number') {
          if (msg.info.playerState === 1) setPlayingYouTube(true);
          else if (msg.info.playerState === 2 || msg.info.playerState === 0) setPlayingYouTube(false);
        }
        if (activeTab === 'youtube') {
          if (typeof msg.info.muted === 'boolean') setMuted(msg.info.muted);
          if (typeof msg.info.volume === 'number' && Number.isFinite(msg.info.volume)) {
            setVolume(Math.max(0, Math.min(1, msg.info.volume / 100)));
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeTab]);

  const clearRadioTimers = useCallback(() => {
    if (radioReconnectTimerRef.current !== null) {
      window.clearTimeout(radioReconnectTimerRef.current);
      radioReconnectTimerRef.current = null;
    }
    if (radioStallTimerRef.current !== null) {
      window.clearTimeout(radioStallTimerRef.current);
      radioStallTimerRef.current = null;
    }
  }, []);

  const scheduleRadioReconnect = useCallback(
    (reason?: string) => {
      if (!radioSessionActiveRef.current || userPausedRadioRef.current || activeTabRef.current !== 'radio') {
        return;
      }
      if (radioReconnectTimerRef.current !== null) return;
      const attempt = radioReconnectAttemptsRef.current + 1;
      if (attempt > 8) {
        setPlayingRadio(false);
        setPlayerError(
          reason ||
            (lang === 'de'
              ? 'Radio-Stream nach mehreren Verbindungsversuchen abgebrochen. Klicke auf Play.'
              : 'Radio stream disconnected after retries. Click Play to resume.')
        );
        return;
      }
      radioReconnectAttemptsRef.current = attempt;
      const delayMs = Math.min(10000, attempt * 1800);
      setPlayerError(
        lang === 'de'
          ? `Radio-Stream kurz unterbrochen – verbinde automatisch neu (${attempt}/8)…`
          : `Radio stream interrupted – reconnecting automatically (${attempt}/8)…`
      );
      radioReconnectTimerRef.current = window.setTimeout(() => {
        radioReconnectTimerRef.current = null;
        if (!radioSessionActiveRef.current || userPausedRadioRef.current || activeTabRef.current !== 'radio') {
          return;
        }
        const el = audioRef.current;
        if (!el) return;
        try {
          el.load();
          el.volume = volume;
          el.muted = muted;
          void el.play().catch(() => {
            scheduleRadioReconnect();
          });
        } catch {
          scheduleRadioReconnect();
        }
      }, delayMs);
    },
    [lang, muted, volume]
  );

  useEffect(() => {
    const onOnline = () => {
      if (radioSessionActiveRef.current && !userPausedRadioRef.current && activeTabRef.current === 'radio') {
        radioReconnectAttemptsRef.current = 0;
        scheduleRadioReconnect();
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      clearRadioTimers();
    };
  }, [scheduleRadioReconnect, clearRadioTimers]);

  const playPreset = (preset: MediaPreset) => {
    clearRadioTimers();
    radioReconnectAttemptsRef.current = 0;
    setActiveTab(preset.kind);
    setActivePreset(preset);
    setPlayerError(null);
    setEmbedStopped(false);
    if (preset.kind === 'radio') {
      userPausedRadioRef.current = false;
      setEmbedSessionActive(false);
      setRadioSessionActive(true);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.volume = volume;
          audioRef.current.muted = muted;
          void audioRef.current
            .play()
            .then(() => setPlayingRadio(true))
            .catch(() => {
              setPlayingRadio(false);
              setPlayerError(
                lang === 'de'
                  ? 'Stream konnte nicht automatisch gestartet werden. Klicke auf Play.'
                  : 'Stream could not start automatically. Click Play to retry.'
              );
            });
        }
      }, 40);
    } else {
      userPausedRadioRef.current = true;
      if (audioRef.current && playingRadio) {
        audioRef.current.pause();
        setPlayingRadio(false);
      }
      setRadioSessionActive(false);
      setEmbedSessionActive(true);
      if (preset.kind === 'youtube') setPlayingYouTube(true);
    }
  };

  const togglePlayRadio = useCallback(() => {
    if (!audioRef.current) return;
    if (playingRadio) {
      userPausedRadioRef.current = true;
      clearRadioTimers();
      audioRef.current.pause();
      setPlayingRadio(false);
    } else {
      userPausedRadioRef.current = false;
      clearRadioTimers();
      radioReconnectAttemptsRef.current = 0;
      setPlayerError(null);
      setEmbedSessionActive(false);
      setRadioSessionActive(true);
      void audioRef.current
        .play()
        .then(() => setPlayingRadio(true))
        .catch(() =>
          setPlayerError(
            lang === 'de' ? 'Radio-Stream-URL konnte nicht abgespielt werden.' : 'Unable to play this radio stream URL.'
          )
        );
    }
  }, [playingRadio, lang, clearRadioTimers]);

  const togglePlayActive = useCallback(() => {
    if (activeTab === 'radio') {
      togglePlayRadio();
      return;
    }
    if (activeTab === 'youtube') {
      setPlayingYouTube((prev) => {
        const next = !prev;
        sendYouTubeCmd(next ? 'playVideo' : 'pauseVideo');
        return next;
      });
      return;
    }
    if (activeTab === 'spotify' && spotifyControllerRef.current) {
      spotifyControllerRef.current.togglePlay();
    }
  }, [activeTab, togglePlayRadio, sendYouTubeCmd]);

  const toggleMuteActive = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.muted = next;
      if (activeTab === 'youtube') sendYouTubeCmd(next ? 'mute' : 'unMute');
      return next;
    });
  }, [activeTab, sendYouTubeCmd]);

  const changeVolumeActive = useCallback(
    (v: number) => {
      setVolume(v);
      setMuted(v === 0);
      if (audioRef.current) {
        audioRef.current.volume = v;
        audioRef.current.muted = v === 0;
      }
      if (activeTab === 'youtube') {
        sendYouTubeCmd(v === 0 ? 'mute' : 'unMute');
        sendYouTubeCmd('setVolume', [Math.round(v * 100)]);
      }
    },
    [activeTab, sendYouTubeCmd]
  );

  const stopAllPlayback = useCallback(() => {
    userPausedRadioRef.current = true;
    clearRadioTimers();
    if (audioRef.current) {
      audioRef.current.pause();
    }
    sendYouTubeCmd('stopVideo');
    try {
      spotifyControllerRef.current?.pause();
    } catch {
      // ignore
    }
    setPlayingRadio(false);
    setRadioSessionActive(false);
    setPlayingYouTube(false);
    setPlayingSpotify(false);
    setEmbedSessionActive(false);
    setEmbedStopped(true);
  }, [sendYouTubeCmd, clearRadioTimers]);

  useEffect(() => {
    if (controllerRef) {
      controllerRef.current = {
        togglePlay: togglePlayActive,
        toggleMute: toggleMuteActive,
        setVolume: changeVolumeActive,
        stopAll: stopAllPlayback,
      };
    }
  }, [controllerRef, togglePlayActive, toggleMuteActive, changeVolumeActive, stopAllPlayback]);

  // Detect clicks inside cross-origin Spotify/YouTube iframes (parent mousedown/focus do not fire for cross-origin iframes)
  useEffect(() => {
    const onWindowBlur = () => {
      const activeEl = document.activeElement;
      const inSpotifyHost = Boolean(activeEl && spotifyHostRef.current?.contains(activeEl));
      if (activeEl && (inSpotifyHost || activeEl === spotifyIframeRef.current || activeEl === youtubeIframeRef.current)) {
        setEmbedStopped(false);
        setEmbedSessionActive(true);
        if (activeEl === youtubeIframeRef.current) setPlayingYouTube(true);
      }
    };
    window.addEventListener('blur', onWindowBlur);
    return () => window.removeEventListener('blur', onWindowBlur);
  }, []);

  // Automatically track active Spotify/YouTube embed session while user is on the Media view
  useEffect(() => {
    if (isViewVisible && embedStopped) {
      setEmbedStopped(false);
    }
    if (isViewVisible && !embedStopped && (activeTab === 'spotify' || activeTab === 'youtube') && currentMedia) {
      setEmbedSessionActive(true);
    }
    if (!isViewVisible && backgroundMode === 'stop_on_leave') {
      stopAllPlayback();
    }
  }, [isViewVisible, backgroundMode, embedStopped, activeTab, currentMedia, stopAllPlayback]);

  useEffect(() => {
    const sessionActive =
      activeTab === 'radio'
        ? Boolean((radioSessionActive || playingRadio) && currentMedia)
        : Boolean(embedSessionActive && !embedStopped && currentMedia);
    onPlaybackStateChange?.({
      sessionActive,
      media: currentMedia,
      playingRadio,
      playingYouTube,
      playingSpotify,
      spotifyControlReady,
      muted,
      volume,
    });

    // Register MediaSession metadata & playback state so browsers/OS do not suspend or throttle background playback
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        const ms = navigator.mediaSession;
        if (sessionActive && currentMedia) {
          const isPlayingNow =
            activeTab === 'radio'
              ? playingRadio
              : activeTab === 'youtube'
                ? playingYouTube
                : spotifyControlReady
                  ? playingSpotify
                  : true;
          if (typeof MediaMetadata !== 'undefined') {
            ms.metadata = new MediaMetadata({
              title: currentMedia.title,
              artist: currentMedia.subtitle || currentMedia.kind.toUpperCase(),
              album: 'OneHome Media Player',
            });
          }
          ms.playbackState = isPlayingNow ? 'playing' : 'paused';
          ms.setActionHandler('play', () => togglePlayActive());
          ms.setActionHandler('pause', () => togglePlayActive());
          ms.setActionHandler('stop', () => stopAllPlayback());
        } else {
          ms.playbackState = 'none';
        }
      } catch {
        // ignore browsers without full MediaSession support
      }
    }
  }, [
    activeTab,
    radioSessionActive,
    playingRadio,
    playingYouTube,
    playingSpotify,
    spotifyControlReady,
    embedSessionActive,
    embedStopped,
    currentMedia,
    muted,
    volume,
    onPlaybackStateChange,
    togglePlayActive,
    stopAllPlayback,
  ]);

  const handleSearch = async (overrideScope?: 'all' | 'radio' | 'spotify' | 'youtube') => {
    const scopeToUse = overrideScope ?? searchScope;
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchWarnings([]);
    setPlayerError(null);
    try {
      const res = await searchMediaApi(searchQuery, scopeToUse);
      setSearchResults(res.results);
      setSearchWarnings(res.warnings);
      if (res.results.length === 0 && res.warnings.length === 0) {
        setSearchWarnings([
          lang === 'de'
            ? 'Keine Treffer gefunden. Versuche einen anderen Suchbegriff oder füge direkt eine URL ein.'
            : 'No results found. Try another keyword or paste a direct URL.',
        ]);
      }
    } catch (err) {
      setSearchWarnings([err instanceof Error ? err.message : 'Search failed']);
    } finally {
      setSearching(false);
    }
  };

  const handleScopeChange = (nextScope: 'all' | 'radio' | 'spotify' | 'youtube') => {
    setSearchScope(nextScope);
    if (nextScope !== 'all') setActiveTab(nextScope);
    if (searchQuery.trim()) {
      void handleSearch(nextScope);
    }
  };

  const filteredSearchResults = useMemo(() => {
    if (searchScope === 'all') return searchResults;
    return searchResults.filter((r) => r.kind === searchScope);
  }, [searchResults, searchScope]);

  const handleQuickPlayUrl = async () => {
    if (!quickUrl.trim()) return;
    setResolvingUrl(true);
    setPlayerError(null);
    try {
      const meta = await resolveMediaUrlApi(quickUrl.trim());
      if (!meta.ok || !meta.kind || !meta.url) {
        setPlayerError(meta.error || (lang === 'de' ? 'Ungültige Medien-URL.' : 'Invalid media URL.'));
        return;
      }
      playPreset({
        id: `quick-${Date.now()}`,
        kind: meta.kind,
        title: meta.title || quickUrl.trim(),
        subtitle: meta.subtitle,
        url: meta.url,
      });
      setQuickUrl('');
    } finally {
      setResolvingUrl(false);
    }
  };

  const handleSaveSearchItem = async (item: Pick<MediaPreset, 'kind' | 'title' | 'subtitle' | 'url'>) => {
    const targetProfileId = activeProfile && saveAsPersonal ? activeProfile.id : undefined;
    if (presets.some((p) => p.url === item.url && (p.profileId ?? '') === (targetProfileId ?? ''))) return;
    await onSavePresets([
      ...presets,
      {
        id: `${item.kind}-${Date.now()}`,
        kind: item.kind,
        title: item.title,
        subtitle: item.subtitle,
        url: item.url,
        ...(targetProfileId ? { profileId: targetProfileId } : {}),
      },
    ]);
  };

  const handleAddPreset = async () => {
    if (!newUrl.trim()) return;
    setPlayerError(null);
    let title = newTitle.trim();
    let subtitle = newSubtitle.trim() || undefined;
    let kind = activeTab;
    let resolvedUrl = newUrl.trim();

    if (!title) {
      const meta = await resolveMediaUrlApi(resolvedUrl);
      if (meta.ok && meta.url) {
        title = meta.title || resolvedUrl;
        subtitle = subtitle || meta.subtitle;
        if (meta.kind) kind = meta.kind;
        resolvedUrl = meta.url;
      } else {
        title = resolvedUrl;
      }
    }

    const targetProfileId = activeProfile && saveAsPersonal ? activeProfile.id : undefined;
    const item: MediaPreset = {
      id: `${kind}-${Date.now()}`,
      kind,
      title,
      subtitle,
      url: resolvedUrl,
      ...(targetProfileId ? { profileId: targetProfileId } : {}),
    };
    await onSavePresets([...presets, item]);
    playPreset(item);
    setNewTitle('');
    setNewUrl('');
    setNewSubtitle('');
  };

  const handleRemove = async (id: string) => {
    await onSavePresets(presets.filter((p) => p.id !== id));
  };

  const spotifyEmbed = currentMedia?.kind === 'spotify' ? toSpotifyEmbedUrl(currentMedia.url) : null;
  const spotifyUri = currentMedia?.kind === 'spotify' ? toSpotifyUri(currentMedia.url) : null;

  // Play selected Spotify URI directly via Web Playback SDK when ready
  useEffect(() => {
    if (activeTab !== 'spotify' || !spotifySdkReady || !spotifySdkDeviceId || !spotifyUri || embedStopped) {
      return;
    }
    const token = spotifySdkTokenRef.current;
    if (!token) return;
    const isTrack = spotifyUri.startsWith('spotify:track:') || spotifyUri.startsWith('spotify:episode:');
    const body = isTrack ? { uris: [spotifyUri] } : { context_uri: spotifyUri };
    void fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(spotifySdkDeviceId)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }).catch(() => {
      // fallback remains available if user does not have Spotify Premium
    });
  }, [activeTab, spotifySdkReady, spotifySdkDeviceId, spotifyUri, embedStopped]);
  const youtubeEmbed = currentMedia?.kind === 'youtube' ? toYouTubeEmbedUrl(currentMedia.url) : null;
  const activeLibrary = activeTab === 'spotify' ? spotifyLib : activeTab === 'youtube' ? youtubeLib : null;

  // Mount & synchronize Spotify Embed IFrame API controller (enables Play/Pause in Mini-Player)
  useEffect(() => {
    // Manual "reload player" (e.g. after logging into Spotify): tear down the old controller first
    if (spotifyReloadSeenRef.current !== spotifyReloadNonce) {
      spotifyReloadSeenRef.current = spotifyReloadNonce;
      try {
        spotifyControllerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      spotifyControllerRef.current = null;
      spotifyLoadedUriRef.current = null;
      setSpotifyControlReady(false);
      setSpotifyPreviewOnly(false);
      if (spotifyHostRef.current) spotifyHostRef.current.innerHTML = '';
    }

    const shouldMount = activeTab === 'spotify' && !embedStopped && Boolean(spotifyUri) && !spotifyApiFallback;
    if (!shouldMount || !spotifyUri) {
      if (spotifyControllerRef.current) {
        try {
          spotifyControllerRef.current.destroy?.();
        } catch {
          // ignore
        }
        spotifyControllerRef.current = null;
        spotifyLoadedUriRef.current = null;
        setSpotifyControlReady(false);
        setPlayingSpotify(false);
      }
      if (spotifyHostRef.current) {
        spotifyHostRef.current.innerHTML = '';
      }
      return;
    }

    if (spotifyControllerRef.current) {
      if (spotifyLoadedUriRef.current !== spotifyUri) {
        spotifyLoadedUriRef.current = spotifyUri;
        try {
          spotifyControllerRef.current.loadUri(spotifyUri);
        } catch {
          // ignore
        }
      }
      return;
    }

    let cancelled = false;
    void loadSpotifyIFrameAPI().then((api) => {
      if (cancelled) return;
      if (!api || !spotifyHostRef.current) {
        setSpotifyApiFallback(true);
        return;
      }
      const host = spotifyHostRef.current;
      host.innerHTML = '';
      const mount = document.createElement('div');
      host.appendChild(mount);
      spotifyLoadedUriRef.current = spotifyUri;
      api.createController(
        mount,
        { uri: spotifyUri, width: '100%', height: 430, theme: '0' },
        (controller) => {
          if (cancelled) {
            try {
              controller.destroy?.();
            } catch {
              // ignore
            }
            return;
          }
          spotifyControllerRef.current = controller;
          setSpotifyControlReady(true);
          controller.addListener('playback_update', (ev) => {
            if (typeof ev?.data?.isPaused === 'boolean') {
              setPlayingSpotify(!ev.data.isPaused);
              if (!ev.data.isPaused) setEmbedSessionActive(true);
            }
            // Spotify serves 30s previews to anonymous embeds => track duration reads ~30000 ms
            const duration = ev?.data?.duration;
            if (typeof duration === 'number' && duration > 0) {
              if (duration >= 25000 && duration <= 31500) setSpotifyPreviewOnly(true);
              else if (duration > 36000) setSpotifyPreviewOnly(false);
            }
          });
        }
      );
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab, embedStopped, spotifyUri, spotifyApiFallback, spotifyReloadNonce]);

  useEffect(() => {
    return () => {
      try {
        spotifyControllerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      spotifyControllerRef.current = null;
    };
  }, []);

  const activeConnected =
    activeTab === 'spotify'
      ? spotifyAccountConnected
      : activeTab === 'youtube'
        ? youtubeAccountConnected
        : true;
  const activeAccountLabel =
    activeTab === 'spotify'
      ? spotifyAccountLabel
      : activeTab === 'youtube'
        ? youtubeAccountLabel
        : '';
  const activeLibraryItemCount =
    activeLibrary?.sections?.reduce((sum, sec) => sum + sec.items.length, 0) ?? 0;

  return (
    <div className={isViewVisible ? 'space-y-4' : ''}>
      {/* Compact Top Bar: Sub-Tabs (Player / Library / Search) + Source Switcher + Live Account Status */}
      <div className={isViewVisible ? 'np-card space-y-3 rounded-3xl p-3 sm:p-4' : 'hidden'}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Primary Sub-Tabs */}
          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950 p-1">
            {(
              [
                {
                  id: 'player' as const,
                  label: lang === 'de' ? 'Player' : 'Player',
                  icon: Play,
                  badge: null as string | null,
                },
                {
                  id: 'library' as const,
                  label: lang === 'de' ? 'Bibliothek' : 'Library',
                  icon: Library,
                  badge: activeLibraryItemCount > 0 ? String(activeLibraryItemCount) : null,
                },
                {
                  id: 'search' as const,
                  label: lang === 'de' ? 'Suche & Favoriten' : 'Search & Favorites',
                  icon: Search,
                  badge: searchResults.length > 0 ? String(searchResults.length) : null,
                },
              ] as const
            ).map(({ id, label, icon: Icon, badge }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMediaSubTab(id)}
                className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  mediaSubTab === id
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {badge && (
                  <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Source Switcher + Refresh */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              {[
                { id: 'spotify' as const, label: t('media.spotify'), icon: Disc3 },
                { id: 'youtube' as const, label: t('media.youtube'), icon: Tv },
                { id: 'radio' as const, label: t('media.radio'), icon: Radio },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    setPlayerError(null);
                    if (id === 'radio' && rightPanelTab === 'library') {
                      setRightPanelTab('presets');
                    }
                  }}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    activeTab === id
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadLibraries(true)}
              disabled={loadingLib}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
              title={t('action.refresh')}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingLib ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('action.refresh')}</span>
            </button>
          </div>
        </div>

        {/* Unified Live Account Status Strip */}
        {activeTab !== 'radio' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  activeConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="truncate font-semibold text-slate-200">
                {activeTab === 'spotify' ? 'Spotify' : 'YouTube'}:{' '}
                {activeConnected
                  ? `${lang === 'de' ? 'Angemeldet' : 'Signed in'}${activeAccountLabel ? ` · ${activeAccountLabel}` : ''}`
                  : lang === 'de'
                    ? 'Nicht verbunden'
                    : 'Not connected'}
              </span>
              {activeLibrary?.connected && activeLibraryItemCount > 0 && (
                <span className="hidden rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline">
                  {activeLibraryItemCount} {lang === 'de' ? 'Einträge' : 'items'}
                </span>
              )}
              {libRefreshMessage && (
                <span className="text-[10px] text-cyan-300">· {libRefreshMessage}</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {activeConnected && mediaSubTab !== 'library' && (
                <button
                  type="button"
                  onClick={() => {
                    setRightPanelTab('library');
                    setMediaSubTab('library');
                  }}
                  className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                >
                  {lang === 'de' ? 'Bibliothek öffnen →' : 'Open Library →'}
                </button>
              )}
              {(activeLibrary?.connected || activeLibrary?.error) && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectActiveService()}
                  className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20"
                  title={lang === 'de' ? 'OAuth-Verknüpfung trennen' : 'Disconnect OAuth link'}
                >
                  {lang === 'de' ? 'Trennen' : 'Disconnect'}
                </button>
              )}
              {activeProfile && onOpenMyProfile && (
                <button
                  type="button"
                  onClick={onOpenMyProfile}
                  className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                    !activeConnected
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white'
                  }`}
                >
                  {!activeConnected
                    ? lang === 'de'
                      ? 'Im Profil verbinden →'
                      : 'Connect in Profile →'
                    : lang === 'de'
                      ? 'Profil-Konto'
                      : 'Profile Account'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Compact Now-Playing Bar when browsing Library or Search */}
        {mediaSubTab !== 'player' && currentMedia && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Play className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <span className="truncate font-semibold text-white">{currentMedia.title}</span>
              {currentMedia.subtitle && (
                <span className="hidden truncate text-[11px] text-slate-300 sm:inline">
                  · {currentMedia.subtitle}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMediaSubTab('player')}
              className="shrink-0 rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400"
            >
              {lang === 'de' ? 'Zum Player' : 'Show Player'}
            </button>
          </div>
        )}
      </div>

      {/* Unified Live Search + Quick Direct URL Bar (shown in Search sub-tab) */}
      <div className={isViewVisible && mediaSubTab === 'search' ? 'np-card space-y-3 rounded-3xl p-4' : 'hidden'}>
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          <div className="flex flex-wrap items-center gap-2 lg:col-span-8">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleSearch()}
                placeholder={t('media.searchPlaceholder')}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-8 pl-9 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    setSearchWarnings([]);
                  }}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-500 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
              {(
                [
                  { id: 'all', label: lang === 'de' ? 'Alle' : 'All' },
                  { id: 'spotify', label: 'Spotify' },
                  { id: 'youtube', label: 'YouTube' },
                  { id: 'radio', label: 'Radio' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleScopeChange(opt.id)}
                  className={`rounded-lg px-2.5 py-1.5 font-semibold transition ${
                    searchScope === opt.id
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleSearch()}
              disabled={searching || !searchQuery.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              <span>{searching ? t('media.searching') : t('media.search')}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 lg:col-span-4">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={quickUrl}
                onChange={(e) => setQuickUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleQuickPlayUrl()}
                placeholder={lang === 'de' ? 'Spotify-/YouTube-Link direkt spielen…' : 'Paste Spotify/YouTube link…'}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-8 font-mono text-[11px] text-slate-200 placeholder-slate-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleQuickPlayUrl()}
              disabled={resolvingUrl || !quickUrl.trim()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {resolvingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>Play</span>
            </button>
          </div>
        </div>

        {searchWarnings.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{searchWarnings.join(' · ')}</span>
          </div>
        )}

        {filteredSearchResults.length > 0 && (
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {lang === 'de' ? 'Suchergebnisse' : 'Search Results'} ({filteredSearchResults.length})
              </span>
              <button type="button" onClick={() => setSearchResults([])} className="text-slate-400 hover:text-white">
                {t('action.close')}
              </button>
            </div>
            <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {filteredSearchResults.map((res) => (
                <div
                  key={res.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {res.artwork && (
                      <img src={res.artwork} alt={res.title} className="h-10 w-10 shrink-0 rounded-xl object-cover" loading="lazy" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                            res.kind === 'spotify'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : res.kind === 'youtube'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-cyan-500/20 text-cyan-300'
                          }`}
                        >
                          {res.kind}
                        </span>
                        <span className="truncate text-xs font-semibold text-white">{res.title}</span>
                      </div>
                      {res.subtitle && <div className="mt-0.5 truncate text-[11px] text-slate-400">{res.subtitle}</div>}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        playPreset({
                          id: res.id,
                          kind: res.kind,
                          title: res.title,
                          subtitle: res.subtitle,
                          url: res.url,
                        })
                      }
                      className="rounded-lg bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
                    >
                      Play
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveSearchItem(res)}
                      title={
                        activeProfile && saveAsPersonal
                          ? lang === 'de'
                            ? `Zu Favoriten von ${activeProfileName} hinzufügen`
                            : `Add to ${activeProfileName}'s favorites`
                          : lang === 'de'
                            ? 'Zu Familien-Favoriten hinzufügen'
                            : 'Add to family favorites'
                      }
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Personal Profile Quick Favorites (Spotify & YouTube) */}
      {(personalSpotifyUrl || personalYoutubeUrl) && activeProfile && (
        <div
          className={
            isViewVisible && mediaSubTab === 'search'
              ? 'np-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-cyan-500/30 px-4 py-2.5'
              : 'hidden'
          }
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            <span>
              {lang === 'de'
                ? `Favoriten von ${activeProfile.displayName || activeProfile.name}`
                : `${activeProfile.displayName || activeProfile.name}'s Favorites`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {personalSpotifyUrl && (
              <button
                type="button"
                onClick={() =>
                  playPreset({
                    id: `profile-sp-${activeProfile.id}`,
                    kind: 'spotify',
                    title: activeProfile.personalSettings?.spotifyLabel || 'Mein Spotify',
                    subtitle: activeProfile.displayName || activeProfile.name,
                    url: personalSpotifyUrl,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                <Disc3 className="h-3.5 w-3.5" />
                <span>{activeProfile.personalSettings?.spotifyLabel || 'Spotify'}</span>
              </button>
            )}
            {personalYoutubeUrl && (
              <button
                type="button"
                onClick={() =>
                  playPreset({
                    id: `profile-yt-${activeProfile.id}`,
                    kind: 'youtube',
                    title: activeProfile.personalSettings?.youtubeLabel || 'Mein YouTube',
                    subtitle: activeProfile.displayName || activeProfile.name,
                    url: personalYoutubeUrl,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                <Tv className="h-3.5 w-3.5" />
                <span>{activeProfile.personalSettings?.youtubeLabel || 'YouTube'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {playerError && isViewVisible && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{playerError}</span>
        </div>
      )}

      {/* Main Content: Player (kept mounted for continuous playback) + Library/Presets Sub-Tab */}
      <div className={isViewVisible ? 'grid grid-cols-1 gap-5' : ''}>
        <div
          className={
            isViewVisible && mediaSubTab === 'player'
              ? 'np-card flex flex-col justify-between rounded-3xl p-4 sm:p-5'
              : 'hidden'
          }
        >
          {activeTab === 'radio' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                <div
                  className={`flex h-16 w-16 items-center justify-center rounded-2xl border ${
                    playingRadio
                      ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  <Radio className={`h-8 w-8 ${playingRadio ? 'animate-pulse' : ''}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold tracking-wider text-cyan-400 uppercase">
                    {playingRadio ? t('media.nowPlaying') : t('media.radio')}
                  </div>
                  <h2 className="truncate text-xl font-bold text-white">
                    {currentMedia?.title ?? (lang === 'de' ? 'Radiosender wählen' : 'Select a Radio Station')}
                  </h2>
                  <p className="truncate text-xs text-slate-400">
                    {currentMedia?.subtitle ?? currentMedia?.url ?? ''}
                  </p>
                </div>
              </div>

              {currentMedia && (
                <audio
                  ref={audioRef}
                  src={currentMedia.url}
                  preload="none"
                  onPlay={() => setPlayingRadio(true)}
                  onPlaying={() => {
                    clearRadioTimers();
                    radioReconnectAttemptsRef.current = 0;
                    setPlayingRadio(true);
                    setPlayerError(null);
                  }}
                  onPause={() => setPlayingRadio(false)}
                  onEnded={() => {
                    setPlayingRadio(false);
                    scheduleRadioReconnect();
                  }}
                  onStalled={() => {
                    if (radioStallTimerRef.current === null && radioSessionActiveRef.current && !userPausedRadioRef.current) {
                      radioStallTimerRef.current = window.setTimeout(() => {
                        radioStallTimerRef.current = null;
                        if (audioRef.current && (audioRef.current.readyState < 3 || audioRef.current.paused)) {
                          scheduleRadioReconnect();
                        }
                      }, 6000);
                    }
                  }}
                  onError={() => {
                    setPlayingRadio(false);
                    if (radioSessionActiveRef.current && !userPausedRadioRef.current) {
                      scheduleRadioReconnect(
                        lang === 'de'
                          ? 'Radio-Stream unterbrochen oder nicht erreichbar.'
                          : 'Radio stream unavailable or blocked by CORS/network.'
                      );
                    } else {
                      setPlayerError('Radio stream unavailable or blocked by CORS/network.');
                    }
                  }}
                />
              )}

              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
                <button
                  type="button"
                  onClick={togglePlayRadio}
                  disabled={!currentMedia}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {playingRadio ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  <span>{playingRadio ? 'Pause' : 'Play'}</span>
                </button>
                <div className="flex flex-1 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !muted;
                      setMuted(next);
                      if (audioRef.current) audioRef.current.muted = next;
                    }}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setVolume(v);
                      setMuted(v === 0);
                      if (audioRef.current) {
                        audioRef.current.volume = v;
                        audioRef.current.muted = v === 0;
                      }
                    }}
                    className="w-full max-w-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'spotify' && (
            <div
              className="space-y-3"
              onMouseDown={() => setEmbedSessionActive(true)}
              onFocus={() => setEmbedSessionActive(true)}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="truncate text-sm font-semibold text-white">
                  {currentMedia?.title ?? 'Spotify Player'}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {backgroundMode === 'stop_on_leave'
                      ? lang === 'de'
                        ? 'Stoppt beim Verlassen'
                        : 'Stops on leave'
                      : backgroundMode === 'background_only'
                        ? lang === 'de'
                          ? 'Hintergrund (ohne Mini-Player)'
                          : 'Background (no mini-player)'
                        : lang === 'de'
                          ? 'Hintergrund + Mini-Player'
                          : 'Background + Mini-Player'}
                  </span>
                  <span className="shrink-0 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    In-App Player
                  </span>
                </div>
              </div>
              {spotifySdkReady && spotifySdkDeviceId && !embedStopped ? (
                <div className="space-y-4 rounded-2xl border border-emerald-500/30 bg-slate-950/80 p-4 sm:p-5">
                  <div className="flex items-center gap-4">
                    {spotifySdkTrack?.artwork ? (
                      <img
                        src={spotifySdkTrack.artwork}
                        alt=""
                        className="h-16 w-16 shrink-0 rounded-xl border border-slate-800 object-cover"
                      />
                    ) : (
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
                        <Disc3 className={`h-8 w-8 ${!spotifySdkPaused ? 'animate-spin' : ''}`} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                        Spotify Web Playback SDK · {lang === 'de' ? 'Volltrack aktiv' : 'Full Track Active'}
                      </div>
                      <div className="truncate text-base font-bold text-white">
                        {spotifySdkTrack?.name || currentMedia?.title || 'Spotify'}
                      </div>
                      <div className="truncate text-xs text-slate-400">
                        {spotifySdkTrack?.artists || currentMedia?.subtitle || ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => void spotifySdkPlayerRef.current?.togglePlay()}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      {spotifySdkPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      <span>{spotifySdkPaused ? 'Play' : 'Pause'}</span>
                    </button>
                    <div className="flex flex-1 items-center justify-end gap-2">
                      <Volume2 className="h-4 w-4 text-slate-400" />
                      <input
                        type="range"
                        aria-label="Spotify Volume"
                        min={0}
                        max={1}
                        step={0.05}
                        value={volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setVolume(v);
                          void spotifySdkPlayerRef.current?.setVolume(v);
                        }}
                        className="w-full max-w-[160px] accent-emerald-400"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                spotifyEmbed &&
                !embedStopped &&
                (spotifyUri && !spotifyApiFallback ? (
                  <div
                    ref={spotifyHostRef}
                    className="min-h-[430px] w-full overflow-hidden rounded-2xl border border-slate-800 bg-slate-950"
                  />
                ) : (
                  <iframe
                    ref={spotifyIframeRef}
                    key={spotifyEmbed}
                    title={currentMedia?.title ?? 'Spotify'}
                    src={spotifyEmbed}
                    width="100%"
                    height="430"
                    allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                    loading="eager"
                    className="rounded-2xl border border-slate-800 bg-slate-950"
                  />
                ))
              )}

              {/* Compact 1-Line Info Badge only when SDK is NOT active and HTTPS/DRM preview applies */}
              {!spotifySdkReady && spotifyEmbed && !embedStopped && (insecureContext || spotifyPreviewOnly) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="truncate">
                      {insecureContext
                        ? lang === 'de'
                          ? 'Embed-Vorschau (für Volltracks/SDK per HTTPS oder localhost öffnen)'
                          : 'Embed preview (open via HTTPS or localhost for full-track SDK)'
                        : lang === 'de'
                          ? '30s-Vorschau aktiv — in Spotify anmelden oder neu laden'
                          : '30s preview — sign in to Spotify or reload'}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void loadLibraries(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-slate-950/70 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>{lang === 'de' ? 'Neu laden' : 'Reload'}</span>
                    </button>
                    {spotifyUri && (
                      <a
                        href={`https://open.spotify.com/${spotifyUri.split(':')[1]}/${spotifyUri.split(':')[2]}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 hover:border-emerald-500/40"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Spotify</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'youtube' && (
            <div
              className="space-y-3"
              onMouseDown={() => setEmbedSessionActive(true)}
              onFocus={() => setEmbedSessionActive(true)}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="truncate text-sm font-semibold text-white">
                  {currentMedia?.title ?? 'YouTube Player'}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {backgroundMode === 'stop_on_leave'
                      ? lang === 'de'
                        ? 'Stoppt beim Verlassen'
                        : 'Stops on leave'
                      : backgroundMode === 'background_only'
                        ? lang === 'de'
                          ? 'Hintergrund (ohne Mini-Player)'
                          : 'Background (no mini-player)'
                        : lang === 'de'
                          ? 'Hintergrund + Mini-Player'
                          : 'Background + Mini-Player'}
                  </span>
                  <span className="shrink-0 rounded-lg bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                    In-App Player
                  </span>
                </div>
              </div>
              {youtubeEmbed && !embedStopped && (
                <>
                  <div className="aspect-video w-full overflow-hidden rounded-2xl border border-slate-800 bg-black">
                    <iframe
                      ref={youtubeIframeRef}
                      key={youtubeEmbed}
                      title={currentMedia?.title ?? 'YouTube'}
                      src={youtubeEmbed}
                      onLoad={initYouTubeIframeBridge}
                      className="h-full w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={togglePlayActive}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                    >
                      {playingYouTube ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{playingYouTube ? 'Pause' : 'Play'}</span>
                    </button>
                    <div className="flex flex-1 items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleMuteActive}
                        aria-label={muted ? 'Unmute' : 'Mute'}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                      </button>
                      <input
                        type="range"
                        aria-label={lang === 'de' ? 'YouTube-Lautstärke' : 'YouTube Volume'}
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => changeVolumeActive(Number(e.target.value))}
                        className="w-full max-w-xs accent-cyan-400"
                      />
                      <span className="w-9 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                        {muted ? '0%' : `${Math.round(volume * 100)}%`}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Library & Saved Playlists Sub-Tab */}
        <div
          className={
            isViewVisible && mediaSubTab === 'library'
              ? 'np-card space-y-4 rounded-3xl p-4 sm:p-5'
              : 'hidden'
          }
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
              {activeTab !== 'radio' && (
                <button
                  type="button"
                  onClick={() => setRightPanelTab('library')}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1 font-semibold ${
                    rightPanelTab === 'library' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Library className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Bibliothek' : 'Library'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setRightPanelTab('presets')}
                className={`min-h-[34px] rounded-lg px-3 py-1 font-semibold ${
                  rightPanelTab === 'presets' || activeTab === 'radio'
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('media.presets')} ({savedForTab.length})
              </button>
            </div>

            {activeTab !== 'radio' && rightPanelTab === 'library' && (
              <button
                type="button"
                onClick={() => void loadLibraries(true)}
                disabled={loadingLib}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:text-cyan-300"
                title={t('action.refresh')}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingLib ? 'animate-spin' : ''}`} />
                <span>{t('action.refresh')}</span>
              </button>
            )}
          </div>

          {/* Active Profile & Account Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              {activeProfile ? (
                <>
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/15 text-xs">
                    {activeProfile.avatar || <User className="h-3.5 w-3.5 text-cyan-300" />}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">{activeProfileName}</div>
                    {activeTab !== 'radio' && (
                      <div className="truncate text-[10px] text-slate-400">
                        {activeTab === 'spotify'
                          ? spotifyAccountConnected
                            ? `Spotify${spotifyAccountLabel ? ` · ${spotifyAccountLabel}` : spotifyProfileProvider ? ` · ${spotifyProfileProvider[0].toUpperCase()}${spotifyProfileProvider.slice(1)}` : ''} · ${lang === 'de' ? 'Angemeldet' : 'Signed in'}`
                            : lang === 'de'
                              ? 'Spotify nicht verbunden'
                              : 'Spotify not connected'
                          : youtubeAccountConnected
                            ? `YouTube${youtubeAccountLabel ? ` · ${youtubeAccountLabel}` : ''} · ${lang === 'de' ? 'Angemeldet' : 'Signed in'}`
                            : lang === 'de'
                              ? 'YouTube nicht verbunden'
                              : 'YouTube not connected'}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <User className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-300">
                      {lang === 'de' ? 'Familien-Ansicht' : 'Family View'}
                    </div>
                    {activeTab !== 'radio' && (
                      <div className="truncate text-[10px] text-slate-400">
                        {activeConnected
                          ? `${activeTab === 'spotify' ? 'Spotify' : 'YouTube'}${activeAccountLabel ? ` · ${activeAccountLabel}` : ''} · ${lang === 'de' ? 'Angemeldet' : 'Signed in'}`
                          : activeTab === 'spotify'
                            ? lang === 'de'
                              ? 'Spotify nicht verbunden'
                              : 'Spotify not connected'
                            : lang === 'de'
                              ? 'YouTube nicht verbunden'
                              : 'YouTube not connected'}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {activeProfile && onOpenMyProfile && (
              <button
                type="button"
                onClick={onOpenMyProfile}
                className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                  activeTab !== 'radio' && !activeConnected
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                {activeTab !== 'radio' && !activeConnected
                  ? lang === 'de'
                    ? 'Im Profil verbinden →'
                    : 'Connect in Profile →'
                  : lang === 'de'
                    ? 'Profil-Konto'
                    : 'Profile Account'}
              </button>
            )}
          </div>

          {activeTab !== 'radio' && rightPanelTab === 'library' ? (
            <div className="max-h-[540px] space-y-3 overflow-y-auto pr-1">
              {activeLibrary?.error && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{activeLibrary.error}</span>
                </div>
              )}
              {/* Live Library Filter Input */}
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={libraryFilter}
                  onChange={(e) => setLibraryFilter(e.target.value)}
                  placeholder={lang === 'de' ? 'Bibliothek filtern…' : 'Filter library…'}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder-slate-500"
                />
              </div>

              {activeLibrary?.connected && activeLibrary.sections.length > 0 &&
                activeLibrary.sections.map((section) => {
                  const lf = libraryFilter.trim().toLowerCase();
                  const visibleItems = lf
                    ? section.items.filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                    : section.items;
                  if (visibleItems.length === 0) return null;
                  return (
                    <div key={section.id} className="space-y-2">
                      <div className="text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
                        {section.title}
                      </div>
                      <div className="space-y-1.5">
                        {visibleItems.map((item) => (
                          <div
                            key={item.id}
                            onClick={() =>
                              playPreset({
                                id: item.id,
                                kind: item.kind,
                                title: item.title,
                                subtitle: item.subtitle,
                                url: item.url,
                              })
                            }
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-2.5 transition ${
                              currentMedia?.url === item.url
                                ? 'border-cyan-500/50 bg-cyan-500/10'
                                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {item.artwork && (
                                <img src={item.artwork} alt={item.title} className="h-9 w-9 shrink-0 rounded-lg object-cover" loading="lazy" />
                              )}
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-white">{item.title}</div>
                                {item.subtitle && <div className="truncate text-[10px] text-slate-400">{item.subtitle}</div>}
                              </div>
                            </div>
                            <Play className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

              {/* Personal Profile Library & Family Favorites (filterable) */}
              {(() => {
                const lf = libraryFilter.trim().toLowerCase();
                const personalCombined = [
                  ...(profileStartPreset ? [profileStartPreset] : []),
                  ...personalPresetsForTab,
                ];
                const personalFiltered = lf
                  ? personalCombined.filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                  : personalCombined;
                const familyFiltered = lf
                  ? familyPresetsForTab.filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                  : familyPresetsForTab;
                const starterFiltered = lf
                  ? STARTER_PRESETS[activeTab].filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                  : STARTER_PRESETS[activeTab];
                return (
                  <div className="space-y-3">
                    {activeProfile && personalFiltered.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
                          <User className="h-3 w-3" />
                          <span>
                            {lang === 'de'
                              ? `Bibliothek von ${activeProfileName}`
                              : `${activeProfileName}'s Library`}
                          </span>
                        </div>
                        {personalFiltered.map((item) => {
                          const isProfileStart = item.id === profileStartPreset?.id;
                          return (
                            <div
                              key={item.id}
                              onClick={() => playPreset(item)}
                              className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-2.5 transition ${
                                currentMedia?.url === item.url
                                  ? 'border-cyan-500/50 bg-cyan-500/10'
                                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold text-white">{item.title}</span>
                                  {isProfileStart && (
                                    <span className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                                      {lang === 'de' ? 'Start' : 'Pinned'}
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[10px] text-slate-400">{item.subtitle || item.url}</div>
                              </div>
                              <Play className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {familyFiltered.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                          {lang === 'de' ? 'Familien-Favoriten' : 'Family Favorites'}
                        </div>
                        {familyFiltered.map((item) => (
                          <div
                            key={item.id}
                            onClick={() => playPreset(item)}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-2.5 transition ${
                              currentMedia?.id === item.id
                                ? 'border-cyan-500/50 bg-cyan-500/10'
                                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">{item.title}</div>
                              <div className="truncate text-[10px] text-slate-400">{item.subtitle || item.url}</div>
                            </div>
                            <Play className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                          </div>
                        ))}
                      </div>
                    )}

                    {starterFiltered.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 uppercase">
                          <Sparkles className="h-3 w-3 text-cyan-400" />
                          <span>
                            {activeTab === 'spotify'
                              ? lang === 'de'
                                ? 'Spotify Playlists & Mixe'
                                : 'Spotify Playlists & Mixes'
                              : lang === 'de'
                                ? 'YouTube Live-Streams & Empfehlungen'
                                : 'YouTube Live Streams & Picks'}
                          </span>
                        </div>
                        {starterFiltered.map((item) => (
                          <div
                            key={item.id}
                            onClick={() => playPreset(item)}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                              currentMedia?.url === item.url
                                ? 'border-cyan-500/50 bg-cyan-500/10 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-200 hover:border-cyan-500/40'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium">{item.title}</div>
                              {item.subtitle && <div className="truncate text-[10px] text-slate-400">{item.subtitle}</div>}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleSaveSearchItem(item);
                                }}
                                title={
                                  activeProfile && saveAsPersonal
                                    ? lang === 'de'
                                      ? `Für ${activeProfileName} speichern`
                                      : `Save for ${activeProfileName}`
                                    : lang === 'de'
                                      ? 'Als Familien-Favorit speichern'
                                      : 'Save as family favorite'
                                }
                                className="rounded-md border border-slate-700 bg-slate-800/80 p-1 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                              <Play className="h-3 w-3 text-cyan-400" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          ) : (
            /* Saved Presets & Add New */
            <>
              {activeProfile && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => setPresetScope('all')}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        presetScope === 'all' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lang === 'de' ? 'Meine & Familie' : 'Mine & Family'} ({personalPresetsForTab.length + familyPresetsForTab.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetScope('personal')}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        presetScope === 'personal' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lang === 'de' ? `Nur ${activeProfileName}` : `Only ${activeProfileName}`} ({personalPresetsForTab.length})
                    </button>
                  </div>
                </div>
              )}

              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {profileStartPreset && (
                  <div
                    onClick={() => playPreset(profileStartPreset)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-3 transition ${
                      currentMedia?.url === profileStartPreset.url
                        ? 'border-cyan-500/50 bg-cyan-500/10'
                        : 'border-cyan-500/25 bg-cyan-500/5 hover:border-cyan-500/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">{profileStartPreset.title}</span>
                        <span className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                          {lang === 'de' ? 'Profil-Start' : 'Profile Pin'}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{profileStartPreset.url}</div>
                    </div>
                    {onOpenMyProfile && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenMyProfile();
                        }}
                        className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-white"
                      >
                        {lang === 'de' ? 'Profil' : 'Profile'}
                      </button>
                    )}
                  </div>
                )}

                {savedForTab.map((item) => {
                  const selected = currentMedia?.id === item.id;
                  const isPersonal = Boolean(activeProfile && item.profileId === activeProfile.id);
                  return (
                    <div
                      key={item.id}
                      onClick={() => playPreset(item)}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-3 transition ${
                        selected
                          ? 'border-cyan-500/50 bg-cyan-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-white">{item.title}</span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                              isPersonal
                                ? 'bg-cyan-500/20 text-cyan-200'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {isPersonal ? activeProfileName : lang === 'de' ? 'Familie' : 'Family'}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-slate-400">{item.subtitle || item.url}</div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemove(item.id);
                        }}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}

                {savedForTab.length === 0 && !profileStartPreset && (
                  <div className="rounded-2xl border border-dashed border-slate-800 px-3 py-5 text-center text-xs text-slate-500">
                    {activeProfile && presetScope === 'personal'
                      ? lang === 'de'
                        ? `Noch keine persönlichen Favoriten für ${activeProfileName}.`
                        : `No personal favorites for ${activeProfileName} yet.`
                      : lang === 'de'
                        ? 'Noch keine Favoriten gespeichert.'
                        : 'No favorites saved yet.'}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-300">{t('media.addPreset')}</div>
                  {activeProfile && (
                    <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setSaveAsPersonal(true)}
                        className={`rounded-md px-2 py-0.5 font-semibold transition ${
                          saveAsPersonal ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lang === 'de' ? `Für ${activeProfileName}` : `For ${activeProfileName}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSaveAsPersonal(false)}
                        className={`rounded-md px-2 py-0.5 font-semibold transition ${
                          !saveAsPersonal ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lang === 'de' ? 'Familie' : 'Family'}
                      </button>
                    </div>
                  )}
                </div>
                <input
                  type="text"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder={
                    activeTab === 'radio'
                      ? 'https://stream.example.com/radio.mp3'
                      : activeTab === 'spotify'
                        ? 'https://open.spotify.com/playlist/...'
                        : 'https://www.youtube.com/watch?v=...'
                  }
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={lang === 'de' ? 'Titel (optional – automatisch)' : 'Title (optional – auto)'}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSubtitle}
                    onChange={(e) => setNewSubtitle(e.target.value)}
                    placeholder="Genre / Notiz"
                    className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddPreset()}
                    className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t('action.add')}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
