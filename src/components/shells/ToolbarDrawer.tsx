import { useEffect, useRef } from 'react';
import {
  DownloadCloud,
  LayoutPanelLeft,
  LayoutPanelTop,
  Monitor,
  Moon,
  Power,
  RotateCcw,
  Settings,
  Sun,
  Tv,
  X,
} from 'lucide-react';
import type { ColorMode, DesignPreset, NavLayout } from '@shared/types';

interface ToolbarDrawerProps {
  open: boolean;
  title?: string;
  hasViewToolbar: boolean;
  lang: 'de' | 'en';
  designPreset: DesignPreset;
  navLayout: NavLayout;
  colorMode: ColorMode;
  hasDeviceOverride?: boolean;
  updateAvailable?: boolean;
  onChangeDesignPreset: (preset: DesignPreset) => void;
  onChangeNavLayout: (nav: NavLayout) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onResetDeviceAppearance?: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onEnterScreensaver: () => void;
  onEnterSleepMode?: () => void;
  onOpenRestart?: () => void;
  onOpenUpdateModal: () => void;
  onPortalTarget: (el: HTMLDivElement | null) => void;
}

/**
 * Rechts einschiebbares Drawer für Filter, Schnellaktionen (Kiosk/Bildschirmschoner, Geräte-Ansicht, Farbmodus, Update)
 * und zentralen Einstieg in Einstellungen & Admin im Card Board.
 * Schließt per Escape, Schließen-Knopf, Klick außerhalb und Wischen nach rechts (CLAUDE.md §3.7).
 */
