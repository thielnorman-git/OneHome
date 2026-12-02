import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Disc3,
  Library,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Tv,
  UserCheck,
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
  fetchSpotifyLibraryApi,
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
    let videoId = '';
    const listId = u.searchParams.get('list') ?? '';
    if (u.hostname.includes('youtu.be')) {
      videoId = u.pathname.replace('/', '').split('/')[0];
    } else if (u.hostname.includes('youtube.com')) {
      if (u.pathname.startsWith('/embed/')) return u.toString();
      if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/live/')) {
        videoId = u.pathname.split('/')[2] ?? '';
      } else {
        videoId = u.searchParams.get('v') ?? '';
      }
    }
    if (videoId) {
      const qs = new URLSearchParams({ autoplay: '1', rel: '0', enablejsapi: '1' });
      if (listId) qs.set('list', listId);
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${qs.toString()}`;
    }
    if (listId) {
      return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}&autoplay=1&enablejsapi=1`;
    }
    return null;
  } catch {
    return null;
  }
}

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  apple: 'Apple-ID',
  facebook: 'Facebook',
  spotify: 'Spotify',
};

export function MediaPlayerView({
  presets,
  activeProfile,
  externalPlayRequest,
  spotify,
  youtube,
  mediaAccounts,
  backgroundMode = 'mini_player',
  isViewVisible = true,
  controllerRef,
  onPlaybackStateChange,
  onSavePresets,
  onUpdateMediaAccounts,
}: MediaPlayerViewProps) {
  const { t, lang } = useI18n();
  const [activeTab, setActiveTab] = useState<'radio' | 'spotify' | 'youtube'>('spotify');
  const [rightPanelTab, setRightPanelTab] = useState<'library' | 'presets'>('library');
  const [activePreset, setActivePreset] = useState<MediaPreset | null>(
    () => presets.find((p) => p.kind === 'spotify') ?? STARTER_PRESETS.spotify[0]
  );
  const [playingRadio, setPlayingRadio] = useState(false);
  const [radioSessionActive, setRadioSessionActive] = useState(false);
  const [playingYouTube, setPlayingYouTube] = useState(true);
  const [embedSessionActive, setEmbedSessionActive] = useState(false);
  const [embedStopped, setEmbedStopped] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.75);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const youtubeIframeRef = useRef<HTMLIFrameElement>(null);
  const spotifyIframeRef = useRef<HTMLIFrameElement>(null);

  const personalSpotifyUrl = activeProfile?.personalSettings?.spotifyUrl?.trim();
  const personalYoutubeUrl = activeProfile?.personalSettings?.youtubeUrl?.trim();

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

  // User-friendly Consumer Login Dialog (Google / Apple-ID / Facebook / E-Mail — NO Client IDs/Secrets!)
  const [loginModal, setLoginModal] = useState<'spotify' | 'youtube' | null>(null);
  const [loginFeedback, setLoginFeedback] = useState<string | null>(null);

  // Quick Direct URL Play & Preset form
  const [quickUrl, setQuickUrl] = useState('');
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');

  const spotifySignedIn = Boolean(
    mediaAccounts?.spotifyConnected || spotify?.accessToken || spotify?.refreshToken
  );
  const youtubeSignedIn = Boolean(
    mediaAccounts?.youtubeConnected || youtube?.accessToken || youtube?.refreshToken
  );

  const loadLibraries = useCallback(async () => {
    setLoadingLib(true);
    try {
      const [sp, yt] = await Promise.all([
        fetchSpotifyLibraryApi().catch(() => null),
        fetchYouTubeLibraryApi().catch(() => null),
      ]);
      if (sp) setSpotifyLib(sp);
      if (yt) setYoutubeLib(yt);
    } finally {
      setLoadingLib(false);
    }
  }, []);

  useEffect(() => {
    void loadLibraries();
  }, [loadLibraries]);

  const savedForTab = useMemo(() => presets.filter((p) => p.kind === activeTab), [presets, activeTab]);
  const currentMedia = useMemo(() => {
    if (activePreset && activePreset.kind === activeTab) return activePreset;
    if (savedForTab.length > 0) return savedForTab[0];
    if (activeTab === 'spotify') return STARTER_PRESETS.spotify[0];
    if (activeTab === 'youtube') return STARTER_PRESETS.youtube[0];
    return null;
  }, [activePreset, activeTab, savedForTab]);

  const handleConsumerSignIn = (
    service: 'spotify' | 'youtube',
    provider: 'google' | 'apple' | 'facebook' | 'spotify'
  ) => {
    const loginUrl =
      service === 'spotify'
        ? 'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F'
        : 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F';

    // Open official consumer sign-in popup (Google / Apple-ID / Facebook / Email) so browser session cookies authenticate the in-app player
    window.open(loginUrl, `onehome-${service}-signin`, 'width=520,height=680');

    if (service === 'spotify') {
      void onUpdateMediaAccounts?.({
        ...mediaAccounts,
        spotifyConnected: true,
        spotifyProvider: provider,
      });
      setLoginFeedback(
        lang === 'de'
          ? `Anmeldefenster für Spotify (${PROVIDER_LABELS[provider]}) geöffnet. Nach dem Login spielt der Player direkt hier im Fenster mit deinem Konto.`
          : `Opened Spotify sign-in (${PROVIDER_LABELS[provider]}). Once signed in, the embedded player uses your account automatically.`
      );
    } else {
      void onUpdateMediaAccounts?.({
        ...mediaAccounts,
        youtubeConnected: true,
      });
      setLoginFeedback(
        lang === 'de'
          ? 'Anmeldefenster für YouTube (Google-Konto) geöffnet. Nach dem Login läuft die Wiedergabe direkt hier im Fenster mit deinem Konto.'
          : 'Opened YouTube (Google) sign-in. Once signed in, playback runs directly inside this window with your account.'
      );
    }
    setLoginModal(null);
  };

  const sendYouTubeCmd = useCallback((func: string, args: unknown[] = []) => {
    try {
      youtubeIframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, []);

  const playPreset = (preset: MediaPreset) => {
    setActiveTab(preset.kind);
    setActivePreset(preset);
    setPlayerError(null);
    setEmbedStopped(false);
    if (preset.kind === 'radio') {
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
      audioRef.current.pause();
      setPlayingRadio(false);
    } else {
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
  }, [playingRadio, lang]);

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
    if (audioRef.current) {
      audioRef.current.pause();
    }
    sendYouTubeCmd('stopVideo');
    setPlayingRadio(false);
    setRadioSessionActive(false);
    setPlayingYouTube(false);
    setEmbedSessionActive(false);
    setEmbedStopped(true);
  }, [sendYouTubeCmd]);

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
      if (activeEl && (activeEl === spotifyIframeRef.current || activeEl === youtubeIframeRef.current)) {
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
      muted,
      volume,
    });
  }, [
    activeTab,
    radioSessionActive,
    playingRadio,
    playingYouTube,
    embedSessionActive,
    embedStopped,
    currentMedia,
    muted,
    volume,
    onPlaybackStateChange,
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

  const handleSaveSearchItem = async (item: MediaSearchResult) => {
    if (presets.some((p) => p.url === item.url)) return;
    await onSavePresets([
      ...presets,
      {
        id: `${item.kind}-${Date.now()}`,
        kind: item.kind,
        title: item.title,
        subtitle: item.subtitle,
        url: item.url,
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

    const item: MediaPreset = {
      id: `${kind}-${Date.now()}`,
      kind,
      title,
      subtitle,
      url: resolvedUrl,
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
  const youtubeEmbed = currentMedia?.kind === 'youtube' ? toYouTubeEmbedUrl(currentMedia.url) : null;
  const activeLibrary = activeTab === 'spotify' ? spotifyLib : activeTab === 'youtube' ? youtubeLib : null;

  return (
    <div className="space-y-5">
      {/* Connected Accounts Bar — Simple Consumer Sign-In (Google, Apple-ID, Facebook) */}
      <div className="np-card space-y-2.5 rounded-3xl p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <UserCheck className="h-4 w-4 text-cyan-400" />
              <span>{t('media.accounts')}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Einfache Anmeldung mit Google, Apple-ID, Facebook oder E-Mail — ohne Entwicklerdaten.'
                : 'Simple sign-in with Google, Apple ID, Facebook, or email — no developer keys needed.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Spotify Account */}
            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Disc3 className={`h-4 w-4 ${spotifySignedIn ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">
                Spotify
                {spotify?.displayName
                  ? ` (${spotify.displayName})`
                  : mediaAccounts?.spotifyProvider
                    ? ` · ${PROVIDER_LABELS[mediaAccounts.spotifyProvider]}`
                    : ''}
              </span>
              {spotifySignedIn ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {t('media.connected')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginModal('spotify')}
                    className="rounded-lg px-2 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {lang === 'de' ? 'Wechseln' : 'Switch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onUpdateMediaAccounts?.({ ...mediaAccounts, spotifyConnected: false })}
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={t('media.disconnect')}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setLoginModal('spotify')}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <LogIn className="h-3 w-3" />
                  <span>{lang === 'de' ? 'Anmelden' : 'Sign In'}</span>
                </button>
              )}
            </div>

            {/* YouTube Account */}
            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Tv className={`h-4 w-4 ${youtubeSignedIn ? 'text-rose-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">
                YouTube{youtube?.channelTitle ? ` (${youtube.channelTitle})` : ''}
              </span>
              {youtubeSignedIn ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {t('media.connected')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginModal('youtube')}
                    className="rounded-lg px-2 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {lang === 'de' ? 'Wechseln' : 'Switch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onUpdateMediaAccounts?.({ ...mediaAccounts, youtubeConnected: false })}
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={t('media.disconnect')}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setLoginModal('youtube')}
                  className="inline-flex items-center gap-1 rounded-xl bg-rose-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                >
                  <LogIn className="h-3 w-3" />
                  <span>{lang === 'de' ? 'Mit Google anmelden' : 'Sign in with Google'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {loginFeedback && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            <span>{loginFeedback}</span>
            <button type="button" onClick={() => setLoginFeedback(null)} className="text-cyan-300 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Unified Live Search + Quick Direct URL Bar */}
      <div className="np-card space-y-3 rounded-3xl p-4">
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
        <div className="np-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-cyan-500/30 px-4 py-2.5">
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

      {/* Source Tabs */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-3">
        <div className="flex gap-2">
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
              }}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === id
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-400">
          {savedForTab.length} {t('media.presets')}
        </span>
      </div>

      {playerError && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{playerError}</span>
        </div>
      )}

      {/* Main Split: Embedded In-App Player (Left) + Library / Favorites (Right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="np-card flex flex-col justify-between rounded-3xl p-5 lg:col-span-7">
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
                  onPlay={() => setPlayingRadio(true)}
                  onPause={() => setPlayingRadio(false)}
                  onError={() => {
                    setPlayingRadio(false);
                    setPlayerError('Radio stream unavailable or blocked by CORS/network.');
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
              {spotifyEmbed && !embedStopped && (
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
                <div className="aspect-video w-full overflow-hidden rounded-2xl border border-slate-800 bg-black">
                  <iframe
                    ref={youtubeIframeRef}
                    key={youtubeEmbed}
                    title={currentMedia?.title ?? 'YouTube'}
                    src={youtubeEmbed}
                    className="h-full w-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Library & Saved Playlists */}
        <div className="np-card space-y-4 rounded-3xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
              {activeTab !== 'radio' && (
                <button
                  type="button"
                  onClick={() => setRightPanelTab('library')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold ${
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
                className={`rounded-lg px-2.5 py-1 font-semibold ${
                  rightPanelTab === 'presets' || activeTab === 'radio'
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('media.presets')}
              </button>
            </div>

            {activeTab !== 'radio' && rightPanelTab === 'library' && (
              <button
                type="button"
                onClick={() => void loadLibraries()}
                disabled={loadingLib}
                className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-cyan-300"
                title={t('action.refresh')}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingLib ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>

          {activeTab !== 'radio' && rightPanelTab === 'library' ? (
            <div className="max-h-[430px] space-y-3 overflow-y-auto pr-1">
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

              {/* Personal Saved Playlists & Favorites (always available & filterable) */}
              {(() => {
                const lf = libraryFilter.trim().toLowerCase();
                const savedFiltered = lf
                  ? savedForTab.filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                  : savedForTab;
                const starterFiltered = lf
                  ? STARTER_PRESETS[activeTab].filter((it) => `${it.title} ${it.subtitle ?? ''}`.toLowerCase().includes(lf))
                  : STARTER_PRESETS[activeTab];
                return (
                  <div className="space-y-3">
                    {savedFiltered.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
                          {lang === 'de' ? 'Meine gespeicherten Playlists & Titel' : 'My Saved Playlists & Tracks'}
                        </div>
                        {savedFiltered.map((item) => (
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
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => playPreset(item)}
                            className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                              currentMedia?.url === item.url
                                ? 'border-cyan-500/50 bg-cyan-500/10 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-200 hover:border-cyan-500/40'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium">{item.title}</div>
                              {item.subtitle && <div className="truncate text-[10px] text-slate-400">{item.subtitle}</div>}
                            </div>
                            <Play className="h-3 w-3 shrink-0 text-cyan-400" />
                          </button>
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
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {savedForTab.map((item) => {
                  const selected = currentMedia?.id === item.id;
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
                        <div className="truncate text-xs font-semibold text-white">{item.title}</div>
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
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="text-xs font-semibold text-slate-300">{t('media.addPreset')}</div>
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

      {/* Consumer Authentication Provider Modal (Google, Apple-ID, Facebook — ZERO Client ID/Secret!) */}
      {loginModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setLoginModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {loginModal === 'spotify'
                  ? lang === 'de'
                    ? 'Bei Spotify anmelden'
                    : 'Sign in to Spotify'
                  : lang === 'de'
                    ? 'Bei YouTube anmelden'
                    : 'Sign in to YouTube'}
              </h3>
              <button type="button" onClick={() => setLoginModal(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-400">
              {lang === 'de'
                ? 'Wähle deinen gewohnten Anmeldedienst. Es werden keine API-Keys oder Entwicklerdaten benötigt.'
                : 'Choose your preferred sign-in provider. No API keys or developer credentials required.'}
            </p>

            {loginModal === 'spotify' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'google')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-2.5 text-xs font-bold text-slate-900 transition hover:bg-slate-100"
                >
                  <span>G</span>
                  <span>{lang === 'de' ? 'Weiter mit Google' : 'Continue with Google'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'apple')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-black py-2.5 text-xs font-bold text-white transition hover:bg-slate-950"
                >
                  <span></span>
                  <span>{lang === 'de' ? 'Weiter mit Apple-ID' : 'Continue with Apple ID'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'facebook')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1877F2] py-2.5 text-xs font-bold text-white transition hover:brightness-110"
                >
                  <span>f</span>
                  <span>{lang === 'de' ? 'Weiter mit Facebook' : 'Continue with Facebook'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'spotify')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                >
                  <Disc3 className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Mit Spotify-Konto (E-Mail)' : 'Continue with Spotify Email'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('youtube', 'google')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-2.5 text-xs font-bold text-slate-900 transition hover:bg-slate-100"
                >
                  <span>G</span>
                  <span>{lang === 'de' ? 'Mit Google-Konto bei YouTube anmelden' : 'Sign in to YouTube with Google'}</span>
                </button>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setLoginModal(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('action.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
