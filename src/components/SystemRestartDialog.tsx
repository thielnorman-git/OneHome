import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Lock, Power, RefreshCw, RotateCw, Server, X } from 'lucide-react';
import { fetchHealthApi, reloadClientApp, triggerSystemRestartApi } from '../api';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';

export type RestartMode = 'choose' | 'confirm-server' | 'restarting-server' | 'reloading-client';

interface SystemRestartDialogProps {
  open: boolean;
  isAdmin: boolean;
  initialMode?: 'choose' | 'confirm-server';
  onClose: () => void;
}

const POLL_INTERVAL_MS = 2000;
const RESTART_TIMEOUT_MS = 120_000;

/**
 * Bestätigungs- und Wartedialog für:
 * 1. Client/App neu laden (inkl. Service-Worker-Aktualisierung)
 * 2. Server/Container neu starten (Admin-only, mit Health-Polling & automatischem Reconnect)
 */
export function SystemRestartDialog({
  open,
  isAdmin,
  initialMode = 'choose',
  onClose,
}: SystemRestartDialogProps) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [mode, setMode] = useState<RestartMode>(initialMode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sawDown, setSawDown] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const pollRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopPolling();
      setErrorMsg(null);
      setSawDown(false);
      setTimedOut(false);
      return;
    }
    setMode(initialMode === 'confirm-server' && isAdmin ? 'confirm-server' : 'choose');
    setErrorMsg(null);
    setSawDown(false);
    setTimedOut(false);
    return stopPolling;
  }, [open, initialMode, isAdmin, stopPolling]);

  const handleReloadClient = async () => {
    setMode('reloading-client');
    setErrorMsg(null);
    await reloadClientApp();
  };

  const handleStartServerRestart = async () => {
    if (!isAdmin) return;
    setErrorMsg(null);
    setTimedOut(false);
    setSawDown(false);
    setMode('restarting-server');

    const beforeHealth = await fetchHealthApi();
    let prevStartedAt = beforeHealth?.startedAt;

    try {
      const res = await triggerSystemRestartApi();
      if (!res.ok) {
        setMode('confirm-server');
        setErrorMsg(
          res.error ||
            (de ? 'Neustart konnte nicht ausgelöst werden.' : 'Could not trigger server restart.')
        );
        return;
      }
      if (res.startedAt) prevStartedAt = res.startedAt;
    } catch {
      // Connection may already drop while the server responds — continue polling
    }

    const startedWait = Date.now();
    let observedOffline = false;
    stopPolling();
    const timer = window.setInterval(async () => {
      if (pollRef.current !== timer) return;
      if (Date.now() - startedWait > RESTART_TIMEOUT_MS) {
        stopPolling();
        setTimedOut(true);
        return;
      }
      const health = await fetchHealthApi();
      if (pollRef.current !== timer) return;
      if (!health || !health.ok) {
        observedOffline = true;
        setSawDown(true);
        return;
      }
      const newInstance = Boolean(prevStartedAt && health.startedAt && health.startedAt !== prevStartedAt);
      if (newInstance || observedOffline) {
        stopPolling();
        await reloadClientApp();
      }
    }, POLL_INTERVAL_MS);
    pollRef.current = timer;
  };

  const locked = mode === 'restarting-server' && !timedOut;

  return (
    <Dialog
      open={open}
      onClose={locked ? () => undefined : onClose}
      ariaLabelledBy="system-restart-dialog-title"
      closeOnBackdrop={false}
      panelClassName="np-card w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-700 p-5 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
            <Power className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h3 id="system-restart-dialog-title" className="text-sm font-bold text-white">
              {de ? 'Neustart & Neu laden' : 'Restart & Reload'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {de ? 'Oberfläche aktualisieren oder Server neu starten' : 'Refresh UI or restart server'}
            </p>
          </div>
        </div>
        {!locked && (
          <button
            type="button"
            onClick={onClose}
            aria-label={de ? 'Schließen' : 'Close'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="mt-4 space-y-3" data-testid="system-restart-dialog-body">
        {errorMsg && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {mode === 'choose' && (
          <>
            <button
              type="button"
              data-testid="restart-client-btn"
              onClick={() => void handleReloadClient()}
              className="flex min-h-[52px] w-full items-start gap-3 rounded-xl border border-slate-700 bg-slate-950/70 p-3.5 text-left transition hover:border-cyan-500/50 hover:bg-slate-900"
            >
              <RotateCw className="mt-0.5 h-5 w-5 shrink-0 text-cyan-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white">
                  {de ? 'Client / App neu laden' : 'Reload client / app'}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {de
                    ? 'Lädt die Oberfläche auf diesem Gerät neu und prüft auf Service-Worker-Updates. Andere Geräte bleiben unberührt.'
                    : 'Reloads the interface on this device and checks for service worker updates. Other devices stay untouched.'}
                </p>
              </div>
            </button>

            {isAdmin ? (
              <button
                type="button"
                data-testid="restart-server-open-btn"
                onClick={() => setMode('confirm-server')}
                className="flex min-h-[52px] w-full items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-left transition hover:border-amber-400/60 hover:bg-amber-500/15"
              >
                <Server className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-amber-200">
                    {de ? 'Server / Container neu starten' : 'Restart server / container'}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-300">
                    {de
                      ? 'Beendet den OneHome-Dienst sauber (Docker/systemd startet ihn automatisch neu). Verbindet sich danach automatisch wieder.'
                      : 'Gracefully stops the OneHome service (Docker/systemd restarts it automatically) and reconnects automatically.'}
                  </p>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-3 text-xs text-slate-400">
                <Lock className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <span>
                  {de
                    ? 'Der Server-/Container-Neustart erfordert eine entsperrte Admin-Sitzung.'
                    : 'Restarting the server/container requires an unlocked admin session.'}
                </span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-medium text-slate-200 hover:text-white"
              >
                {de ? 'Abbrechen' : 'Cancel'}
              </button>
            </div>
          </>
        )}

        {mode === 'confirm-server' && (
          <>
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {de ? 'OneHome wirklich neu starten?' : 'Really restart OneHome?'}
                </div>
                <p className="text-[11px] text-amber-200/90">
                  {de
                    ? 'Alle verbundenen Displays, Live-Streams und Admin-Sitzungen werden kurzzeitig getrennt. Nach dem Neustart lädt diese Seite automatisch neu.'
                    : 'All connected displays, live streams, and admin sessions will briefly disconnect. This page will reload automatically once OneHome is back.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => (initialMode === 'confirm-server' ? onClose() : setMode('choose'))}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-medium text-slate-200 hover:text-white"
              >
                {de ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="restart-server-confirm-btn"
                onClick={() => void handleStartServerRestart()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
              >
                <Power className="h-4 w-4" aria-hidden="true" />
                <span>{de ? 'Jetzt neu starten' : 'Restart now'}</span>
              </button>
            </div>
          </>
        )}

        {mode === 'reloading-client' && (
          <div className="flex flex-col items-center gap-2.5 py-6 text-center">
            <RefreshCw className="h-7 w-7 animate-spin text-cyan-400" aria-hidden="true" />
            <div className="text-sm font-semibold text-white">
              {de ? 'App wird neu geladen…' : 'Reloading app…'}
            </div>
          </div>
        )}

        {mode === 'restarting-server' && (
          <div className="flex flex-col items-center gap-3 py-5 text-center">
            {timedOut ? (
              <>
                <AlertTriangle className="h-8 w-8 text-amber-400" aria-hidden="true" />
                <div className="text-sm font-semibold text-white">
                  {de ? 'Server antwortet noch nicht' : 'Server is not responding yet'}
                </div>
                <p className="text-xs text-slate-400">
                  {de
                    ? 'Prüfe ggf. den Container-Status (`docker ps`) oder lade die Seite manuell neu.'
                    : 'Check container status (`docker ps`) or reload the page manually.'}
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-medium text-slate-200 hover:text-white"
                  >
                    {de ? 'Schließen' : 'Close'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void reloadClientApp()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    <RotateCw className="h-4 w-4" />
                    <span>{de ? 'Jetzt neu laden' : 'Reload now'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <RefreshCw className="h-8 w-8 animate-spin text-amber-400" aria-hidden="true" />
                <div className="text-sm font-semibold text-white">
                  {sawDown
                    ? de
                      ? 'Warte auf OneHome…'
                      : 'Waiting for OneHome…'
                    : de
                      ? 'Neustart wird eingeleitet…'
                      : 'Initiating restart…'}
                </div>
                <p className="text-xs text-slate-400">
                  {de
                    ? 'Diese Seite verbindet sich automatisch wieder und lädt neu, sobald OneHome erreichbar ist.'
                    : 'This page will reconnect and reload automatically as soon as OneHome is reachable again.'}
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

interface SystemRestartCardProps {
  onOpenRestartDialog: (mode?: 'choose' | 'confirm-server') => void;
}

/** Kompakte Neustart-Karte für den Admin-/System-Tab in SettingsView. */
export function SystemRestartCard({ onOpenRestartDialog }: SystemRestartCardProps) {
  const { lang } = useI18n();
  const de = lang === 'de';

  return (
    <section className="np-card space-y-3 rounded-2xl p-4 sm:p-5" data-testid="system-restart-card">
      <div>
        <h2 className="text-base font-semibold text-white">
          {de ? 'App- & System-Neustart' : 'App & System Restart'}
        </h2>
        <p className="text-xs text-slate-400">
          {de
            ? 'Lade die Oberfläche auf diesem Gerät neu (inkl. Service-Worker-Prüfung) oder starte den OneHome-Server bzw. Docker-Container kontrolliert neu.'
            : 'Reload the interface on this device (including service worker check) or gracefully restart the OneHome server / Docker container.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => onOpenRestartDialog('choose')}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
        >
          <RotateCw className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <span>{de ? 'Client / App neu laden' : 'Reload client / app'}</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenRestartDialog('confirm-server')}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
        >
          <Power className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span>{de ? 'Server / Container neu starten' : 'Restart server / container'}</span>
        </button>
      </div>
    </section>
  );
}
