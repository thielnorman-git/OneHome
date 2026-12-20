import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Lightbulb, Loader2, Radio, RefreshCw, Unlink, XCircle } from 'lucide-react';
import type { DiscoveredHueBridge, IntegrationSettings } from '@shared/types';
import { discoverHueBridgesApi, pairHueBridgeApi } from '../api';

interface HuePairingWidgetProps {
  bridgeIp: string;
  apiKey: string;
  /** The server holds a key (`configuredSecrets.hueApiKey`); the form never sees it. */
  apiKeyConfigured?: boolean;
  enabled: boolean;
  onPaired: (next: { bridgeIp: string; apiKey: string; enabled: boolean }, fullSettings?: IntegrationSettings) => void;
  onToggleEnabled?: (enabled: boolean) => void;
  onManualChange?: (patch: { bridgeIp?: string; apiKey?: string }) => void;
  compact?: boolean;
}

export function HuePairingWidget({
  bridgeIp,
  apiKey,
  apiKeyConfigured = false,
  enabled,
  onPaired,
  onToggleEnabled,
  onManualChange,
  compact = false,
}: HuePairingWidgetProps) {
  const [bridges, setBridges] = useState<DiscoveredHueBridge[]>([]);
  const [scanning, setScanning] = useState(false);
  const [selectedIp, setSelectedIp] = useState(bridgeIp);
  const [pairingIp, setPairingIp] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPairing = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setPairingIp(null);
  }, []);

  useEffect(() => () => stopPairing(), [stopPairing]);

  const handleDiscover = useCallback(async () => {
    setScanning(true);
    setErrorMsg(null);
    try {
      const found = await discoverHueBridgesApi();
      setBridges(found);
      if (found.length > 0 && !selectedIp) {
        setSelectedIp(found[0].ip);
      }
      if (found.length === 0) {
        setStatusMsg('No Hue Bridge found automatically on your LAN. Make sure it is powered on and on the same subnet.');
      } else {
        setStatusMsg(`Found ${found.length} Hue Bridge${found.length > 1 ? 's' : ''} on the network.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Discovery failed');
    } finally {
      setScanning(false);
    }
  }, [selectedIp]);

  // Auto-discover on first mount if not yet paired
  useEffect(() => {
    if (!apiKey && !apiKeyConfigured) {
      void handleDiscover();
    }
  }, [apiKey, apiKeyConfigured, handleDiscover]);

  const attemptPairOnce = useCallback(
    async (ip: string) => {
      const res = await pairHueBridgeApi(ip);
      if (res.status === 'paired') {
        stopPairing();
        setSelectedIp(ip);
        setErrorMsg(null);
        setStatusMsg(res.message);
        // The key stays on the server; an empty field keeps it when the settings are saved
        onPaired({ bridgeIp: ip, apiKey: '', enabled: true }, res.settings);
        return true;
      }
      if (res.status === 'error') {
        stopPairing();
        setErrorMsg(res.message);
        return true;
      }
      setStatusMsg(res.message);
      return false;
    },
    [onPaired, stopPairing]
  );

  const startPairing = async (ip: string) => {
    stopPairing();
    setErrorMsg(null);
    setPairingIp(ip);
    setSecondsLeft(30);
    setStatusMsg('Press the physical Link button on top of your Philips Hue Bridge...');

    // Immediate first attempt
    const done = await attemptPairOnce(ip);
    if (done) return;

    let remaining = 30;
    countdownTimerRef.current = setInterval(() => {
      remaining -= 1;
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        stopPairing();
        setErrorMsg('Pairing timed out after 30 seconds. Press Pair Bridge again and tap the Link button.');
      }
    }, 1000);

    pollTimerRef.current = setInterval(() => {
      void attemptPairOnce(ip);
    }, 1500);
  };

  const isPaired = Boolean(bridgeIp && (apiKey || apiKeyConfigured));

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Lightbulb className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-white">Philips Hue Bridge</span>
              {isPaired && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" /> Paired ({bridgeIp})
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Automatic mDNS / SSDP / MeetHue bridge discovery &amp; one-button pairing
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDiscover()}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-cyan-300 hover:bg-slate-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Scanning...' : 'Discover Bridge'}</span>
          </button>

          {onToggleEnabled && (
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="accent-cyan-400"
              title="Enable Philips Hue integration"
            />
          )}
        </div>
      </div>

      {/* Discovered Bridges List */}
      {bridges.length > 0 && !pairingIp && (
        <div className="space-y-2">
          {bridges.map((b) => {
            const alreadyThisBridge = isPaired && bridgeIp === b.ip;
            return (
              <div
                key={b.id + b.ip}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                  selectedIp === b.ip
                    ? 'border-cyan-500/40 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-900/70'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white">{b.name}</span>
                    {b.modelId && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {b.modelId}
                      </span>
                    )}
                    <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                      {b.source}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    IP: {b.ip} · ID: {b.id}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedIp(b.ip);
                    void startPairing(b.ip);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
                >
                  <Radio className="h-3.5 w-3.5" />
                  <span>{alreadyThisBridge ? 'Re-Pair Bridge' : 'Pair Bridge'}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Active Link-Button Prompt */}
      {pairingIp && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-400/50 bg-slate-950">
                <span className="absolute h-8 w-8 animate-ping rounded-full bg-amber-400/30" />
                <span className="h-5 w-5 rounded-full border-2 border-amber-300 bg-amber-400/30" />
              </div>
              <div>
                <div className="text-sm font-semibold text-amber-200">
                  Press the physical Link button on your Hue Bridge ({pairingIp})
                </div>
                <p className="mt-0.5 text-xs text-amber-200/80">
                  {statusMsg || 'Listening for bridge authorization...'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-center">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-950/80 px-2.5 py-1.5 font-mono text-xs text-amber-300 tabular-nums">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {secondsLeft}s
              </span>
              <button
                type="button"
                onClick={stopPairing}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status / Error feedback */}
      {!pairingIp && statusMsg && (
        <p className="text-xs text-slate-400">{statusMsg}</p>
      )}
      {errorMsg && (
        <div className="flex items-center gap-1.5 text-xs text-rose-400">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Collapsible Manual / Unpair Controls */}
      {!compact && (
        <div className="border-t border-slate-800/80 pt-2">
          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="text-slate-500 hover:text-slate-300"
            >
              {showManual ? 'Hide manual / stored credentials' : 'Show stored credentials / manual IP'}
            </button>
            {isPaired && onManualChange && (
              <button
                type="button"
                onClick={() => {
                  onManualChange({ bridgeIp: '', apiKey: '' });
                  setStatusMsg('Hue pairing cleared. Click Save & Rescan or Discover Bridge to re-pair.');
                }}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-400"
              >
                <Unlink className="h-3 w-3" /> Unpair
              </button>
            )}
          </div>

          {showManual && onManualChange && (
            <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
              <input
                type="text"
                value={bridgeIp}
                onChange={(e) => onManualChange({ bridgeIp: e.target.value })}
                placeholder="Bridge IP (auto-filled on discovery)"
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => onManualChange({ apiKey: e.target.value })}
                placeholder="Generated Hue API Key"
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
