import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, LayoutDashboard, Power, Search, Server, X } from 'lucide-react';
import type { NetworkSnapshot } from '@shared/types';
import type { NavTab } from './OverviewView';
import { useI18n } from '../i18n';

interface CommandPaletteProps {
  open: boolean;
  snapshot: NetworkSnapshot | null;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onToggleEntity: (id: string) => void;
  onWakeOnLan: (id: string) => void;
}

export function CommandPalette({
  open,
  snapshot,
  onClose,
  onNavigate,
  onToggleEntity,
  onWakeOnLan,
}: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const tabs: Array<{ id: NavTab; label: string }> = [
      { id: 'overview', label: t('nav.hub') },
      { id: 'smarthome', label: t('nav.smarthome') },
      { id: 'calendars', label: t('nav.calendars') },
      { id: 'timetables', label: t('nav.timetables') },
      { id: 'transit', label: t('nav.transit') },
      { id: 'todos', label: t('nav.todos') },
      { id: 'media', label: t('nav.media') },
      { id: 'meals', label: t('nav.meals') },
      { id: 'shopping', label: t('nav.shopping') },
      { id: 'family', label: t('nav.family') },
      { id: 'services', label: t('nav.services') },
      { id: 'admin', label: t('nav.admin') },
      { id: 'devices', label: t('nav.devices') },
      { id: 'automations', label: t('nav.automations') },
      { id: 'logs', label: t('nav.logs') },
      { id: 'settings', label: t('nav.settings') },
    ];

    const matchedTabs = tabs.filter((t) => !q || t.label.toLowerCase().includes(q));
    const matchedServices = (snapshot?.services ?? [])
      .filter((s) => !q || `${s.name} ${s.url} ${s.tags.join(' ')}`.toLowerCase().includes(q))
      .slice(0, 5);
    const matchedSmartHome = (snapshot?.smartHome ?? [])
      .filter((e) => e.controllable && (!q || `${e.name} ${e.room} ${e.source}`.toLowerCase().includes(q)))
      .slice(0, 5);
    const matchedDevices = (snapshot?.devices ?? [])
      .filter((d) => d.mac && (!q || `${d.hostname ?? ''} ${d.ip} ${d.mac} ${d.vendor ?? ''}`.toLowerCase().includes(q)))
      .slice(0, 4);

    return { matchedTabs, matchedServices, matchedSmartHome, matchedDevices };
  }, [query, snapshot]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/80 px-4 pt-20 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-slate-800 px-4 py-3">
          <Search className="mr-3 h-4 w-4 text-cyan-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to dashboard, toggle smart device, wake PC, or search IP/MAC..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] divide-y divide-slate-800/70 overflow-y-auto p-2">
          {results.matchedServices.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Open Dashboard / Service
              </div>
              {results.matchedServices.map((s) => (
                <a
                  key={s.id}
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={onClose}
                  className="flex items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2 text-slate-100">
                    <LayoutDashboard className="h-3.5 w-3.5 text-indigo-400" />
                    <span>{s.name}</span>
                    <span className="font-mono text-slate-500">{s.url}</span>
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                </a>
              ))}
            </div>
          )}

          {results.matchedSmartHome.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Toggle Smart Home Component
              </div>
              {results.matchedSmartHome.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    onToggleEntity(e.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2 text-slate-100">
                    <Power className="h-3.5 w-3.5 text-emerald-400" />
                    <span>{e.name}</span>
                    <span className="text-slate-500">({e.room})</span>
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                    {e.state}
                  </span>
                </button>
              ))}
            </div>
          )}

          {results.matchedDevices.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Wake-on-LAN Device
              </div>
              {results.matchedDevices.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    onWakeOnLan(d.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2 text-slate-100">
                    <Server className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Wake {d.hostname || d.ip}</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{d.mac}</span>
                </button>
              ))}
            </div>
          )}

          <div className="py-1">
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
              Views
            </div>
            {results.matchedTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onNavigate(t.id);
                  onClose();
                }}
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
