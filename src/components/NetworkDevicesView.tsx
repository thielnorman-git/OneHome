import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cog,
  Cpu,
  Eye,
  EyeOff,
  HardDrive,
  Laptop,
  Plus,
  Power,
  Printer,
  RotateCcw,
  Router,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import type { DeviceCategory, NetworkDevice } from '@shared/types';
import {
  addManualDeviceApi,
  cleanupOfflineDevicesApi,
  deleteDeviceApi,
  fetchIgnoredDevicesApi,
  ignoreDeviceApi,
  unignoreDevicesApi,
} from '../api';
import { useI18n } from '../i18n';

interface NetworkDevicesViewProps {
  devices: NetworkDevice[];
  scanSubnet?: string;
  scanLocalIp?: string;
  hiddenCategories?: DeviceCategory[];
  onWakeOnLan: (id: string) => void;
  onToggleTrust: (id: string) => void;
  onUpdateDevice: (
    id: string,
    patch: { category?: DeviceCategory; customName?: string; reset?: boolean }
  ) => Promise<void>;
  onToggleHiddenCategory: (cat: DeviceCategory) => Promise<void>;
}

const ALL_CATEGORIES: DeviceCategory[] = [
  'router',
  'switch_ap',
  'server_nas',
  'smarthome',
  'computer',
  'mobile',
  'media',
  'printer',
  'iot',
  'system',
  'unknown',
];

