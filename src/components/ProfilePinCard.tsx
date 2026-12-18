import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { setProfilePinApi } from '../api';
import { useI18n } from '../i18n';
import type { FamilyProfile } from '@shared/types';

interface ProfilePinCardProps {
  profile: FamilyProfile;
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
}

const PIN_LENGTH = 4;
const digits = (value: string) => value.replace(/\D/g, '').slice(0, PIN_LENGTH);
const inputClass =
  'min-h-[44px] w-28 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-sm tracking-[0.3em] text-white focus:border-cyan-500/60 focus:outline-none';
const buttonClass = 'min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40';

/**
 * Own PIN ("Mein Profil"): without a PIN anybody signed in as this profile sets the first one (no step-up);
 * with a PIN, changing or removing needs the current PIN. The server decides; this card only asks nicely.
 */
export function ProfilePinCard({ profile, onProfilesChanged }: ProfilePinCardProps) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const hasPin = Boolean(profile.hasPin);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [repeatPin, setRepeatPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reset = () => {
    setCurrentPin('');
    setNewPin('');
    setRepeatPin('');
  };

  const submit = async (remove: boolean) => {
    setError(null);
    setMessage(null);
    if (!remove) {
      if (newPin.length !== PIN_LENGTH) {
        setError(de ? 'Die PIN braucht genau 4 Ziffern.' : 'The PIN needs exactly 4 digits.');
        return;
      }
      if (newPin !== repeatPin) {
        setError(de ? 'Die beiden PINs stimmen nicht überein.' : 'The two PINs do not match.');
        return;
      }
    }
    if (hasPin && currentPin.length !== PIN_LENGTH) {
      setError(de ? 'Bitte die bisherige PIN eingeben.' : 'Please enter the current PIN.');
      return;
    }
    setBusy(true);
    try {
      const res = await setProfilePinApi(profile.id, {
        ...(hasPin ? { currentPin } : {}),
        newPin: remove ? '' : newPin,
      });
      if (!res.ok) {
        setError(
          res.code === 'current_pin_invalid' || res.code === 'current_pin_required'
            ? de ? 'Die bisherige PIN ist falsch.' : 'The current PIN is wrong.'
            : res.code === 'pin_locked'
              ? de ? 'Zu viele Fehlversuche. Bitte später erneut versuchen.' : 'Too many wrong PINs. Try again later.'
              : res.error || (de ? 'PIN konnte nicht gespeichert werden.' : 'Could not save the PIN.')
        );
        return;
      }
      if (res.profiles) onProfilesChanged(res.profiles);
      reset();
      setMessage(
        remove
          ? de ? 'PIN entfernt.' : 'PIN removed.'
          : hasPin
            ? de ? 'PIN geändert.' : 'PIN changed.'
            : de ? 'PIN festgelegt.' : 'PIN set.'
      );
    } finally {
      setBusy(false);
    }
  };

  const field = (
    testId: string,
    label: string,
    value: string,
    set: (v: string) => void,
    autoComplete: string
  ) => (
    <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase text-slate-400">
      {label}
      <input
        type="password"
        inputMode="numeric"
        autoComplete={autoComplete}
        maxLength={PIN_LENGTH}
        value={value}
        data-testid={testId}
        onChange={(e) => set(digits(e.target.value))}
        placeholder="••••"
        className={inputClass}
      />
    </label>
  );

  return (
    <section className="np-card space-y-3 rounded-3xl border border-slate-800 p-5" data-testid="own-pin-card">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-amber-400" />
        <div>
          <h3 className="text-sm font-bold text-white">{de ? 'Profil-PIN' : 'Profile PIN'}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {hasPin
              ? de ? 'Dein Profil ist mit einer 4-stelligen PIN geschützt.' : 'Your profile is protected by a 4-digit PIN.'
              : de ? 'Dein Profil hat noch keine PIN.' : 'Your profile has no PIN yet.'}
          </p>
        </div>
      </div>

      {profile.role !== 'member' && !hasPin && (
        <p data-testid="own-pin-note" className="text-xs leading-snug text-amber-300">
          {de
            ? 'Ohne PIN gelten für Eltern- und Admin-Profile nur Mitgliederrechte. Smart Home, Kameras und Verwaltung wirken erst mit PIN.'
            : 'Without a PIN, parent and admin profiles only get member rights. Smart home, cameras and management take effect with a PIN.'}
        </p>
      )}

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        {hasPin && field('own-pin-current', de ? 'Bisherige PIN' : 'Current PIN', currentPin, setCurrentPin, 'current-password')}
        {field('own-pin-new', hasPin ? (de ? 'Neue PIN' : 'New PIN') : de ? 'PIN' : 'PIN', newPin, setNewPin, 'new-password')}
        {field('own-pin-repeat', de ? 'Wiederholung' : 'Repeat', repeatPin, setRepeatPin, 'new-password')}
        <button
          type="submit"
          data-testid="own-pin-save"
          disabled={busy}
          className={`${buttonClass} bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30`}
        >
          {hasPin ? (de ? 'PIN ändern' : 'Change PIN') : de ? 'PIN festlegen' : 'Set PIN'}
        </button>
        {hasPin && (
          <button
            type="button"
            data-testid="own-pin-remove"
            disabled={busy}
            onClick={() => void submit(true)}
            className={`${buttonClass} border border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20`}
          >
            {de ? 'PIN entfernen' : 'Remove PIN'}
          </button>
        )}
      </form>
      {error && (
        <p role="alert" data-testid="own-pin-error" className="text-xs text-rose-300">
          {error}
        </p>
      )}
      {message && (
        <p role="status" data-testid="own-pin-message" className="text-xs text-emerald-300">
          {message}
        </p>
      )}
    </section>
  );
}
