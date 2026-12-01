import { useMemo, useState } from 'react';
import {
  Cpu,
  HardDrive,
  Laptop,
  Power,
  Printer,
  Router,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tv,
  Wifi,
} from 'lucide-react';
import type { DeviceCategory, NetworkDevice } from '@shared/types';

interface NetworkDevicesViewProps {
  devices: NetworkDevice[];
  onWakeOnLan: (id: string) => void;
  onToggleTrust: (id: string) => void;
}

function CategoryBadge({ category }: { category: DeviceCategory }) {
  const styles: Record<DeviceCategory, { label: string; cls: string }> = {
    router: { label: 'Router', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
    switch_ap: { label: 'Switch / AP', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
    server_nas: { label: 'Server / NAS', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
    smarthome: { label: 'Smart Home', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
    computer: { label: 'Computer', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
    mobile: { label: 'Mobile', cls: 'bg-pink-500/15 text-pink-300 border-pink-500/30' },
    media: { label: 'Media', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
    printer: { label: 'Printer', cls: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
    iot: { label: 'IoT', cls: 'bg-lime-500/15 text-lime-300 border-lime-500/30' },
    unknown: { label: 'Other', cls: 'bg-slate-700/40 text-slate-300 border-slate-700' },
  };
  const cfg = styles[category];
  return (
    <span className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-medium ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

function CategoryIcon({ category }: { category: DeviceCategory }) {
  switch (category) {
    case 'router':
      return <Router className="h-4 w-4 text-amber-400" />;
    case 'switch_ap':
      return <Wifi className="h-4 w-4 text-indigo-400" />;
    case 'server_nas':
      return <Server className="h-4 w-4 text-cyan-400" />;
    case 'smarthome':
      return <Cpu className="h-4 w-4 text-emerald-400" />;
    case 'computer':
      return <Laptop className="h-4 w-4 text-sky-400" />;
    case 'mobile':
      return <Smartphone className="h-4 w-4 text-pink-400" />;
    case 'media':
      return <Tv className="h-4 w-4 text-violet-400" />;
    case 'printer':
      return <Printer className="h-4 w-4 text-teal-400" />;
    default:
      return <HardDrive className="h-4 w-4 text-slate-400" />;
  }
}

export function NetworkDevicesView({ devices, onWakeOnLan, onToggleTrust }: NetworkDevicesViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedId) ?? null,
    [devices, selectedId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (category === 'UNTRUSTED' && d.trusted) return false;
      if (category !== 'ALL' && category !== 'UNTRUSTED' && d.category !== category) return false;
      if (q) {
        const hay = `${d.ip} ${d.mac ?? ''} ${d.hostname ?? ''} ${d.vendor ?? ''} ${d.openPorts.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, search, category]);

  const untrustedCount = devices.filter((d) => d.mac && !d.trusted).length;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by IP, MAC, hostname, vendor, or open port..."
            className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
        >
          <option value="ALL">All Categories ({devices.length})</option>
          <option value="UNTRUSTED">Untrusted / New ({untrustedCount})</option>
          <option value="router">Routers</option>
          <option value="switch_ap">Switches &amp; APs</option>
          <option value="server_nas">Servers &amp; NAS</option>
          <option value="smarthome">Smart Home</option>
          <option value="computer">Computers</option>
          <option value="media">Media</option>
          <option value="printer">Printers</option>
          <option value="unknown">Other</option>
        </select>
      </div>

      {/* Table + Inspector */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/60 xl:col-span-8">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/70 text-xs tracking-wider text-slate-400 uppercase">
                <tr>
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3">IP / MAC</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Trust</th>
                  <th className="px-4 py-3">Ports</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      No matching network devices discovered.
                    </td>
                  </tr>
                ) : (
                  filtered.map((dev) => {
                    const isSelected = selectedDevice?.id === dev.id;
                    return (
                      <tr
                        key={dev.id}
                        onClick={() => setSelectedId(dev.id)}
                        className={`cursor-pointer transition hover:bg-slate-800/40 ${
                          isSelected ? 'bg-cyan-500/10' : ''
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950">
                              <CategoryIcon category={dev.category} />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-white">
                                  {dev.hostname || dev.ssdpInfo?.friendlyName || dev.ip}
                                </span>
                                {dev.isGateway && (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                    GW
                                  </span>
                                )}
                                {dev.isLocalHost && (
                                  <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                                    HOST
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-xs text-slate-400">
                                {dev.vendor || 'Unknown Vendor'}
                                {dev.latencyMs !== undefined ? ` · ${dev.latencyMs} ms` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          <div className="text-slate-100">{dev.ip}</div>
                          <div className="text-slate-500">{dev.mac || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <CategoryBadge category={dev.category} />
                        </td>
                        <td className="px-4 py-3">
                          {dev.mac ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleTrust(dev.id);
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${
                                dev.trusted
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                              }`}
                              title="Toggle trusted MAC status"
                            >
                              {dev.trusted ? (
                                <>
                                  <ShieldCheck className="h-3 w-3" /> Trusted
                                </>
                              ) : (
                                <>
                                  <ShieldAlert className="h-3 w-3" /> New
                                </>
                              )}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-600">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {dev.openPorts.slice(0, 4).map((p) => (
                              <span
                                key={p}
                                className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300"
                              >
                                {p}
                              </span>
                            ))}
                            {dev.openPorts.length > 4 && (
                              <span className="text-xs text-slate-500">+{dev.openPorts.length - 4}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {dev.mac && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onWakeOnLan(dev.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/50 hover:bg-slate-700"
                              title="Send Wake-on-LAN Magic Packet"
                            >
                              <Power className="h-3 w-3" /> WoL
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Device Inspector */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 xl:col-span-4">
          {selectedDevice ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    {selectedDevice.hostname || selectedDevice.ssdpInfo?.friendlyName || selectedDevice.ip}
                  </h3>
                  <p className="text-xs text-slate-400">{selectedDevice.vendor || 'Unknown Vendor'}</p>
                </div>
                <CategoryBadge category={selectedDevice.category} />
              </div>

              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">IPv4 Address</span>
                  <span className="font-mono text-slate-100">{selectedDevice.ip}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">MAC Address</span>
                  <span className="font-mono text-slate-100">{selectedDevice.mac || 'Unavailable'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Latency</span>
                  <span className="font-mono text-emerald-400">
                    {selectedDevice.latencyMs !== undefined ? `${selectedDevice.latencyMs} ms` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Discovery</span>
                  <span className="font-mono uppercase text-cyan-300">
                    {selectedDevice.discoveryMethods.join(', ')}
                  </span>
                </div>
              </div>

              {selectedDevice.mac && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onWakeOnLan(selectedDevice.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25"
                  >
                    <Power className="h-3.5 w-3.5" /> Send Wake-on-LAN
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleTrust(selectedDevice.id)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    {selectedDevice.trusted ? 'Untrust' : 'Trust MAC'}
                  </button>
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">Open TCP Ports</h4>
                <div className="flex flex-wrap gap-1.5">
                  {selectedDevice.openPorts.length ? (
                    selectedDevice.openPorts.map((p) => (
                      <span
                        key={p}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-mono text-xs text-slate-200"
                      >
                        :{p}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-500">None probed open</span>
                  )}
                </div>
              </div>

              {selectedDevice.mdnsServices.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    mDNS / Bonjour Services
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedDevice.mdnsServices.map((svc) => (
                      <span
                        key={svc}
                        className="rounded-md bg-emerald-500/10 px-2 py-1 font-mono text-[11px] text-emerald-300"
                      >
                        {svc}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {selectedDevice.ssdpInfo && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">SSDP / UPnP Info</h4>
                  <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
                    {selectedDevice.ssdpInfo.friendlyName && <p>Name: {selectedDevice.ssdpInfo.friendlyName}</p>}
                    {selectedDevice.ssdpInfo.manufacturer && <p>Manufacturer: {selectedDevice.ssdpInfo.manufacturer}</p>}
                    {selectedDevice.ssdpInfo.modelName && <p>Model: {selectedDevice.ssdpInfo.modelName}</p>}
                    {selectedDevice.ssdpInfo.server && (
                      <p className="truncate text-slate-400">Server: {selectedDevice.ssdpInfo.server}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center text-sm text-slate-400">
              <Server className="mb-2 h-8 w-8 text-slate-600" />
              <p>Select any device in the table to inspect MAC vendor, Wake-on-LAN, mDNS records, SSDP metadata, and open ports.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
