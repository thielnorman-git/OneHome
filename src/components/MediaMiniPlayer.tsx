import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Disc3,
  ExternalLink,
  GripVertical,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Square,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';
import { useI18n } from '../i18n';

interface MediaMiniPlayerProps {
  state: MediaPlaybackSnapshot;
  onTogglePlay: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onToggleMute: () => void;
  onChangeVolume: (v: number) => void;
  onStop: () => void;
  onOpenMediaView: () => void;
}

const VIEWPORT_MARGIN = 12;

function MediaMiniPlayerSwiss({
  state,
  onTogglePlay,
  onPrevious,
  onNext,
  onToggleMute,
  onChangeVolume,
  onStop,
  onOpenMediaView,
}: MediaMiniPlayerProps) {
  const { lang } = useI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
  } | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const clampPosition = useCallback((left: number, top: number) => {
    const el = rootRef.current;
    const width = el?.offsetWidth ?? 420;
    const height = el?.offsetHeight ?? 120;
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
    return {
      left: Math.min(maxLeft, Math.max(VIEWPORT_MARGIN, Math.round(left))),
      top: Math.min(maxTop, Math.max(VIEWPORT_MARGIN, Math.round(top))),
    };
  }, []);

  useEffect(() => {
    if (!position) return;
    const onResize = () => {
      setPosition((prev) => (prev ? clampPosition(prev.left, prev.top) : null));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [position, clampPosition]);

  const handleDragPointerDown = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      originLeft: rect.left,
      originTop: rect.top,
    };
    setDragging(true);
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore if capture unsupported
    }
  };

  const handleDragPointerMove = (ev: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    const nextLeft = drag.originLeft + (ev.clientX - drag.startX);
    const nextTop = drag.originTop + (ev.clientY - drag.startY);
    setPosition(clampPosition(nextLeft, nextTop));
  };

  const handleDragPointerEnd = (ev: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // ignore
    }
  };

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
      ref={rootRef}
      role="region"
      data-testid="media-miniplayer"
      data-dragging={dragging ? 'true' : 'false'}
      aria-label={lang === 'de' ? 'Mini-Player' : 'Mini Player'}
      style={
        position
          ? {
              left: `${position.left}px`,
              top: `${position.top}px`,
              right: 'auto',
              bottom: 'auto',
            }
          : undefined
      }
      className={`fixed right-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 z-50 flex w-auto max-w-[calc(100vw-1.5rem)] flex-col gap-2 rounded-2xl border border-slate-700 border-t-2 border-t-cyan-400 bg-slate-900 px-3 py-2.5 shadow-lg sm:right-4 sm:bottom-4 sm:left-auto sm:w-[460px] sm:px-3.5 ${
        dragging ? 'select-none ring-2 ring-cyan-400/50' : ''
      }`}
    >
      <div className="flex items-center gap-1.5">
        {/* Dedizierter Griffbereich zum Verschieben (touch-action: none nur hier!) */}
        <button
          type="button"
          data-testid="miniplayer-drag-handle"
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerEnd}
          onPointerCancel={handleDragPointerEnd}
          onDoubleClick={() => setPosition(null)}
          style={{ touchAction: 'none' }}
          aria-label={
            lang === 'de'
              ? 'Mini-Player verschieben (Doppelklick zum Zurücksetzen)'
              : 'Drag mini player (double-click to reset position)'
          }
          title={
            lang === 'de'
              ? 'Ziehen zum Verschieben · Doppelklick setzt Position zurück'
              : 'Drag to move · double-click to reset'
          }
          className="inline-flex h-[44px] w-[32px] shrink-0 cursor-grab items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenMediaView}
          className="group flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
          title={lang === 'de' ? 'Mediaplayer öffnen' : 'Open Media Player'}
        >
          <div className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${kindMeta.badge}`}>
            <Icon className="h-4 w-4" />
            <span
              className={`absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 border-slate-900 ${
                isPlaying ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${kindMeta.badge}`}>
                {kindMeta.label}
              </span>
              <span className="truncate text-xs font-semibold text-slate-100 group-hover:text-cyan-300">
                {media.title}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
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
          {onPrevious && (
            <button
              type="button"
              data-testid="miniplayer-prev"
              onClick={onPrevious}
              aria-label={lang === 'de' ? 'Vorheriger Titel' : 'Previous track'}
              title={lang === 'de' ? 'Vorheriger Titel' : 'Previous track'}
              className="inline-flex h-[44px] w-[38px] items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-slate-200 transition hover:border-slate-600 hover:text-white"
            >
              <SkipBack className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {hasPlayControl && (
            <button
              type="button"
              data-testid="miniplayer-toggle-play"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-cyan-500 text-slate-950 transition hover:bg-cyan-400"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
          )}

          {onNext && (
            <button
              type="button"
              data-testid="miniplayer-next"
              onClick={onNext}
              aria-label={lang === 'de' ? 'Nächster Titel' : 'Next track'}
              title={lang === 'de' ? 'Nächster Titel' : 'Next track'}
              className="inline-flex h-[44px] w-[38px] items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-slate-200 transition hover:border-slate-600 hover:text-white"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onStop}
            title={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
            aria-label={lang === 'de' ? 'Wiedergabe stoppen' : 'Stop playback'}
            className="inline-flex h-[44px] w-[38px] items-center justify-center rounded-xl border border-rose-500/40 bg-slate-950 text-rose-400 transition hover:bg-rose-500/15"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-slate-800 pt-2">
        {hasVolumeControl ? (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              title={muted ? (lang === 'de' ? 'Ton an' : 'Unmute') : lang === 'de' ? 'Stummschalten' : 'Mute'}
              className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-slate-100"
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              aria-label={lang === 'de' ? 'Lautstärke' : 'Volume'}
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              className="flex-1 cursor-pointer accent-cyan-400"
            />
            <span className="w-9 shrink-0 text-right font-mono text-[10px] text-slate-400 tabular-nums">
              {muted || volume === 0 ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px] text-slate-400">
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">
              {lang === 'de'
                ? 'Lautstärke über Gerät/System regeln (Spotify-Embed)'
                : 'Use device/system volume (Spotify embed)'}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={onOpenMediaView}
          aria-label={lang === 'de' ? 'Zum Mediaplayer' : 'Open Media Player'}
          title={lang === 'de' ? 'Zum Mediaplayer' : 'Open Media Player'}
          className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-slate-600 hover:text-white"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function MediaMiniPlayer(props: MediaMiniPlayerProps) {
  return <MediaMiniPlayerSwiss {...props} />;
}
