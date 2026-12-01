import { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Home,
  LayoutDashboard,
  Lock,
  Plus,
  Radio,
  Router,
  Search,
  Tv,
  Wifi,
} from 'lucide-react';
import type { ServiceKind, WebService } from '@shared/types';

interface ServicesDashboardsViewProps {
  services: WebService[];
  hiddenServiceIds: string[];
  isAdmin?: boolean;
  onToggleServiceVisibility: (id: string) => void;
  onPinService: (svc: { name: string; url: string; kind: ServiceKind }) => Promise<void>;
  onOpenInApp?: (url: string, title: string) => void;
}

function KindIcon({ kind }: { kind: ServiceKind }) {
  switch (kind) {
    case 'dashboard':
      return <LayoutDashboard className="h-4 w-4 text-indigo-400" />;
    case 'smarthome':
      return <Home className="h-4 w-4 text-emerald-400" />;
    case 'router':
      return <Router className="h-4 w-4 text-amber-400" />;
    case 'monitoring':
      return <Activity className="h-4 w-4 text-cyan-400" />;
    case 'storage':
      return <HardDrive className="h-4 w-4 text-sky-400" />;
    case 'media':
      return <Tv className="h-4 w-4 text-violet-400" />;
    case 'network':
      return <Wifi className="h-4 w-4 text-teal-400" />;
    default:
      return <Globe className="h-4 w-4 text-slate-400" />;
  }
}

export function ServicesDashboardsView({
  services,
  hiddenServiceIds,
  isAdmin = false,
  onToggleServiceVisibility,
  onPinService,
  onOpenInApp,
}: ServicesDashboardsViewProps) {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('ALL');
  const [showHidden, setShowHidden] = useState<boolean>(isAdmin);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [pinName, setPinName] = useState('');
  const [pinUrl, setPinUrl] = useState('');
  const [pinKind, setPinKind] = useState<ServiceKind>('dashboard');

  const hiddenSet = useMemo(() => new Set(hiddenServiceIds), [hiddenServiceIds]);
  const kinds = useMemo(() => ['ALL', ...Array.from(new Set(services.map((s) => s.kind)))], [services]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((s) => {
      if (!showHidden && hiddenSet.has(s.id)) return false;
      if (kindFilter !== 'ALL' && s.kind !== kindFilter) return false;
      if (q && !`${s.name} ${s.url} ${s.appSignature ?? ''} ${s.tags.join(' ')}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [services, search, kindFilter, showHidden, hiddenSet]);

  const handleCopy = (id: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handlePin = async () => {
    if (!pinName.trim() || !pinUrl.trim()) return;
    await onPinService({ name: pinName.trim(), url: pinUrl.trim(), kind: pinKind });
    setPinName('');
    setPinUrl('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-5">
      <div className="np-card flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter dashboards & web services by name, URL, port, or tag..."
            className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium uppercase transition ${
                kindFilter === k
                  ? 'border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              {k}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              showHidden
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            {showHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span>{showHidden ? `All (${hiddenSet.size} hidden)` : 'Selected Only'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" /> Pin Service
          </button>
        </div>
      </div>

      {showAdd && (
        <div className="np-card grid grid-cols-1 gap-3 rounded-2xl border-cyan-500/40 p-4 md:grid-cols-12">
          <input
            type="text"
            value={pinName}
            onChange={(e) => setPinName(e.target.value)}
            placeholder="Service name (e.g. Grafana)"
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white md:col-span-3"
          />
          <input
            type="text"
            value={pinUrl}
            onChange={(e) => setPinUrl(e.target.value)}
            placeholder="http://192.168.178.20:3000"
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-white md:col-span-5"
          />
          <select
            value={pinKind}
            onChange={(e) => setPinKind(e.target.value as ServiceKind)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 md:col-span-2"
          >
            <option value="dashboard">Dashboard</option>
            <option value="smarthome">Smart Home</option>
            <option value="monitoring">Monitoring</option>
            <option value="storage">Storage</option>
            <option value="media">Media</option>
            <option value="network">Network</option>
            <option value="webservice">Web Service</option>
          </select>
          <button
            type="button"
            onClick={() => void handlePin()}
            className="rounded-xl bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 md:col-span-2"
          >
            Save Pin
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
          No web services or dashboards discovered yet. Run a LAN scan or pin custom URLs above.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((svc) => {
            const isHidden = hiddenSet.has(svc.id);
            return (
            <div
              key={svc.id}
              className={`np-card flex flex-col justify-between rounded-2xl p-4 transition hover:border-cyan-500/40 ${
                isHidden ? 'opacity-50' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950">
                      <KindIcon kind={svc.kind} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-white">{svc.name}</h3>
                      <p className="truncate font-mono text-xs text-slate-400">{svc.url}</p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      svc.status === 'up'
                        ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                        : svc.status === 'auth_required'
                          ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                          : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {svc.status === 'auth_required' ? 'AUTH' : svc.status}
                  </span>
                </div>

                {svc.title && svc.title !== svc.name && (
                  <p className="mt-3 truncate text-xs text-slate-400">Title: {svc.title}</p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-1.5 tabular-nums">
                  <span className="rounded-md bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                    {svc.protocol.toUpperCase()} :{svc.port}
                  </span>
                  {svc.httpStatus && (
                    <span className="rounded-md bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                      HTTP {svc.httpStatus}
                    </span>
                  )}
                  {svc.responseTimeMs !== undefined && (
                    <span className="rounded-md bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-emerald-400">
                      {svc.responseTimeMs} ms
                    </span>
                  )}
                  {svc.websocketCapable && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-300">
                      <Radio className="h-3 w-3" /> WS
                    </span>
                  )}
                  {svc.status === 'auth_required' && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
                      <Lock className="h-3 w-3" /> Login
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
                <div className="flex flex-wrap gap-1">
                  {svc.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className="rounded bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-400">
                      #{tag}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleServiceVisibility(svc.id)}
                    className={`rounded-lg border p-1.5 transition ${
                      isHidden
                        ? 'border-slate-800 bg-slate-950 text-slate-500 hover:text-cyan-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:text-white'
                    }`}
                    title={isHidden ? 'Show on Home Hub & Kiosk' : 'Hide from Home Hub & Kiosk'}
                  >
                    {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(svc.id, svc.url)}
                    className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-white"
                    title="Copy URL"
                  >
                    {copiedId === svc.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInApp?.(svc.url, svc.name)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/25"
                  >
                    <span>Open</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
