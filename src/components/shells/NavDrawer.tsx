import { useEffect } from 'react';
import { Users, X } from 'lucide-react';
import { OneHomeMark, OneHomeWordmark } from '../ui/OneHomeLogo';
import type { ShellNavItem, ShellProfile } from './shellTypes';

interface NavDrawerProps {
  open: boolean;
  items: ShellNavItem[];
  activeId: string;
  lang: 'de' | 'en';
  activeProfile?: ShellProfile;
  familyAllView?: boolean;
  canToggleFamilyAllView?: boolean;
  onToggleFamilyAllView?: () => void;
  onSelect: (id: string) => void;
  onClose: () => void;
  onOpenUpdateModal?: () => void;
  updateAvailable?: boolean;
}

/**
 * Slide-Over-Navigation für schmale Viewports (< 1024 px). Reines Auswahl-Overlay ohne Eingabeformular:
 * schließt per Escape, Schließen-Knopf, Klick außerhalb und Wischen nach links (CLAUDE.md §3.7).
 */
export default function NavDrawer({
  open,
  items,
  activeId,
  lang,
  activeProfile,
  familyAllView = false,
  canToggleFamilyAllView = false,
  onToggleFamilyAllView,
  onSelect,
  onClose,
  onOpenUpdateModal,
  updateAvailable = false,
}: NavDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  let touchStartX: number | null = null;

  return (
    <div
      className="oh-shell-drawer-root"
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open}
      inert={!open ? true : undefined}
      data-testid="shell-drawer"
    >
      <div className="oh-shell-drawer-backdrop" onClick={onClose} data-testid="shell-drawer-backdrop" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
        className="oh-shell-drawer-panel"
        onTouchStart={(e) => {
          touchStartX = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const endX = e.changedTouches[0]?.clientX ?? null;
          if (touchStartX !== null && endX !== null && endX - touchStartX < -55) onClose();
          touchStartX = null;
        }}
      >
        <div className="oh-shell-drawer-head">
          <button
            type="button"
            data-testid="shell-brand-update"
            onClick={() => {
              onClose();
              onOpenUpdateModal?.();
            }}
            className="inline-flex min-h-[44px] items-center gap-2.5 text-left"
          >
            <span className="card-rail-brand-btn relative">
              <OneHomeMark className="h-6 w-6" />
              {updateAvailable && (
                <span
                  className="oh-update-dot"
                  data-testid="update-available-badge"
                  aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
                />
              )}
            </span>
            <OneHomeWordmark className="oh-shell-brand text-base" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Menü schließen' : 'Close menu'}
            className="oh-shell-touch oh-shell-iconbtn"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {(activeProfile || canToggleFamilyAllView) && (
          <div className="space-y-1.5 border-b border-slate-800/40 px-3 py-2">
            {activeProfile && (
              <button
                type="button"
                aria-current={activeId === 'profile' ? 'page' : undefined}
                onClick={() => {
                  onSelect('profile');
                  onClose();
                }}
                className="oh-shell-navitem oh-shell-touch w-full rounded-xl px-2"
                data-active={activeId === 'profile' ? 'true' : 'false'}
                style={
                  activeProfile.color
                    ? { boxShadow: `inset 3px 0 0 0 ${activeProfile.color}` }
                    : undefined
                }
              >
                {activeProfile.avatar}
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-semibold">{activeProfile.name}</span>
                  <span className="block text-xs opacity-75">
                    {lang === 'de' ? 'Mein Profil' : 'My Profile'}
                  </span>
                </span>
              </button>
            )}
            {canToggleFamilyAllView && onToggleFamilyAllView && (
              <button
                type="button"
                aria-pressed={familyAllView}
                data-active={familyAllView ? 'true' : 'false'}
                onClick={() => {
                  onToggleFamilyAllView();
                  onClose();
                }}
                className="oh-shell-navitem oh-shell-touch w-full rounded-xl px-2"
              >
                <span className="card-active-profile-icon" aria-hidden="true">
                  <Users className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-semibold">
                    {lang === 'de' ? 'Alle · Familie' : 'All · Family'}
                  </span>
                  <span className="block text-xs opacity-75">
                    {familyAllView
                      ? lang === 'de'
                        ? 'Aktive Familien-Ansicht'
                        : 'Active family view'
                      : lang === 'de'
                        ? 'Alle Kalender & Pläne'
                        : 'All calendars & timetables'}
                  </span>
                </span>
              </button>
            )}
          </div>
        )}
        <nav className="oh-shell-drawer-nav" aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}>
          {items.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                data-testid={`shell-nav-${item.id}`}
                onClick={() => {
                  onSelect(item.id);
                  onClose();
                }}
                className="oh-shell-navitem oh-shell-touch"
                data-active={active ? 'true' : 'false'}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.badge ? (
                  <span
                    data-suggestion-badge={item.id === 'shopping' ? 'true' : undefined}
                    className="oh-shell-badge"
                  >
                    <span aria-hidden="true">{item.badge}</span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </aside>
    </div>
  );
}
