import { LayoutPanelLeft, LayoutPanelTop, Monitor, Moon, Sun } from 'lucide-react';
import type { ColorMode, DesignPreset, NavLayout } from '@shared/types';

export interface AppearanceValues {
  designPreset: DesignPreset;
  navLayout: NavLayout;
  colorMode: ColorMode;
}

interface AppearancePickersProps extends AppearanceValues {
  lang: 'de' | 'en';
  onChange: (patch: Partial<AppearanceValues>) => void;
}

const OPTION_BASE = 'flex min-h-[44px] rounded-2xl border p-3.5 text-left transition';
const OPTION_ON = 'border-cyan-500/70 bg-cyan-500/10 ring-1 ring-cyan-500/35';
const OPTION_OFF = 'border-slate-800 bg-slate-950/60 hover:border-slate-700';

function Radio({ active }: { active: boolean }) {
  return (
    <span
      className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
        active ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
      }`}
    />
  );
}

/**
 * Design, Navigations-Position und Farbmodus (3 × 2 × 3). Dieselben Auswahlfelder dienen
 * zwei Zwecken: als Wahl dieses Geräts („Mein Profil“) und als Standard für neue Geräte (System).
 */
export function AppearancePickers({ lang, designPreset, navLayout, colorMode, onChange }: AppearancePickersProps) {
  const de = lang === 'de';

  const presets: Array<{ id: DesignPreset; title: string; badge?: string; desc: string; swatches: string[] }> = [
    {
      id: 'card_board',
      title: 'Card Board',
      badge: de ? 'Standard' : 'Default',
      desc: de
        ? 'Ruhiges Karteikarten-Board im Papier-/Schiefer-Look für Wanddisplay, iPad & iPhone.'
        : 'Calm paper/slate card board optimized for wall display, iPad & iPhone.',
      swatches: ['#d8dadf', '#eef0f4', '#222733', '#c75320'],
    },
    {
      id: 'swiss_grid',
      title: 'Swiss Grid',
      desc: de
        ? 'Präzises technisches Raster mit scharfen 2-px-Kanten, 1-px-Linien & Gold-Akzent.'
        : 'Precise technical grid with sharp 2px geometry, hairlines & gold accents.',
      swatches: ['#09090b', '#111113', '#f59e0b', '#f4f4f5'],
    },
    {
      id: 'classic',
      title: de ? 'OneHome Klassisch' : 'OneHome Classic',
      desc: de
        ? 'Desktop-orientiertes klassisches Layout mit weichen Karten & kompakter Kopfzeile.'
        : 'Desktop-oriented classic layout with soft rounded cards & compact header.',
      swatches: ['#0f141e', '#171e2c', '#38bdf8', '#f4f6f9'],
    },
  ];

  const navs = [
    {
      id: 'left' as NavLayout,
      icon: LayoutPanelLeft,
      title: de ? 'Seite' : 'Side',
      desc: de
        ? 'Vertikale Seitenleiste / Karteikarten-Rail links (Standard).'
        : 'Vertical sidebar / left card rail (default).',
    },
    {
      id: 'top' as NavLayout,
      icon: LayoutPanelTop,
      title: de ? 'Oben' : 'Top',
      desc: de
        ? 'Horizontale Navigationsleiste oben — volle Breite für Inhalte.'
        : 'Horizontal top navigation bar — full width for content.',
    },
  ];

  const modes = [
    {
      id: 'light' as ColorMode,
      icon: Sun,
      title: de ? 'Hell' : 'Light',
      desc: de
        ? 'Helle, tageslichttaugliche Oberflächen mit klarem Kontrast.'
        : 'Bright daylight-friendly surfaces with calibrated contrast.',
    },
    {
      id: 'dark' as ColorMode,
      icon: Moon,
      title: de ? 'Dunkel' : 'Dark',
      desc: de
        ? 'Augenschonender Dunkelmodus für Abend & Wanddisplay.'
        : 'Eye-friendly dark mode for evening & wall display.',
    },
    {
      id: 'system' as ColorMode,
      icon: Monitor,
      title: 'Auto',
      desc: de
        ? 'Folgt automatisch den Hell-/Dunkel-Einstellungen deines Geräts.'
        : 'Automatically follows your device light/dark preference.',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="space-y-2.5" data-testid="design-picker">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          {de ? '1. Design' : '1. Design'}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {presets.map((preset) => {
            const active = designPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                data-testid={`design-option-${preset.id}`}
                onClick={() => onChange({ designPreset: preset.id })}
                className={`${OPTION_BASE} flex-col justify-between ${active ? OPTION_ON : OPTION_OFF}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{preset.title}</span>
                    {preset.badge && (
                      <span className="rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300 uppercase">
                        {preset.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{preset.desc}</p>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    {preset.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="h-4 w-4 rounded-full border border-slate-600/60"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <Radio active={active} />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5" data-testid="nav-position-picker">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          {de ? '2. Navigations-Position' : '2. Navigation Position'}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {navs.map((opt) => {
            const Icon = opt.icon;
            const active = navLayout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-testid={`nav-option-${opt.id}`}
                onClick={() => onChange({ navLayout: opt.id })}
                className={`${OPTION_BASE} items-start gap-3 ${active ? OPTION_ON : OPTION_OFF}`}
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    active ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{opt.title}</span>
                    <Radio active={active} />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5" data-testid="color-mode-picker">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          {de ? '3. Farbmodus' : '3. Color Mode'}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {modes.map((opt) => {
            const Icon = opt.icon;
            const active = colorMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-testid={`colormode-option-${opt.id}`}
                onClick={() => onChange({ colorMode: opt.id })}
                className={`${OPTION_BASE} items-start gap-3 ${active ? OPTION_ON : OPTION_OFF}`}
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    active ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{opt.title}</span>
                    <Radio active={active} />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
