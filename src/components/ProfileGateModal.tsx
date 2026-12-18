import { useEffect, useState } from 'react';
import { ArrowLeft, Home, Lock, Shield, Unlock } from 'lucide-react';
import type { FamilyProfile } from '@shared/types';
import { needsPinForElevatedRights } from '@shared/profilePermissions';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';
import { PinPad } from './PinPad';
import { fetchAdminAuthStatusApi } from '../api';

interface ProfileGateModalProps {
  profiles: FamilyProfile[];
  adminPwdConfigured: boolean;
  initialAdminPrompt?: boolean;
  notice?: string | null;
  onSelectProfile: (profileId: string) => void;
  onUnlockAdmin: (password: string, pin?: string) => Promise<{ ok: boolean; error?: string }>;
  onContinueAsGuest?: () => void;
  onClose?: () => void;
}

export function ProfileGateModal({
  profiles,
  adminPwdConfigured,
  initialAdminPrompt = false,
  notice,
  onSelectProfile,
  onUnlockAdmin,
  onContinueAsGuest,
  onClose,
}: ProfileGateModalProps) {
  const { lang } = useI18n();
  const [adminStep, setAdminStep] = useState(initialAdminPrompt);
  const [pwd, setPwd] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const adminLabel = lang === 'de' ? 'Verwaltung' : 'Administration';

  // With an admin PIN set, the PIN pad is the default way in; the password stays one tap away
  const [pinConfigured, setPinConfigured] = useState(false);
  const [useProfilePin, setUseProfilePin] = useState(true);
  const [pin, setPin] = useState('');
  useEffect(() => {
    if (!adminStep || !adminPwdConfigured) return;
    let alive = true;
    void fetchAdminAuthStatusApi()
      .then((s) => alive && setPinConfigured(Boolean(s.pinConfigured)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [adminStep, adminPwdConfigured]);
  const pinMode = adminPwdConfigured && pinConfigured && useProfilePin;

  const handleSubmitPin = async () => {
    if (submitting || pin.length < 4) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await onUnlockAdmin('', pin);
      if (!res.ok) {
        setPin('');
        setError(res.error || (lang === 'de' ? 'PIN falsch.' : 'Wrong PIN.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAdmin = async () => {
    if (!pwd.trim()) {
      setError(lang === 'de' ? 'Bitte Passwort eingeben.' : 'Please enter password.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await onUnlockAdmin(pwd);
      if (!res.ok) {
        setError(res.error || (lang === 'de' ? 'Falsches Passwort.' : 'Invalid password.'));
      } else {
        setPwd('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      disableEscape={!onClose}
      ariaLabel={
        adminStep
          ? lang === 'de'
            ? 'Verwaltung entsperren'
            : 'Unlock Administration'
          : lang === 'de'
            ? 'Profil auswählen'
            : 'Select Profile'
      }
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      panelClassName="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-800 bg-slate-950 p-5 shadow-2xl sm:p-7"
    >
        {!adminStep ? (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white sm:text-xl">
                  {lang === 'de' ? 'Profil auswählen' : 'Select Profile'}
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Wähle dein Profil, um OneHome zu starten.'
                    : 'Choose your profile to start OneHome.'}
                </p>
              </div>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-slate-800 bg-slate-900 px-3 py-1 text-xs text-slate-400 hover:text-white"
                >
                  {lang === 'de' ? 'Schließen' : 'Close'}
                </button>
              )}
            </div>

            {notice && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {notice}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {profiles.map((prof) => (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() => onSelectProfile(prof.id)}
                  className="oh-profile-bg-wrap flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 px-4 py-3 text-left transition hover:border-cyan-500/50 hover:bg-slate-900 active:scale-[0.99]"
                >
                  {prof.backgroundImageUrl && (
                    <>
                      <img
                        src={prof.backgroundImageUrl}
                        alt=""
                        aria-hidden="true"
                        className="oh-profile-bg-img"
                      />
                      <div className="oh-profile-bg-scrim" aria-hidden="true" />
                    </>
                  )}
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="oh-avatar-badge flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold text-white"
                      style={{
                        backgroundColor: prof.avatarImageUrl ? 'transparent' : prof.color || '#0ea5e9',
                        border: `1.5px solid ${prof.color || '#0ea5e9'}`,
                      }}
                    >
                      {prof.avatarImageUrl ? (
                        <img
                          src={prof.avatarImageUrl}
                          alt={prof.displayName || prof.name}
                          className="h-full w-full rounded-full object-cover"
                        />
                      ) : (
                        prof.avatar || prof.initials || prof.name.slice(0, 2).toUpperCase()
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">
                        {prof.displayName || prof.name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {needsPinForElevatedRights(prof.role, Boolean(prof.hasPin))
                          ? lang === 'de'
                            ? 'Ohne PIN: nur Mitgliederrechte · '
                            : 'No PIN: member rights only · '
                          : ''}
                        {prof.role === 'admin'
                          ? 'Admin'
                          : prof.role === 'parent'
                            ? lang === 'de'
                              ? 'Eltern'
                              : 'Parent'
                            : lang === 'de'
                              ? 'Benutzer / Kind'
                              : 'Member / Child'}
                      </div>
                    </div>
                  </div>
                  {prof.hasPin && <Lock className="h-4 w-4 shrink-0 text-slate-500" />}
                </button>
              ))}

              {/* System Entry: Verwaltung / Administration */}
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setPwd('');
                  setAdminStep(true);
                }}
                className="flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-left transition hover:border-amber-400/60 hover:bg-amber-500/15 active:scale-[0.99]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                    <Shield className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-amber-200">{adminLabel}</div>
                    <div className="text-[11px] text-amber-300/70">
                      {lang === 'de' ? 'Passwortgeschützt' : 'Password protected'}
                    </div>
                  </div>
                </div>
                <Lock className="h-4 w-4 shrink-0 text-amber-400" />
              </button>
            </div>

            {onContinueAsGuest && (
              <div className="border-t border-slate-800/80 pt-4">
                <button
                  type="button"
                  onClick={onContinueAsGuest}
                  className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-2xl border border-slate-700/80 bg-slate-900/60 px-4 py-3 text-left transition hover:border-slate-500 hover:bg-slate-900 active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
                      <Home className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-100">
                        {lang === 'de' ? 'Als Gast / Familie fortfahren' : 'Continue as Guest / Family'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {lang === 'de'
                          ? 'Öffentliche Basis-Ansicht (Wetter, ÖPNV, Uhr & Radio — ohne private Daten)'
                          : 'Public basic view (weather, transit, clock & radio — no private data)'}
                      </div>
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {!initialAdminPrompt && (
                <button
                  type="button"
                  onClick={() => {
                    setAdminStep(false);
                    setError('');
                    setPwd('');
                  }}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 hover:text-white"
                  aria-label={lang === 'de' ? 'Zurück' : 'Back'}
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Shield className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-bold text-white">{adminLabel}</h2>
                <p className="text-xs text-slate-400">
                  {pinMode
                    ? lang === 'de'
                      ? 'Gib die Admin-PIN ein, um fortzufahren.'
                      : 'Enter the admin PIN to continue.'
                    : adminPwdConfigured
                    ? lang === 'de'
                      ? 'Gib das Administrator-Passwort ein, um fortzufahren.'
                      : 'Enter the administrator password to continue.'
                    : lang === 'de'
                      ? 'Lege ein Administrator-Passwort fest, um fortzufahren.'
                      : 'Create an administrator password to continue.'}
                </p>
              </div>
            </div>

            {pinMode && (
              <div className="mx-auto max-w-xs space-y-2.5" data-testid="gate-admin-pin">
                <PinPad
                  lang={lang}
                  value={pin}
                  maxLength={8}
                  disabled={submitting}
                  onChange={(v) => {
                    setPin(v);
                    setError('');
                  }}
                  onSubmit={() => void handleSubmitPin()}
                />
                {error && <p role="alert" className="text-center text-xs font-medium text-rose-400">{error}</p>}
              </div>
            )}
            {adminPwdConfigured && pinConfigured && (
              <button
                type="button"
                data-testid="gate-admin-mode-toggle"
                onClick={() => {
                  setUseProfilePin((v) => !v);
                  setError('');
                  setPin('');
                  setPwd('');
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                {pinMode
                  ? lang === 'de' ? 'Stattdessen Administrator-Passwort' : 'Use administrator password instead'
                  : lang === 'de' ? 'Stattdessen Admin-PIN' : 'Use admin PIN instead'}
              </button>
            )}

            <div className={`space-y-2.5 ${pinMode ? 'hidden' : ''}`}>
              <input
                type="password"
                autoFocus
                aria-label={lang === 'de' ? 'Administrator-Passwort' : 'Administrator password'}
                aria-invalid={Boolean(error)}
                value={pwd}
                onChange={(e) => {
                  setPwd(e.target.value);
                  setError('');
                }}
                onKeyDown={(e) => e.key === 'Enter' && void handleSubmitAdmin()}
                placeholder={lang === 'de' ? 'Administrator-Passwort' : 'Administrator password'}
                className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white focus:border-amber-500/60 focus:outline-none"
              />
              {error && <p role="alert" className="text-xs font-medium text-rose-400">{error}</p>}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
              )}
              {!pinMode && <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitAdmin()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                <Unlock className="h-4 w-4" />
                <span>{lang === 'de' ? 'Entsperren' : 'Unlock'}</span>
              </button>}
            </div>
          </div>
        )}
    </Dialog>
  );
}
