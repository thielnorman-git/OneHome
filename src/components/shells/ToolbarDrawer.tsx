import { useEffect, useRef } from 'react';
import { Settings, SlidersHorizontal, X } from 'lucide-react';

interface ToolbarDrawerProps {
  open: boolean;
  title?: string;
  hasViewToolbar: boolean;
  lang: 'de' | 'en';
  onClose: () => void;
  onOpenSettings: () => void;
  onPortalTarget: (el: HTMLDivElement | null) => void;
}

/**
 * Rechts einschiebbares Drawer für sekundäre Toolbars, Filter und Ansichts-Steuerung in CardTabsShell.
 * Reine Filter-/Ansichts-Steuerung ohne Eingabe-Formular-Submit: schließt per Escape, Schließen-Knopf,
 * Klick außerhalb und Wischen nach rechts (CLAUDE.md §3.7).
 */
export default function ToolbarDrawer({
  open,
  title,
  hasViewToolbar,
  lang,
  onClose,
  onOpenSettings,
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

  const heading = title || (lang === 'de' ? 'Filter & Ansicht' : 'Filters & View');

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
            <SlidersHorizontal className="h-4 w-4 shrink-0" />
            <span>{heading}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Werkzeugleiste schließen' : 'Close toolbar drawer'}
            data-testid="toolbar-drawer-close"
            className="oh-shell-touch card-icon-btn"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="oh-toolbar-drawer-body">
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
            <span>{lang === 'de' ? 'Einstellungen & Verwaltung' : 'Settings & Admin'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
