import { useEffect, useRef } from 'react';
import { DownloadCloud, Monitor, Moon, Settings, Sun, Tv, X } from 'lucide-react';
import type { ColorMode } from '@shared/types';

interface ToolbarDrawerProps {
  open: boolean;
  title?: string;
  hasViewToolbar: boolean;
  lang: 'de' | 'en';
  colorMode: ColorMode;
  updateAvailable?: boolean;
  onChangeColorMode: (mode: ColorMode) => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onEnterScreensaver: () => void;
  onOpenUpdateModal: () => void;
  onPortalTarget: (el: HTMLDivElement | null) => void;
}

/**
 * Rechts einschiebbares Drawer für Filter, Schnellaktionen (Kiosk/Bildschirmschoner, Farbmodus, Update)
 * und zentralen Einstieg in Einstellungen & Admin im Card Board.
 * Schließt per Escape, Schließen-Knopf, Klick außerhalb und Wischen nach rechts (CLAUDE.md §3.7).
 */
export default function ToolbarDrawer({
  open,
  title,
  hasViewToolbar,
  lang,
  colorMode,
  updateAvailable = false,
  onChangeColorMode,
  onClose,
  onOpenSettings,
  onEnterScreensaver,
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
            </div>
          </div>

          {/* Farbmodus (Hell / Dunkel / Auto) */}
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
