import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { ChevronDown, Delete, Lock, LogOut, Shield, User, Users, X } from 'lucide-react';
import type { FamilyProfile, FamilyRole } from '@shared/types';
import { verifyFamilyProfilePinApi } from '../api';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';

export function getProfileInitials(profile: Pick<FamilyProfile, 'name' | 'displayName' | 'initials'>): string {
  if (profile.initials?.trim()) return profile.initials.trim().slice(0, 3).toUpperCase();
  const base = (profile.displayName || profile.name || 'OH').trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return base.slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getRoleLabel(role: FamilyRole, lang: 'de' | 'en'): string {
  if (role === 'admin') return lang === 'de' ? 'Admin' : 'Admin';
  if (role === 'parent') return lang === 'de' ? 'Eltern' : 'Parent';
  return lang === 'de' ? 'Benutzer / Kind' : 'Member / Child';
}

function ProfileAvatarSwiss({
  profile,
  size = 'md',
  progress,
}: {
  profile: Pick<
    FamilyProfile,
    'name' | 'displayName' | 'avatar' | 'avatarImageUrl' | 'initials' | 'color' | 'hasPin'
  >;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  progress?: number;
}) {
  const px = size === 'xs' ? 24 : size === 'sm' ? 32 : size === 'lg' ? 52 : 40;
  const dims =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'sm'
        ? 'h-8 w-8 text-[11px]'
        : size === 'lg'
          ? 'h-[52px] w-[52px] text-lg'
          : 'h-10 w-10 text-xs';
  const hasPhoto = Boolean(profile.avatarImageUrl);
  const hasEmoji = Boolean(profile.avatar && profile.avatar.trim());
  const initials = getProfileInitials(profile);
  const showRing = typeof progress === 'number' && Number.isFinite(progress);
  const clamped = showRing ? Math.max(0, Math.min(1, progress!)) : 0;
  const strokeW = size === 'lg' ? 3.5 : 3;
  const radius = (px - strokeW) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped);

  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${dims}`}>
      {showRing && (
        <svg
          width={px}
          height={px}
          viewBox={`0 0 ${px} ${px}`}
          className="pointer-events-none absolute inset-0 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={px / 2}
            cy={px / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeW}
            className="text-slate-700/35"
          />
          {clamped > 0 && (
            <circle
              cx={px / 2}
              cy={px / 2}
              r={radius}
              fill="none"
              stroke={profile.color || '#38bdf8'}
              strokeWidth={strokeW}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-300"
            />
          )}
        </svg>
      )}
      <div
        className={`oh-avatar-badge relative flex items-center justify-center overflow-hidden rounded-full font-mono font-semibold text-white ${
          showRing ? 'h-[calc(100%-6px)] w-[calc(100%-6px)]' : 'h-full w-full'
        }`}
        style={{
          backgroundColor: hasPhoto
            ? 'transparent'
            : hasEmoji
              ? `${profile.color}24`
              : `${profile.color}dd`,
          border: showRing ? 'none' : `1.5px solid ${profile.color}`,
        }}
      >
        {hasPhoto ? (
          <img
            src={profile.avatarImageUrl}
            alt={profile.displayName || profile.name}
            className="h-full w-full rounded-full object-cover"
          />
        ) : (
          <span>{hasEmoji ? profile.avatar : initials}</span>
        )}
      </div>
      {profile.hasPin && size !== 'xs' && !showRing && (
        <span className="absolute -right-0.5 -bottom-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-900 bg-amber-500 text-slate-950">
          <Lock className="h-2 w-2" />
        </span>
      )}
    </div>
  );
}

interface PinPadModalProps {
  profile: FamilyProfile;
  reason?: string;
  onSuccess: (pin: string) => void;
  onCancel: () => void;
}

function PinPadModalSwiss({ profile, reason, onSuccess, onCancel }: PinPadModalProps) {
  const { lang } = useI18n();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const submitPin = async (candidate: string) => {
    setChecking(true);
    setError('');
    try {
      const res = await verifyFamilyProfilePinApi(profile.id, candidate);
      if (res.ok) {
        onSuccess(candidate);
      } else {
        setError(
          res.code === 'pin_locked'
            ? lang === 'de'
              ? 'Zu viele Fehlversuche. Bitte später erneut.'
              : 'Too many attempts. Try again later.'
            : lang === 'de'
              ? 'Falscher 4-stelliger PIN.'
              : 'Incorrect 4-digit PIN.'
        );
        setPin('');
      }
    } catch {
      setError(lang === 'de' ? 'PIN-Prüfung fehlgeschlagen.' : 'PIN verification failed.');
      setPin('');
    } finally {
      setChecking(false);
    }
  };

  // Ref, so quick taps/keys before the next render never build on a stale PIN (would drop digits)
  const pinRef = useRef('');
  const checkingRef = useRef(false);
  pinRef.current = pin;
  checkingRef.current = checking;

  const pushDigit = (d: string) => {
    if (checkingRef.current || pinRef.current.length >= 4) return;
    const next = `${pinRef.current}${d}`;
    pinRef.current = next;
    setPin(next);
    setError('');
    if (next.length === 4) {
      void submitPin(next);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (/^\d$/.test(e.key)) pushDigit(e.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <Dialog
      onClose={onCancel}
      ariaLabelledBy="pinpad-modal-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      panelClassName="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-none"
    >
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <ProfileAvatar profile={profile} size="md" />
            <div>
              <h3 id="pinpad-modal-title" className="text-sm font-semibold text-slate-100">{profile.displayName || profile.name}</h3>
              <p className="text-[11px] text-slate-400">
                {reason || (lang === 'de' ? '4-stelligen PIN eingeben' : 'Enter 4-digit PIN')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            className="rounded-lg border border-slate-800 bg-slate-950 p-1 text-slate-400 hover:border-slate-600 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 4 PIN Indicators */}
        <div className="my-5 flex items-center justify-center gap-3" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`h-3 w-3 rounded-md border transition-colors ${
                pin.length > i
                  ? 'border-amber-400 bg-amber-400'
                  : 'border-slate-700 bg-slate-950'
              }`}
            />
          ))}
        </div>

        {error && <p role="alert" className="mb-3 text-center font-mono text-xs text-rose-400">{error}</p>}

        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              disabled={checking}
              onClick={() => pushDigit(d)}
              className="bg-slate-950 py-3 font-mono text-base font-semibold text-slate-100 transition-colors hover:bg-slate-900 hover:text-amber-400"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={onCancel}
            className="bg-slate-950 py-3 text-xs font-medium text-slate-400 hover:bg-slate-900 hover:text-slate-100"
          >
            {lang === 'de' ? 'Abbruch' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={() => pushDigit('0')}
            className="bg-slate-950 py-3 font-mono text-base font-semibold text-slate-100 transition-colors hover:bg-slate-900 hover:text-amber-400"
          >
            0
          </button>
          <button
            type="button"
            disabled={checking || pin.length === 0}
            onClick={() => setPin((p) => p.slice(0, -1))}
            aria-label={lang === 'de' ? 'Letzte Ziffer löschen' : 'Delete last digit'}
            className="flex items-center justify-center bg-slate-950 py-3 text-slate-300 hover:bg-slate-900 disabled:opacity-40"
          >
            <Delete className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
    </Dialog>
  );
}

interface ProfileSwitcherProps {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  isAdmin?: boolean;
  variant?: 'header' | 'sidebar' | 'kiosk';
  onRequestSelectProfile: (profileId: string | '') => void;
  onSelectAdmin?: () => void;
  onOpenMyProfile?: () => void;
  /** Nur Admin und Eltern: „Kinderprofile verwalten“. */
  onOpenChildProfiles?: () => void;
  onOpenManage?: () => void;
  onLogout?: () => void;
}

function ProfileSwitcherSwiss({
  profiles,
  activeProfile,
  isAdmin,
  variant = 'header',
  onRequestSelectProfile,
  onSelectAdmin,
  onOpenMyProfile,
  onOpenChildProfiles,
  onOpenManage,
  onLogout,
}: ProfileSwitcherProps) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);

  if (variant === 'sidebar') {
    return (
      <div className="mt-2 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-2.5">
        <div className="mb-2 flex items-center justify-between px-0.5">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            {lang === 'de' ? 'Aktives Profil' : 'Active Profile'}
          </span>
          {onOpenManage && (
            <button
              type="button"
              onClick={onOpenManage}
              className="text-[10px] font-medium text-cyan-400 hover:underline"
            >
              {lang === 'de' ? 'Verwalten' : 'Manage'}
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onRequestSelectProfile('')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1 text-[11px] font-medium transition ${
              !activeProfile
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                : 'bg-slate-950/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="h-3 w-3" />
            <span>{lang === 'de' ? 'Alle' : 'All'}</span>
          </button>
          {profiles.map((p) => {
            const selected = activeProfile?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onRequestSelectProfile(selected ? '' : p.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1 text-[11px] font-medium transition ${
                  selected ? 'bg-slate-800 text-white' : 'bg-slate-950/70 text-slate-400 hover:text-slate-200'
                }`}
                style={selected ? { boxShadow: `inset 0 0 0 1.5px ${p.color}` } : undefined}
              >
                <ProfileAvatar profile={p} size="xs" />
                <span className="max-w-[78px] truncate">{p.displayName || p.name}</span>
                {p.hasPin && <Lock className="h-2.5 w-2.5 text-amber-400" />}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-slate-100"
        style={activeProfile ? { borderColor: `${activeProfile.color}99` } : undefined}
      >
        {activeProfile ? (
          <>
            <ProfileAvatar profile={activeProfile} size="xs" />
            <span className="max-w-[110px] truncate">{activeProfile.displayName || activeProfile.name}</span>
          </>
        ) : isAdmin ? (
          <>
            <span className="flex h-5 w-5 items-center justify-center rounded-md border border-amber-500/50 bg-amber-500/15 text-amber-400">
              <Shield className="h-3 w-3" />
            </span>
            <span className="text-amber-300">{lang === 'de' ? 'Verwaltung' : 'Administration'}</span>
          </>
        ) : (
          <>
            <span className="flex h-5 w-5 items-center justify-center rounded-md border border-slate-700 bg-slate-950 text-slate-400">
              <User className="h-3 w-3" />
            </span>
            <span>{lang === 'de' ? 'Gast / Familie' : 'Guest / Family'}</span>
          </>
        )}
        <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[990]" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-[1000] mt-1.5 w-64 overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="border-b border-slate-800 px-3 py-2 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
              {lang === 'de' ? 'Profil wechseln' : 'Switch Profile'}
            </div>

            <div className="max-h-64 divide-y divide-slate-800/70 overflow-y-auto">
              {profiles.map((p) => {
                const selected = activeProfile?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onRequestSelectProfile(p.id);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                      selected
                        ? 'border-l-2 border-l-amber-400 bg-slate-950 text-slate-100'
                        : 'text-slate-300 hover:bg-slate-950/70'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ProfileAvatar profile={p} size="sm" />
                      <span className="min-w-0">
                        <div className="truncate font-semibold">{p.displayName || p.name}</div>
                        <div className="text-[10px] text-slate-500">{getRoleLabel(p.role, lang)}</div>
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      {p.role === 'admin' && <Shield className="h-3 w-3 text-amber-400" />}
                      {p.hasPin && <Lock className="h-3 w-3 text-slate-500" />}
                    </span>
                  </button>
                );
              })}

              {/* System Profile Entry: Verwaltung / Administration */}
              {onSelectAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelectAdmin();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-xs transition-colors ${
                    isAdmin && !activeProfile
                      ? 'bg-amber-500/15 font-semibold text-amber-300'
                      : 'text-amber-300/90 hover:bg-slate-900 hover:text-amber-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-amber-500/40 bg-amber-500/15 text-amber-400">
                      <Shield className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate font-medium">
                      {lang === 'de' ? 'Verwaltung' : 'Administration'}
                    </span>
                  </span>
                  {isAdmin ? (
                    <span className="font-mono text-[10px] text-emerald-400">●</span>
                  ) : (
                    <Lock className="h-3 w-3 text-amber-400/70" />
                  )}
                </button>
              )}
            </div>

            {(onOpenMyProfile || onOpenChildProfiles || (onLogout && (activeProfile || isAdmin))) && (
              <div className="divide-y divide-slate-800 border-t border-slate-800 bg-slate-950">
                {onOpenMyProfile && activeProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenMyProfile();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 py-2.5 text-xs font-medium text-amber-400 transition-colors hover:bg-slate-900"
                  >
                    <User className="h-3.5 w-3.5" />
                    <span>
                      {lang === 'de'
                        ? `Mein Profil (${activeProfile.displayName || activeProfile.name})`
                        : `My Profile (${activeProfile.displayName || activeProfile.name})`}
                    </span>
                  </button>
                )}
                {onOpenChildProfiles && activeProfile && (
                  <button
                    type="button"
                    data-testid="switcher-child-profiles"
                    onClick={() => {
                      setOpen(false);
                      onOpenChildProfiles();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 py-2.5 text-xs font-medium text-amber-400 transition-colors hover:bg-slate-900"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Kinderprofile verwalten' : 'Manage child profiles'}</span>
                  </button>
                )}
                {onLogout && (activeProfile || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onLogout();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ProfileAvatar(props: ComponentProps<typeof ProfileAvatarSwiss>) {
  return <ProfileAvatarSwiss {...props} />;
}

export function PinPadModal(props: PinPadModalProps) {
  return <PinPadModalSwiss {...props} />;
}

export function ProfileSwitcher(props: ProfileSwitcherProps) {
  return <ProfileSwitcherSwiss {...props} />;
}
