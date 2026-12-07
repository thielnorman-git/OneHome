import { Disc3, ExternalLink, Pause, Play, Radio, Square, Tv, Volume2, VolumeX } from 'lucide-react';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';
import { useI18n } from '../i18n';
import { useUiStyle } from '../uiStyle';
import { MediaMiniPlayerClassic } from './MediaMiniPlayer.classic';

interface MediaMiniPlayerProps {
  state: MediaPlaybackSnapshot;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onChangeVolume: (v: number) => void;
  onStop: () => void;
  onOpenMediaView: () => void;
}

function MediaMiniPlayerSwiss({
  state,
  onTogglePlay,
  onToggleMute,
  onChangeVolume,
  onStop,
  onOpenMediaView,
}: MediaMiniPlayerProps) {
  const { lang } = useI18n();
  if (!state.sessionActive || !state.media) return null;

  const { media, playingRadio, playingYouTube, playingSpotify, spotifyControlReady, muted, volume } = state;
  const kindMeta =
    media.kind === 'spotify'
      ? {
          label: 'SPOTIFY',
          badge: 'border-emerald-400/50 bg-emerald-400/10 text-emerald-400',
          icon: Disc3,
        }
      : media.kind === 'youtube'
        ? {
            label: 'YOUTUBE',
            badge: 'border-rose-500/50 bg-rose-500/10 text-rose-400',
            icon: Tv,
          }
        : {
            label: 'RADIO',
            badge: 'border-cyan-400/50 bg-cyan-400/10 text-cyan-400',
            icon: Radio,
          };

  const Icon = kindMeta.icon;
  const isRadio = media.kind === 'radio';
  const isYouTube = media.kind === 'youtube';
  const isSpotify = media.kind === 'spotify';
  const hasPlayControl = isRadio || isYouTube || (isSpotify && Boolean(spotifyControlReady));
  const hasVolumeControl = isRadio || isYouTube || (isSpotify && Boolean(spotifyControlReady));
  const isPlaying = isRadio
    ? playingRadio
    : isYouTube
      ? playingYouTube
      : spotifyControlReady
        ? Boolean(playingSpotify)
        : true;

  return (
    <div
      role="region"
      aria-label={lang === 'de' ? 'Mini-Player' : 'Mini Player'}
      className="fixed right-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 z-50 mx-auto flex max-w-xl flex-col gap-2.5 rounded-[2px] border border-zinc-700 border-t-2 border-t-amber-400 bg-zinc-900 px-3.5 py-3 shadow-none sm:right-4 sm:bottom-4 sm:left-auto sm:w-[440px] sm:px-4"
    >
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onOpenMediaView}
          className="group flex min-w-0 flex-1 items-center gap-3 text-left"
          title={lang === 'de' ? 'Mediaplayer öffnen' : 'Open Media Player'}
        >
          <div className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border ${kindMeta.badge}`}>
            <Icon className="h-4 w-4" />
            <span
              className={`absolute -top-1 -right-1 h-2 w-2 rounded-full border border-zinc-900 ${
                isPlaying ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`rounded-[2px] border px-1 py-0.5 font-mono text-[9px] font-medium tracking-wider uppercase ${kindMeta.badge}`}>
                {kindMeta.label}
              </span>
              <span className="truncate text-xs font-semibold text-zinc-100 group-hover:text-amber-400">
                {media.title}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-400">
              {hasPlayControl
                ? isPlaying
                  ? lang === 'de'
                    ? 'LIVE · HINTERGRUND'
                    : 'LIVE · BACKGROUND'
                  : lang === 'de'
                    ? 'PAUSIERT'
                    : 'PAUSED'
                : lang === 'de'
                  ? 'SPOTIFY · KLICK ZUM STEUERN'
                  : 'SPOTIFY · CLICK TO CONTROL'}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {hasPlayControl && (
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-8 w-8 items-center justify-center rounded-[2px] border border-amber-500 bg-amber-500 text-zinc-950 transition-colors hover:bg-amber-400"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenMediaView}
            title={lang === 'de' ? 'Zum Mediaplayer' : 'Open Media Player'}
            className="flex h-8 w-8 items-center justify-center rounded-[2px] border border-zinc-700 bg-zinc-950 text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onStop}
            title={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
            aria-label={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
            className="flex h-8 w-8 items-center justify-center rounded-[2px] border border-rose-500/40 bg-zinc-950 text-rose-400 transition-colors hover:bg-rose-500/15"
          >
            <Square className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-zinc-800 pt-2">
        {hasVolumeControl ? (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              title={muted ? (lang === 'de' ? 'Ton an' : 'Unmute') : lang === 'de' ? 'Stummschalten' : 'Mute'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600 hover:text-zinc-100"
            >
              {muted || volume === 0 ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <input
              type="range"
              aria-label={lang === 'de' ? 'Lautstärke' : 'Volume'}
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              className="flex-1 cursor-pointer"
            />
            <span className="w-9 shrink-0 text-right font-mono text-[10px] text-zinc-400 tabular-nums">
              {muted || volume === 0 ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </>
        ) : (
          <div className="flex w-full items-center gap-2 text-[11px] text-zinc-400">
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <span className="truncate">
              {lang === 'de'
                ? 'Lautstärke über Gerät/System regeln (Spotify-Embed)'
                : 'Use device/system volume (Spotify embed)'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function MediaMiniPlayer(props: MediaMiniPlayerProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <MediaMiniPlayerClassic {...props} /> : <MediaMiniPlayerSwiss {...props} />;
}