export default function ToolbarDrawer({
  open,
  title,
  hasViewToolbar,
  lang,
  designPreset,
  navLayout,
  colorMode,
  hasDeviceOverride = false,
  updateAvailable = false,
  onChangeDesignPreset,
  onChangeNavLayout,
  onChangeColorMode,
  onResetDeviceAppearance,
  onClose,
  onOpenSettings,
  onEnterScreensaver,
  onEnterSleepMode,
  onOpenRestart,
  onOpenUpdateModal,
  onPortalTarget,
}: ToolbarDrawerProps) {
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const heading = title || (lang === 'de' ? 'Ansicht & Steuerung' : 'View & Controls');

  return (
    <div
      className="oh-toolbar-drawer-root"
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open}
      inert={!open ? true : undefined}
      data-testid="shell-toolbar-drawer"
    >
      <div
        className="oh-toolbar-drawer-backdrop"
        onClick={onClose}
        data-testid="toolbar-drawer-backdrop"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="oh-toolbar-drawer-panel"
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const endX = e.changedTouches[0]?.clientX ?? null;
          if (touchStartX.current !== null && endX !== null && endX - touchStartX.current > 55) {
            onClose();
          }
          touchStartX.current = null;
        }}
      >
        <div className="oh-toolbar-drawer-head">
          <div className="oh-toolbar-drawer-title">
            <Settings className="h-4 w-4 shrink-0" />
            <span>{heading}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Menü schließen' : 'Close drawer'}
            data-testid="toolbar-drawer-close"
            className="oh-shell-touch card-icon-btn"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="oh-toolbar-drawer-body">
          {/* Schnellaktionen (Kiosk/Bildschirmschoner & System-Update) */}
          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">
              {lang === 'de' ? 'Schnellaktionen' : 'Quick Actions'}
            </div>
            <div className="oh-toolbar-quick-grid">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEnterScreensaver();
                }}
                data-testid="toolbar-drawer-kiosk"
                className="oh-toolbar-quick-tile"
              >
                <Tv className="h-5 w-5" />
                <span>{lang === 'de' ? 'Bildschirmschoner' : 'Screensaver'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenUpdateModal();
                }}
                data-testid="toolbar-drawer-update"
                className="oh-toolbar-quick-tile relative"
              >
                <DownloadCloud className="h-5 w-5" />
                <span>
                  {updateAvailable
                    ? lang === 'de'
                      ? 'Update verfügbar'
                      : 'Update available'
                    : lang === 'de'
                      ? 'System-Update'
                      : 'System Update'}
                </span>
                {updateAvailable && <span className="oh-update-dot" aria-hidden="true" />}
              </button>
              {onEnterSleepMode && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEnterSleepMode();
                  }}
                  data-testid="toolbar-drawer-sleep"
                  className="oh-toolbar-quick-tile"
                >
                  <Moon className="h-5 w-5" />
                  <span>{lang === 'de' ? 'Ruhemodus' : 'Sleep mode'}</span>
                </button>
              )}
              {onOpenRestart && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenRestart();
                  }}
                  data-testid="toolbar-drawer-restart"
                  className="oh-toolbar-quick-tile"
                >
                  <Power className="h-5 w-5" />
                  <span>{lang === 'de' ? 'Neustart' : 'Restart'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Geräte-Ansicht (nur dieses Gerät, ohne Admin-Zwang) */}
          <div className="oh-toolbar-drawer-section" data-testid="toolbar-device-appearance">
            <div className="oh-toolbar-drawer-label-row">
              <span className="oh-toolbar-drawer-label">
                {lang === 'de' ? 'Ansicht (dieses Gerät)' : 'View (this device)'}
              </span>
              <span className="oh-toolbar-drawer-hint">
                {lang === 'de' ? 'Nur lokal' : 'Local only'}
              </span>
            </div>
            <div
              className="oh-toolbar-mode-row"
              role="group"
              aria-label={lang === 'de' ? 'Ansicht / Shell' : 'View / Shell'}
            >
              {(
                [
                  { id: 'card_board' as DesignPreset, label: 'Card Board' },
                  { id: 'classic' as DesignPreset, label: lang === 'de' ? 'Klassisch' : 'Classic' },
                  { id: 'swiss_grid' as DesignPreset, label: 'Swiss Grid' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`device-shell-${id}`}
                  data-active={designPreset === id ? 'true' : 'false'}
                  aria-pressed={designPreset === id}
                  onClick={() => {
                    onChangeDesignPreset(id);
                    if (id !== 'card_board') onClose();
                  }}
                  className="oh-toolbar-mode-btn"
                >
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
            <div
              className="oh-toolbar-nav-row"
              role="group"
              aria-label={lang === 'de' ? 'Navigation' : 'Navigation'}
            >
              {(
                [
                  { id: 'left' as NavLayout, label: lang === 'de' ? 'Seite' : 'Side', icon: LayoutPanelLeft },
                  { id: 'top' as NavLayout, label: lang === 'de' ? 'Oben' : 'Top', icon: LayoutPanelTop },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`device-nav-${id}`}
                  data-active={navLayout === id ? 'true' : 'false'}
                  aria-pressed={navLayout === id}
                  onClick={() => onChangeNavLayout(id)}
                  className="oh-toolbar-mode-btn"
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {hasDeviceOverride && onResetDeviceAppearance && (
              <button
                type="button"
                data-testid="device-appearance-reset"
                onClick={onResetDeviceAppearance}
                className="oh-toolbar-reset-btn"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{lang === 'de' ? 'Server-Standard nutzen' : 'Use server default'}</span>
              </button>
            )}
          </div>

          {/* Farbmodus (Hell / Dunkel / Auto — ebenfalls lokal pro Gerät) */}
          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">
              {lang === 'de' ? 'Farbmodus' : 'Color Mode'}
            </div>
            <div className="oh-toolbar-mode-row" role="group" aria-label={lang === 'de' ? 'Farbmodus' : 'Color mode'}>
              {(
                [
                  { id: 'light' as ColorMode, label: lang === 'de' ? 'Hell' : 'Light', icon: Sun },
                  { id: 'dark' as ColorMode, label: lang === 'de' ? 'Dunkel' : 'Dark', icon: Moon },
                  { id: 'system' as ColorMode, label: 'Auto', icon: Monitor },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`device-color-${id}`}
                  data-active={colorMode === id ? 'true' : 'false'}
                  aria-pressed={colorMode === id}
                  onClick={() => onChangeColorMode(id)}
                  className="oh-toolbar-mode-btn"
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Ansichtsspezifische Filter & Aktionen (Portal) */}
          <div ref={onPortalTarget} className="oh-toolbar-drawer-slot" data-testid="toolbar-drawer-slot" />
          {!hasViewToolbar && (
            <p className="oh-toolbar-drawer-empty">
              {lang === 'de'
                ? 'Für diese Ansicht sind aktuell keine zusätzlichen Filter aktiv.'
                : 'No additional view filters are active for this view.'}
            </p>
          )}
        </div>

        <div className="oh-toolbar-drawer-foot">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            data-testid="toolbar-drawer-settings"
            className="oh-shell-touch oh-toolbar-drawer-settings-btn"
          >
            <Settings className="h-4 w-4 shrink-0" />
            <span>{lang === 'de' ? 'Einstellungen & Admin' : 'Settings & Admin'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
