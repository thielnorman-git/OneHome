import { useEffect, useMemo, useState } from 'react';
import { DownloadCloud, ExternalLink, LayoutDashboard, Power, Search, Server, Tv, X } from 'lucide-react';
import type { FamilyProfile, NetworkSnapshot, ProfileModuleKey } from '@shared/types';
import { resolveEffectiveProfileModules, type EffectiveProfileModules } from '@shared/profilePermissions';
import type { NavTab } from './OverviewView';
import { Dialog } from './ui/Dialog';
import { useI18n } from '../i18n';

interface CommandPaletteProps {
  open: boolean;
  snapshot: NetworkSnapshot | null;
  isAdmin: boolean;
  activeProfile: FamilyProfile | null;
  effectiveModules?: EffectiveProfileModules;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onToggleEntity: (id: string) => void;
  onWakeOnLan: (id: string) => void;
  onEnterScreensaver?: () => void;
  onOpenUpdateModal?: () => void;
  onOpenInApp?: (url: string, title: string) => void;
}

const ADMIN_TABS = new Set<NavTab>(['admin', 'family', 'devices', 'automations', 'logs', 'settings']);
const TAB_TO_MODULE: Partial<Record<NavTab, ProfileModuleKey>> = {
  smarthome: 'smarthome',
  calendars: 'calendars',
  timetables: 'timetables',
  transit: 'transit',
  todos: 'todos',
  media: 'media',
  meals: 'meals',
  shopping: 'shopping',
  services: 'services',
};

export function CommandPalette({
  open,
  snapshot,
  isAdmin,
  activeProfile,
  effectiveModules,
  onClose,
  onNavigate,
  onToggleEntity,
  onWakeOnLan,
  onEnterScreensaver,
  onOpenUpdateModal,
  onOpenInApp,
}: CommandPaletteProps) {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const eff = useMemo(
    () => effectiveModules ?? resolveEffectiveProfileModules(activeProfile, isAdmin),
    [effectiveModules, activeProfile, isAdmin]
  );

  const canAccessAdmin = isAdmin || Boolean(activeProfile?.permissions?.canAccessAdmin);
  const canControlSmartHome = canAccessAdmin || Boolean(activeProfile?.permissions?.canManageSmartHome);
  const canViewServices = canAccessAdmin || Boolean(eff.visible.services);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const allTabs: Array<{ id: NavTab; label: string }> = [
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

    const permittedTabs = allTabs.filter((tab) => {
      if (ADMIN_TABS.has(tab.id)) return canAccessAdmin;
      const mod = TAB_TO_MODULE[tab.id];
      if (mod) return Boolean(eff.visible[mod]);
      return true;
    });

    const matchedTabs = permittedTabs.filter((tab) => !q || tab.label.toLowerCase().includes(q));
    const matchedServices = canViewServices
      ? (snapshot?.services ?? [])
          .filter((s) => !q || `${s.name} ${s.url} ${s.tags.join(' ')}`.toLowerCase().includes(q))
          .slice(0, 5)
      : [];
    const matchedSmartHome = canControlSmartHome
      ? (snapshot?.smartHome ?? [])
          .filter((e) => e.controllable && (!q || `${e.name} ${e.room} ${e.source}`.toLowerCase().includes(q)))
          .slice(0, 5)
      : [];
    const matchedDevices = canAccessAdmin
      ? (snapshot?.devices ?? [])
          .filter((d) => d.mac && (!q || `${d.hostname ?? ''} ${d.ip} ${d.mac} ${d.vendor ?? ''}`.toLowerCase().includes(q)))
          .slice(0, 4)
      : [];

    const quickActions: Array<{ id: 'screensaver' | 'update'; label: string; keywords: string }> = [];
    if (onEnterScreensaver) {
      quickActions.push({
        id: 'screensaver',
        label: lang === 'de' ? 'Bildschirmschoner / Kioskmodus starten' : 'Start Screensaver / Kiosk Mode',
        keywords: 'kiosk bildschirmschoner screensaver ruhemodus schlafmodus',
      });
    }
    if (onOpenUpdateModal) {
      quickActions.push({
        id: 'update',
        label: lang === 'de' ? 'System-Update & Version prüfen' : 'Check System Update & Version',
        keywords: 'update version github aktualisieren',
      });
    }
    const matchedQuickActions = quickActions.filter(
      (a) => !q || a.label.toLowerCase().includes(q) || a.keywords.includes(q)
    );

    return { matchedQuickActions, matchedTabs, matchedServices, matchedSmartHome, matchedDevices };
  }, [query, snapshot, canAccessAdmin, canControlSmartHome, canViewServices, eff, t, lang, onEnterScreensaver, onOpenUpdateModal]);

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      ariaLabel={lang === 'de' ? 'Befehlspalette' : 'Command Palette'}
      backdropClassName="fixed inset-0 z-[60] flex items-start justify-center bg-black/75 px-4 pt-20 backdrop-blur-sm"
      panelClassName="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
    >
        <div className="flex items-center border-b border-slate-800 px-4 py-3">
          <Search className="mr-3 h-4 w-4 text-cyan-400" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              lang === 'de'
                ? 'Zu Ansicht springen, Smart-Home schalten, PC wecken oder IP/MAC suchen…'
                : 'Jump to dashboard, toggle smart device, wake PC, or search IP/MAC...'
            }
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            className="rounded-lg p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[420px] divide-y divide-slate-800/70 overflow-y-auto p-2">
          {results.matchedQuickActions.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Schnellaktionen' : 'Quick Actions'}
              </div>
              {results.matchedQuickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  data-testid={action.id === 'screensaver' ? 'palette-kiosk-action' : 'palette-update-action'}
                  onClick={() => {
                    onClose();
                    if (action.id === 'screensaver') onEnterScreensaver?.();
                    else onOpenUpdateModal?.();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs text-slate-100 hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    {action.id === 'screensaver' ? (
                      <Tv className="h-4 w-4 text-cyan-400" />
                    ) : (
                      <DownloadCloud className="h-4 w-4 text-amber-400" />
                    )}
                    <span className="font-medium">{action.label}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {results.matchedServices.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Dashboard / Dienst öffnen' : 'Open Dashboard / Service'}
              </div>
              {results.matchedServices.map((s) =>
                onOpenInApp ? (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      onOpenInApp(s.url, s.name);
                      onClose();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-slate-800"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-slate-100">
                      <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                      <span className="truncate">{s.name}</span>
                      <span className="truncate font-mono text-slate-500">{s.url}</span>
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  </button>
                ) : (
                  <a
                    key={s.id}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={onClose}
                    className="flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-slate-800"
                  >
                    <span className="flex items-center gap-2 text-slate-100">
                      <LayoutDashboard className="h-3.5 w-3.5 text-indigo-400" />
                      <span>{s.name}</span>
                      <span className="font-mono text-slate-500">{s.url}</span>
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                  </a>
                )
              )}
            </div>
          )}

          {results.matchedSmartHome.length > 0 && (
            <div className="py-1">
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Smart-Home schalten' : 'Toggle Smart Home Component'}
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
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Gerät per Wake-on-LAN wecken' : 'Wake-on-LAN Device'}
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
                    <Server className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                    <span>{lang === 'de' ? `Wecken: ${d.hostname || d.ip}` : `Wake ${d.hostname || d.ip}`}</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">{d.mac}</span>
                </button>
              ))}
            </div>
          )}

          <div className="py-1">
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {lang === 'de' ? 'Ansichten' : 'Views'}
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
    </Dialog>
  );
}
