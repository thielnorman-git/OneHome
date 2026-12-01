import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Disc3,
  Link2,
  Loader2,
  LogOut,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Sparkles,
  Trash2,
  Tv,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DashboardPrefs, MediaPreset, MediaSearchResult } from '@shared/types';
import { resolveMediaUrlApi, searchMediaApi } from '../api';
import { useI18n } from '../i18n';

interface MediaPlayerViewProps {
  presets: MediaPreset[];
  mediaAccounts?: DashboardPrefs['mediaAccounts'];
  onSavePresets: (next: MediaPreset[]) => Promise<void>;
  onUpdateMediaAccounts?: (next: NonNullable<DashboardPrefs['mediaAccounts']>) => Promise<void>;
}

const STARTER_PRESETS: Record<'spotify' | 'youtube', MediaPreset[]> = {
  spotify: [
    {
      id: 'starter-sp-lofi',
      kind: 'spotify',
      title: 'Lofi Beats',
      subtitle: 'Spotify Focus Playlist',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn',
    },
    {
      id: 'starter-sp-hits-de',
      kind: 'spotify',
      title: 'Top Hits Deutschland',
      subtitle: 'Spotify Charts DE',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DX4jP4eebSWR9',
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
      subtitle: 'YouTube Ambient',
      url: 'https://www.youtube.com/watch?v=Dx5qFachd3A',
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
      const qs = new URLSearchParams({ autoplay: '1', rel: '0' });
      if (listId) qs.set('list', listId);
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${qs.toString()}`;
    }
    if (listId) {
      return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}&autoplay=1`;
    }
    return null;
  } catch {
    return null;
  }
}

