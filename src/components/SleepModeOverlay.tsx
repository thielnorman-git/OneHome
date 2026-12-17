import { useEffect, useRef } from 'react';

interface SleepModeOverlayProps {
  open: boolean;
  lang: 'de' | 'en';
  onWake: () => void;
}

/**
 * Tiefschwarze, ablenkungsfreie Ruheansicht (Screen off / Nachtmodus).
 * Ein einfacher Touch/Klick oder Tastendruck weckt die Anzeige sofort wieder auf.
 * Eine kurze Schutzzeit nach dem Einblenden verhindert, dass derselbe Tipp,
 * der den Ruhemodus gestartet hat, ihn sofort wieder beendet.
 */
export function SleepModeOverlay({ open, lang, onWake }: SleepModeOverlayProps) {
  const armedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!open) return;
    armedAtRef.current = Date.now() + 400;

    const tryWake = (e?: Event) => {
      if (Date.now() < armedAtRef.current) return;
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      onWake();
    };

    const onKeyDown = (e: KeyboardEvent) => tryWake(e);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onWake]);

  if (!open) return null;

  const handleWakePointer = (e: React.SyntheticEvent) => {
    if (Date.now() < armedAtRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    onWake();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={
        lang === 'de'
          ? 'Ruhemodus aktiv. Tippen oder Taste drücken zum Aufwecken.'
          : 'Sleep mode active. Tap or press any key to wake.'
      }
      data-testid="sleep-mode-overlay"
      className="oh-sleep-overlay"
      onPointerDown={handleWakePointer}
      onClick={handleWakePointer}
    />
  );
}
