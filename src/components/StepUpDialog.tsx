import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Dialog } from './ui/Dialog';
import { PinPad } from './PinPad';
import { STEP_UP_EVENT, fetchAdminAuthStatusApi, stepUpApi } from '../api';

type Mode = 'password' | 'pin';

interface Request {
  resolve: (ok: boolean) => void;
  /** Admin session: password or admin PIN. Otherwise only the PIN of the signed-in profile. */
  adminSession: boolean;
  pinConfigured: boolean;
}

/**
 * Asks for the password or PIN again before a sensitive change (roles, rights, admin center). It
 * listens for `STEP_UP_EVENT`; the failed request is repeated after a successful confirmation.
 */
export function StepUpDialog({ lang }: { lang: 'de' | 'en' }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [mode, setMode] = useState<Mode>('password');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestRef = useRef<Request | null>(null);
  requestRef.current = request;

  const finish = useCallback((ok: boolean) => {
    requestRef.current?.resolve(ok);
    setRequest(null);
    setPassword('');
    setPin('');
    setError('');
  }, []);

  useEffect(() => {
    const onStepUp = (e: Event) => {
      const resolve = (e as CustomEvent<{ resolve: (ok: boolean) => void }>).detail.resolve;
      void fetchAdminAuthStatusApi()
        .catch(() => null)
        .then((status) => {
          if ((status?.stepUpSeconds ?? 0) > 0) {
            resolve(true);
            return;
          }
          const adminSession = Boolean(status?.authenticated);
          const pinConfigured = Boolean(status?.pinConfigured);
          setMode(adminSession ? (pinConfigured ? 'pin' : 'password') : 'pin');
          setRequest({ resolve, adminSession, pinConfigured });
        });
    };
    window.addEventListener(STEP_UP_EVENT, onStepUp);
    return () => window.removeEventListener(STEP_UP_EVENT, onStepUp);
  }, []);

  const submit = useCallback(
    async (pinValue?: string) => {
      if (!request || busy) return;
      const usedPin = mode === 'pin' ? (pinValue ?? pin) : '';
      if (mode === 'pin' ? !usedPin : !password) return;
      setBusy(true);
      setError('');
      const res = await stepUpApi(mode === 'pin' ? { pin: usedPin } : { password });
      setBusy(false);
      if (res.ok) {
        finish(true);
        return;
      }
      setPin('');
      if (res.code === 'admin_locked' || res.code === 'pin_locked') {
        const minutes = res.retryAfter ? Math.ceil(res.retryAfter / 60) : 0;
        setError(
          lang === 'de'
            ? `Zu viele Fehlversuche. Bitte ${minutes > 0 ? `in ${minutes} Min.` : 'später'} erneut versuchen.`
            : `Too many wrong attempts. Try again ${minutes > 0 ? `in ${minutes} min` : 'later'}.`
        );
      } else {
        setError(mode === 'pin' ? (lang === 'de' ? 'PIN falsch.' : 'Wrong PIN.') : lang === 'de' ? 'Passwort falsch.' : 'Wrong password.');
      }
    },
    [busy, finish, lang, mode, password, pin, request]
  );

  if (!request) return null;
  const de = lang === 'de';
  // Profile PINs have exactly 4 digits and confirm themselves; the admin PIN has 4 to 8
  const maxPin = request.adminSession ? 8 : 4;

  return (
    <Dialog
      onClose={() => finish(false)}
      ariaLabelledBy="step-up-title"
      backdropClassName="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/80 p-4"
      panelClassName="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6"
    >
      <div data-testid="step-up-dialog">
        <div className="flex items-center gap-3 border-b border-slate-800 pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-500/50 bg-slate-950 text-amber-400">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h3 id="step-up-title" className="text-sm font-semibold text-slate-100">
              {de ? 'Bitte erneut bestätigen' : 'Please confirm again'}
            </h3>
            <p className="text-xs text-slate-400">
              {request.adminSession
                ? de
                  ? 'Mit Admin-Passwort oder Admin-PIN.'
                  : 'With the admin password or admin PIN.'
                : de
                  ? 'Mit der PIN des angemeldeten Profils.'
                  : 'With the PIN of the signed-in profile.'}
            </p>
          </div>
        </div>

        {request.adminSession && request.pinConfigured && (
          <div role="tablist" className="mt-4 grid grid-cols-2 gap-2">
            {(['pin', 'password'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-testid={`step-up-mode-${m}`}
                onClick={() => {
                  setMode(m);
                  setError('');
                }}
                className={`min-h-[44px] rounded-lg border px-3 text-sm font-medium ${
                  mode === m ? 'border-amber-400 text-amber-300' : 'border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {m === 'pin' ? 'PIN' : de ? 'Passwort' : 'Password'}
              </button>
            ))}
          </div>
        )}

        <div className="mt-4">
          {mode === 'pin' ? (
            <PinPad
              lang={lang}
              value={pin}
              maxLength={maxPin}
              disabled={busy}
              onChange={(next) => {
                setPin(next);
                setError('');
                // A profile PIN has a fixed length: confirm as soon as it is complete
                if (!request.adminSession && next.length === 4) void submit(next);
              }}
              onSubmit={() => void submit()}
            />
          ) : (
            <div>
              <label htmlFor="step-up-password" className="mb-1.5 block text-xs font-medium tracking-wider text-slate-400 uppercase">
                {de ? 'Admin-Passwort' : 'Admin password'}
              </label>
              <input
                id="step-up-password"
                type="password"
                autoFocus
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError('');
                }}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 text-xs text-rose-400">
              {error}
            </p>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={() => finish(false)}
            data-testid="step-up-cancel"
            className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-4 text-sm font-medium text-slate-300 hover:border-slate-500 hover:text-slate-100"
          >
            {de ? 'Abbrechen' : 'Cancel'}
          </button>
          {mode === 'password' && (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !password}
              data-testid="step-up-submit"
              className="min-h-[44px] rounded-lg border border-amber-500/60 bg-amber-500/10 px-4 text-sm font-semibold text-amber-300 disabled:opacity-50"
            >
              {de ? 'Bestätigen' : 'Confirm'}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