export function MediaPlayerView({
  presets,
  mediaAccounts,
  onSavePresets,
  onUpdateMediaAccounts,
}: MediaPlayerViewProps) {
  const { t, lang } = useI18n();
  const [activeTab, setActiveTab] = useState<'radio' | 'spotify' | 'youtube'>('spotify');
  const [activePreset, setActivePreset] = useState<MediaPreset | null>(
    () => presets.find((p) => p.kind === 'spotify') ?? STARTER_PRESETS.spotify[0]
  );
  const [playingRadio, setPlayingRadio] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.75);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  // Unified Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'radio' | 'spotify' | 'youtube'>('all');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<MediaSearchResult[]>([]);
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);

  // Quick Direct URL Play & Preset form
  const [quickUrl, setQuickUrl] = useState('');
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');

  // Account auth banner state
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const spotifySignedIn = Boolean(mediaAccounts?.spotifyConnected);
  const youtubeSignedIn = Boolean(mediaAccounts?.youtubeConnected);

  const savedForTab = useMemo(() => presets.filter((p) => p.kind === activeTab), [presets, activeTab]);
  const currentMedia = useMemo(() => {
    if (activePreset && activePreset.kind === activeTab) return activePreset;
    if (savedForTab.length > 0) return savedForTab[0];
    if (activeTab === 'spotify') return STARTER_PRESETS.spotify[0];
    if (activeTab === 'youtube') return STARTER_PRESETS.youtube[0];
    return null;
  }, [activePreset, activeTab, savedForTab]);

  const handleConnectAccount = (service: 'spotify' | 'youtube') => {
    if (service === 'spotify') {
      setAuthNotice(
        lang === 'de'
          ? 'Spotify-Konto verbunden. Hinweis: Melde dich im Browser bei open.spotify.com (Google, Apple, Facebook oder E-Mail) an, damit der eingebettete Player volle Titel statt 30s-Vorschauen spielt.'
          : 'Spotify account marked connected. Sign in once in your browser at open.spotify.com (Google, Apple, Facebook, or email) so the embedded player plays full tracks.'
      );
      void onUpdateMediaAccounts?.({
        ...mediaAccounts,
        spotifyConnected: true,
        spotifyProvider: 'spotify',
      });
    } else {
      setAuthNotice(
        lang === 'de'
          ? 'YouTube-Konto verbunden. Die Wiedergabe nutzt automatisch deine aktive Google/YouTube-Browsersitzung direkt in diesem Fenster.'
          : 'YouTube account marked connected. Embedded playback automatically inherits your active Google/YouTube browser session in this window.'
      );
      void onUpdateMediaAccounts?.({
        ...mediaAccounts,
        youtubeConnected: true,
      });
    }
  };

  const playPreset = (preset: MediaPreset) => {
    setActiveTab(preset.kind);
    setActivePreset(preset);
    setPlayerError(null);
    if (preset.kind === 'radio') {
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
    }
  };

  const togglePlayRadio = () => {
    if (!audioRef.current) return;
    if (playingRadio) {
      audioRef.current.pause();
      setPlayingRadio(false);
    } else {
      setPlayerError(null);
      void audioRef.current
        .play()
        .then(() => setPlayingRadio(true))
        .catch(() =>
          setPlayerError(
            lang === 'de' ? 'Radio-Stream-URL konnte nicht abgespielt werden.' : 'Unable to play this radio stream URL.'
          )
        );
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchWarnings([]);
    setPlayerError(null);
    try {
      const res = await searchMediaApi(searchQuery, searchScope);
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

  return (
    <div className="space-y-5">
      {/* Connected Accounts Bar (Spotify & YouTube — Same-Window Session, No Developer Keys) */}
      <div className="np-card space-y-2.5 rounded-3xl p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <UserCheck className="h-4 w-4 text-cyan-400" />
              <span>{t('media.accounts')}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">{t('media.signInHint')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Disc3 className={`h-4 w-4 ${spotifySignedIn ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">Spotify</span>
              {spotifySignedIn ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {t('media.connected')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateMediaAccounts?.({ ...mediaAccounts, spotifyConnected: false })
                    }
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={t('media.disconnect')}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConnectAccount('spotify')}
                  className="rounded-xl bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  {t('media.spotifyLogin')}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Tv className={`h-4 w-4 ${youtubeSignedIn ? 'text-rose-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">YouTube</span>
              {youtubeSignedIn ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {t('media.connected')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateMediaAccounts?.({ ...mediaAccounts, youtubeConnected: false })
                    }
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={t('media.disconnect')}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConnectAccount('youtube')}
                  className="rounded-xl bg-rose-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                >
                  {t('media.youtubeLogin')}
                </button>
              )}
            </div>
          </div>
        </div>

        {authNotice && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            <span>{authNotice}</span>
            <button type="button" onClick={() => setAuthNotice(null)} className="text-cyan-300 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Unified Search + Direct Link Quick-Play Bar */}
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

            <select
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value as 'all' | 'radio' | 'spotify' | 'youtube')}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
            >
              <option value="all">{lang === 'de' ? 'Alle Quellen' : 'All Sources'}</option>
              <option value="spotify">{t('media.spotify')}</option>
              <option value="youtube">{t('media.youtube')}</option>
              <option value="radio">{t('media.radio')}</option>
            </select>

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

        {searchResults.length > 0 && (
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {lang === 'de' ? 'Suchergebnisse' : 'Search Results'} ({searchResults.length})
              </span>
              <button type="button" onClick={() => setSearchResults([])} className="text-slate-400 hover:text-white">
                {t('action.close')}
              </button>
            </div>
            <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {searchResults.map((res) => (
                <div
                  key={res.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {res.artwork && (
                      <img
                        src={res.artwork}
                        alt={res.title}
                        className="h-10 w-10 shrink-0 rounded-xl object-cover"
                        loading="lazy"
                      />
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
                      {res.subtitle && (
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">{res.subtitle}</div>
                      )}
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
                      title={lang === 'de' ? 'Als Favorit speichern' : 'Save preset'}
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

      {/* Main Split: Embedded In-App Player + Library & Starter Picks */}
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
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="truncate text-sm font-semibold text-white">
                  {currentMedia?.title ?? 'Spotify Player'}
                </div>
                <span className="shrink-0 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  In-App Player
                </span>
              </div>
              {spotifyEmbed ? (
                <iframe
                  key={spotifyEmbed}
                  title={currentMedia?.title ?? 'Spotify'}
                  src={spotifyEmbed}
                  width="100%"
                  height="420"
                  allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                  loading="lazy"
                  className="rounded-2xl border border-slate-800 bg-slate-950"
                />
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Suche oben nach Künstlern/Songs oder füge einen open.spotify.com-Link ein.'
                    : 'Search artists/songs above or paste an open.spotify.com link.'}
                </div>
              )}
            </div>
          )}

          {activeTab === 'youtube' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="truncate text-sm font-semibold text-white">
                  {currentMedia?.title ?? 'YouTube Player'}
                </div>
                <span className="shrink-0 rounded-lg bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                  In-App Player
                </span>
              </div>
              {youtubeEmbed ? (
                <div className="aspect-video w-full overflow-hidden rounded-2xl border border-slate-800 bg-black">
                  <iframe
                    key={youtubeEmbed}
                    title={currentMedia?.title ?? 'YouTube'}
                    src={youtubeEmbed}
                    className="h-full w-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Suche oben nach Videos oder füge einen youtube.com-Link ein.'
                    : 'Search videos above or paste a youtube.com link.'}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Saved Favorites + Starter Suggestions + Add Preset */}
        <div className="np-card space-y-4 rounded-3xl p-5 lg:col-span-5">
          <h3 className="text-sm font-semibold text-white">{t('media.presets')}</h3>

          {savedForTab.length > 0 ? (
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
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
          ) : (
            activeTab !== 'radio' && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                  <span>{lang === 'de' ? 'Schnellstart-Empfehlungen' : 'Quick Starter Picks'}</span>
                </div>
                {STARTER_PRESETS[activeTab].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => playPreset(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-2xl border p-3 text-left transition ${
                      currentMedia?.id === item.id
                        ? 'border-cyan-500/50 bg-cyan-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">{item.title}</div>
                      <div className="truncate text-[11px] text-slate-400">{item.subtitle}</div>
                    </div>
                    <Play className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  </button>
                ))}
              </div>
            )
          )}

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
              placeholder={lang === 'de' ? 'Titel (optional – wird automatisch erkannt)' : 'Title (optional – auto-detected)'}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={newSubtitle}
                onChange={(e) => setNewSubtitle(e.target.value)}
                placeholder={lang === 'de' ? 'Notiz / Genre (optional)' : 'Genre / note (optional)'}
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
        </div>
      </div>
    </div>
  );
}
