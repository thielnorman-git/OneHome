import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { PinPad } from './PinPad';
import { fetchAdminAuthStatusApi } from '../api';

/**
 * Optional PIN way to unlock the admin area (only shown if an admin PIN is set). The password form
 * next to it stays; this just offers the touch-friendly number pad for the wall display.
 */
export function AdminPinUnlock({
  lang,
  onUnlock,
}: {
  lang: 'de' | 'en';
  onUnlock: (password: string, pin?: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [pinConfigured, setPinConfigured] = useState(false);
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchAdminAuthStatusApi()
      .then((s) => setPinConfigured(Boolean(s.pinConfigured)))
      .catch(() => undefined);
  }, []);

  if (!pinConfigured) return null;
  const de = lang === 'de';

  const submit = async () => {
    if (busy || pin.length < 4) return;
    setBusy(true);
    setError('');
    const res = await onUnlock('', pin);
    setBusy(false);
    if (!res.ok) {
      setPin('');
      setError(res.error || (de ? 'PIN falsch.' : 'Wrong PIN.'));
    }
  };

  return (
    <div className="space-y-3" data-testid="admin-pin-unlock">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="admin-pin-unlock-toggle"
        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-200 hover:border-slate-500"
      >
        <KeyRound className="h-4 w-4" aria-hidden="true" />
        {de ? 'Mit PIN entsperren' : 'Unlock with PIN'}
      </button>
      {open && (
        <div className="max-w-xs">
          <PinPad lang={lang} value={pin} maxLength={8} disabled={busy} onChange={(v) => { setPin(v); setError(''); }} onSubmit={() => void submit()} />
          {error && <p role="alert" className="mt-2 text-xs font-medium text-rose-400">{error}</p>}
        </div>
      )}
    </div>
  );
}