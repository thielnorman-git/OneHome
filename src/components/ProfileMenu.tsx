import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Repeat, UserCog, Users } from 'lucide-react';
import { placePopover } from '../popoverPlacement';

interface Props {
  /** Das angetippte Profilfoto bzw. die Profil-Pille; ohne Anker ist das Menü zu. */
  anchor: HTMLElement | null;
  lang: 'de' | 'en';
  /** Nur Admin und Eltern (mit PIN) sehen „Kinderprofile verwalten“. */
  canManageChildren: boolean;
  onClose: () => void;
  onOpenMyProfile: () => void;
  onOpenChildProfiles: () => void;
  onSwitchProfile: () => void;
  onSignOut: () => void;
}

const NARROW = '(max-width: 767px)';

/**
 * Einstieg über das Profilfoto: Mein Profil, Kinderprofile, Profil wechseln, Abmelden.
 * Popover (unter 768 px Sheet) ohne Eingabeformular: Escape, Klick außerhalb und Auswahl schließen.
 * Abmelden beendet nur die Profil-Sitzung.
 */
export function ProfileMenu({
  anchor,
  lang,
  canManageChildren,
  onClose,
  onOpenMyProfile,
  onOpenChildProfiles,
  onSwitchProfile,
  onSignOut,
}: Props) {
  const de = lang === 'de';
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(NARROW).matches
  );

  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const sync = () => setNarrow(mq.matches);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!anchor || !panel || narrow) return;
    const a = anchor.getBoundingClientRect();
    setPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [anchor, narrow, canManageChildren]);

  useEffect(() => {
    if (!anchor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        anchor.focus?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [anchor, onClose]);

  useEffect(() => {
    if (anchor) panelRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, [anchor]);

  if (!anchor) return null;

  const pick = (action: () => void) => () => {
    onClose();
    action();
  };

  const item =
    'flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-200 transition hover:bg-slate-800/70 hover:text-white';

  const panelClass = narrow
    ? 'absolute inset-x-0 bottom-0 rounded-t-2xl border border-slate-700 bg-slate-900 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl'
    : 'absolute w-64 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl';

  return createPortal(
    <div className="fixed inset-0 z-[60]" data-testid="profile-menu-layer">
      <div
        aria-hidden
        data-testid="profile-menu-backdrop"
        onClick={onClose}
        className={`absolute inset-0 ${narrow ? 'bg-black/50' : ''}`}
      />
      <div
        ref={panelRef}
        role="menu"
        aria-label={de ? 'Profilmenü' : 'Profile menu'}
        data-testid="profile-menu"
        className={panelClass}
        style={narrow ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
      >
        <button type="button" role="menuitem" data-testid="profile-menu-my-profile" onClick={pick(onOpenMyProfile)} className={item}>
          <UserCog className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
          <span>{de ? 'Mein Profil verwalten' : 'Manage my profile'}</span>
        </button>
        {canManageChildren && (
          <button type="button" role="menuitem" data-testid="profile-menu-children" onClick={pick(onOpenChildProfiles)} className={item}>
            <Users className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
            <span>{de ? 'Kinderprofile verwalten' : 'Manage child profiles'}</span>
          </button>
        )}
        <div className="my-1 border-t border-slate-800" />
        <button type="button" role="menuitem" data-testid="profile-menu-switch" onClick={pick(onSwitchProfile)} className={item}>
          <Repeat className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{de ? 'Profil wechseln' : 'Switch profile'}</span>
        </button>
        <button type="button" role="menuitem" data-testid="profile-menu-sign-out" onClick={pick(onSignOut)} className={item}>
          <LogOut className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{de ? 'Abmelden' : 'Sign out'}</span>
        </button>
      </div>
    </div>,
    document.body
  );
}
