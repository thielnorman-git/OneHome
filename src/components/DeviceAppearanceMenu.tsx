import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LayoutGrid,
  LayoutPanelLeft,
  LayoutPanelTop,
  Monitor,
  Moon,
  Power,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type { ColorMode, DesignPreset, NavLayout } from '@shared/types';
import { placePopover } from '../popoverPlacement';
import type { DeviceAppearanceOverrides } from '../theme';

interface DeviceAppearanceMenuProps {
  designPreset: DesignPreset;
  navLayout: NavLayout;
  colorMode: ColorMode;
  hasDeviceOverride: boolean;
  lang: 'de' | 'en';
  /** Compact inline block inside a mobile drawer instead of a header popover trigger. */
  variant?: 'popover' | 'inline';
  onChange: (patch: DeviceAppearanceOverrides) => void;
  onReset: () => void;
  onOpenRestart?: () => void;
  onAfterSelect?: () => void;
}

const PRESET_OPTIONS: Array<{ id: DesignPreset; labelDe: string; labelEn: string }> = [
  { id: 'card_board', labelDe: 'Card Board', labelEn: 'Card Board' },
  { id: 'classic', labelDe: 'Klassisch', labelEn: 'Classic' },
  { id: 'swiss_grid', labelDe: 'Swiss Grid', labelEn: 'Swiss Grid' },
];

const NAV_OPTIONS: Array<{ id: NavLayout; labelDe: string; labelEn: string; icon: typeof LayoutPanelLeft }> = [
  { id: 'left', labelDe: 'Seite', labelEn: 'Side', icon: LayoutPanelLeft },
  { id: 'top', labelDe: 'Oben', labelEn: 'Top', icon: LayoutPanelTop },
];

const COLOR_OPTIONS: Array<{ id: ColorMode; labelDe: string; labelEn: string; icon: typeof Sun }> = [
  { id: 'light', labelDe: 'Hell', labelEn: 'Light', icon: Sun },
  { id: 'dark', labelDe: 'Dunkel', labelEn: 'Dark', icon: Moon },
  { id: 'system', labelDe: 'Auto', labelEn: 'Auto', icon: Monitor },
];

export function getPresetShortLabel(preset: DesignPreset, lang: 'de' | 'en'): string {
  const found = PRESET_OPTIONS.find((p) => p.id === preset);
  if (!found) return 'Card Board';
  return lang === 'de' ? found.labelDe : found.labelEn;
}

/**
 * Gerätebezogener Ansichts-Umschalter (Shell / Navigation / Farbmodus) für OneHome Klassisch,
 * Swiss Grid und das mobile Menü. Speichert ausschließlich lokal im Browser (localStorage),
 * ohne Admin-Zugang und ohne andere Geräte zu beeinflussen.
 */
export function DeviceAppearanceMenu({
  designPreset,
  navLayout,
  colorMode,
  hasDeviceOverride,
  lang,
  variant = 'popover',
  onChange,
  onReset,
  onOpenRestart,
  onAfterSelect,
}: DeviceAppearanceMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || variant !== 'popover') return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    setPos(
      placePopover(
        { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [open, variant, hasDeviceOverride]);

  useEffect(() => {
    if (!open || variant !== 'popover') {
      setPos(null);
      return;
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onReposition = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const rect = trigger.getBoundingClientRect();
      setPos(
        placePopover(
          { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          { width: panel.offsetWidth, height: panel.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight }
        )
      );
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, variant]);

  const controls = (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          {lang === 'de' ? 'Ansicht / Shell' : 'View / Shell'}
        </div>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={lang === 'de' ? 'Ansicht / Shell' : 'View / Shell'}>
          {PRESET_OPTIONS.map((opt) => {
            const active = designPreset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-active={active ? 'true' : 'false'}
                data-testid={`device-shell-${opt.id}`}
                onClick={() => {
                  onChange({ designPreset: opt.id });
                  setOpen(false);
                  onAfterSelect?.();
                }}
                className={`inline-flex min-h-[44px] items-center justify-center rounded-lg border px-2 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                <span className="truncate">{lang === 'de' ? opt.labelDe : opt.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          {lang === 'de' ? 'Navigation' : 'Navigation'}
        </div>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={lang === 'de' ? 'Navigation' : 'Navigation'}>
          {NAV_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = navLayout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-active={active ? 'true' : 'false'}
                data-testid={`device-nav-${opt.id}`}
                onClick={() => {
                  onChange({ navLayout: opt.id });
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{lang === 'de' ? opt.labelDe : opt.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          {lang === 'de' ? 'Farbmodus' : 'Color Mode'}
        </div>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={lang === 'de' ? 'Farbmodus' : 'Color Mode'}>
          {COLOR_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = colorMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-active={active ? 'true' : 'false'}
                data-testid={`device-color-${opt.id}`}
                onClick={() => {
                  onChange({ colorMode: opt.id });
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{lang === 'de' ? opt.labelDe : opt.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {hasDeviceOverride && (
        <button
          type="button"
          data-testid="device-appearance-reset"
          onClick={() => {
            onReset();
            setOpen(false);
            onAfterSelect?.();
          }}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lang === 'de' ? 'Server-Standard nutzen' : 'Use server default'}</span>
        </button>
      )}

      {onOpenRestart && (
        <div className="border-t border-slate-800 pt-2.5">
          <button
            type="button"
            data-testid="device-menu-restart"
            onClick={() => {
              setOpen(false);
              onAfterSelect?.();
              onOpenRestart();
            }}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-xs font-medium text-slate-200 transition hover:border-amber-500/50 hover:text-white"
          >
            <Power className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{lang === 'de' ? 'Neustart / Neu laden' : 'Restart / Reload'}</span>
          </button>
        </div>
      )}
    </div>
  );

  if (variant === 'inline') {
    return (
      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
            <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            {lang === 'de' ? 'Ansicht (dieses Gerät)' : 'View (this device)'}
          </span>
          <span className="text-[10px] text-slate-400">
            {lang === 'de' ? 'Nur lokal' : 'Local only'}
          </span>
        </div>
        {controls}
      </div>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="device-appearance-trigger"
        title={
          lang === 'de'
            ? 'Geräte-Ansicht wechseln (gilt nur auf diesem Gerät)'
            : 'Switch view on this device (local only)'
        }
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-amber-400/60 hover:text-white"
      >
        <LayoutGrid className="h-4 w-4 text-amber-400" aria-hidden="true" />
        <span className="hidden xl:inline">{getPresetShortLabel(designPreset, lang)}</span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={lang === 'de' ? 'Geräte-Ansicht' : 'Device view'}
            data-testid="device-appearance-popover"
            style={{
              position: 'fixed',
              left: pos ? `${pos.left}px` : '-9999px',
              top: pos ? `${pos.top}px` : '-9999px',
              visibility: pos ? 'visible' : 'hidden',
            }}
            className="z-[70] w-[300px] max-w-[calc(100vw-24px)] rounded-2xl border border-slate-700 bg-slate-900 p-4 text-slate-100 shadow-2xl"
          >
            <div className="mb-3 flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div>
                <div className="text-xs font-bold text-slate-100">
                  {lang === 'de' ? 'Geräte-Ansicht' : 'Device View'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Nur für dieses Gerät (Browser)'
                    : 'Only for this device (browser)'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {controls}
          </div>,
          document.body
        )}
    </>
  );
}
