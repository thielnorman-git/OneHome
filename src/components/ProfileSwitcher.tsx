import { useEffect, useState, type ComponentProps } from 'react';
import { ChevronDown, Delete, Lock, LogOut, Shield, User, Users, X } from 'lucide-react';
import type { FamilyProfile, FamilyRole } from '@shared/types';
import { verifyFamilyProfilePinApi } from '../api';
import { useI18n } from '../i18n';
import { useUiStyle } from '../uiStyle';
import { PinPadModalClassic, ProfileAvatarClassic, ProfileSwitcherClassic } from './ProfileSwitcher.classic';

export function getProfileInitials(profile: Pick<FamilyProfile, 'name' | 'displayName' | 'initials'>): string {
  if (profile.initials?.trim()) return profile.initials.trim().slice(0, 3).toUpperCase();
  const base = (profile.displayName || profile.name || 'OH').trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return base.slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getRoleLabel(role: FamilyRole, lang: 'de' | 'en'): string {
  if (role === 'admin') return lang === 'de' ? 'Admin / Elternteil' : 'Admin / Parent';
  if (role === 'member') return lang === 'de' ? 'Mitglied / Jugendlicher' : 'Member / Teen';
  return lang === 'de' ? 'Kind / Kiosk-Nutzer' : 'Child / Kiosk User';
}

function ProfileAvatarSwiss({
  profile,
  size = 'md',
}: {
  profile: Pick<FamilyProfile, 'name' | 'displayName' | 'avatar' | 'initials' | 'color' | 'hasPin'>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'xs'
      ? 'h-5 w-5 text-[10px] rounded-[2px]'
      : size === 'sm'
        ? 'h-7 w-7 text-[11px] rounded-[2px]'
        : size === 'lg'
          ? 'h-12 w-12 text-lg rounded-[2px]'
          : 'h-9 w-9 text-xs rounded-[2px]';
  const hasEmoji = Boolean(profile.avatar && profile.avatar.trim());
  const initials = getProfileInitials(profile);

  return (
    <div
      className={`oh-avatar-badge relative flex shrink-0 items-center justify-center font-mono font-semibold text-white ${dims}`}
      style={{
        backgroundColor: hasEmoji ? `${profile.color}24` : `${profile.color}dd`,
        border: `1px solid ${profile.color}`,
      }}
    >
      <span>{hasEmoji ? profile.avatar : initials}</span>
      {profile.hasPin && size !== 'xs' && (
        <span className="absolute -right-1 -bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded-[2px] border border-zinc-900 bg-amber-500 text-zinc-950">
          <Lock className="h-2 w-2" />
        </span>
      )}
    </div>
  );
}

interface PinPadModalProps {
  profile: FamilyProfile;
  reason?: string;
  onSuccess: () => void;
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
        onSuccess();
      } else {
        setError(lang === 'de' ? 'Falscher 4-stelliger PIN.' : 'Incorrect 4-digit PIN.');
        setPin('');
      }
    } catch {
      setError(lang === 'de' ? 'PIN-Prüfung fehlgeschlagen.' : 'PIN verification failed.');
      setPin('');
    } finally {
      setChecking(false);
    }
  };

  const pushDigit = (d: string) => {
    if (checking || pin.length >= 4) return;
    const next = `${pin}${d}`;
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-xs rounded-[2px] border border-zinc-700 bg-zinc-900 p-6 shadow-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <ProfileAvatar profile={profile} size="md" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">{profile.displayName || profile.name}</h3>
              <p className="text-[11px] text-zinc-400">
                {reason || (lang === 'de' ? '4-stelligen PIN eingeben' : 'Enter 4-digit PIN')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-[2px] border border-zinc-800 bg-zinc-950 p-1 text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 PIN Indicators */}
        <div className="my-5 flex items-center justify-center gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`h-3 w-3 rounded-[2px] border transition-colors ${
                pin.length > i
                  ? 'border-amber-400 bg-amber-400'
                  : 'border-zinc-700 bg-zinc-950'
              }`}
            />
          ))}
        </div>

        {error && <p className="mb-3 text-center font-mono text-xs text-rose-400">{error}</p>}

        <div className="grid grid-cols-3 gap-px border border-zinc-800 bg-zinc-800">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              disabled={checking}
              onClick={() => pushDigit(d)}
              className="bg-zinc-950 py-3 font-mono text-base font-semibold text-zinc-100 transition-colors hover:bg-zinc-900 hover:text-amber-400"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={onCancel}
            className="bg-zinc-950 py-3 text-xs font-medium text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            {lang === 'de' ? 'Abbruch' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={() => pushDigit('0')}
            className="bg-zinc-950 py-3 font-mono text-base font-semibold text-zinc-100 transition-colors hover:bg-zinc-900 hover:text-amber-400"
          >
            0
          </button>
          <button
            type="button"
            disabled={checking || pin.length === 0}
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="flex items-center justify-center bg-zinc-950 py-3 text-zinc-300 hover:bg-zinc-900 disabled:opacity-40"
          >
            <Delete className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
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
        className="inline-flex items-center gap-2 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-zinc-100"
        style={activeProfile ? { borderColor: `${activeProfile.color}99` } : undefined}
      >
        {activeProfile ? (
          <>
            <ProfileAvatar profile={activeProfile} size="xs" />
            <span className="max-w-[110px] truncate">{activeProfile.displayName || activeProfile.name}</span>
          </>
        ) : (
          <>
            <span className="flex h-5 w-5 items-center justify-center rounded-[2px] border border-amber-500/40 bg-zinc-950 text-amber-400">
              <Users className="h-3 w-3" />
            </span>
            <span>{lang === 'de' ? 'Alle / Familie' : 'All / Family'}</span>
          </>
        )}
        <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-1.5 w-64 overflow-hidden rounded-[2px] border border-zinc-700 bg-zinc-900 shadow-none">
            <div className="border-b border-zinc-800 px-3 py-2 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
              {lang === 'de' ? 'Profil wechseln' : 'Switch Profile'}
            </div>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onRequestSelectProfile('');
              }}
              className={`flex w-full items-center justify-between border-b border-zinc-800 px-3 py-2.5 text-left text-xs transition-colors ${
                !activeProfile
                  ? 'border-l-2 border-l-amber-400 bg-zinc-950 text-amber-400'
                  : 'text-zinc-300 hover:bg-zinc-950'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-zinc-800 bg-zinc-950 text-amber-400">
                  <Users className="h-3.5 w-3.5" />
                </span>
                <span>
                  <div className="font-semibold">{lang === 'de' ? 'Alle / Familie' : 'All / Family'}</div>
                  <div className="text-[10px] text-zinc-500">
                    {lang === 'de' ? 'Gesamtansicht ohne Filter' : 'Unified view'}
                  </div>
                </span>
              </span>
            </button>

            <div className="max-h-64 divide-y divide-zinc-800/70 overflow-y-auto">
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
                        ? 'border-l-2 border-l-amber-400 bg-zinc-950 text-zinc-100'
                        : 'text-zinc-300 hover:bg-zinc-950/70'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ProfileAvatar profile={p} size="sm" />
                      <span className="min-w-0">
                        <div className="truncate font-semibold">{p.displayName || p.name}</div>
                        <div className="text-[10px] text-zinc-500">{getRoleLabel(p.role, lang)}</div>
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      {p.role === 'admin' && <Shield className="h-3 w-3 text-amber-400" />}
                      {p.hasPin && <Lock className="h-3 w-3 text-zinc-500" />}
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
                      : 'text-amber-300/90 hover:bg-zinc-900 hover:text-amber-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-amber-500/40 bg-amber-500/15 text-amber-400">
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

            {(onOpenMyProfile || onOpenManage) && (
              <div className="divide-y divide-zinc-800 border-t border-zinc-800 bg-zinc-950">
                {onOpenMyProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenMyProfile();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-medium text-amber-400 transition-colors hover:bg-zinc-900"
                  >
                    <User className="h-3.5 w-3.5" />
                    <span>
                      {activeProfile
                        ? lang === 'de'
                          ? `Mein Profil (${activeProfile.displayName || activeProfile.name})`
                          : `My Profile (${activeProfile.displayName || activeProfile.name})`
                        : lang === 'de'
                          ? 'Meine Profilseite'
                          : 'My Profile Page'}
                    </span>
                  </button>
                )}
                {onOpenManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenManage();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 py-2 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Profile verwalten (Admin)' : 'Manage Profiles (Admin)'}</span>
                  </button>
                )}
                {onLogout && (activeProfile || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onLogout();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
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
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <ProfileAvatarClassic {...props} /> : <ProfileAvatarSwiss {...props} />;
}

export function PinPadModal(props: PinPadModalProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <PinPadModalClassic {...props} /> : <PinPadModalSwiss {...props} />;
}

export function ProfileSwitcher(props: ProfileSwitcherProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <ProfileSwitcherClassic {...props} /> : <ProfileSwitcherSwiss {...props} />;
}
