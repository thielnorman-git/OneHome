import { Disc3, ExternalLink, Pause, Play, Radio, Square, Tv, Volume2, VolumeX } from 'lucide-react';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';
import { useI18n } from '../i18n';

interface MediaMiniPlayerProps {
  state: MediaPlaybackSnapshot;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onChangeVolume: (v: number) => void;
  onStop: () => void;
  onOpenMediaView: () => void;
}

export function MediaMiniPlayer({
  state,
  onTogglePlay,
  onToggleMute,
  onChangeVolume,
  onStop,
  onOpenMediaView,
}: MediaMiniPlayerProps) {
  const { lang } = useI18n();
  if (!state.sessionActive || !state.media) return null;

  const { media, playingRadio, playingYouTube, muted, volume } = state;
  const kindMeta =
    media.kind === 'spotify'
      ? {
          label: 'Spotify',
          badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
          icon: Disc3,
        }
      : media.kind === 'youtube'
        ? {
            label: 'YouTube',
            badge: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
            icon: Tv,
          }
        : {
            label: 'Radio',
            badge: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
            icon: Radio,
          };

  const Icon = kindMeta.icon;
  const isRadio = media.kind === 'radio';
  const isYouTube = media.kind === 'youtube';
  const hasDirectControls = isRadio || isYouTube;
  const isPlaying = isRadio ? playingRadio : isYouTube ? playingYouTube : true;

  return (
    <div
      role="region"
      aria-label={lang === 'de' ? 'Mini-Player' : 'Mini Player'}
      className="fixed right-4 bottom-4 left-4 z-50 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-3.5 py-2.5 shadow-2xl shadow-black/60 backdrop-blur-md sm:left-auto sm:w-[460px]"
    >
      <button
        type="button"
        onClick={onOpenMediaView}
        className="group flex min-w-0 flex-1 items-center gap-3 text-left"
        title={lang === 'de' ? 'Mediaplayer öffnen' : 'Open Media Player'}
      >
        <div className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${kindMeta.badge}`}>
          <Icon className={`h-5 w-5 ${isPlaying ? 'animate-pulse' : ''}`} />
          <span
            className={`absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 border-slate-900 ${
              isPlaying ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${kindMeta.badge}`}>
              {kindMeta.label}
            </span>
            <span className="truncate text-xs font-semibold text-white group-hover:text-cyan-300">
              {media.title}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {hasDirectControls
              ? isPlaying
                ? lang === 'de'
                  ? 'Läuft im Hintergrund'
                  : 'Playing in background'
                : lang === 'de'
                  ? 'Pausiert · Play zum Fortsetzen'
                  : 'Paused · Click Play to resume'
              : lang === 'de'
                ? 'Spotify im Hintergrund · Klick zum Steuern'
                : 'Spotify in background · Click to control'}
          </div>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        {hasDirectControls && (
          <>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500 text-slate-950 hover:bg-cyan-400"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              className="hidden h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-300 hover:text-white sm:flex"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <input
              type="range"
              aria-label={lang === 'de' ? 'Lautstärke' : 'Volume'}
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              className="hidden w-16 accent-cyan-400 sm:block"
            />
          </>
        )}

        <button
          type="button"
          onClick={onOpenMediaView}
          title={lang === 'de' ? 'Zum Mediaplayer' : 'Open Media Player'}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onStop}
          title={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
          aria-label={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
        >
          <Square className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
