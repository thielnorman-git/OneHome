import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X } from 'lucide-react';
import type { HueScene } from '@shared/types';
import { placePopover } from '../popoverPlacement';

interface Props {
  scenes: HueScene[];
  selectedId?: string;
  roomName: string;
  lang: 'de' | 'en';
  onPick: (scene: HueScene) => void;
}

const NARROW = '(max-width: 767px)';

/**
 * "Szenen · N" pill for the header of a room card. The scenes open in a popover next to the pill, on a
 * narrow screen in a centred sheet. The panel lives in a portal: cards blur their background, which
 * would clip and cover a popover that is part of the card. A tap outside, Escape, the close button and
 * picking a scene close it.
 */
export function ScenePopover({ scenes, selectedId, roomName, lang, onPick }: Props) {
  const de = lang === 'de';
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const close = (returnFocus = true) => {
    setOpen(false);
    setPos(null);
    if (returnFocus) buttonRef.current?.focus();
  };

  // Next to the pill (not on a narrow screen, where the sheet is centred)
  useLayoutEffect(() => {
    if (!open || narrow) return;
    const button = buttonRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;
    const a = button.getBoundingClientRect();
    setPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [open, narrow]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    // The pill moves with the page: a popover left behind would point at nothing
    const onMove = (e: Event) => {
      // Scrolling the list inside the panel is not the page moving away
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      close(false);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    if (!narrow) window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, narrow]);

  // Keyboard users land on the scenes once the panel is visible (placed next to the pill, or the sheet)
  const placed = narrow || pos !== null;
  useEffect(() => {
    if (open && placed) panelRef.current?.querySelector<HTMLElement>('button[data-scene]')?.focus();
  }, [open, placed]);

  const hasSelection = scenes.some((s) => s.id === selectedId);
  const title = de ? `Szenen ${roomName}` : `Scenes ${roomName}`;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${title} (${scenes.length})`}
        onClick={() => (open ? close() : setOpen(true))}
        className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap transition ${
          hasSelection || open
            ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-500/40'
        }`}
      >
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        <span>
          {de ? 'Szenen' : 'Scenes'} · {scenes.length}
        </span>
      </button>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[60]" data-testid="scene-popover-layer">
            {/* Tap outside closes; dimmed only where the panel is a sheet */}
            <div
              aria-hidden
              data-testid="scene-popover-backdrop"
              onClick={() => close()}
              className={`absolute inset-0 ${narrow ? 'bg-black/50' : ''}`}
            />
            <div
              ref={panelRef}
              role="dialog"
              aria-label={title}
              data-testid="scene-popover"
              style={
                narrow
                  ? undefined
                  : { left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }
              }
              className={`np-card absolute flex flex-col rounded-2xl p-3 shadow-xl ${
                narrow
                  ? 'inset-x-4 top-1/2 max-h-[75vh] -translate-y-1/2'
                  : 'max-h-[min(70vh,28rem)] w-72'
              }`}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="min-w-0 truncate text-sm font-bold text-white">{title}</h4>
                <button
                  type="button"
                  onClick={() => close()}
                  aria-label={de ? 'Schließen' : 'Close'}
                  className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5 overflow-y-auto min-[420px]:grid-cols-2 md:grid-cols-1">
                {scenes.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    data-scene
                    aria-pressed={selectedId === sc.id}
                    onClick={() => {
                      onPick(sc);
                      close(false);
                    }}
                    className={`min-h-[44px] rounded-lg border px-3 text-left text-xs font-medium transition ${
                      selectedId === sc.id
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-500/40'
                    }`}
                  >
                    {sc.name}
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
