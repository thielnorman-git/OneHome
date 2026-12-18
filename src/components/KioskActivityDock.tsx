import { useState } from 'react';
import { BellRing, Check, Music2, Pause, Play, Timer } from 'lucide-react';
import { formatTimerClock, getTimerRemainingMs, isTimerFinished } from '@shared/kitchenTimer';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { isMediaPlaying, kioskTimers } from '../kioskActivity';
import { useStableTimerOrder } from '../hooks/useStableTimerOrder';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';

interface KioskActivityDockProps {
  media?: MediaPlaybackSnapshot;
  onToggleMedia?: () => void;
  lang: 'de' | 'en';
}

/**
 * Quiet chips above the screensaver clock. They sit in the layout flow, so they cannot cover the day's
 * entries. Taps and keys on them stay here and do not end the screensaver.
 */
export function KioskActivityDock({ media, onToggleMedia, lang }: KioskActivityDockProps) {
  const de = lang === 'de';
  const { timers, nowMs, toggleTimer, acknowledgeAll } = useKitchenTimers();
  // Paused from here: the chip stays until the screensaver closes, so it can be undone
  const [pausedTimerId, setPausedTimerId] = useState<string | null>(null);
  const [pausedMediaUrl, setPausedMediaUrl] = useState<string | null>(null);

  const visible = new Set(kioskTimers(timers, nowMs, pausedTimerId).map((t) => t.id));
  const shown = useStableTimerOrder(timers, nowMs).filter((t) => visible.has(t.id));
  const timer = shown[0];
  const playing = isMediaPlaying(media);
  const showMedia = Boolean(media?.media && (playing || (media.sessionActive && media.media.url === pausedMediaUrl)));
  if (!timer && !showMedia) return null;

  const finished = timer ? isTimerFinished(timer, nowMs) : false;

  return (
    <div
      className="oh-kiosk-dock"
      data-testid="kiosk-activity-dock"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {timer && (
        <div className={`oh-kiosk-chip ${finished ? 'is-ringing' : ''}`} data-testid="kiosk-timer-chip" role="status">
          {finished ? <BellRing aria-hidden="true" /> : <Timer aria-hidden="true" />}
          <span className="oh-kiosk-chip-text">
            <span className="oh-kiosk-chip-label">
              {timer.name || (de ? 'Kochtimer' : 'Timer')}
              {shown.length > 1 ? ` · +${shown.length - 1}` : ''}
            </span>
            <span className="oh-kiosk-chip-value">
              {finished ? (de ? 'Fertig!' : 'Done!') : formatTimerClock(getTimerRemainingMs(timer, nowMs))}
            </span>
          </span>
          <button
            type="button"
            className="oh-kiosk-chip-button"
            data-testid={finished ? 'kiosk-timer-ack' : 'kiosk-timer-toggle'}
            aria-label={
              finished
                ? de ? 'Alarm stoppen' : 'Stop alarm'
                : timer.status === 'running'
                  ? de ? 'Timer pausieren' : 'Pause timer'
                  : de ? 'Timer fortsetzen' : 'Resume timer'
            }
            onClick={() => {
              if (finished) {
                acknowledgeAll();
                return;
              }
              setPausedTimerId(timer.status === 'running' ? timer.id : null);
              toggleTimer(timer.id);
            }}
          >
            {finished ? <Check aria-hidden="true" /> : timer.status === 'running' ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
        </div>
      )}
      {showMedia && media?.media && (
        <div className="oh-kiosk-chip" data-testid="kiosk-media-chip">
          <Music2 aria-hidden="true" />
          <span className="oh-kiosk-chip-text">
            <span className="oh-kiosk-chip-label">
              {playing ? (de ? 'Läuft' : 'Playing') : de ? 'Pausiert' : 'Paused'}
            </span>
            <span className="oh-kiosk-chip-title">{media.media.title}</span>
          </span>
          {onToggleMedia && (
            <button
              type="button"
              className="oh-kiosk-chip-button"
              data-testid="kiosk-media-toggle"
              aria-label={playing ? 'Pause' : de ? 'Abspielen' : 'Play'}
              onClick={() => {
                setPausedMediaUrl(playing ? media.media!.url : null);
                onToggleMedia();
              }}
            >
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
