import { useCallback, useEffect, useRef, useState } from 'react';
import { MonitorOff, MonitorSmartphone } from 'lucide-react';
import { shouldShowWallDisplayControl, type WallDisplayVisibility } from '../../shared/wallDisplay';
import { useI18n } from '../i18n';
import { fetchWallDisplayStatus, setWallDisplayScreen, wallDisplayErrorText } from '../wallDisplayApi';

interface Props {
  /** The signed-in session may control the wall display (admin session or admin/parent with PIN). */
  allowed: boolean;
  /** This device runs in kiosk mode (the wall display itself). */
  kioskMode: boolean;
  /** Changes whenever the session changes, so the state is read again. */
  sessionKey?: string;
  size?: 'kiosk' | 'header';
}

const POLL_MS = 30_000;

/**
 * Compact on/off switch for the WALL DISPLAY (Fully Kiosk Browser). It never switches the screen of the
 * device it runs on, so the label always says "Wanddisplay". Shown only if the right, the enabled
 * integration and the configured visibility mode (wall display only / remote on every device) all agree.
 */
export function WallDisplayControl({ allowed, kioskMode, sessionKey, size = 'header' }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [enabled, setEnabled] = useState(false);
  const [visibility, setVisibility] = useState<WallDisplayVisibility>('wall_only');
  const [screenOn, setScreenOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const holdUntil = useRef(0);

  const refresh = useCallback(async () => {
    const res = await fetchWallDisplayStatus();
    if (res.status === 403) {
      setEnabled(false);
      return;
    }
    if (res.enabled !== undefined) setEnabled(res.enabled);
    if (res.visibility) setVisibility(res.visibility);
    if (res.ok) {
      setError(null);
      // Keep the optimistic value for a moment so an older answer does not flip it back
      if (res.device?.screenOn !== undefined && Date.now() > holdUntil.current) setScreenOn(res.device.screenOn);
    } else if (res.enabled !== false) {
      setEnabled(true);
      setError(wallDisplayErrorText(res.code, de ? 'de' : 'en'));
    }
  }, [de]);

  useEffect(() => {
    if (!allowed) {
      setEnabled(false);
      return;
    }
    void refresh();
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [allowed, sessionKey, refresh]);

  const show = shouldShowWallDisplayControl({
    allowed,
    enabled,
    visibility,
    kioskMode,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
  });
  if (!show) return null;

  const toggle = async () => {
    if (busy) return;
    const next = !(screenOn ?? true);
    setBusy(true);
    setScreenOn(next);
    holdUntil.current = Date.now() + 3000;
    const res = await setWallDisplayScreen(next);
    setBusy(false);
    if (res.ok) {
      setError(null);
    } else {
      holdUntil.current = 0;
      setScreenOn(!next);
      setError(wallDisplayErrorText(res.code, de ? 'de' : 'en'));
    }
  };

  const on = screenOn !== false;
  const label = on
    ? de ? 'Wanddisplay ausschalten' : 'Turn wall display off'
    : de ? 'Wanddisplay einschalten' : 'Turn wall display on';
  const Icon = on ? MonitorSmartphone : MonitorOff;
  const box = size === 'kiosk' ? 'min-h-[48px] min-w-[48px]' : 'min-h-[44px] min-w-[44px]';

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={on}
      aria-label={label}
      title={error ? `${label} – ${error}` : label}
      data-testid="wall-display-toggle"
      className={`inline-flex ${box} items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${
        error
          ? 'border-amber-500/60 bg-amber-500/10 text-amber-300'
          : on
            ? 'border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50'
            : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-cyan-500/50'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="hidden xl:inline">{de ? 'Wanddisplay' : 'Wall display'}</span>
      {error && <span className="sr-only">{error}</span>}
    </button>
  );
}
