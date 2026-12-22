import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { secureMediaUrl } from '../secureMediaUrl';
import {
  AlertCircle,
  AlertTriangle,
  Disc3,
  ExternalLink,
  Eye,
  EyeOff,
  Library,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  Star,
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
  SpotifyContextResponse,
  YouTubeSettings,
} from '@shared/types';
import {
  disconnectSpotifyApi,
  disconnectYouTubeApi,
  fetchSpotifyContextApi,
  fetchSpotifyLibraryApi,
  fetchSpotifyTokenApi,
  fetchYouTubeLibraryApi,
  getSpotifyAuthUrlApi,
  resolveMediaUrlApi,
  searchMediaApi,
} from '../api';
import { useI18n } from '../i18n';
import { useMediaPlayback } from '../context/MediaPlaybackContext';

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
  playPrevious: () => void;
  playNext: () => void;
  toggleMute: () => void;
  setVolume: (v: number) => void;
  stopAll: () => void;
  /** Starts a preset (the agent plays a radio station). */
  playPreset: (preset: MediaPreset) => void;
}

interface MediaPlayerViewProps {
  presets: MediaPreset[];
  activeProfile?: FamilyProfile | null;
  guestRadioOnly?: boolean;
  externalPlayRequest?: { kind: 'spotify' | 'youtube'; title: string; url: string; nonce: number } | null;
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

const SPOTIFY_EMBED_TYPES = 'track|album|playlist|artist|episode|show';

/** Parses spotify: URIs and open.spotify.com links (incl. /intl-xx/, /embed/, legacy /user/<name>/playlist/<id>) into { type, id }. */
function parseSpotifyTypeAndId(raw: string): { type: string; id: string } | null {
  try {
    const trimmed = raw.trim();
    // spotify:playlist:ID and legacy spotify:user:NAME:playlist:ID
    const uriMatch = trimmed.match(
      new RegExp(`^spotify:(?:user:[^:]+:)?(${SPOTIFY_EMBED_TYPES}):([a-zA-Z0-9]+)$`, 'i')
    );
    if (uriMatch) return { type: uriMatch[1].toLowerCase(), id: uriMatch[2] };

    const u = new URL(trimmed);
    if (!u.hostname.includes('spotify.com')) return null;
    const cleanPath = u.pathname
      .replace(/^\/intl-[a-z-]+/i, '')
      .replace(/^\/embed/i, '')
      .replace(/^\/user\/[^/]+/i, '');
    const pathMatch = cleanPath.match(new RegExp(`^/(${SPOTIFY_EMBED_TYPES})/([a-zA-Z0-9]+)`, 'i'));
    if (!pathMatch) return null;
    return { type: pathMatch[1].toLowerCase(), id: pathMatch[2] };
  } catch {
    return null;
  }
}

function toSpotifyUri(raw: string): string | null {
  const parsed = parseSpotifyTypeAndId(raw);
  return parsed ? `spotify:${parsed.type}:${parsed.id}` : null;
}

/** Always `https://open.spotify.com/embed/<type>/<id>?utm_source=generator` (never autoplay=1, never /user/... segments). */
function toSpotifyEmbedUrl(raw: string): string | null {
  const parsed = parseSpotifyTypeAndId(raw);
  return parsed
    ? `https://open.spotify.com/embed/${parsed.type}/${parsed.id}?utm_source=generator`
    : null;
}

function toYouTubeEmbedUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const origin =
      typeof window !== 'undefined' && window.location.origin.startsWith('http')
        ? window.location.origin
        : '';
    const applyEmbedParams = (qs: URLSearchParams) => {
      qs.set('enablejsapi', '1');
      qs.set('playsinline', '1');
      qs.set('rel', '0');
      qs.set('modestbranding', '1');
      qs.set('iv_load_policy', '3');
      qs.set('widgetid', '1');
      if (origin) {
        qs.set('origin', origin);
        qs.set('widget_referrer', origin);
      }
    };
    let videoId = '';
    const listId = u.searchParams.get('list') ?? '';
    if (u.hostname.includes('youtu.be')) {
      videoId = u.pathname.replace('/', '').split('/')[0];
    } else if (u.hostname.includes('youtube.com') || u.hostname.includes('youtube-nocookie.com')) {
      if (u.pathname.startsWith('/embed/')) {
        applyEmbedParams(u.searchParams);
        return u.toString();
      }
      if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/live/')) {
        videoId = u.pathname.split('/')[2] ?? '';
      } else {
        videoId = u.searchParams.get('v') ?? '';
      }
    }
    if (videoId) {
      const qs = new URLSearchParams();
      applyEmbedParams(qs);
      if (listId) qs.set('list', listId);
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${qs.toString()}`;
    }
    if (listId) {
      const qs = new URLSearchParams({ list: listId });
      applyEmbedParams(qs);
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
  guestRadioOnly = false,
  externalPlayRequest,
  backgroundMode = 'mini_player',
  isViewVisible = true,
  controllerRef,
  onPlaybackStateChange,
  onSavePresets,
  onOpenMyProfile,
}: MediaPlayerViewProps) {
  const { t, lang } = useI18n();
  const { syncPlaybackState, registerController } = useMediaPlayback();
  const [activeTab, setActiveTab] = useState<'radio' | 'spotify' | 'youtube'>(
    guestRadioOnly ? 'radio' : 'spotify'
  );
  const [rightPanelTab, setRightPanelTab] = useState<'library' | 'presets'>(
    guestRadioOnly ? 'presets' : 'library'
  );
  const [youtubeShowVideo, setYoutubeShowVideo] = useState(true);
  const [libRefreshMessage, setLibRefreshMessage] = useState<string | null>(null);
  const [presetScope, setPresetScope] = useState<'all' | 'personal'>('all');
  const [saveAsPersonal, setSaveAsPersonal] = useState(true);
  const [activePreset, setActivePreset] = useState<MediaPreset | null>(null);

  // Enforce strict Radio-only mode when running in Guest / Family mode
  useEffect(() => {
    if (!guestRadioOnly) return;
    setActiveTab('radio');
    setSearchScope('radio');
    setRightPanelTab('presets');
    if (activePreset && activePreset.kind !== 'radio') {
      setActivePreset(null);
    }
  }, [guestRadioOnly, activePreset]);
  const [playingRadio, setPlayingRadio] = useState(false);
  const [radioSessionActive, setRadioSessionActive] = useState(false);
  const [playingYouTube, setPlayingYouTube] = useState(false);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [youtubeReloadNonce, setYoutubeReloadNonce] = useState(0);
  const youtubeAutoRetryDoneRef = useRef(false);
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
  /** Sender, deren HTTPS-Adresse nicht abspielbar war. */
  const httpOnlyStreamsRef = useRef(new Set<string>());
  const streamUrl = (url: string) => (httpOnlyStreamsRef.current.has(url) ? url : secureMediaUrl(url));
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
  const [hasSpotifyAccessToken, setHasSpotifyAccessToken] = useState(false);
  const [spotifySdkReady, setSpotifySdkReady] = useState(false);
  const [spotifySdkConnecting, setSpotifySdkConnecting] = useState(false);
  const [spotifySdkDeviceId, setSpotifySdkDeviceId] = useState<string | null>(null);
  const [spotifySdkPaused, setSpotifySdkPaused] = useState(true);
  const [spotifySdkPositionMs, setSpotifySdkPositionMs] = useState(0);
  const [spotifySdkDurationMs, setSpotifySdkDurationMs] = useState(0);
  const [spotifySdkError, setSpotifySdkError] = useState<string | null>(null);
  const [spotifySdkAuthError, setSpotifySdkAuthError] = useState(false);
  const [spotifySdkTrack, setSpotifySdkTrack] = useState<{
    uri?: string;
    name: string;
    artists: string;
    albumName?: string;
    artwork?: string;
  } | null>(null);
  const [spotifyContext, setSpotifyContext] = useState<SpotifyContextResponse | null>(null);
  const [loadingSpotifyContext, setLoadingSpotifyContext] = useState(false);
  const spotifySdkPlayerRef = useRef<{
    connect: () => Promise<boolean>;
    disconnect: () => void;
    pause: () => Promise<void>;
    resume: () => Promise<void>;
    togglePlay: () => Promise<void>;
    previousTrack: () => Promise<void>;
    nextTrack: () => Promise<void>;
    seek: (positionMs: number) => Promise<void>;
    setVolume: (v: number) => Promise<void>;
    activateElement?: () => Promise<void>;
  } | null>(null);
  const spotifySdkTokenRef = useRef<string | null>(null);

  const [spotifyDisconnectedLocally, setSpotifyDisconnectedLocally] = useState(false);

  const handleReconnectSpotify = async () => {
    setPlayerError(null);
    const redirectUri = `${window.location.origin}/api/spotify/callback`;
    const res: { ok: boolean; authUrl?: string; error?: string } = await getSpotifyAuthUrlApi({
      redirectUri,
      profileId: activeProfile?.id,
    }).catch(() => ({
      ok: false,
      error: 'Spotify OAuth konnte nicht gestartet werden.',
    }));
    if (!res.ok || !res.authUrl) {
      setPlayerError(
        res.error ||
          (lang === 'de'
            ? 'Spotify Client ID/Secret zuerst in deinen Profil-Einstellungen hinterlegen.'
            : 'Configure Spotify Client ID/Secret in your profile settings first.')
      );
      return;
    }
    const popup = window.open(res.authUrl, 'onehome-spotify-oauth', 'width=520,height=720');
    if (popup) {
      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll);
          void loadLibraries(true);
        }
      }, 700);
    } else {
      window.location.href = res.authUrl;
    }
  };

  const handleDisconnectActiveService = async () => {
    if (activeTab === 'spotify') {
      await disconnectSpotifyApi(activeProfile?.id);
      spotifySdkPlayerRef.current?.disconnect();
      spotifySdkPlayerRef.current = null;
      spotifySdkTokenRef.current = null;
      setSpotifySdkReady(false);
      setSpotifySdkDeviceId(null);
      setSpotifyDisconnectedLocally(true);
      setSpotifyLib({ ok: true, connected: false, configured: false, sections: [] });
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
    const pid = activeProfile?.id;
    setLoadingLib(true);
    try {
      const [sp, yt, tok] = await Promise.all([
        pid
          ? fetchSpotifyLibraryApi(pid).catch(() => null)
          : Promise.resolve<MediaLibraryResponse>({ ok: true, connected: false, configured: false, sections: [] }),
        fetchYouTubeLibraryApi().catch(() => null),
        pid
          ? fetchSpotifyTokenApi(pid).catch(() => null)
          : Promise.resolve<{ ok: boolean; connected: boolean; accessToken?: string }>({ ok: true, connected: false }),
      ]);
      // Guard against stale async responses after switching profile or entering Guest mode
      if (activeProfileIdRef.current !== pid) return;
      if (sp) {
        setSpotifyLib(sp);
        if (sp.connected) setSpotifyDisconnectedLocally(false);
      } else {
        setSpotifyLib({ ok: true, connected: false, configured: false, sections: [] });
      }
      if (yt) setYoutubeLib(yt);
      if (tok?.connected && tok.accessToken) {
        spotifySdkTokenRef.current = tok.accessToken;
        setHasSpotifyAccessToken(true);
      } else {
        spotifySdkTokenRef.current = null;
        setHasSpotifyAccessToken(false);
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
  }, [lang, activeProfile?.id]);

  const hasSpotifyProfileAuth = Boolean(
    activeProfile?.personalSettings?.hasSpotifyLibraryAuth || hasSpotifyAccessToken
  );
  const activeProfileIdRef = useRef<string | undefined>(activeProfile?.id);
  activeProfileIdRef.current = activeProfile?.id;
  const langRef = useRef(lang);
  langRef.current = lang;

  // Initialize Spotify Web Playback SDK reliably once per authorized profile (never cancelled by library refreshes, never auto-plays on load)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!hasSpotifyProfileAuth) {
      setSpotifySdkConnecting(false);
      return;
    }
    if (!window.isSecureContext) {
      setSpotifySdkConnecting(false);
      setSpotifySdkReady(false);
      setSpotifySdkAuthError(false);
      setSpotifySdkError(
        langRef.current === 'de'
          ? 'Spotify Web Playback SDK erfordert HTTPS (OneHome über https:// öffnen).'
          : 'Spotify Web Playback SDK requires HTTPS (open OneHome via https://).'
      );
      return;
    }

    let disposed = false;
    setSpotifySdkConnecting(true);
    setSpotifySdkError(null);
    setSpotifySdkAuthError(false);

    const initPlayer = () => {
      if (disposed) return;
      if (spotifySdkPlayerRef.current) {
        try {
          spotifySdkPlayerRef.current.disconnect();
        } catch {
          // ignore
        }
        spotifySdkPlayerRef.current = null;
      }
      const SpotifyGlobal = (window as unknown as {
        Spotify?: {
          Player: new (opts: {
            name: string;
            getOAuthToken: (cb: (token: string) => void) => void;
            volume?: number;
          }) => {
            connect: () => Promise<boolean>;
            disconnect: () => void;
            pause: () => Promise<void>;
            resume: () => Promise<void>;
            togglePlay: () => Promise<void>;
            previousTrack: () => Promise<void>;
            nextTrack: () => Promise<void>;
            seek: (positionMs: number) => Promise<void>;
            setVolume: (v: number) => Promise<void>;
            activateElement?: () => Promise<void>;
            addListener: (ev: string, cb: (data: unknown) => void) => void;
          };
        };
      }).Spotify;
      if (!SpotifyGlobal?.Player) return;

      const player = new SpotifyGlobal.Player({
        name: 'OneHome Hub',
        getOAuthToken: (cb) => {
          void fetchSpotifyTokenApi(activeProfileIdRef.current).then((r) => {
            if (r.connected && r.accessToken) {
              spotifySdkTokenRef.current = r.accessToken;
              cb(r.accessToken);
            } else if (spotifySdkTokenRef.current) {
              cb(spotifySdkTokenRef.current);
            } else if (!disposed) {
              setSpotifySdkConnecting(false);
              setSpotifySdkReady(false);
              setSpotifySdkAuthError(true);
              setSpotifySdkError(
                langRef.current === 'de'
                  ? 'Spotify-Freigabe im Profil erneuern (kein aktiver Token).'
                  : 'Renew Spotify authorization in your profile (no active token).'
              );
            }
          });
        },
        volume: 0.75,
      });

      player.addListener('ready', (data) => {
        const devId = (data as { device_id?: string })?.device_id;
        if (devId && !disposed) {
          setSpotifySdkDeviceId(devId);
          setSpotifySdkReady(true);
          setSpotifySdkConnecting(false);
          setSpotifySdkError(null);
          setSpotifySdkAuthError(false);
          setSpotifyPreviewOnly(false);
        }
      });
      player.addListener('not_ready', () => {
        if (!disposed) {
          setSpotifySdkReady(false);
          setSpotifySdkConnecting(false);
        }
      });
      player.addListener('initialization_error', (data) => {
        if (!disposed) {
          const msg = (data as { message?: string })?.message;
          setSpotifySdkReady(false);
          setSpotifySdkConnecting(false);
          setSpotifySdkAuthError(false);
          setSpotifySdkError(
            langRef.current === 'de'
              ? `Spotify SDK konnte nicht initialisiert werden (${msg || 'Browser/DRM nicht unterstützt'}).`
              : `Spotify SDK failed to initialize (${msg || 'Browser/DRM unsupported'}).`
          );
        }
      });
      player.addListener('authentication_error', () => {
        if (!disposed) {
          setSpotifySdkReady(false);
          setSpotifySdkConnecting(false);
          setSpotifySdkAuthError(true);
          setSpotifySdkError(
            langRef.current === 'de'
              ? 'Spotify-Freigabe im Profil erneuern (Streaming-Berechtigung erforderlich).'
              : 'Renew Spotify authorization in your profile (streaming scope required).'
          );
        }
      });
      player.addListener('account_error', () => {
        if (!disposed) {
          setSpotifySdkReady(false);
          setSpotifySdkConnecting(false);
          setSpotifySdkAuthError(false);
          setSpotifySdkError(
            langRef.current === 'de'
              ? 'Spotify Web Playback SDK erfordert ein Spotify-Premium-Konto.'
              : 'Spotify Web Playback SDK requires a Spotify Premium account.'
          );
        }
      });
      player.addListener('playback_error', (data) => {
        if (!disposed) {
          const msg = (data as { message?: string })?.message;
          setSpotifySdkError(
            langRef.current === 'de'
              ? `Spotify-Wiedergabefehler${msg ? `: ${msg}` : ''}`
              : `Spotify playback error${msg ? `: ${msg}` : ''}`
          );
        }
      });
      player.addListener('player_state_changed', (state) => {
        if (disposed || !state) return;
        const st = state as {
          paused?: boolean;
          position?: number;
          duration?: number;
          track_window?: {
            current_track?: {
              uri?: string;
              name?: string;
              artists?: Array<{ name?: string }>;
              album?: { name?: string; images?: Array<{ url?: string }> };
            };
          };
        };
        const isPaused = Boolean(st.paused);
        setSpotifySdkPaused(isPaused);
        setPlayingSpotify(!isPaused);
        if (!isPaused) setEmbedSessionActive(true);
        if (typeof st.position === 'number') setSpotifySdkPositionMs(st.position);
        if (typeof st.duration === 'number') setSpotifySdkDurationMs(st.duration);
        const tr = st.track_window?.current_track;
        if (tr?.name) {
          setSpotifySdkTrack({
            uri: tr.uri,
            name: tr.name,
            artists: (tr.artists ?? []).map((a) => a.name).filter(Boolean).join(', '),
            albumName: tr.album?.name,
            artwork: tr.album?.images?.[0]?.url,
          });
        }
      });

      spotifySdkPlayerRef.current = player;
      void player.connect().then((ok) => {
        if (!ok && !disposed) {
          setSpotifySdkConnecting(false);
          setSpotifySdkError(
            langRef.current === 'de'
              ? 'Verbindung zum Spotify Web Playback SDK fehlgeschlagen.'
              : 'Failed to connect to Spotify Web Playback SDK.'
          );
        }
      });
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
        script.onerror = () => {
          if (!disposed) {
            setSpotifySdkConnecting(false);
            setSpotifySdkError(
              langRef.current === 'de'
                ? 'Spotify Web Playback SDK Skript konnte nicht geladen werden.'
                : 'Could not load Spotify Web Playback SDK script.'
            );
          }
        };
        document.body.appendChild(script);
      }
    }

    return () => {
      disposed = true;
      if (spotifySdkPlayerRef.current) {
        try {
          spotifySdkPlayerRef.current.disconnect();
        } catch {
          // ignore
        }
        spotifySdkPlayerRef.current = null;
      }
      setSpotifySdkReady(false);
      setSpotifySdkDeviceId(null);
      setSpotifySdkConnecting(false);
    };
  }, [hasSpotifyProfileAuth, activeProfile?.id]);

  // Smooth 1s progress ticker while Spotify Web Playback SDK is actively playing
  useEffect(() => {
    if (!spotifySdkReady || spotifySdkPaused || spotifySdkDurationMs <= 0) return;
    const id = window.setInterval(() => {
      setSpotifySdkPositionMs((prev) => Math.min(spotifySdkDurationMs, prev + 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [spotifySdkReady, spotifySdkPaused, spotifySdkDurationMs]);

  const startSpotifySdkPlayback = useCallback(
    async (uri: string, offset?: { position?: number; uri?: string }) => {
      if (!spotifySdkReady || !spotifySdkDeviceId) return false;
      try {
        await spotifySdkPlayerRef.current?.activateElement?.();
      } catch {
        // optional
      }
      let token = spotifySdkTokenRef.current;
      if (!token) {
        const tokRes = await fetchSpotifyTokenApi(activeProfile?.id).catch(() => null);
        if (tokRes?.connected && tokRes.accessToken) {
          token = tokRes.accessToken;
          spotifySdkTokenRef.current = token;
        }
      }
      if (!token) return false;

      const isTrack = uri.startsWith('spotify:track:') || uri.startsWith('spotify:episode:');
      const body: Record<string, unknown> = isTrack
        ? { uris: [uri] }
        : typeof offset?.position === 'number'
          ? { context_uri: uri, offset: { position: offset.position } }
          : offset?.uri
            ? { context_uri: uri, offset: { uri: offset.uri } }
            : { context_uri: uri };

      const doPlay = async (bearer: string) =>
        fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(spotifySdkDeviceId)}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });

      try {
        let res = await doPlay(token);
        if (res.status === 401) {
          const refreshed = await fetchSpotifyTokenApi(activeProfile?.id).catch(() => null);
          if (refreshed?.connected && refreshed.accessToken) {
            spotifySdkTokenRef.current = refreshed.accessToken;
            res = await doPlay(refreshed.accessToken);
          }
        }
        if (res.status === 403) {
          setSpotifySdkAuthError(true);
          setSpotifySdkError(
            lang === 'de'
              ? 'Spotify-Freigabe im Profil erneuern (Streaming-Berechtigung erforderlich).'
              : 'Renew Spotify authorization in your profile (streaming scope required).'
          );
          return false;
        }
        if (res.ok || res.status === 204) {
          setSpotifySdkError(null);
          setSpotifySdkPaused(false);
          setPlayingSpotify(true);
          setEmbedSessionActive(true);
          return true;
        }
      } catch {
        // ignore network errors
      }
      return false;
    },
    [spotifySdkReady, spotifySdkDeviceId, activeProfile?.id, lang]
  );

  const setLibRefreshStatus = (msg: string) => {
    setLibRefreshMessage(msg);
    window.setTimeout(() => setLibRefreshMessage(null), 3500);
  };

  useEffect(() => {
    // Strictly clear ALL cached per-profile Spotify library, search, and SDK state immediately on profile switch or Guest mode
    spotifySdkTokenRef.current = null;
    setSpotifyLib(null);
    setSearchResults([]);
    setSearchWarnings([]);
    setLibraryFilter('');
    setActivePreset((prev) => (prev?.kind === 'spotify' ? null : prev));
    setSpotifyDisconnectedLocally(false);
    setHasSpotifyAccessToken(false);
    setSpotifySdkPaused(true);
    setSpotifySdkPositionMs(0);
    setSpotifySdkDurationMs(0);
    setSpotifySdkTrack(null);
    setSpotifySdkError(null);
    setSpotifySdkAuthError(false);
    setSpotifyContext(null);
    void loadLibraries(false);
  }, [loadLibraries, activeProfile?.id]);

  useEffect(() => {
    if (isViewVisible && activeTab === 'spotify') {
      void loadLibraries(false);
    }
  }, [isViewVisible, activeTab, loadLibraries]);

  const profileSpotifyConnected = Boolean(
    !spotifyDisconnectedLocally && activeProfile?.personalSettings?.spotifyConnected
  );
  const profileHasSpotifyCreds = Boolean(
    activeProfile?.personalSettings?.spotifyClientId?.trim() &&
      activeProfile?.personalSettings?.hasSpotifyClientSecret
  );
  const spotifyConfigured = Boolean(
    !spotifyDisconnectedLocally &&
      (spotifyLib?.connected ||
        spotifyLib?.configured ||
        profileHasSpotifyCreds ||
        profileSpotifyConnected)
  );
  // Connected when active profile has Spotify linked (OAuth, API creds, or profile account flag)
  const spotifyAccountConnected = Boolean(
    !spotifyDisconnectedLocally &&
      (spotifyLib?.connected || profileSpotifyConnected || profileHasSpotifyCreds)
  );
  const youtubeAccountConnected = Boolean(youtubeLib?.connected || youtubeProfileConnected);
  const spotifyAccountLabel = spotifyAccountConnected
    ? spotifyLib?.accountName ||
      activeProfile?.personalSettings?.spotifyDisplayName ||
      activeProfileName
    : '';
  const youtubeAccountLabel =
    youtubeLib?.accountName || (youtubeProfileConnected ? activeProfileName : '');

  // Clear stale Spotify error banner automatically once connected
  useEffect(() => {
    if (spotifyLib?.connected && playerError && /spotify/i.test(playerError)) {
      setPlayerError(null);
    }
  }, [spotifyLib?.connected, playerError]);

  const personalPresetsForTab = useMemo(
    () =>
      activeProfile
        ? presets.filter((p) => p.kind === activeTab && p.profileId === activeProfile.id)
        : [],
    [presets, activeTab, activeProfile]
  );

  const familyPresetsForTab = useMemo(
    () =>
      activeTab === 'spotify'
        ? []
        : presets.filter((p) => p.kind === activeTab && !p.profileId),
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
    return null;
  }, [activePreset, activeTab, activeProfile?.id]);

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

  const mapYouTubeErrorCode = useCallback(
    (code: number): string => {
      if (code === 2) {
        return lang === 'de'
          ? 'Ungültige YouTube-Video- oder Playlist-ID.'
          : 'Invalid YouTube video or playlist ID.';
      }
      if (code === 5) {
        return lang === 'de'
          ? 'HTML5-Player-Fehler bei YouTube. Stream wurde unterbrochen.'
          : 'YouTube HTML5 player error. Stream was interrupted.';
      }
      if (code === 100) {
        return lang === 'de'
          ? 'YouTube-Video wurde nicht gefunden oder ist privat.'
          : 'YouTube video not found or marked private.';
      }
      if (code === 101 || code === 150) {
        return lang === 'de'
          ? 'Dieses YouTube-Video darf vom Anbieter nicht eingebettet werden.'
          : 'The video owner does not allow embedded playback.';
      }
      if (code === 153) {
        return lang === 'de'
          ? 'YouTube hat die Einbettung wegen fehlender/abgelehnter Referrer-Prüfung blockiert.'
          : 'YouTube blocked embedding due to referrer verification (Error 153).';
      }
      return lang === 'de'
        ? `YouTube-Wiedergabefehler (Code ${code}).`
        : `YouTube playback error (code ${code}).`;
    },
    [lang]
  );

  const retryYouTubeStream = useCallback(() => {
    setYoutubeError(null);
    setPlayingYouTube(false);
    setEmbedStopped(false);
    setEmbedSessionActive(true);
    setYoutubeReloadNonce((n) => n + 1);
  }, []);

  const initYouTubeIframeBridge = useCallback(() => {
    const win = youtubeIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'], id: 1, channel: 'widget' }), '*');
      win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), '*');
      win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'], id: 1, channel: 'widget' }), '*');
    } catch {
      // ignore cross-origin postMessage errors
    }
    const syncInitialVolume = () => {
      // Nicht blind unMute() vor User-Geste senden (Chromium pausiert sonst Autoplay-Streams).
      if (muted || volume === 0) {
        sendYouTubeCmd('mute');
      } else {
        sendYouTubeCmd('setVolume', [Math.round(volume * 100)]);
      }
    };
    window.setTimeout(syncInitialVolume, 350);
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
        info?: { playerState?: number; muted?: boolean; volume?: number; playerError?: number } | number;
      };
      if (msg.event === 'onReady') {
        setYoutubeError(null);
        youtubeAutoRetryDoneRef.current = false;
        return;
      }
      if (msg.event === 'onError' && typeof msg.info === 'number') {
        setPlayingYouTube(false);
        if (msg.info === 5 && !youtubeAutoRetryDoneRef.current) {
          youtubeAutoRetryDoneRef.current = true;
          window.setTimeout(() => setYoutubeReloadNonce((n) => n + 1), 800);
          return;
        }
        setYoutubeError(mapYouTubeErrorCode(msg.info));
        return;
      }
      if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        if (msg.info === 1) {
          setPlayingYouTube(true);
          setYoutubeError(null);
          youtubeAutoRetryDoneRef.current = false;
        } else if (msg.info === 2 || msg.info === 0) {
          setPlayingYouTube(false);
        }
        return;
      }
      if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
        if (typeof msg.info.playerState === 'number') {
          if (msg.info.playerState === 1) {
            setPlayingYouTube(true);
            setYoutubeError(null);
          } else if (msg.info.playerState === 2 || msg.info.playerState === 0) {
            setPlayingYouTube(false);
          }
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
  }, [activeTab, mapYouTubeErrorCode]);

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

  const stopRadioCompletely = useCallback(() => {
    userPausedRadioRef.current = true;
    clearRadioTimers();
    const el = audioRef.current;
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore audio teardown errors
      }
    }
    setPlayingRadio(false);
    setRadioSessionActive(false);
  }, [clearRadioTimers]);

  const stopSpotifyCompletely = useCallback(() => {
    // Explicitly pause Spotify Web Playback SDK (never togglePlay!)
    if (spotifySdkPlayerRef.current) {
      try {
        void spotifySdkPlayerRef.current.pause();
      } catch {
        // ignore
      }
      setSpotifySdkPaused(true);
    }
    if (spotifySdkTokenRef.current && spotifySdkDeviceId) {
      void fetch(
        `https://api.spotify.com/v1/me/player/pause?device_id=${encodeURIComponent(spotifySdkDeviceId)}`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${spotifySdkTokenRef.current}` },
        }
      ).catch(() => {});
    }
    // Destroy Spotify IFrame API controller & remove iframe from DOM immediately
    if (spotifyControllerRef.current) {
      try {
        spotifyControllerRef.current.pause?.();
        spotifyControllerRef.current.destroy?.();
      } catch {
        // ignore
      }
      spotifyControllerRef.current = null;
      spotifyLoadedUriRef.current = null;
    }
    if (spotifyHostRef.current) {
      spotifyHostRef.current.innerHTML = '';
    }
    if (spotifyIframeRef.current) {
      try {
        spotifyIframeRef.current.src = 'about:blank';
      } catch {
        // ignore
      }
    }
    setPlayingSpotify(false);
    setSpotifyControlReady(false);
  }, [spotifySdkDeviceId]);

  const stopYouTubeCompletely = useCallback(() => {
    sendYouTubeCmd('stopVideo');
    setPlayingYouTube(false);
    setYoutubeError(null);
    youtubeAutoRetryDoneRef.current = false;
  }, [sendYouTubeCmd]);

  const playPreset = (preset: MediaPreset) => {
    clearRadioTimers();
    radioReconnectAttemptsRef.current = 0;
    setPlayerError(null);
    setYoutubeError(null);
    youtubeAutoRetryDoneRef.current = false;
    if (preset.kind === 'radio') {
      stopSpotifyCompletely();
      stopYouTubeCompletely();
      setActiveTab('radio');
      setActivePreset(preset);
      setEmbedStopped(true);
      setEmbedSessionActive(false);
      userPausedRadioRef.current = false;
      setRadioSessionActive(true);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.src = streamUrl(preset.url);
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
    } else if (preset.kind === 'spotify') {
      stopRadioCompletely();
      stopYouTubeCompletely();
      setActiveTab('spotify');
      setActivePreset(preset);
      setEmbedStopped(false);
      const uri = toSpotifyUri(preset.url);
      if (uri && (hasSpotifyProfileAuth || spotifySdkReady)) {
        // Load cover + clickable tracklist in parallel
        setLoadingSpotifyContext(true);
        void fetchSpotifyContextApi(uri, activeProfile?.id)
          .then((ctx) => setSpotifyContext(ctx))
          .finally(() => setLoadingSpotifyContext(false));
        if (spotifySdkReady && spotifySdkDeviceId) {
          // Explicit user click => start full-length playback via Web Playback SDK
          void startSpotifySdkPlayback(uri);
        } else {
          setEmbedSessionActive(false);
        }
      } else {
        setSpotifyContext(null);
        setEmbedSessionActive(false);
      }
    } else {
      stopRadioCompletely();
      stopSpotifyCompletely();
      setActiveTab('youtube');
      setActivePreset(preset);
      setEmbedStopped(false);
      setEmbedSessionActive(false);
      setPlayingYouTube(false);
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
      stopSpotifyCompletely();
      stopYouTubeCompletely();
      userPausedRadioRef.current = false;
      clearRadioTimers();
      radioReconnectAttemptsRef.current = 0;
      setPlayerError(null);
      setEmbedStopped(true);
      setEmbedSessionActive(false);
      setRadioSessionActive(true);
      if (currentMedia?.url && !audioRef.current.getAttribute('src')) {
        audioRef.current.src = streamUrl(currentMedia.url);
      }
      void audioRef.current
        .play()
        .then(() => setPlayingRadio(true))
        .catch(() =>
          setPlayerError(
            lang === 'de' ? 'Radio-Stream-URL konnte nicht abgespielt werden.' : 'Unable to play this radio stream URL.'
          )
        );
    }
  }, [playingRadio, lang, clearRadioTimers, stopSpotifyCompletely, stopYouTubeCompletely, currentMedia?.url]);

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
    if (activeTab === 'spotify') {
      if (spotifySdkReady && spotifySdkPlayerRef.current) {
        void spotifySdkPlayerRef.current.togglePlay();
      } else if (spotifyControllerRef.current) {
        spotifyControllerRef.current.togglePlay();
      }
    }
  }, [activeTab, togglePlayRadio, sendYouTubeCmd, spotifySdkReady]);

  const toggleMuteActive = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.muted = next;
      if (activeTab === 'youtube') sendYouTubeCmd(next ? 'mute' : 'unMute');
      if (activeTab === 'spotify' && spotifySdkReady && spotifySdkPlayerRef.current) {
        void spotifySdkPlayerRef.current.setVolume(next ? 0 : volume);
      }
      return next;
    });
  }, [activeTab, sendYouTubeCmd, spotifySdkReady, volume]);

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
      if (activeTab === 'spotify' && spotifySdkReady && spotifySdkPlayerRef.current) {
        void spotifySdkPlayerRef.current.setVolume(v);
      }
    },
    [activeTab, sendYouTubeCmd, spotifySdkReady]
  );

  const stopAllPlayback = useCallback(() => {
    stopRadioCompletely();
    stopSpotifyCompletely();
    stopYouTubeCompletely();
    setEmbedSessionActive(false);
    setEmbedStopped(true);
  }, [stopRadioCompletely, stopSpotifyCompletely, stopYouTubeCompletely]);

  const playPresetRef = useRef<(preset: MediaPreset) => void>(() => {});
  playPresetRef.current = playPreset;
  const stepPresetRef = useRef<(dir: -1 | 1) => void>(() => {});
  stepPresetRef.current = (dir) => {
    if (activeTab === 'spotify' && spotifySdkReady && spotifySdkPlayerRef.current) {
      if (dir < 0) void spotifySdkPlayerRef.current.previousTrack();
      else void spotifySdkPlayerRef.current.nextTrack();
      return;
    }
    const pool: MediaPreset[] = [];
    const seen = new Set<string>();
    const addItem = (p: MediaPreset) => {
      if (p.kind !== activeTab || seen.has(p.url)) return;
      seen.add(p.url);
      pool.push(p);
    };
    for (const p of presets) {
      if (p.kind === 'spotify') {
        if (activeProfile && p.profileId === activeProfile.id) addItem(p);
      } else if (!p.profileId || (activeProfile && p.profileId === activeProfile.id)) {
        addItem(p);
      }
    }
    if (activeTab !== 'radio') {
      for (const p of STARTER_PRESETS[activeTab]) addItem(p);
    }
    if (pool.length === 0) return;
    const curIdx = currentMedia ? pool.findIndex((p) => p.url === currentMedia.url) : -1;
    const nextIdx = curIdx === -1 ? (dir < 0 ? pool.length - 1 : 0) : (curIdx + dir + pool.length) % pool.length;
    playPreset(pool[nextIdx]);
  };

  const playPreviousActive = useCallback(() => stepPresetRef.current(-1), []);
  const playNextActive = useCallback(() => stepPresetRef.current(1), []);

  useEffect(() => {
    const ctrl: MediaControllerHandle = {
      togglePlay: togglePlayActive,
      playPrevious: playPreviousActive,
      playNext: playNextActive,
      toggleMute: toggleMuteActive,
      setVolume: changeVolumeActive,
      stopAll: stopAllPlayback,
      playPreset: (preset) => playPresetRef.current(preset),
    };
    registerController(ctrl);
    if (controllerRef) {
      controllerRef.current = ctrl;
    }
    return () => {
      registerController(null);
    };
  }, [
    controllerRef,
    registerController,
    togglePlayActive,
    playPreviousActive,
    playNextActive,
    toggleMuteActive,
    changeVolumeActive,
    stopAllPlayback,
  ]);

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

  // Stop playback on leave only when backgroundMode === 'stop_on_leave' (never auto-start on view open)
  useEffect(() => {
    if (!isViewVisible && backgroundMode === 'stop_on_leave') {
      stopAllPlayback();
    }
  }, [isViewVisible, backgroundMode, stopAllPlayback]);

  useEffect(() => {
    const sessionActive =
      activeTab === 'radio'
        ? Boolean((radioSessionActive || playingRadio) && currentMedia)
        : Boolean(embedSessionActive && !embedStopped && currentMedia);
    const effectiveMedia =
      activeTab === 'spotify' && spotifySdkReady && spotifySdkTrack && currentMedia
        ? {
            ...currentMedia,
            title: spotifySdkTrack.name,
            subtitle: spotifySdkTrack.artists || currentMedia.subtitle,
          }
        : currentMedia;
    const snapshot: MediaPlaybackSnapshot = {
      sessionActive,
      media: effectiveMedia,
      playingRadio,
      playingYouTube,
      playingSpotify: spotifySdkReady ? !spotifySdkPaused : playingSpotify,
      spotifyControlReady: spotifyControlReady || spotifySdkReady,
      muted,
      volume,
    };
    syncPlaybackState(snapshot);
    onPlaybackStateChange?.(snapshot);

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
    // Spotify favorites are strictly private to the active profile (never global/guest)
    if (item.kind === 'spotify' && !activeProfile) return;
    const targetProfileId =
      item.kind === 'spotify'
        ? activeProfile?.id
        : activeProfile && saveAsPersonal
          ? activeProfile.id
          : undefined;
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

    if (kind === 'spotify' && !activeProfile) return;
    const targetProfileId =
      kind === 'spotify'
        ? activeProfile?.id
        : activeProfile && saveAsPersonal
          ? activeProfile.id
          : undefined;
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

  const isUrlFavorited = useCallback(
    (url: string) =>
      presets.some((p) => {
        if (p.url !== url) return false;
        if (p.kind === 'spotify') return Boolean(activeProfile && p.profileId === activeProfile.id);
        return !p.profileId || p.profileId === activeProfile?.id;
      }),
    [presets, activeProfile]
  );

  const toggleFavorite = async (item: Pick<MediaPreset, 'kind' | 'title' | 'subtitle' | 'url'>) => {
    if (item.kind === 'spotify' && !activeProfile) return;
    const existing = presets.find((p) => {
      if (p.url !== item.url) return false;
      if (p.kind === 'spotify') return Boolean(activeProfile && p.profileId === activeProfile.id);
      return !p.profileId || p.profileId === activeProfile?.id;
    });
    if (existing) {
      await onSavePresets(presets.filter((p) => p.id !== existing.id));
    } else {
      await handleSaveSearchItem(item);
    }
  };

  const spotifyEmbed = currentMedia?.kind === 'spotify' ? toSpotifyEmbedUrl(currentMedia.url) : null;
  const spotifyUri = currentMedia?.kind === 'spotify' ? toSpotifyUri(currentMedia.url) : null;
  const youtubeEmbed = currentMedia?.kind === 'youtube' ? toYouTubeEmbedUrl(currentMedia.url) : null;
  const activeLibrary = activeTab === 'spotify' ? spotifyLib : activeTab === 'youtube' ? youtubeLib : null;

  // Ensure tracklist is loaded whenever a Spotify playlist/album is selected and SDK/OAuth is active (never auto-plays)
  useEffect(() => {
    if (activeTab !== 'spotify' || !spotifyUri || (!hasSpotifyProfileAuth && !spotifySdkReady)) {
      return;
    }
    if (spotifyContext?.ok && spotifyContext.uri === spotifyUri && spotifyContext.tracks.length > 0) {
      return;
    }
    let cancelled = false;
    setLoadingSpotifyContext(true);
    void fetchSpotifyContextApi(spotifyUri, activeProfile?.id)
      .then((ctx) => {
        if (!cancelled) setSpotifyContext(ctx);
      })
      .finally(() => {
        if (!cancelled) setLoadingSpotifyContext(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, spotifyUri, hasSpotifyProfileAuth, spotifySdkReady, activeProfile?.id]);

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

    // Use the single native Spotify <iframe> (direct open.spotify.com/embed) so browser session cookies & full-track EME work without 30s preview fallback
    const shouldMount = false;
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

  const quickFavoriteItems = useMemo(() => {
    const items: MediaPreset[] = [];
    const seen = new Set<string>();
    const add = (p: MediaPreset) => {
      if (seen.has(p.url)) return;
      seen.add(p.url);
      items.push(p);
    };
    if (activeProfile && personalSpotifyUrl) {
      add({
        id: `profile-sp-${activeProfile.id}`,
        kind: 'spotify',
        title: activeProfile.personalSettings?.spotifyLabel || 'Mein Spotify',
        subtitle: activeProfileName,
        url: personalSpotifyUrl,
      });
    }
    if (activeProfile && personalYoutubeUrl) {
      add({
        id: `profile-yt-${activeProfile.id}`,
        kind: 'youtube',
        title: activeProfile.personalSettings?.youtubeLabel || 'Mein YouTube',
        subtitle: activeProfileName,
        url: personalYoutubeUrl,
      });
    }
    // Strictly isolate favorites per active profile: Spotify favorites are ONLY shown for their owning profile
    for (const p of presets) {
      if (p.kind === 'spotify') {
        if (activeProfile && p.profileId === activeProfile.id) add(p);
      } else if (!p.profileId || (activeProfile && p.profileId === activeProfile.id)) {
        add(p);
      }
    }
    if (items.length === 0 && !spotifyAccountConnected) {
      for (const p of STARTER_PRESETS.youtube.slice(0, 2)) add(p);
    }
    return items;
  }, [presets, activeProfile, personalSpotifyUrl, personalYoutubeUrl, activeProfileName, spotifyAccountConnected]);

  return (
    <div className={isViewVisible ? 'mx-auto w-full max-w-[1520px] space-y-4 overflow-x-clip' : ''}>
      {/* ── 1. KOPFBEREICH: Globale Such-/Filterleiste + Favoriten-Schnellstart ── */}
      <div
        data-testid="media-top-search-bar"
        className={isViewVisible ? 'np-card space-y-3 rounded-3xl p-3 sm:p-4' : 'hidden'}
      >
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-12">
          <div className="flex flex-wrap items-center gap-2 lg:col-span-8">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                data-testid="media-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleSearch()}
                placeholder={t('media.searchPlaceholder')}
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-10 pl-9 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label={lang === 'de' ? 'Suche leeren' : 'Clear search'}
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    setSearchWarnings([]);
                  }}
                  className="absolute top-1/2 right-1 inline-flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!guestRadioOnly && (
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
                    className={`min-h-[40px] rounded-lg px-2.5 py-1.5 font-semibold transition ${
                      searchScope === opt.id
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSearch()}
              disabled={searching || !searchQuery.trim()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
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
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-8 font-mono text-[11px] text-slate-200 placeholder-slate-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleQuickPlayUrl()}
              disabled={resolvingUrl || !quickUrl.trim()}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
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

        <div className="flex items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
          <div className="flex items-center gap-2">
            <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
            <h2 className="text-xs font-bold tracking-wider text-slate-200 uppercase">
              {lang === 'de' ? 'Favoriten · Schnellstart' : 'Favorites · Quick Start'}
            </h2>
            {quickFavoriteItems.length > 0 && (
              <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                {quickFavoriteItems.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadLibraries(true)}
            disabled={loadingLib}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200 disabled:opacity-50"
            title={t('action.refresh')}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingLib ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t('action.refresh')}</span>
          </button>
        </div>

        <div className="oh-fav-strip flex flex-nowrap items-center gap-2 overflow-x-auto pb-1">
          {quickFavoriteItems.map((fav) => {
            const isCurrent = currentMedia?.url === fav.url;
            const isPinned = presets.some((p) => p.id === fav.id);
            const KindIcon =
              fav.kind === 'spotify' ? Disc3 : fav.kind === 'youtube' ? Tv : Radio;
            const kindColor =
              fav.kind === 'spotify'
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : fav.kind === 'youtube'
                  ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                  : 'border-cyan-500/35 bg-cyan-500/15 text-cyan-300';
            return (
              <div
                key={fav.id}
                className={`group flex min-h-[48px] shrink-0 items-center gap-2.5 rounded-2xl border px-3 py-2 transition ${
                  isCurrent
                    ? 'border-cyan-400/60 bg-cyan-500/15'
                    : 'border-slate-800 bg-slate-950/75 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => playPreset(fav)}
                  className="flex min-w-0 items-center gap-2.5 text-left"
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${kindColor}`}
                  >
                    <KindIcon className="h-4 w-4" />
                  </span>
                  <div className="max-w-[140px] min-w-0 sm:max-w-[170px]">
                    <div className="truncate text-xs font-semibold text-white">{fav.title}</div>
                    <div className="truncate text-[10px] text-slate-400">
                      {fav.subtitle || fav.kind.toUpperCase()}
                    </div>
                  </div>
                </button>
                {isPinned && (
                  <button
                    type="button"
                    onClick={() => void handleRemove(fav.id)}
                    title={lang === 'de' ? 'Aus Favoriten entfernen' : 'Remove favorite'}
                    className="ml-0.5 rounded-lg p-1 text-slate-500 opacity-70 transition hover:bg-slate-800 hover:text-rose-300 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {playerError && isViewVisible && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{playerError}</span>
        </div>
      )}

      {/* ── 2. UNIFIED MEDIA HUB SPLIT: Kompakter Player links | Favoriten & Bibliothek rechts ── */}
      <div className={isViewVisible ? 'oh-media-split gap-4' : ''}>
        <div
          data-testid="media-player-stage"
          className={
            isViewVisible
              ? 'np-card flex min-w-0 flex-col justify-between space-y-4 rounded-3xl p-4 sm:p-5 lg:sticky lg:top-4'
              : radioSessionActive || (embedSessionActive && !embedStopped)
                ? 'block'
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
                  src={streamUrl(currentMedia.url)}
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
                    // Der Sender kann kein HTTPS: einmal auf die gespeicherte Adresse zurück
                    const audio = audioRef.current;
                    if (audio && streamUrl(currentMedia.url) !== currentMedia.url) {
                      httpOnlyStreamsRef.current.add(currentMedia.url);
                      audio.src = currentMedia.url;
                      if (radioSessionActiveRef.current && !userPausedRadioRef.current) {
                        void audio.play().catch(() => undefined);
                      }
                      return;
                    }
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

              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 sm:gap-3 sm:p-4">
                <button
                  type="button"
                  onClick={playPreviousActive}
                  aria-label={lang === 'de' ? 'Vorheriger Sender' : 'Previous station'}
                  className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-200 transition hover:border-slate-600 hover:text-white"
                >
                  <SkipBack className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={togglePlayRadio}
                  disabled={!currentMedia}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {playingRadio ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  <span>{playingRadio ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={playNextActive}
                  aria-label={lang === 'de' ? 'Nächster Sender' : 'Next station'}
                  className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-200 transition hover:border-slate-600 hover:text-white"
                >
                  <SkipForward className="h-4 w-4" aria-hidden="true" />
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
              {hasSpotifyProfileAuth && currentMedia && !embedStopped ? (
                <div className="space-y-3 rounded-2xl border border-emerald-500/25 bg-slate-950/80 p-4">
                  {/* Concrete SDK Status / Error Line (never silently swaps to 30s preview iframe) */}
                  {spotifySdkError ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>{spotifySdkError}</span>
                      </span>
                      {spotifySdkAuthError && onOpenMyProfile && (
                        <button
                          type="button"
                          onClick={onOpenMyProfile}
                          className="shrink-0 font-semibold text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200"
                        >
                          {lang === 'de' ? 'Im Profil erneuern' : 'Renew in Profile'}
                        </button>
                      )}
                    </div>
                  ) : !spotifySdkReady ? (
                    <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px] text-slate-300">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span>
                        {spotifySdkConnecting
                          ? lang === 'de'
                            ? 'Spotify Web Playback SDK wird verbunden…'
                            : 'Connecting Spotify Web Playback SDK…'
                          : lang === 'de'
                            ? 'Spotify Player wird vorbereitet…'
                            : 'Preparing Spotify Player…'}
                      </span>
                    </div>
                  ) : null}

                  {/* Large Cover + Track Info */}
                  <div className="flex items-center gap-4">
                    {spotifySdkTrack?.artwork || spotifyContext?.artwork ? (
                      <img
                        src={spotifySdkTrack?.artwork || spotifyContext?.artwork}
                        alt={spotifySdkTrack?.name || currentMedia.title}
                        className="h-24 w-24 shrink-0 rounded-2xl border border-slate-800 object-cover shadow-lg sm:h-28 sm:w-28"
                      />
                    ) : (
                      <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 sm:h-28 sm:w-28">
                        <Disc3 className={`h-10 w-10 ${!spotifySdkPaused ? 'animate-spin' : ''}`} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                        Spotify Premium · {lang === 'de' ? 'Volltrack' : 'Full Track'}
                      </div>
                      <div className="truncate text-base font-bold text-white">
                        {spotifySdkTrack?.name || spotifyContext?.title || currentMedia.title}
                      </div>
                      <div className="truncate text-xs text-slate-300">
                        {spotifySdkTrack?.artists || spotifyContext?.subtitle || currentMedia.subtitle || ''}
                      </div>
                      {(spotifySdkTrack?.albumName || spotifyContext?.title) && (
                        <div className="truncate text-[11px] text-slate-500">
                          {spotifySdkTrack?.albumName || spotifyContext?.title}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Interactive Progress Bar */}
                  <div className="space-y-1">
                    <input
                      type="range"
                      aria-label={lang === 'de' ? 'Fortschritt' : 'Progress'}
                      min={0}
                      max={Math.max(1000, spotifySdkDurationMs)}
                      step={1000}
                      value={Math.min(spotifySdkPositionMs, Math.max(1000, spotifySdkDurationMs))}
                      onChange={(e) => {
                        const pos = Number(e.target.value);
                        setSpotifySdkPositionMs(pos);
                        void spotifySdkPlayerRef.current?.seek(pos);
                      }}
                      className="h-1.5 w-full cursor-pointer accent-emerald-400"
                    />
                    <div className="flex justify-between font-mono text-[10px] text-slate-400 tabular-nums">
                      <span>
                        {`${Math.floor(spotifySdkPositionMs / 60000)}:${String(Math.floor((spotifySdkPositionMs % 60000) / 1000)).padStart(2, '0')}`}
                      </span>
                      <span>
                        {`${Math.floor(spotifySdkDurationMs / 60000)}:${String(Math.floor((spotifySdkDurationMs % 60000) / 1000)).padStart(2, '0')}`}
                      </span>
                    </div>
                  </div>

                  {/* Transport Controls + Volume */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void spotifySdkPlayerRef.current?.previousTrack()}
                        aria-label={lang === 'de' ? 'Vorheriger Titel' : 'Previous track'}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-700 hover:text-white"
                      >
                        <SkipBack className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (spotifySdkTrack) {
                            void spotifySdkPlayerRef.current?.togglePlay();
                          } else if (spotifyUri) {
                            void startSpotifySdkPlayback(spotifyUri);
                          }
                        }}
                        aria-label={spotifySdkPaused ? 'Play' : 'Pause'}
                        className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                      >
                        {spotifySdkPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                        <span>{spotifySdkPaused ? 'Play' : 'Pause'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void spotifySdkPlayerRef.current?.nextTrack()}
                        aria-label={lang === 'de' ? 'Nächster Titel' : 'Next track'}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-700 hover:text-white"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex min-w-[120px] flex-1 items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={toggleMuteActive}
                        className="rounded-lg p-1 text-slate-400 hover:text-white"
                      >
                        {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                      </button>
                      <input
                        type="range"
                        aria-label="Spotify Volume"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => changeVolumeActive(Number(e.target.value))}
                        className="w-full max-w-[140px] accent-emerald-400"
                      />
                    </div>
                  </div>

                  {/* Clickable Scrollable Tracklist */}
                  {loadingSpotifyContext ? (
                    <div className="flex items-center gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span>{lang === 'de' ? 'Trackliste wird geladen…' : 'Loading tracklist…'}</span>
                    </div>
                  ) : spotifyContext && spotifyContext.tracks.length > 0 ? (
                    <div className="space-y-1 border-t border-slate-800/80 pt-2.5">
                      {spotifyContext.tracks.map((tr, idx) => {
                        const isCurrentTrack = Boolean(
                          spotifySdkTrack &&
                            ((spotifySdkTrack.uri && spotifySdkTrack.uri === tr.uri) ||
                              spotifySdkTrack.name === tr.name)
                        );
                        const mins = Math.floor(tr.durationMs / 60000);
                        const secs = String(Math.floor((tr.durationMs % 60000) / 1000)).padStart(2, '0');
                        return (
                          <button
                            key={`${tr.id}-${idx}`}
                            type="button"
                            onClick={() => {
                              const ctxUri = spotifyContext.uri || spotifyUri;
                              if (
                                ctxUri &&
                                (ctxUri.startsWith('spotify:playlist:') || ctxUri.startsWith('spotify:album:'))
                              ) {
                                void startSpotifySdkPlayback(ctxUri, { position: idx });
                              } else {
                                void startSpotifySdkPlayback(tr.uri);
                              }
                            }}
                            className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition ${
                              isCurrentTrack
                                ? 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35'
                                : 'text-slate-300 hover:bg-slate-900/90 hover:text-white'
                            }`}
                          >
                            <span className="w-5 shrink-0 text-right font-mono text-[10px] text-slate-500 tabular-nums">
                              {isCurrentTrack && !spotifySdkPaused ? '▶' : idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium">{tr.name}</div>
                              {tr.artists && (
                                <div className="truncate text-[10px] text-slate-400">{tr.artists}</div>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
                              {`${mins}:${secs}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : spotifyContext?.error ? (
                    <div className="border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400">
                      {lang === 'de'
                        ? `Trackliste nicht verfügbar (${spotifyContext.error}).`
                        : `Tracklist unavailable (${spotifyContext.error}).`}
                    </div>
                  ) : null}
                </div>
              ) : !hasSpotifyProfileAuth && spotifyEmbed && !embedStopped ? (
                <iframe
                  ref={spotifyIframeRef}
                  key={`${spotifyEmbed}-${spotifyReloadNonce}`}
                  title={currentMedia?.title ?? 'Spotify'}
                  src={spotifyEmbed}
                  width="100%"
                  height="420"
                  frameBorder="0"
                  allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                  loading="eager"
                  className="w-full rounded-2xl border border-slate-800 bg-slate-950"
                />
              ) : (
                <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-800 bg-slate-950/50 p-6 text-center">
                  <Disc3 className="h-8 w-8 text-slate-600" />
                  <p className="text-xs font-medium text-slate-300">
                    {lang === 'de'
                      ? 'Keine Spotify-Playlist ausgewählt'
                      : 'No Spotify playlist selected'}
                  </p>
                  <p className="max-w-xs text-[11px] text-slate-500">
                    {lang === 'de'
                      ? 'Wähle rechts eine Playlist, ein Album oder einen Favoriten aus, um Cover und Trackliste hier anzuzeigen.'
                      : 'Select a playlist, album, or favorite on the right to preview its cover and tracklist here.'}
                  </p>
                </div>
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
                  <button
                    type="button"
                    onClick={() => setYoutubeShowVideo((v) => !v)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200"
                  >
                    {youtubeShowVideo ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>
                      {youtubeShowVideo
                        ? lang === 'de'
                          ? 'Video ausblenden'
                          : 'Hide Video'
                        : lang === 'de'
                          ? 'Video einblenden'
                          : 'Show Video'}
                    </span>
                  </button>
                </div>
              </div>
              {youtubeEmbed && !embedStopped && (
                <>
                  <div
                    className={
                      youtubeShowVideo
                        ? 'aspect-video max-h-[300px] w-full overflow-hidden rounded-2xl border border-slate-800 bg-black'
                        : 'pointer-events-none fixed right-0 bottom-0 -z-10 h-[120px] w-[200px] opacity-[0.02]'
                    }
                  >
                    <iframe
                      ref={youtubeIframeRef}
                      key={`${youtubeEmbed}::${youtubeReloadNonce}`}
                      title={currentMedia?.title ?? 'YouTube'}
                      src={youtubeEmbed}
                      referrerPolicy="strict-origin-when-cross-origin"
                      onLoad={initYouTubeIframeBridge}
                      onError={() => {
                        setPlayingYouTube(false);
                        setYoutubeError(
                          lang === 'de'
                            ? 'YouTube-Player konnte nicht geladen werden.'
                            : 'YouTube player could not be loaded.'
                        );
                      }}
                      className="h-full w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                  {youtubeError && (
                    <div
                      data-testid="youtube-error-banner"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                        <span>{youtubeError}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="youtube-retry-btn"
                          onClick={retryYouTubeStream}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          <span>{lang === 'de' ? 'Erneut verbinden' : 'Retry'}</span>
                        </button>
                        {currentMedia?.url && (
                          <a
                            href={currentMedia.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-200 hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            <span>YouTube</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                  {!youtubeShowVideo && (
                    <div className="flex items-center gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                      <Tv className="h-5 w-5 shrink-0 text-rose-400" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-white">
                          {currentMedia?.title ?? 'YouTube Audio'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {lang === 'de' ? 'Nur-Audio-Modus aktiv' : 'Audio-only mode active'}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={playPreviousActive}
                      aria-label={lang === 'de' ? 'Vorheriges Video' : 'Previous video'}
                      className="inline-flex h-[44px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-200 hover:border-slate-600 hover:text-white"
                    >
                      <SkipBack className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={togglePlayActive}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                    >
                      {playingYouTube ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{playingYouTube ? 'Pause' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={playNextActive}
                      aria-label={lang === 'de' ? 'Nächstes Video' : 'Next video'}
                      className="inline-flex h-[44px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-200 hover:border-slate-600 hover:text-white"
                    >
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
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

        {/* RIGHT PANEL: Favoriten, Sender & Bibliothek (mit eigenem Scrollen auf >= 1024px) */}
        <div
          data-testid="media-library-panel"
          style={isViewVisible ? { touchAction: 'pan-y' } : undefined}
          className={
            isViewVisible
              ? 'np-card min-w-0 space-y-4 rounded-3xl p-4 sm:p-5 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto'
              : 'hidden'
          }
        >
          {/* Single-Line Source Tabs: Radio | Spotify | YouTube (Guest mode: Radio only) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" className="oh-tab-strip rounded-2xl border border-slate-800 bg-slate-950 p-1">
              {(guestRadioOnly
                ? [{ id: 'radio' as const, label: t('media.radio'), icon: Radio }]
                : [
                    { id: 'radio' as const, label: t('media.radio'), icon: Radio },
                    { id: 'spotify' as const, label: t('media.spotify'), icon: Disc3 },
                    { id: 'youtube' as const, label: t('media.youtube'), icon: Tv },
                  ]
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  onClick={() => {
                    if (id !== activeTab) {
                      if (id === 'radio') {
                        stopSpotifyCompletely();
                        stopYouTubeCompletely();
                        setEmbedStopped(true);
                        setEmbedSessionActive(false);
                      } else if (id === 'spotify') {
                        stopRadioCompletely();
                        stopYouTubeCompletely();
                        setEmbedStopped(false);
                      } else {
                        stopRadioCompletely();
                        stopSpotifyCompletely();
                        setEmbedStopped(false);
                      }
                    }
                    setActiveTab(id);
                    setSearchScope(id);
                    setPlayerError(null);
                    setRightPanelTab(id === 'radio' ? 'presets' : 'library');
                  }}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                    activeTab === id
                      ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {guestRadioOnly && (
              <span className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">
                {lang === 'de' ? 'Familien-Radio' : 'Family Radio'}
              </span>
            )}

            {activeTab !== 'radio' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRightPanelTab('library')}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-xs font-semibold ${
                    rightPanelTab === 'library' ? 'bg-slate-800 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Library className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Bibliothek' : 'Library'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightPanelTab('presets')}
                  className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-xl px-2.5 py-1 text-xs font-semibold ${
                    rightPanelTab === 'presets' ? 'bg-slate-800 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('media.presets')} ({quickFavoriteItems.length})
                </button>
              </div>
            )}
          </div>

          {/* Inline Search Results with 1-Tap Play + Star Pin/Unpin */}
          {filteredSearchResults.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  {lang === 'de' ? 'Suchergebnisse' : 'Search Results'} ({filteredSearchResults.length})
                </span>
                <button type="button" onClick={() => setSearchResults([])} className="text-slate-400 hover:text-white">
                  {t('action.close')}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {filteredSearchResults.map((res) => {
                  const fav = isUrlFavorited(res.url);
                  return (
                    <div
                      key={res.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2"
                    >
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
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {res.artwork ? (
                          <img
                            src={secureMediaUrl(res.artwork)}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-lg border border-slate-800 object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-cyan-400">
                            {res.kind === 'spotify' ? (
                              <Disc3 className="h-4 w-4" />
                            ) : res.kind === 'youtube' ? (
                              <Tv className="h-4 w-4" />
                            ) : (
                              <Radio className="h-4 w-4" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">{res.title}</div>
                          <div className="truncate text-[10px] text-slate-400">
                            {res.subtitle || res.kind.toUpperCase()}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void toggleFavorite({
                            kind: res.kind,
                            title: res.title,
                            subtitle: res.subtitle,
                            url: res.url,
                          })
                        }
                        title={fav ? (lang === 'de' ? 'Aus Favoriten entfernen' : 'Unpin') : (lang === 'de' ? 'Als Favorit anheften' : 'Pin favorite')}
                        className={`rounded-lg p-2 transition ${
                          fav ? 'text-amber-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-800 hover:text-amber-300'
                        }`}
                      >
                        <Star className={`h-4 w-4 ${fav ? 'fill-amber-400' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Compact Account / Auth Status Line (shows real Spotify profile name & avatar) */}
          {activeTab !== 'radio' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/80 bg-slate-950/70 px-3 py-2 text-[11px]">
              <div className="flex min-w-0 items-center gap-2">
                {activeTab === 'spotify' && spotifyLib?.accountAvatar ? (
                  <img
                    src={spotifyLib.accountAvatar}
                    alt={activeAccountLabel || 'Spotify'}
                    className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-emerald-400/50"
                  />
                ) : (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      activeConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                )}
                <span className="truncate font-semibold text-slate-200">
                  {activeTab === 'spotify' ? 'Spotify' : 'YouTube'}:{' '}
                  {activeConnected
                    ? `${lang === 'de' ? 'Verbunden' : 'Connected'}${activeAccountLabel ? ` · ${activeAccountLabel}` : ''}`
                    : activeTab === 'spotify' && !spotifyConfigured
                      ? lang === 'de'
                        ? 'Nicht im Profil eingerichtet'
                        : 'Not set up in profile'
                      : lang === 'de'
                        ? 'Nicht verbunden'
                        : 'Not connected'}
                </span>
                {libRefreshMessage && (
                  <span className="text-[10px] text-cyan-300">· {libRefreshMessage}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeTab === 'spotify' && !spotifyConfigured && onOpenMyProfile && (
                  <button
                    type="button"
                    onClick={onOpenMyProfile}
                    className="rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
                  >
                    {lang === 'de' ? 'Spotify im Profil einrichten' : 'Set up Spotify in Profile'}
                  </button>
                )}
                {activeTab === 'youtube' && (activeLibrary?.connected || activeLibrary?.error) && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectActiveService()}
                    className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20"
                  >
                    {lang === 'de' ? 'Trennen' : 'Disconnect'}
                  </button>
                )}
                {activeTab === 'youtube' && activeProfile && onOpenMyProfile && (
                  <button
                    type="button"
                    onClick={onOpenMyProfile}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-white"
                  >
                    {lang === 'de' ? 'Profil' : 'Profile'}
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab !== 'radio' && rightPanelTab === 'library' ? (
            <div className="space-y-3">
              {(activeLibrary?.errorMessage || activeLibrary?.error) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{activeLibrary.errorMessage || activeLibrary.error}</span>
                  </div>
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

              {activeTab === 'spotify' && !spotifyAccountConnected && !loadingLib && (
                <div className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
                  <div className="flex items-center gap-2 font-medium text-slate-200">
                    <Disc3 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      {activeProfile
                        ? lang === 'de'
                          ? `${activeProfileName} hat noch kein eigenes Spotify-Konto verknüpft.`
                          : `${activeProfileName} has not linked a personal Spotify account yet.`
                        : lang === 'de'
                          ? 'In der Familienansicht ist kein Spotify-Konto verknüpft.'
                          : 'No Spotify account is linked in the Family view.'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {activeProfile
                      ? lang === 'de'
                        ? 'Verknüpfe dein eigenes Spotify-Konto in den Profileinstellungen, um deine persönlichen Playlists, Alben und Lieblingssongs anzuzeigen.'
                        : 'Link your own Spotify account in your profile settings to see your personal playlists, albums, and liked songs.'
                      : lang === 'de'
                        ? 'Wähle dein Benutzerprofil aus, um auf deine persönliche Spotify-Bibliothek zuzugreifen.'
                        : 'Select your user profile to access your personal Spotify library.'}
                  </p>
                  {activeProfile && onOpenMyProfile && (
                    <div>
                      <button
                        type="button"
                        onClick={onOpenMyProfile}
                        className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                      >
                        {lang === 'de' ? 'Spotify im Profil verknüpfen' : 'Link Spotify in Profile'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'spotify' &&
                spotifyAccountConnected &&
                (spotifyLib?.needsUserAuth || spotifyLib?.notice) &&
                !(spotifyLib.errorMessage || spotifyLib.error) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
                    <span>
                      {spotifyLib.notice
                        ? lang === 'de'
                          ? spotifyLib.notice
                          : 'Renew Spotify authorization once in your profile to load saved albums & liked songs.'
                        : lang === 'de'
                          ? 'Für deine persönlichen Playlists & Alben ist eine einmalige Spotify-Freigabe im Profil nötig.'
                          : 'A one-time Spotify authorization in your profile is needed to load personal playlists & albums.'}
                    </span>
                    {onOpenMyProfile && (
                      <button
                        type="button"
                        onClick={onOpenMyProfile}
                        className="shrink-0 font-semibold text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200"
                      >
                        {lang === 'de' ? 'Im Profil aktualisieren' : 'Update in Profile'}
                      </button>
                    )}
                  </div>
                )}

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
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {visibleItems.map((item) => {
                          const fav = isUrlFavorited(item.url);
                          return (
                            <div
                              key={item.id}
                              className={`flex min-h-[56px] items-center justify-between gap-2 rounded-2xl border p-2.5 transition ${
                                currentMedia?.url === item.url
                                  ? 'border-cyan-500/50 bg-cyan-500/10'
                                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  playPreset({
                                    id: item.id,
                                    kind: item.kind,
                                    title: item.title,
                                    subtitle: item.subtitle,
                                    url: item.url,
                                  })
                                }
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                {item.artwork ? (
                                  <img
                                    src={secureMediaUrl(item.artwork)}
                                    alt={item.title}
                                    className="h-11 w-11 shrink-0 rounded-xl object-cover"
                                    loading="lazy"
                                  />
                                ) : (
                                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-cyan-400">
                                    {item.kind === 'spotify' ? (
                                      <Disc3 className="h-5 w-5" />
                                    ) : (
                                      <Tv className="h-5 w-5" />
                                    )}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold text-white">{item.title}</div>
                                  {item.subtitle && (
                                    <div className="truncate text-[10px] text-slate-400">{item.subtitle}</div>
                                  )}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void toggleFavorite({
                                    kind: item.kind,
                                    title: item.title,
                                    subtitle: item.subtitle,
                                    url: item.url,
                                  })
                                }
                                title={
                                  fav
                                    ? lang === 'de'
                                      ? 'Aus Favoriten entfernen'
                                      : 'Unpin favorite'
                                    : lang === 'de'
                                      ? 'Als Favorit anheften'
                                      : 'Pin favorite'
                                }
                                className={`shrink-0 rounded-lg p-2 transition ${
                                  fav
                                    ? 'text-amber-400 hover:bg-slate-800'
                                    : 'text-slate-500 hover:bg-slate-800 hover:text-amber-300'
                                }`}
                              >
                                <Star className={`h-4 w-4 ${fav ? 'fill-amber-400' : ''}`} />
                              </button>
                            </div>
                          );
                        })}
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

                    {activeTab !== 'spotify' && starterFiltered.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 uppercase">
                          <Sparkles className="h-3 w-3 text-cyan-400" />
                          <span>
                            {lang === 'de'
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

              <div className="space-y-2">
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
