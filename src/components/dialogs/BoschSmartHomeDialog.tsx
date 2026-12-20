/**
 * BoschSmartHomeDialog — dedicated setup and pairing modal for Bosch Smart Home Controller (SHC I / II).
 * Supports LAN auto-discovery, System Password + mTLS client certificate pairing with 30s countdown,
 * manual certificate import/override, and live connection testing.
 */
import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Info,
  KeyRound,
  Loader2,
  Radar,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import type { DiscoveredBoschController, IntegrationSettings } from '../../../shared/types';
import {
  discoverBoschControllersApi,
  pairBoschControllerApi,
  testIntegrationConnection,
} from '../../api';

type BoschConfig = IntegrationSettings['boschSmartHome'];

interface BoschSmartHomeDialogProps {
  config: BoschConfig;
  /** The server holds a system password (`configuredSecrets.boschSystemPassword`); the form never sees it. */
  systemPasswordConfigured?: boolean;
  onSave: (next: BoschConfig, fullSettings?: IntegrationSettings) => void;
  onClose: () => void;
}

function HelpTip({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex cursor-default items-center">
      <Info className="h-3.5 w-3.5 text-slate-500" />
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-64 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-2 text-[11px] leading-snug text-slate-300 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

export function BoschSmartHomeDialog({
  config,
  systemPasswordConfigured = false,
  onSave,
  onClose,
}: BoschSmartHomeDialogProps) {
  const [local, setLocal] = useState<BoschConfig>({ ...config });
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredBoschController[]>([]);
  const [pairing, setPairing] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [testing, setTesting] = useState(false);
  const [showCerts, setShowCerts] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPairingLoop = () => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    pollTimerRef.current = null;
    countdownTimerRef.current = null;
    setPairing(false);
    setCountdown(0);
  };

  useEffect(() => () => stopPairingLoop(), []);

  const handleDiscover = async () => {
    setDiscovering(true);
    setStatusBanner(null);
    try {
      const list = await discoverBoschControllersApi(local.controllerIp);
      setDiscovered(list);
      if (list.length > 0 && !local.controllerIp) {
        setLocal((prev) => ({ ...prev, controllerIp: list[0].ip }));
      }
      setStatusBanner(
        list.length > 0
          ? { kind: 'info', text: `Found ${list.length} Bosch Smart Home Controller(s) on your network.` }
          : { kind: 'error', text: 'No Bosch Smart Home Controller auto-discovered. Enter its IP address manually below.' }
      );
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Discovery failed',
      });
    } finally {
      setDiscovering(false);
    }
  };

  const pendingCertRef = useRef<{ certPem?: string; keyPem?: string }>({});

  const runPairAttempt = async (forceNewCert = false): Promise<boolean> => {
    const res = await pairBoschControllerApi({
      controllerIp: local.controllerIp,
      systemPassword: local.systemPassword,
      clientId: local.clientId,
      clientName: local.clientName,
      clientCertPem: pendingCertRef.current.certPem ?? local.clientCertPem,
      clientKeyPem: pendingCertRef.current.keyPem ?? local.clientKeyPem,
      forceNewCert,
    });

    if (res.status === 'paired') {
      pendingCertRef.current = {};
      stopPairingLoop();
      // The private key stays on the server; an empty field keeps it when the settings are saved
      const updated: BoschConfig = {
        ...local,
        enabled: true,
        controllerIp: res.controllerIp ?? local.controllerIp,
        clientCertPem: res.clientCertPem ?? local.clientCertPem,
        clientKeyPem: '',
        systemPassword: '',
        paired: true,
      };
      setLocal(updated);
      setStatusBanner({ kind: 'success', text: res.message });
      onSave(updated, res.settings);
      return true;
    }

    if (res.status === 'error') {
      stopPairingLoop();
      setStatusBanner({ kind: 'error', text: res.message });
      return true;
    }

    // Cache generated certificate across polls so we don't regenerate RSA-2048 every 2.5s
    if (res.clientCertPem && res.clientKeyPem) {
      pendingCertRef.current = { certPem: res.clientCertPem, keyPem: res.clientKeyPem };
    }
    setStatusBanner({ kind: 'info', text: res.message });
    return false;
  };

  const handleStartPairing = async () => {
    if (!local.controllerIp.trim()) {
      setStatusBanner({ kind: 'error', text: 'Enter or discover a Controller IP first.' });
      return;
    }
    if (!local.systemPassword.trim() && !systemPasswordConfigured) {
      setStatusBanner({ kind: 'error', text: 'Enter the Bosch System Password first.' });
      return;
    }

    stopPairingLoop();
    pendingCertRef.current = {};
    setPairing(true);
    setCountdown(60);

    // Force a fresh certificate on initial click unless user just pasted custom PEMs
    const finished = await runPairAttempt(!showCerts);
    if (finished) return;

    countdownTimerRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          stopPairingLoop();
          setStatusBanner({
            kind: 'error',
            text: 'Pairing timed out. Hold the controller button until the LED flashes, then try again.',
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    pollTimerRef.current = setInterval(() => {
      void runPairAttempt(false);
    }, 2500);
  };

  const handleTest = async () => {
    if (!local.controllerIp.trim()) {
      setStatusBanner({ kind: 'error', text: 'Controller IP is required to test.' });
      return;
    }
    setTesting(true);
    setStatusBanner(null);
    const res = await testIntegrationConnection('boschSmartHome', local as unknown as Record<string, unknown>);
    setStatusBanner({ kind: res.ok ? 'success' : 'error', text: res.message });
    setTesting(false);
  };

  const handleSave = () => {
    stopPairingLoop();
    onSave(local);
    onClose();
  };

  const isPaired = Boolean(local.paired || (local.clientCertPem && local.clientKeyPem));

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="bosch-dialog-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      panelClassName="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="bosch-dialog-title" className="text-lg font-bold text-white">Bosch Smart Home Setup</h2>
            <p className="text-xs text-slate-400">
              Pair your Bosch Smart Home Controller (SHC I / II) over local mutual-TLS (port 8443/8444).
            </p>
          </div>
          {isPaired && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" /> Paired
            </span>
          )}
        </div>

        {/* Enable toggle */}
        <label className="mb-4 flex items-center gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={local.enabled}
            onChange={(e) => setLocal({ ...local, enabled: e.target.checked })}
            className="h-4 w-4 accent-cyan-500"
          />
          Enable Bosch Smart Home integration
        </label>

        {/* Step 1: Discover / Controller IP */}
        <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
              1. Controller IP Address
              <HelpTip text="Local IPv4 address of your Bosch Smart Home Controller. Use Auto-Discover or check your router DHCP table." />
            </label>
            <button
              type="button"
              onClick={handleDiscover}
              disabled={discovering}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60"
            >
              {discovering ? <Loader2 className="h-3 w-3 animate-spin" /> : <Radar className="h-3 w-3" />}
              Auto-Discover SHC
            </button>
          </div>

          {discovered.length > 0 && (
            <div className="mb-2.5 space-y-1.5">
              {discovered.map((ctrl) => (
                <button
                  key={ctrl.id}
                  type="button"
                  onClick={() => setLocal({ ...local, controllerIp: ctrl.ip })}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                    local.controllerIp === ctrl.ip
                      ? 'border-cyan-500/60 bg-cyan-500/10 text-white'
                      : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                    {ctrl.name}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {ctrl.ip} {ctrl.softwareVersion ? `· v${ctrl.softwareVersion}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}

          <input
            type="text"
            value={local.controllerIp}
            onChange={(e) => setLocal({ ...local, controllerIp: e.target.value })}
            placeholder="192.168.178.42"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>

        {/* Step 2: System Password & Client Identity */}
        <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="mb-3">
            <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
              2. Bosch System Password
              <HelpTip text="The system password you created when setting up the Bosch Smart Home app (required only during pairing to register NetworkPulse's client certificate)." />
            </label>
            <input
              type="password"
              value={local.systemPassword}
              onChange={(e) => setLocal({ ...local, systemPassword: e.target.value })}
              placeholder="System password from Bosch Smart Home setup"
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Client ID
              </label>
              <input
                type="text"
                value={local.clientId}
                onChange={(e) => setLocal({ ...local, clientId: e.target.value })}
                placeholder="network-pulse"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Display Name
              </label>
              <input
                type="text"
                value={local.clientName}
                onChange={(e) => setLocal({ ...local, clientName: e.target.value })}
                placeholder="NetworkPulse"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* Step 3: Pairing Routine */}
        <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                3. Certificate Pairing Routine
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Generates a local mTLS certificate and registers it while controller pairing mode is active.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={pairing ? stopPairingLoop : handleStartPairing}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  pairing
                    ? 'border border-amber-500/50 bg-amber-500/20 text-amber-200'
                    : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{pairing ? `Waiting (${countdown}s) · Cancel` : isPaired ? 'Re-Pair Controller' : 'Pair Controller'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Advanced mTLS PEM Viewer / Manual Override */}
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setShowCerts((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
          >
            {showCerts ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            Advanced: View / Paste mTLS Client Certificate &amp; Private Key (PEM)
          </button>

          {showCerts && (
            <div className="mt-2 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400">Client Certificate (PEM)</label>
                <textarea
                  rows={3}
                  value={local.clientCertPem ?? ''}
                  onChange={(e) => setLocal({ ...local, clientCertPem: e.target.value, paired: Boolean(e.target.value && (local.clientKeyPem || config.paired)) })}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-200"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400">Client Private Key (PEM)</label>
                <textarea
                  rows={3}
                  value={local.clientKeyPem ?? ''}
                  onChange={(e) => setLocal({ ...local, clientKeyPem: e.target.value, paired: Boolean(e.target.value && local.clientCertPem) })}
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-200"
                />
              </div>
            </div>
          )}
        </div>

        {/* Status / Test banner */}
        {statusBanner && (
          <div
            className={`mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              statusBanner.kind === 'success'
                ? 'border-emerald-700 bg-emerald-900/30 text-emerald-300'
                : statusBanner.kind === 'error'
                  ? 'border-rose-700 bg-rose-900/30 text-rose-300'
                  : 'border-cyan-700/60 bg-cyan-900/20 text-cyan-200'
            }`}
          >
            {statusBanner.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : statusBanner.kind === 'error' ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <Loader2 className={`mt-0.5 h-4 w-4 shrink-0 ${pairing ? 'animate-spin' : ''}`} />
            )}
            <span>{statusBanner.text}</span>
          </div>
        )}

        {/* Footer buttons */}
        <div className="flex justify-between gap-2">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-60"
          >
            {testing && <Loader2 className="h-4 w-4 animate-spin" />}
            Test Connection
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Save
            </button>
          </div>
        </div>
    </Dialog>
  );
}