function getCategoryMeta(category: DeviceCategory, lang: 'de' | 'en'): { label: string; cls: string } {
  const styles: Record<DeviceCategory, { de: string; en: string; cls: string }> = {
    router: { de: 'Router', en: 'Router', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
    switch_ap: { de: 'Switch / AP', en: 'Switch / AP', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
    server_nas: { de: 'Server / NAS', en: 'Server / NAS', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
    smarthome: { de: 'Smart Home', en: 'Smart Home', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
    computer: { de: 'Computer', en: 'Computer', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
    mobile: { de: 'Mobilgerät', en: 'Mobile', cls: 'bg-pink-500/15 text-pink-300 border-pink-500/30' },
    media: { de: 'Medien / TV', en: 'Media / TV', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
    printer: { de: 'Drucker', en: 'Printer', cls: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
    iot: { de: 'IoT', en: 'IoT', cls: 'bg-lime-500/15 text-lime-300 border-lime-500/30' },
    system: { de: 'Systemgerät', en: 'System Device', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/30' },
    unknown: { de: 'Sonstiges', en: 'Other', cls: 'bg-slate-700/40 text-slate-300 border-slate-700' },
  };
  const cfg = styles[category] ?? styles.unknown;
  return { label: lang === 'de' ? cfg.de : cfg.en, cls: cfg.cls };
}

function CategoryBadge({ category, lang }: { category: DeviceCategory; lang: 'de' | 'en' }) {
  const cfg = getCategoryMeta(category, lang);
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
    case 'system':
      return <Cog className="h-4 w-4 text-orange-400" />;
    default:
      return <HardDrive className="h-4 w-4 text-slate-400" />;
  }
}

export function NetworkDevicesView({
  devices,
  scanSubnet,
  scanLocalIp,
  hiddenCategories = [],
  onWakeOnLan,
  onToggleTrust,
  onUpdateDevice,
  onToggleHiddenCategory,
}: NetworkDevicesViewProps) {
  const { lang } = useI18n();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showHiddenBar, setShowHiddenBar] = useState(false);

  // Inspector edit draft
  const [nameDraft, setNameDraft] = useState('');
  const [catDraft, setCatDraft] = useState<DeviceCategory>('unknown');
  const [savingId, setSavingId] = useState<string | null>(null);

  // Manual device add & offline cleanup state
  const [showAddForm, setShowAddForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [manualMac, setManualMac] = useState('');
  const [manualCategory, setManualCategory] = useState<DeviceCategory>('unknown');
  const [manualError, setManualError] = useState<string | null>(null);
  const [submittingManual, setSubmittingManual] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [busyCleanup, setBusyCleanup] = useState(false);
  const [ignoredIds, setIgnoredIds] = useState<string[]>([]);

  useEffect(() => {
    void fetchIgnoredDevicesApi().then(setIgnoredIds);
  }, []);

  const handleIgnoreDevice = async (id: string) => {
    const res = await ignoreDeviceApi(id);
    if (res.ok) setIgnoredIds(res.ignored);
    if (selectedId === id) setSelectedId(null);
  };

  const handleUnignoreAll = async () => {
    const res = await unignoreDevicesApi();
    if (res.ok) setIgnoredIds(res.ignored);
  };

  const offlineCount = useMemo(
    () => devices.filter((d) => d.status === 'offline').length,
    [devices]
  );

  const handleAddManualDevice = async () => {
    setManualError(null);
    setSubmittingManual(true);
    try {
      const res = await addManualDeviceApi({
        name: manualName,
        ip: manualIp,
        mac: manualMac || undefined,
        category: manualCategory,
      });
      if (!res.ok) {
        setManualError(res.error || (lang === 'de' ? 'Ungültige Eingabe' : 'Invalid input'));
        return;
      }
      setManualName('');
      setManualIp('');
      setManualMac('');
      setManualCategory('unknown');
      setShowAddForm(false);
    } finally {
      setSubmittingManual(false);
    }
  };

  const handleDeleteDevice = async (id: string) => {
    await deleteDeviceApi(id);
    if (selectedId === id) setSelectedId(null);
  };

  const handleCleanupOffline = async () => {
    setBusyCleanup(true);
    try {
      await cleanupOfflineDevicesApi();
      setConfirmCleanup(false);
    } finally {
      setBusyCleanup(false);
    }
  };

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedId) ?? null,
    [devices, selectedId]
  );

  useEffect(() => {
    if (selectedDevice) {
      setNameDraft(selectedDevice.hostname || selectedDevice.ssdpInfo?.friendlyName || '');
      setCatDraft(selectedDevice.category);
    }
  }, [selectedDevice?.id, selectedDevice?.hostname, selectedDevice?.category]);

  const hiddenSet = useMemo(() => new Set(hiddenCategories), [hiddenCategories]);
  const systemHidden = hiddenSet.has('system');
  const systemCount = useMemo(() => devices.filter((d) => d.category === 'system').length, [devices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      // Hide globally hidden categories unless the user explicitly selected that specific category in the filter dropdown
      if (category === 'ALL' && hiddenSet.has(d.category)) return false;
      if (category === 'UNTRUSTED' && (d.trusted || hiddenSet.has(d.category))) return false;
      if (category !== 'ALL' && category !== 'UNTRUSTED' && d.category !== category) return false;
      if (q) {
        const hay = `${d.ip} ${d.mac ?? ''} ${d.hostname ?? ''} ${d.vendor ?? ''} ${d.openPorts.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, search, category, hiddenSet]);

  const untrustedCount = devices.filter((d) => d.mac && !d.trusted && !hiddenSet.has(d.category)).length;
  const hiddenDeviceCount = devices.filter((d) => hiddenSet.has(d.category)).length;

  const handleQuickCategoryChange = async (devId: string, nextCat: DeviceCategory) => {
    setSavingId(devId);
    try {
      await onUpdateDevice(devId, { category: nextCat });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveInspector = async () => {
    if (!selectedDevice) return;
    setSavingId(selectedDevice.id);
    try {
      await onUpdateDevice(selectedDevice.id, {
        category: catDraft,
        customName: nameDraft.trim(),
      });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="np-card space-y-3 rounded-2xl p-4">
        {scanSubnet && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono font-medium text-cyan-200">
                <Wifi className="h-3.5 w-3.5 text-cyan-400" />
                {lang === 'de' ? 'Gescanntes Subnetz:' : 'Scanned subnet:'} {scanSubnet}
              </span>
              {scanLocalIp && (
                <span className="font-mono text-[11px] text-slate-400">
                  Host: {scanLocalIp}
                </span>
              )}
            </div>
            <span className="text-[11px] text-slate-400">
              {devices.filter((d) => d.status === 'online').length} / {devices.length}{' '}
              {lang === 'de' ? 'online im Subnetz' : 'online in subnet'}
            </span>
          </div>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                lang === 'de'
                  ? 'Nach IP, MAC, Name, Hersteller oder Port suchen…'
                  : 'Search by IP, MAC, hostname, vendor, or open port…'
              }
              className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick 1-click toggle: Hide System Devices */}
            <button
              type="button"
              onClick={() => void onToggleHiddenCategory('system')}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                systemHidden
                  ? 'border-orange-500/50 bg-orange-500/15 text-orange-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
              }`}
            >
              {systemHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>
                {systemHidden
                  ? lang === 'de'
                    ? `Systemgeräte ausgeblendet (${systemCount})`
                    : `System devices hidden (${systemCount})`
                  : lang === 'de'
                    ? `Systemgeräte ausblenden (${systemCount})`
                    : `Hide system devices (${systemCount})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowHiddenBar((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                showHiddenBar || hiddenCategories.length > 0
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
              }`}
            >
              <Cog className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Kategorien ausblenden' : 'Hide categories'}
                {hiddenDeviceCount > 0 ? ` (${hiddenDeviceCount})` : ''}
              </span>
            </button>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
            >
              <option value="ALL">
                {lang === 'de' ? `Alle sichtbaren (${filtered.length})` : `All visible (${filtered.length})`}
              </option>
              <option value="UNTRUSTED">
                {lang === 'de' ? `Neu / Nicht vertraut (${untrustedCount})` : `Untrusted / New (${untrustedCount})`}
              </option>
              {ALL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {getCategoryMeta(cat, lang).label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Gerät hinzufügen' : 'Add Device'}</span>
            </button>

            {offlineCount > 0 && !confirmCleanup && (
              <button
                type="button"
                onClick={() => setConfirmCleanup(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {lang === 'de'
                    ? `Inaktive bereinigen (${offlineCount})`
                    : `Clean up inactive (${offlineCount})`}
                </span>
              </button>
            )}
            {ignoredIds.length > 0 && (
              <button
                type="button"
                onClick={() => void handleUnignoreAll()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                title={
                  lang === 'de'
                    ? 'Dauerhaft ignorierte Geräte wieder für den LAN-Scan freigeben'
                    : 'Reset ignored devices so LAN scan discovers them again'
                }
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>
                  {lang === 'de'
                    ? `Ignorierte freigeben (${ignoredIds.length})`
                    : `Unignore (${ignoredIds.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Bulk Cleanup Confirmation */}
        {confirmCleanup && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            <span>
              {lang === 'de'
                ? `${offlineCount} inaktive/offline Netzwerkgeräte dauerhaft entfernen?`
                : `Permanently remove ${offlineCount} offline/inactive devices?`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmCleanup(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300 hover:text-white"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void handleCleanupOffline()}
                disabled={busyCleanup}
                className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
              >
                {lang === 'de' ? 'Ja, bereinigen' : 'Yes, clean up'}
              </button>
            </div>
          </div>
        )}

        {/* Manual Device Add Form */}
        {showAddForm && (
          <div className="space-y-3 rounded-xl border border-cyan-500/30 bg-slate-950/80 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-200">
                {lang === 'de' ? 'Netzwerkgerät manuell hinzufügen' : 'Add Network Device Manually'}
              </span>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder={lang === 'de' ? 'Name (z. B. Drucker Büro)' : 'Name (e.g. Office Printer)'}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500"
              />
              <input
                type="text"
                value={manualIp}
                onChange={(e) => setManualIp(e.target.value)}
                placeholder="IP (z. B. 192.168.178.50)"
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-white placeholder-slate-500"
              />
              <input
                type="text"
                value={manualMac}
                onChange={(e) => setManualMac(e.target.value)}
                placeholder="MAC (optional, AA:BB:CC:…)"
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-white placeholder-slate-500"
              />
              <select
                value={manualCategory}
                onChange={(e) => setManualCategory(e.target.value as DeviceCategory)}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {getCategoryMeta(cat, lang).label}
                  </option>
                ))}
              </select>
            </div>
            {manualError && <div className="text-xs text-rose-300">{manualError}</div>}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleAddManualDevice()}
                disabled={submittingManual || !manualName.trim() || !manualIp.trim()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Speichern' : 'Save'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Category Visibility Pills */}
        {showHiddenBar && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 pt-3">
            <span className="mr-1 text-[11px] font-semibold text-slate-400">
              {lang === 'de' ? 'Sichtbarkeit pro Kategorie:' : 'Category visibility:'}
            </span>
            {ALL_CATEGORIES.map((cat) => {
              const hidden = hiddenSet.has(cat);
              const count = devices.filter((d) => d.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => void onToggleHiddenCategory(cat)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition ${
                    hidden
                      ? 'border-slate-800 bg-slate-950 text-slate-500 line-through'
                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/40'
                  }`}
                >
                  {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3 text-cyan-400" />}
                  <span>{getCategoryMeta(cat, lang).label}</span>
                  <span className="font-mono text-[10px] opacity-75">{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Table + Inspector */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="np-card overflow-hidden rounded-2xl xl:col-span-8">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/70 text-xs tracking-wider text-slate-400 uppercase">
                <tr>
                  <th className="px-4 py-3">{lang === 'de' ? 'Gerät' : 'Device'}</th>
                  <th className="px-4 py-3">IP / MAC</th>
                  <th className="px-4 py-3">{lang === 'de' ? 'Gerätetyp (editierbar)' : 'Type (editable)'}</th>
                  <th className="px-4 py-3">{lang === 'de' ? 'Vertrauen' : 'Trust'}</th>
                  <th className="px-4 py-3">Ports</th>
                  <th className="px-4 py-3 text-right">{lang === 'de' ? 'Aktionen' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      {lang === 'de'
                        ? 'Keine passenden Netzwerkgeräte sichtbar.'
                        : 'No matching network devices visible.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((dev) => {
                    const isSelected = selectedDevice?.id === dev.id;
                    const meta = getCategoryMeta(dev.category, lang);
                    return (
                      <tr
                        key={dev.id}
                        tabIndex={0}
                        aria-selected={isSelected}
                        onClick={() => setSelectedId(dev.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(dev.id);
                          }
                        }}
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
                                {dev.vendor || (lang === 'de' ? 'Unbekannter Hersteller' : 'Unknown Vendor')}
                                {dev.latencyMs !== undefined ? ` · ${dev.latencyMs} ms` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          <div className="text-slate-100">{dev.ip}</div>
                          <div className="text-slate-500">{dev.mac || '—'}</div>
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <select
                            aria-label={lang === 'de' ? 'Gerätetyp ändern' : 'Change device type'}
                            value={dev.category}
                            disabled={savingId === dev.id}
                            onChange={(e) =>
                              void handleQuickCategoryChange(dev.id, e.target.value as DeviceCategory)
                            }
                            className={`cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-semibold focus:outline-none ${meta.cls}`}
                          >
                            {ALL_CATEGORIES.map((c) => (
                              <option key={c} value={c} className="bg-slate-900 text-slate-100">
                                {getCategoryMeta(c, lang).label}
                              </option>
                            ))}
                          </select>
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
                                  <ShieldCheck className="h-3 w-3" /> {lang === 'de' ? 'Vertraut' : 'Trusted'}
                                </>
                              ) : (
                                <>
                                  <ShieldAlert className="h-3 w-3" /> {lang === 'de' ? 'Neu' : 'New'}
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
                          <div className="inline-flex items-center justify-end gap-1.5">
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
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleIgnoreDevice(dev.id);
                              }}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-amber-500/50 hover:text-amber-300"
                              title={
                                lang === 'de'
                                  ? 'Dauerhaft ignorieren / ausblenden'
                                  : 'Ignore / hide permanently'
                              }
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteDevice(dev.id);
                              }}
                              className="inline-flex items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                              title={
                                lang === 'de'
                                  ? 'Gerät löschen (wird beim nächsten Scan neu erkannt, falls online)'
                                  : 'Delete device (will be re-discovered on next scan if online)'
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Device Inspector + Editor */}
        <div className="np-card rounded-2xl p-5 xl:col-span-4">
          {selectedDevice ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-white">
                    {selectedDevice.hostname || selectedDevice.ssdpInfo?.friendlyName || selectedDevice.ip}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {selectedDevice.vendor || (lang === 'de' ? 'Unbekannter Hersteller' : 'Unknown Vendor')}
                  </p>
                </div>
                <CategoryBadge category={selectedDevice.category} lang={lang} />
              </div>

              {/* Edit Device Name & Type */}
              <div className="space-y-2.5 rounded-xl border border-cyan-500/25 bg-slate-950/70 p-3.5 text-xs">
                <div className="text-[10px] font-semibold tracking-wider text-cyan-300 uppercase">
                  {lang === 'de' ? 'Gerät bearbeiten (persistent)' : 'Edit Device (persistent)'}
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Anzeigename' : 'Display Name'}
                  </label>
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    placeholder={selectedDevice.ip}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Gerätetyp / Kategorie' : 'Device Type / Category'}
                  </label>
                  <select
                    value={catDraft}
                    onChange={(e) => setCatDraft(e.target.value as DeviceCategory)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {ALL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {getCategoryMeta(c, lang).label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingId === selectedDevice.id}
                    onClick={() => void handleSaveInspector()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Speichern' : 'Save'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingId === selectedDevice.id}
                    onClick={() => void onUpdateDevice(selectedDevice.id, { reset: true })}
                    title={lang === 'de' ? 'Manuelle Zuordnung zurücksetzen' : 'Reset manual override'}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">IPv4</span>
                  <span className="font-mono text-slate-100">{selectedDevice.ip}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">MAC</span>
                  <span className="font-mono text-slate-100">{selectedDevice.mac || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">{lang === 'de' ? 'Latenz' : 'Latency'}</span>
                  <span className="font-mono text-emerald-400">
                    {selectedDevice.latencyMs !== undefined ? `${selectedDevice.latencyMs} ms` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Discovery</span>
                  <span className="font-mono text-cyan-300 uppercase">
                    {selectedDevice.discoveryMethods.join(', ')}
                  </span>
                </div>
              </div>

              {selectedDevice.mac && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onWakeOnLan(selectedDevice.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25"
                  >
                    <Power className="h-3.5 w-3.5" /> Wake-on-LAN
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleTrust(selectedDevice.id)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    {selectedDevice.trusted
                      ? lang === 'de'
                        ? 'Entziehen'
                        : 'Untrust'
                      : lang === 'de'
                        ? 'Vertrauen'
                        : 'Trust MAC'}
                  </button>
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Offene TCP-Ports' : 'Open TCP Ports'}
                </h4>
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
                    <span className="text-xs text-slate-500">—</span>
                  )}
                </div>
              </div>

              {selectedDevice.mdnsServices.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    mDNS / Bonjour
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
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">SSDP / UPnP</h4>
                  <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
                    {selectedDevice.ssdpInfo.friendlyName && <p>Name: {selectedDevice.ssdpInfo.friendlyName}</p>}
                    {selectedDevice.ssdpInfo.manufacturer && <p>Manufacturer: {selectedDevice.ssdpInfo.manufacturer}</p>}
                    {selectedDevice.ssdpInfo.modelName && <p>Model: {selectedDevice.ssdpInfo.modelName}</p>}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center text-sm text-slate-400">
              <Server className="mb-2 h-8 w-8 text-slate-600" />
              <p>
                {lang === 'de'
                  ? 'Wähle ein Gerät in der Tabelle aus, um Name, Gerätetyp, Ports und Details zu bearbeiten.'
                  : 'Select any device in the table to edit its name, type, ports, and metadata.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
