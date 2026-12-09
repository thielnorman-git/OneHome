/**
 * NetworkDiscoveryDialog — dedicated modal for configuring network scan settings.
 * Features: subnet CIDR with auto-detect, port list editor with preset groups,
 * auto-scan interval picker, trusted MACs list editor.
 */
import { useState } from 'react';
import { Info, Plus, Trash2 } from 'lucide-react';
import type { IntegrationSettings } from '../../../shared/types';
import { Dialog } from '../ui/Dialog';

interface NetworkDiscoveryDialogProps {
  settings: Pick<IntegrationSettings, 'customSubnet' | 'scanPorts' | 'autoScanIntervalSec' | 'trustedMacs'>;
  onSave: (patch: Partial<IntegrationSettings>) => void;
  onClose: () => void;
}

function HelpTip({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex cursor-default items-center">
      <Info className="h-3.5 w-3.5 text-slate-500" />
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-60 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-2 text-[11px] leading-snug text-slate-300 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

const PORT_PRESETS: Record<string, number[]> = {
  Common: [22, 80, 443, 8080, 8443],
  Homelab: [22, 80, 443, 1883, 3000, 5000, 5001, 8006, 8080, 8096, 8123, 8443, 9000, 9090, 9443, 9981],
  IoT: [80, 443, 1883, 8080, 8883],
};

const INTERVAL_OPTIONS = [
  { label: '30 seconds (aggressive)', value: 30 },
  { label: '1 minute', value: 60 },
  { label: '2 minutes', value: 120 },
  { label: '5 minutes (recommended)', value: 300 },
  { label: '10 minutes', value: 600 },
  { label: '30 minutes', value: 1800 },
  { label: '1 hour', value: 3600 },
];

export function NetworkDiscoveryDialog({ settings, onSave, onClose }: NetworkDiscoveryDialogProps) {
  const [subnet, setSubnet] = useState(settings.customSubnet ?? '');
  const [portsText, setPortsText] = useState(settings.scanPorts.join(', '));
  const [intervalSec, setIntervalSec] = useState(settings.autoScanIntervalSec);
  const [trustedMacs, setTrustedMacs] = useState<string[]>([...(settings.trustedMacs ?? [])]);
  const [newMac, setNewMac] = useState('');
  const [macError, setMacError] = useState('');

  const parsedPorts = portsText
    .split(/[,\s]+/)
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);

  const applyPreset = (name: string) => {
    const existing = new Set(parsedPorts);
    PORT_PRESETS[name].forEach((p) => existing.add(p));
    setPortsText([...existing].sort((a, b) => a - b).join(', '));
  };

  const addMac = () => {
    const mac = newMac.trim().toUpperCase();
    const valid = /^([0-9A-F]{2}[:\-]){5}[0-9A-F]{2}$/.test(mac);
    if (!valid) { setMacError('Invalid MAC address format (e.g. AA:BB:CC:DD:EE:FF)'); return; }
    if (trustedMacs.includes(mac)) { setMacError('Already in list'); return; }
    setTrustedMacs([...trustedMacs, mac]);
    setNewMac('');
    setMacError('');
  };

  const handleSave = () => {
    onSave({
      customSubnet: subnet.trim() || undefined,
      scanPorts: parsedPorts.length ? parsedPorts : settings.scanPorts,
      autoScanIntervalSec: intervalSec,
      trustedMacs,
    });
    onClose();
  };

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="net-discovery-title"
      panelClassName="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <h2 id="net-discovery-title" className="mb-1 text-lg font-bold text-white">Network Discovery Settings</h2>
        <p className="mb-5 text-xs text-slate-400">Configure how NetworkPulse scans your local network.</p>

        {/* Subnet */}
        <div className="mb-4">
          <label htmlFor="net-custom-subnet" className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Custom Subnet (CIDR)
            <HelpTip text="Leave blank to auto-detect from your local network adapter. Example: 192.168.178.0/24 or 10.0.1.0/24" />
          </label>
          <input
            id="net-custom-subnet"
            type="text"
            value={subnet}
            onChange={(e) => setSubnet(e.target.value)}
            placeholder="Auto-detect (leave blank)"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
          <p className="mt-1 text-xs text-slate-400">Leave blank to let NetworkPulse detect your subnet automatically.</p>
        </div>

        {/* Auto-scan interval */}
        <div className="mb-4">
          <label htmlFor="net-scan-interval" className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Auto-Scan Interval
            <HelpTip text="How often NetworkPulse automatically re-scans the network in the background." />
          </label>
          <select
            id="net-scan-interval"
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          >
            {INTERVAL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>

        {/* Ports */}
        <div className="mb-4">
          <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Scan Ports
            <HelpTip text="Comma-separated list of TCP ports to probe on each discovered host. Fewer ports = faster scan." />
          </label>
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {Object.keys(PORT_PRESETS).map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => applyPreset(name)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
              >
                + {name}
              </button>
            ))}
          </div>
          <textarea
            value={portsText}
            onChange={(e) => setPortsText(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
          <p className="mt-1 text-xs text-slate-500">{parsedPorts.length} valid port(s) parsed.</p>
        </div>

        {/* Trusted MACs */}
        <div className="mb-5">
          <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Trusted MAC Addresses
            <HelpTip text="Devices with these MAC addresses are marked as trusted and highlighted differently on the network map." />
          </label>
          <div className="mb-2 max-h-28 space-y-1 overflow-y-auto">
            {trustedMacs.length === 0 && <p className="text-xs text-slate-500">No trusted MACs yet.</p>}
            {trustedMacs.map((mac) => (
              <div key={mac} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-800/50 px-3 py-1">
                <span className="font-mono text-xs text-slate-200">{mac}</span>
                <button type="button" onClick={() => setTrustedMacs(trustedMacs.filter((m) => m !== mac))} className="text-slate-500 hover:text-rose-400">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newMac}
              onChange={(e) => { setNewMac(e.target.value); setMacError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && addMac()}
              placeholder="AA:BB:CC:DD:EE:FF"
              className={`flex-1 rounded-lg border bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${macError ? 'border-rose-500' : 'border-slate-700'}`}
            />
            <button type="button" onClick={addMac} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700">
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          {macError && <p className="mt-1 text-xs text-rose-400">{macError}</p>}
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700">
            Cancel
          </button>
          <button type="button" onClick={handleSave} className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400">
            Save
          </button>
        </div>
    </Dialog>
  );
}
