import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, DownloadCloud, Lock, RefreshCw, Shield, X } from 'lucide-react';
import {
  fetchSystemUpdateProgressApi,
  fetchSystemUpdateStatusApi,
  triggerSystemUpdateApi,
  type SystemUpdateStatus,
} from '../api';
import { useI18n } from '../i18n';
import { evaluateUpdateProgress, type UpdateBaseline } from '../updateProgress';
import { Dialog } from './ui/Dialog';
import { OneHomeMark, OneHomeWordmark } from './ui/OneHomeLogo';

interface SystemUpdateModalProps {
  open: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onRequestAdminUnlock: () => void;
}

export function SystemUpdateModal({
  open,
  isAdmin,
  onClose,
  onRequestAdminUnlock,
}: SystemUpdateModalProps) {
  const { lang } = useI18n();
  const [status, setStatus] = useState<SystemUpdateStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [hostTriggerMsg, setHostTriggerMsg] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  /** Reloads only once the update is proven done: new commit or a new result from the host watcher. */
  const startProgressPolling = useCallback(
    (baseline: UpdateBaseline) => {
      stopPolling();
      setRestarting(true);
      const startedAt = Date.now();
      const timer = window.setInterval(async () => {
        const progress = await fetchSystemUpdateProgressApi();
        // Closed or restarted while the request was in flight
        if (pollTimerRef.current !== timer) return;
        const outcome = evaluateUpdateProgress(baseline, progress, Date.now() - startedAt);
        if (outcome === 'waiting') return;
        stopPolling();
        if (outcome === 'done') {
          window.location.reload();
          return;
        }
        setRestarting(false);
        setUpdating(false);
        const result = progress?.lastUpdateResult;
        if (outcome === 'failed' && result) {
          setStatus((prev) => (prev ? { ...prev, lastUpdateResult: result } : prev));
          setErrorMsg(
            lang === 'de'
              ? 'Update fehlgeschlagen. OneHome läuft mit dem bisherigen Stand weiter.'
              : 'Update failed. OneHome keeps running the previous version.'
          );
        } else {
          setErrorMsg(
            lang === 'de'
              ? 'Das Update hat sich nicht zurückgemeldet. Prüfe auf dem Pi: journalctl -u onehome-updater'
              : 'The update did not report back. Check on the Pi: journalctl -u onehome-updater'
          );
        }
      }, 3000);
      pollTimerRef.current = timer;
    },
    [lang, stopPolling]
  );

  const readBaseline = useCallback(async (mode: UpdateBaseline['mode'], res: SystemUpdateStatus | null) => {
    const progress = await fetchSystemUpdateProgressApi();
    return {
      mode,
      commit: progress?.commit ?? res?.currentCommit,
      startedAt: progress?.startedAt,
      resultFinishedAt: (progress ?? res)?.lastUpdateResult?.finishedAt,
    } satisfies UpdateBaseline;
  }, []);

  const checkUpdates = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchSystemUpdateStatusApi();
      setStatus(res);
      if (res.error) setErrorMsg(res.error);
      // An update started earlier (or on another device) is still in progress
      if (res.updateRunning || (res.updatePending && res.hostWatcherReady)) {
        setUpdating(true);
        startProgressPolling(await readBaseline('host_trigger', res));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Update-Prüfung fehlgeschlagen.');
    } finally {
      setLoading(false);
    }
  }, [readBaseline, startProgressPolling]);

  useEffect(() => {
    if (!open) return;
    void checkUpdates();
    return () => {
      stopPolling();
      setRestarting(false);
      setUpdating(false);
    };
  }, [open, checkUpdates, stopPolling]);

  const handleTriggerUpdate = async () => {
    if (!isAdmin || updating || restarting) return;
    setUpdating(true);
    setErrorMsg(null);
    setHostTriggerMsg(null);
    try {
      const before = await readBaseline('host_trigger', status);
      const res = await triggerSystemUpdateApi(status?.remoteCommit);
      if (!res.ok) {
        setErrorMsg(res.error || (lang === 'de' ? 'Update konnte nicht gestartet werden.' : 'Could not start update.'));
        setUpdating(false);
        return;
      }
      if (res.mode === 'host_trigger' && !res.started) {
        setHostTriggerMsg(
          res.message ||
            (lang === 'de'
              ? 'Update-Anforderung gespeichert. Richte einmalig den Host-Updater ein:'
              : 'Update request queued. Install the host updater once on your Raspberry Pi:')
        );
        setUpdating(false);
        return;
      }
      startProgressPolling({ ...before, mode: res.mode ?? 'host_trigger' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Update-Start fehlgeschlagen.');
      setUpdating(false);
    }
  };

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      ariaLabelledBy="system-update-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      panelClassName="np-card w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-800 shadow-2xl"
    >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
          <div className="flex items-center gap-3">
            <span
              data-testid="system-update-logo"
              className="oh-brand-mark-box flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            >
              <OneHomeMark className="h-7 w-7" />
            </span>
            <div>
              <h3 id="system-update-title" className="text-base font-bold">
                <OneHomeWordmark className="text-base font-bold tracking-tight" />
              </h3>
              <p className="text-[11px] text-slate-400">... just another Family Hub</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {restarting ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <RefreshCw className="h-8 w-8 animate-spin text-cyan-400" />
              <div className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Update läuft…' : 'Update running…'}
              </div>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Der Neubau dauert einige Minuten. Die Seite lädt automatisch neu, sobald der neue Stand läuft.'
                  : 'The rebuild takes a few minutes. This page reloads once the new version is running.'}
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">
                    {lang === 'de' ? 'Installierte Version' : 'Installed Commit'}
                  </span>
                  <code className="font-mono font-semibold text-white">
                    {status?.currentCommit || '—'} ({status?.branch || 'main'})
                  </code>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-slate-400">GitHub (origin/main)</span>
                  <code className="font-mono font-semibold text-cyan-300">
                    {loading ? '…' : status?.remoteCommit || '—'}
                  </code>
                </div>
                {status?.latestMessage && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2 text-[11px] text-slate-400">
                    {status.latestMessage}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              {isAdmin && status?.executionMode === 'host_trigger' && status.hostWatcherReady && (
                <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    {lang === 'de'
                      ? 'Host-Updater auf dem Raspberry Pi aktiv — Klick startet das Update automatisch.'
                      : 'Host updater active on Raspberry Pi — click starts the update automatically.'}
                  </span>
                </div>
              )}

              {isAdmin && status?.executionMode === 'host_trigger' && !status.hostWatcherReady && (
                <div className="space-y-2 rounded-2xl border border-cyan-500/35 bg-cyan-500/10 p-3.5 text-xs text-cyan-200">
                  <div>
                    {hostTriggerMsg ||
                      (lang === 'de'
                        ? 'Host-Updater ist noch nicht aktiv. Richte ihn einmalig per Terminal ein, damit künftige Updates direkt per Klick starten:'
                        : 'Host updater is not active yet. Run this one-time installer on your Raspberry Pi to enable 1-click updates:')}
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono text-[11px] text-cyan-200">
                    <span className="truncate">
                      {status.installWatcherCommand || 'cd ~/OneHome && ./scripts/install-host-updater.sh'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const cmd =
                          status.installWatcherCommand || 'cd ~/OneHome && ./scripts/install-host-updater.sh';
                        void navigator.clipboard?.writeText(cmd);
                        setCopiedCmd(true);
                        window.setTimeout(() => setCopiedCmd(false), 2000);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:text-white"
                    >
                      {copiedCmd ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedCmd ? (lang === 'de' ? 'Kopiert' : 'Copied') : lang === 'de' ? 'Kopieren' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}

              {status?.lastUpdateResult && (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/50 px-3.5 py-2 text-[11px] text-slate-400">
                  {lang === 'de' ? 'Letztes Update:' : 'Last update:'}{' '}
                  <span className={status.lastUpdateResult.ok ? 'text-emerald-300' : 'text-rose-300'}>
                    {status.lastUpdateResult.message}
                  </span>
                  {isAdmin && !status.lastUpdateResult.ok && status.lastUpdateResult.logTail && (
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-slate-800 bg-slate-950/80 p-2 font-mono text-[10px] text-slate-300">
                      {status.lastUpdateResult.logTail}
                    </pre>
                  )}
                </div>
              )}

              {!loading && status && !errorMsg && (
                <div
                  className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-xs font-medium ${
                    status.updateAvailable
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  {status.updateAvailable ? (
                    <>
                      <DownloadCloud className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>
                        {lang === 'de'
                          ? `Update verfügbar (${status.behindCount || 1} neue Commits auf GitHub).`
                          : `Update available (${status.behindCount || 1} new commits on GitHub).`}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      <span>
                        {lang === 'de' ? 'OneHome ist auf dem neuesten Stand.' : 'OneHome is up to date.'}
                      </span>
                    </>
                  )}
                </div>
              )}

              {!isAdmin && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-400">
                  <span className="flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {lang === 'de'
                        ? 'System-Updates erfordern entsperrten Admin-Zugriff.'
                        : 'System updates require unlocked Admin access.'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onRequestAdminUnlock();
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Shield className="h-3 w-3" />
                    <span>Admin</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {!restarting && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 px-5 py-3.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void checkUpdates()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{lang === 'de' ? 'Prüfen' : 'Check'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-300 transition hover:text-white"
              >
                {lang === 'de' ? 'Schließen' : 'Close'}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={updating || loading}
                  onClick={() => void handleTriggerUpdate()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
                >
                  <DownloadCloud className="h-3.5 w-3.5" />
                  <span>
                    {updating
                      ? lang === 'de'
                        ? 'Starte Update…'
                        : 'Starting…'
                      : lang === 'de'
                        ? 'System jetzt aktualisieren'
                        : 'Update System Now'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
    </Dialog>
  );
}
