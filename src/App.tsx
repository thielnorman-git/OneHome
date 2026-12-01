import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  CheckSquare,
  Command,
  Globe,
  GraduationCap,
  Home,
  Languages,
  LayoutDashboard,
  Lock,
  Maximize2,
  Music,
  RefreshCw,
  Server,
  Settings,
  Shield,
  ShoppingCart,
  Terminal,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  AppLanguage,
  AutomationRule,
  CalendarSource,
  DashboardPrefs,
  FamilyProfile,
  HubData,
  IntegrationSettings,
  KioskModuleConfig,
  NetworkSnapshot,
  ServiceKind,
  SmartHomeActionRequest,
  TodoList,
  WeatherForecastData,
} from '@shared/types';
import {
  activateHueSceneApi,
  fetchAdminAuthStatusApi,
  fetchHubDataApi,
  fetchSettings,
  fetchSnapshot,
  fetchWeatherApi,
  runAutomationNow,
  saveHubDataApi,
  saveSettings,
  sendDeviceWol,
  sendSmartHomeAction,
  setRoomLights,
  syncCalendars,
  toggleDeviceTrust,
  toggleSmartHomeEntity,
  triggerScan,
  unlockAdminApi,
} from './api';
import { I18nContext, translate, type TranslationKey } from './i18n';
import { OverviewView, type NavTab } from './components/OverviewView';
import { SmartHomeView, type SmartHomeDrillView } from './components/SmartHomeView';
import { NetworkDevicesView } from './components/NetworkDevicesView';
import { ServicesDashboardsView } from './components/ServicesDashboardsView';
import { CalendarsView } from './components/CalendarsView';
import { TimetablesView } from './components/TimetablesView';
import { TodoListsView } from './components/TodoListsView';
import { EmbeddedWebViewer } from './components/EmbeddedWebViewer';
import { MediaPlayerView } from './components/MediaPlayerView';
import { MealsRecipesView } from './components/MealsRecipesView';
import { ShoppingListView } from './components/ShoppingListView';
import { FamilyProfilesView } from './components/FamilyProfilesView';
import { AutomationsView } from './components/AutomationsView';
import { AdminLogsView } from './components/AdminLogsView';
import { SettingsView } from './components/SettingsView';
import { CommandPalette } from './components/CommandPalette';
import { KioskView } from './components/KioskView';

const NAV_ITEMS: Array<{
  id: NavTab;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
}> = [
  { id: 'overview', labelKey: 'nav.hub', icon: LayoutDashboard },
  { id: 'smarthome', labelKey: 'nav.smarthome', icon: Home },
  { id: 'calendars', labelKey: 'nav.calendars', icon: Calendar },
  { id: 'timetables', labelKey: 'nav.timetables', icon: GraduationCap },
  { id: 'todos', labelKey: 'nav.todos', icon: CheckSquare },
  { id: 'media', labelKey: 'nav.media', icon: Music },
  { id: 'meals', labelKey: 'nav.meals', icon: UtensilsCrossed },
  { id: 'shopping', labelKey: 'nav.shopping', icon: ShoppingCart },
  { id: 'family', labelKey: 'nav.family', icon: Users },
  { id: 'services', labelKey: 'nav.services', icon: Globe },
  { id: 'devices', labelKey: 'nav.devices', icon: Server, adminOnly: true },
  { id: 'automations', labelKey: 'nav.automations', icon: Bot, adminOnly: true },
  { id: 'logs', labelKey: 'nav.logs', icon: Terminal, adminOnly: true },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings, adminOnly: true },
];

const EMPTY_HUB: HubData = {
  mealPlan: [],
  savedRecipes: [],
  shoppingList: [],
  mediaPresets: [],
  todoLists: [],
  familyProfiles: [],
};

export default function App() {
  const [tab, setTab] = useState<NavTab>('overview');
  const [smartHomeDrill, setSmartHomeDrill] = useState<SmartHomeDrillView | null>(null);
  const [embeddedTarget, setEmbeddedTarget] = useState<{ url: string; title: string } | null>(null);
  const [lang, setLangState] = useState<AppLanguage>(() => {
    const stored = localStorage.getItem('np-lang');
    return stored === 'en' || stored === 'de' ? stored : 'de';
  });

  // Password-protected Admin state
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [adminPwdConfigured, setAdminPwdConfigured] = useState<boolean>(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingAdminTab, setPendingAdminTab] = useState<NavTab | null>(null);
  const [pwdInput, setPwdInput] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdLoading, setPwdLoading] = useState(false);

  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [weather, setWeather] = useState<WeatherForecastData | null>(null);
  const [hub, setHub] = useState<HubData>(EMPTY_HUB);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);

  const t = useCallback((key: TranslationKey, fallback?: string) => translate(lang, key, fallback), [lang]);

  const setLang = useCallback(
    async (next: AppLanguage) => {
      setLangState(next);
      localStorage.setItem('np-lang', next);
      if (settings) {
        const saved = await saveSettings({
          ...settings,
          dashboardPrefs: { ...settings.dashboardPrefs, language: next },
        }).catch(() => null);
        if (saved) setSettings(saved);
      }
    },
    [settings]
  );

  const i18nValue = useMemo(
    () => ({
      lang,
      setLang: (next: AppLanguage) => void setLang(next),
      t,
      locale: lang === 'de' ? 'de-DE' : 'en-US',
    }),
    [lang, setLang, t]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchSnapshot();
      setSnapshot(data);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to connect to backend');
    }
  }, []);

  const loadAuxData = useCallback(async (forceWeather = false) => {
    const [cfg, w, h, authStatus] = await Promise.all([
      fetchSettings().catch(() => null),
      fetchWeatherApi(forceWeather).catch(() => null),
      fetchHubDataApi().catch(() => null),
      fetchAdminAuthStatusApi().catch(() => ({ configured: true })),
    ]);
    if (cfg) {
      setSettings(cfg);
      if (cfg.dashboardPrefs?.language === 'de' || cfg.dashboardPrefs?.language === 'en') {
        setLangState(cfg.dashboardPrefs.language);
        localStorage.setItem('np-lang', cfg.dashboardPrefs.language);
      }
    }
    if (w !== undefined) setWeather(w);
    if (h) setHub(h);
    setAdminPwdConfigured(authStatus.configured);
  }, []);

  useEffect(() => {
    void loadSnapshot();
    void loadAuxData();
    const es = new EventSource('/api/events');
    es.addEventListener('snapshot', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as NetworkSnapshot;
        setSnapshot(data);
        setErrorMsg(null);
      } catch {
        // ignore parse errors
      }
    });
    return () => es.close();
  }, [loadSnapshot, loadAuxData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const visibleNavItems = NAV_ITEMS.filter((n) => isAdmin || !n.adminOnly);

  const openAdminAuthModal = async (targetTab?: NavTab) => {
    const status = await fetchAdminAuthStatusApi().catch(() => ({ configured: adminPwdConfigured }));
    setAdminPwdConfigured(status.configured);
    setPendingAdminTab(targetTab ?? null);
    setPwdInput('');
    setPwdConfirm('');
    setPwdError('');
    setAuthModalOpen(true);
  };

  const handleToggleAdmin = () => {
    if (isAdmin) {
      setIsAdmin(false);
      if (NAV_ITEMS.find((n) => n.id === tab)?.adminOnly) {
        setTab('overview');
      }
      return;
    }
    void openAdminAuthModal();
  };

  const handleSubmitAdminAuth = async () => {
    if (!adminPwdConfigured) {
      if (pwdInput.trim().length < 4) {
        setPwdError(t('admin.auth.tooShort'));
        return;
      }
      if (pwdInput !== pwdConfirm) {
        setPwdError(t('admin.auth.mismatch'));
        return;
      }
    }
    setPwdLoading(true);
    setPwdError('');
    try {
      const res = await unlockAdminApi(pwdInput);
      if (!res.ok) {
        setPwdError(res.error || 'Invalid password');
        return;
      }
      setAdminPwdConfigured(true);
      setIsAdmin(true);
      setAuthModalOpen(false);
      if (pendingAdminTab) {
        setTab(pendingAdminTab);
        setPendingAdminTab(null);
      }
    } finally {
      setPwdLoading(false);
    }
  };

  const handleScan = async () => {
    await triggerScan();
    await loadSnapshot();
  };

  const handleToggleEntity = async (id: string) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return;
    }
    const res = await toggleSmartHomeEntity(id);
    if (!res.ok) {
      showToast(res.error || 'Could not toggle entity');
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
  };

  const handleSmartAction = async (id: string, action: SmartHomeActionRequest) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return;
    }
    const res = await sendSmartHomeAction(id, action);
    if (!res.ok) {
      showToast(res.error || 'Action failed');
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
  };

  const handleRoomLights = async (room: string, state: 'on' | 'off') => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return;
    }
    const res = await setRoomLights(room, state);
    if (res.snapshot) setSnapshot(res.snapshot);
    showToast(`Turned ${state.toUpperCase()} ${res.count ?? 0} lights in ${room === 'ALL' ? 'all rooms' : room}`);
  };

  const handleActivateScene = async (sceneId: string, groupId?: string) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return;
    }
    const res = await activateHueSceneApi(sceneId, groupId);
    if (!res.ok) {
      showToast(res.error || 'Could not activate scene');
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
    showToast(lang === 'de' ? 'Hue-Szene aktiviert' : 'Hue scene activated');
  };

  const handleWakeOnLan = async (id: string) => {
    const res = await sendDeviceWol(id);
    if (!res.ok) {
      showToast(res.error || 'Wake-on-LAN failed');
      return;
    }
    showToast(`Sent Wake-on-LAN magic packet to ${res.mac}`);
  };

  const handleToggleTrust = async (id: string) => {
    const res = await toggleDeviceTrust(id);
    if (!res.ok) {
      showToast(res.error || 'Could not update trust status');
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
  };

  const handleSaveRules = async (rules: AutomationRule[]) => {
    const current = await fetchSettings();
    const saved = await saveSettings({ ...current, automations: rules });
    setSettings(saved);
    await loadSnapshot();
  };

  const handleRunRule = async (id: string) => {
    const res = await runAutomationNow(id);
    if (res.snapshot) setSnapshot(res.snapshot);
    showToast(lang === 'de' ? 'Automation ausgeführt' : 'Automation rule evaluated');
  };

  const handleSyncCalendars = async () => {
    await syncCalendars();
    await loadSnapshot();
  };

  const handleSaveSettings = async (next: IntegrationSettings) => {
    const saved = await saveSettings(next);
    setSettings(saved);
    await loadSnapshot();
    const w = await fetchWeatherApi(true).catch(() => null);
    setWeather(w);
  };

  const handleSaveCalendarSources = async (incoming: CalendarSource[]) => {
    const current = await fetchSettings();
    const incomingMap = new Map(incoming.map((s) => [s.id, s]));
    const updatedExisting = current.calendars.map((c) => incomingMap.get(c.id) ?? c);
    const existingIds = new Set(current.calendars.map((c) => c.id));
    const added = incoming.filter((s) => !existingIds.has(s.id));
    const saved = await saveSettings({ ...current, calendars: [...updatedExisting, ...added] });
    setSettings(saved);
    await syncCalendars();
    await loadSnapshot();
    showToast(`Saved & synced ${incoming.length} calendar(s)`);
  };

  const handleSaveCalendarSource = async (source: CalendarSource) => {
    await handleSaveCalendarSources([source]);
  };

  const handleToggleServiceVisibility = async (serviceId: string) => {
    const current = settings ?? (await fetchSettings());
    const hidden = new Set(current.dashboardPrefs?.hiddenServiceIds ?? []);
    if (hidden.has(serviceId)) hidden.delete(serviceId);
    else hidden.add(serviceId);
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        hiddenServiceIds: Array.from(hidden),
      },
    });
    setSettings(saved);
  };

  const handleToggleCalendarVisibility = async (sourceId: string) => {
    const current = settings ?? (await fetchSettings());
    const allIds = (snapshot?.calendarSources ?? []).map((s) => s.id);
    const prevVisible =
      (current.dashboardPrefs?.visibleCalendarIds?.length ?? 0) > 0
        ? (current.dashboardPrefs?.visibleCalendarIds ?? [])
        : activeProfile && activeProfile.assignedCalendarIds.length > 0
          ? activeProfile.assignedCalendarIds
          : [];
    const activeSet = new Set(prevVisible.length > 0 ? prevVisible : allIds);
    if (activeSet.has(sourceId)) {
      if (activeSet.size > 1) activeSet.delete(sourceId);
    } else {
      activeSet.add(sourceId);
    }
    const nextVisible = activeSet.size === allIds.length ? [] : Array.from(activeSet);
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        visibleCalendarIds: nextVisible,
      },
    });
    setSettings(saved);
  };

  const handleUpdateMediaAccounts = async (nextAccounts: NonNullable<DashboardPrefs['mediaAccounts']>) => {
    const current = settings ?? (await fetchSettings());
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        mediaAccounts: nextAccounts,
      },
    });
    setSettings(saved);
  };

  const handleUpdateOverviewOrder = async (overviewOrder: string[]) => {
    const current = settings ?? (await fetchSettings());
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: { ...current.dashboardPrefs, overviewOrder },
    });
    setSettings(saved);
  };

  const handleUpdateKioskLayout = async (kioskLayout: KioskModuleConfig[]) => {
    const current = settings ?? (await fetchSettings());
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: { ...current.dashboardPrefs, kioskLayout },
    });
    setSettings(saved);
  };

  const handleSaveTodoLists = async (todoLists: TodoList[]) => {
    await handleSaveHub({ todoLists });
  };

  const selectTab = (next: NavTab) => {
    setEmbeddedTarget(null);
    setTab(next);
  };

  const handlePinService = async (svc: { name: string; url: string; kind: ServiceKind }) => {
    const current = await fetchSettings();
    const next = {
      ...current,
      customServices: [
        ...current.customServices,
        {
          id: `custom-${Date.now()}`,
          name: svc.name,
          url: svc.url,
          kind: svc.kind,
          tags: ['pinned'],
        },
      ],
    };
    const saved = await saveSettings(next);
    setSettings(saved);
    await loadSnapshot();
    showToast(`Pinned "${svc.name}" to Dashboards`);
  };

  const handleSaveHub = async (patch: Partial<HubData>) => {
    const updated = await saveHubDataApi(patch);
    setHub(updated);
  };

  const handleSaveFamilyProfiles = async (familyProfiles: FamilyProfile[]) => {
    await handleSaveHub({ familyProfiles });
    if (
      settings?.dashboardPrefs?.activeProfileId &&
      !familyProfiles.some((p) => p.id === settings.dashboardPrefs?.activeProfileId)
    ) {
      await handleSelectActiveProfile('');
    }
  };

  const handleSelectActiveProfile = async (profileId: string | '') => {
    const current = settings ?? (await fetchSettings());
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        activeProfileId: profileId || undefined,
        visibleCalendarIds: [],
      },
    });
    setSettings(saved);
  };

  const familyProfiles = hub.familyProfiles ?? [];
  const activeProfileId = settings?.dashboardPrefs?.activeProfileId ?? '';
  const activeProfile = familyProfiles.find((p) => p.id === activeProfileId) ?? null;

  const hiddenServiceIds = settings?.dashboardPrefs?.hiddenServiceIds ?? [];
  const manualVisibleCalendarIds = settings?.dashboardPrefs?.visibleCalendarIds ?? [];
  const visibleCalendarIds =
    manualVisibleCalendarIds.length > 0
      ? manualVisibleCalendarIds
      : activeProfile && activeProfile.assignedCalendarIds.length > 0
        ? activeProfile.assignedCalendarIds
        : [];

  if (kioskMode && snapshot) {
    return (
      <I18nContext.Provider value={i18nValue}>
        <KioskView
          snapshot={snapshot}
          weather={weather}
          todoLists={hub.todoLists}
          hiddenServiceIds={hiddenServiceIds}
          visibleCalendarIds={visibleCalendarIds}
          kioskLayout={settings?.dashboardPrefs?.kioskLayout}
          onUpdateKioskLayout={handleUpdateKioskLayout}
          onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
          onExitKiosk={() => setKioskMode(false)}
          onToggleEntity={handleToggleEntity}
        />
        <CommandPalette
          open={paletteOpen}
          snapshot={snapshot}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(nextTab) => {
            setKioskMode(false);
            setTab(nextTab);
          }}
          onToggleEntity={handleToggleEntity}
          onWakeOnLan={handleWakeOnLan}
        />
      </I18nContext.Provider>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === tab);
  const activeTitle = activeNav ? t(activeNav.labelKey) : t('nav.hub');

  return (
    <I18nContext.Provider value={i18nValue}>
      <div className="flex min-h-screen bg-slate-950 text-slate-100">
        {/* Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-950/90 p-4 lg:flex">
          <div className="flex items-center gap-3 px-2 py-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/20">
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-white">OneHome</div>
              <div className="truncate text-[10px] text-slate-400" title="OneHome ... just another Family Hub">
                {isAdmin ? t('nav.section.admin') : '... just another Family Hub'}
              </div>
            </div>
          </div>

          {/* Family Profile Quick Switcher */}
          {familyProfiles.length > 0 && (
            <div className="mt-2 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-2">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  {lang === 'de' ? 'Aktives Profil' : 'Active Profile'}
                </span>
                <button
                  type="button"
                  onClick={() => selectTab('family')}
                  className="text-[10px] text-cyan-400 hover:underline"
                >
                  {lang === 'de' ? 'Verwalten' : 'Manage'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => void handleSelectActiveProfile('')}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    !activeProfile
                      ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                      : 'bg-slate-950/70 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  👨‍👩‍👧‍👦 {lang === 'de' ? 'Alle' : 'All'}
                </button>
                {familyProfiles.map((p) => {
                  const selected = activeProfile?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void handleSelectActiveProfile(selected ? '' : p.id)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        selected
                          ? 'bg-slate-800 text-white'
                          : 'bg-slate-950/70 text-slate-400 hover:text-slate-200'
                      }`}
                      style={selected ? { boxShadow: `inset 0 0 0 1px ${p.color}` } : undefined}
                    >
                      <span>{p.avatar}</span>
                      <span className="max-w-[80px] truncate">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="mt-3 flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-200"
          >
            <span className="flex items-center gap-2">
              <Command className="h-3.5 w-3.5 text-cyan-400" />
              <span>{lang === 'de' ? 'Schnellsuche…' : 'Quick Search…'}</span>
            </span>
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">Ctrl+K</kbd>
          </button>

          <nav className="mt-4 flex-1 space-y-1">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              const badge =
                item.id === 'smarthome'
                  ? snapshot?.stats.smartHomeCount
                  : item.id === 'devices'
                    ? snapshot?.stats.totalDevices
                    : item.id === 'services'
                      ? (snapshot?.services ?? []).filter((s) => !hiddenServiceIds.includes(s.id)).length
                      : item.id === 'calendars'
                        ? (snapshot?.calendarEvents ?? []).filter((e) => e.sourceType !== 'webuntis' && new Date(e.end).getTime() >= Date.now()).length
                        : item.id === 'timetables'
                          ? (snapshot?.calendarEvents ?? []).filter((e) => e.sourceType === 'webuntis' && new Date(e.end).getTime() >= Date.now()).length
                          : item.id === 'todos'
                            ? hub.todoLists.reduce((acc, l) => acc + l.items.filter((i) => !i.done).length, 0)
                            : item.id === 'meals'
                              ? (hub.savedRecipes?.length ?? 0) + Object.keys(hub.mealCalendar ?? {}).length
                              : item.id === 'shopping'
                                ? hub.shoppingList.filter((i) => !i.checked).length
                                : item.id === 'family'
                                  ? familyProfiles.length
                                  : item.id === 'automations'
                                    ? snapshot?.automations.filter((r) => r.enabled).length
                                    : undefined;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-200'
                      : 'border border-transparent text-slate-400 hover:bg-slate-900/80 hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4" />
                    <span>{t(item.labelKey)}</span>
                  </span>
                  {badge !== undefined && (
                    <span className="rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300 tabular-nums">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Language & Password-Protected Admin Card */}
          <div className="space-y-2.5 rounded-3xl border border-slate-800/80 bg-slate-900/60 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <Languages className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Sprache' : 'Language'}</span>
              </span>
              <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => void setLang('de')}
                  className={`rounded-md px-2 py-0.5 transition ${
                    lang === 'de' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  DE
                </button>
                <button
                  type="button"
                  onClick={() => void setLang('en')}
                  className={`rounded-md px-2 py-0.5 transition ${
                    lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  EN
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleAdmin}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium transition ${
                isAdmin
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {isAdmin ? <Lock className="h-3.5 w-3.5" /> : <Shield className="h-3.5 w-3.5 text-amber-400" />}
              <span>{isAdmin ? t('role.lockAdmin') : t('role.unlockAdmin')}</span>
            </button>

            {snapshot?.scan.subnet && (
              <div className="flex items-center justify-between pt-0.5 text-[11px] text-slate-400">
                <span>Subnet</span>
                <code className="text-slate-200">{snapshot.scan.subnet}</code>
              </div>
            )}
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/85 px-4 py-3 backdrop-blur-md sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-semibold text-white sm:text-xl">{activeTitle}</h1>
                <p className="text-xs text-slate-400">
                  {snapshot?.scan.running
                    ? `${snapshot.scan.phase} (${snapshot.scan.percent}%)`
                    : snapshot?.scan.completedAt
                      ? `Live · ${new Date(snapshot.scan.completedAt).toLocaleTimeString(i18nValue.locale)}`
                      : 'Initializing…'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {/* Header Active Profile Indicator / Switcher */}
                {familyProfiles.length > 0 && (
                  <select
                    aria-label={lang === 'de' ? 'Familienprofil wählen' : 'Select family profile'}
                    value={activeProfileId}
                    onChange={(e) => void handleSelectActiveProfile(e.target.value)}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  >
                    <option value="">👨‍👩‍👧‍👦 {lang === 'de' ? 'Alle (Familie)' : 'All (Family)'}</option>
                    {familyProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.avatar} {p.name}
                      </option>
                    ))}
                  </select>
                )}

                {/* Mobile DE/EN switcher */}
                <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-[10px] font-bold lg:hidden">
                  <button
                    type="button"
                    onClick={() => void setLang('de')}
                    className={`rounded-lg px-2 py-1 ${lang === 'de' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'}`}
                  >
                    DE
                  </button>
                  <button
                    type="button"
                    onClick={() => void setLang('en')}
                    className={`rounded-lg px-2 py-1 ${lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'}`}
                  >
                    EN
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleToggleAdmin}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition lg:hidden ${
                    isAdmin
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300'
                  }`}
                >
                  {isAdmin ? <Lock className="h-3.5 w-3.5" /> : <Shield className="h-3.5 w-3.5" />}
                  <span>{isAdmin ? t('role.lockAdmin') : t('role.admin')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setKioskMode(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t('action.kiosk')}</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleScan}
                    disabled={snapshot?.scan.running}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${snapshot?.scan.running ? 'animate-spin' : ''}`} />
                    <span>{snapshot?.scan.running ? t('action.scanning') : t('action.scan')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Mobile Nav */}
            <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium ${
                      tab === item.id ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </div>

            {snapshot?.scan.running && (
              <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all duration-300"
                  style={{ width: `${snapshot.scan.percent}%` }}
                />
              </div>
            )}
          </header>

          {(errorMsg || toast || (isAdmin && (snapshot?.scan.warnings.length ?? 0) > 0)) && (
            <div className="space-y-2 px-4 pt-4 sm:px-6">
              {errorMsg && (
                <div className="flex items-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {toast && (
                <div className="flex items-center gap-2 rounded-2xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
                  <Activity className="h-4 w-4 shrink-0" />
                  <span>{toast}</span>
                </div>
              )}
              {isAdmin &&
                snapshot?.scan.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6">
            {embeddedTarget ? (
              <EmbeddedWebViewer
                url={embeddedTarget.url}
                title={embeddedTarget.title}
                onClose={() => setEmbeddedTarget(null)}
              />
            ) : !snapshot ? (
              <div className="flex h-64 items-center justify-center text-sm text-slate-400">
                Loading OneHome…
              </div>
            ) : (
              <>
                {tab === 'overview' && (
                  <OverviewView
                    snapshot={snapshot}
                    weather={weather}
                    todoLists={hub.todoLists}
                    hiddenServiceIds={hiddenServiceIds}
                    visibleCalendarIds={visibleCalendarIds}
                    overviewOrder={settings?.dashboardPrefs?.overviewOrder}
                    isAdmin={isAdmin}
                    onRefreshWeather={() => void fetchWeatherApi(true).then(setWeather)}
                    onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
                    onUpdateOverviewOrder={handleUpdateOverviewOrder}
                    onNavigate={selectTab}
                    onOpenSmartHomeDrill={(drill) => {
                      setSmartHomeDrill(drill);
                      selectTab('smarthome');
                    }}
                    onActivateScene={(sceneId, groupId) => void handleActivateScene(sceneId, groupId)}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                  />
                )}
                {tab === 'smarthome' && (
                  <SmartHomeView
                    entities={snapshot.smartHome}
                    hueScenes={snapshot.hueScenes}
                    history={snapshot.history}
                    initialDrill={smartHomeDrill}
                    onAction={handleSmartAction}
                    onRoomLights={handleRoomLights}
                    onActivateScene={handleActivateScene}
                  />
                )}
                {tab === 'devices' && isAdmin && (
                  <NetworkDevicesView
                    devices={snapshot.devices}
                    onWakeOnLan={handleWakeOnLan}
                    onToggleTrust={handleToggleTrust}
                  />
                )}
                {tab === 'services' && (
                  <ServicesDashboardsView
                    services={snapshot.services}
                    hiddenServiceIds={hiddenServiceIds}
                    isAdmin={isAdmin}
                    onToggleServiceVisibility={(id) => void handleToggleServiceVisibility(id)}
                    onPinService={handlePinService}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                  />
                )}
                {tab === 'calendars' && (
                  <CalendarsView
                    events={snapshot.calendarEvents.filter((e) => e.sourceType !== 'webuntis')}
                    sources={snapshot.calendarSources.filter((s) => s.type !== 'webuntis')}
                    visibleCalendarIds={visibleCalendarIds}
                    onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
                    onSyncCalendars={handleSyncCalendars}
                    onOpenSettings={() => {
                      if (isAdmin) selectTab('settings');
                      else void openAdminAuthModal('settings');
                    }}
                    onSaveCalendarSource={handleSaveCalendarSource}
                    onSaveCalendarSources={handleSaveCalendarSources}
                  />
                )}
                {tab === 'timetables' && (
                  <TimetablesView
                    events={snapshot.calendarEvents}
                    sources={snapshot.calendarSources}
                    activeProfile={activeProfile}
                    onSyncCalendars={handleSyncCalendars}
                    onSaveCalendarSource={handleSaveCalendarSource}
                  />
                )}
                {tab === 'todos' && (
                  <TodoListsView
                    todoLists={hub.todoLists}
                    activeProfile={activeProfile}
                    onSaveTodoLists={handleSaveTodoLists}
                  />
                )}
                {tab === 'media' && (
                  <MediaPlayerView
                    presets={hub.mediaPresets}
                    spotify={settings?.spotify}
                    youtube={settings?.youtube}
                    mediaAccounts={settings?.dashboardPrefs?.mediaAccounts}
                    onSavePresets={(mediaPresets) => handleSaveHub({ mediaPresets })}
                    onUpdateMediaAccounts={handleUpdateMediaAccounts}
                  />
                )}
                {tab === 'meals' && (
                  <MealsRecipesView
                    hub={hub}
                    bring={settings?.bring}
                    activeProfile={activeProfile}
                    onSaveHub={handleSaveHub}
                    onOpenShoppingList={() => selectTab('shopping')}
                  />
                )}
                {tab === 'shopping' && (
                  <ShoppingListView
                    hub={hub}
                    bring={settings?.bring}
                    activeProfile={activeProfile}
                    onSaveHub={handleSaveHub}
                  />
                )}
                {tab === 'family' && (
                  <FamilyProfilesView
                    profiles={familyProfiles}
                    activeProfileId={activeProfileId}
                    calendarSources={snapshot.calendarSources}
                    todoLists={hub.todoLists}
                    onSaveProfiles={handleSaveFamilyProfiles}
                    onSelectActiveProfile={handleSelectActiveProfile}
                  />
                )}
                {tab === 'automations' && isAdmin && (
                  <AutomationsView
                    rules={snapshot.automations}
                    logs={snapshot.automationLogs}
                    smartHome={snapshot.smartHome}
                    devices={snapshot.devices}
                    onSaveRules={handleSaveRules}
                    onRunRule={handleRunRule}
                  />
                )}
                {tab === 'logs' && isAdmin && <AdminLogsView />}
                {tab === 'settings' && isAdmin && <SettingsView onSaveSettings={handleSaveSettings} />}
              </>
            )}
          </main>
        </div>

        {/* Password-Protected Admin Unlock / First-Time Setup Modal */}
        {authModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            onClick={() => setAuthModalOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {adminPwdConfigured ? t('admin.auth.title') : t('admin.auth.setupTitle')}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {adminPwdConfigured ? t('admin.auth.subtitle') : t('admin.auth.setupSubtitle')}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {t('admin.auth.password')}
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={pwdInput}
                    onChange={(e) => {
                      setPwdInput(e.target.value);
                      setPwdError('');
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && void handleSubmitAdminAuth()}
                    placeholder={t('admin.auth.placeholder')}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500/60 focus:outline-none"
                  />
                </div>

                {!adminPwdConfigured && (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                      {t('admin.auth.confirmPassword')}
                    </label>
                    <input
                      type="password"
                      value={pwdConfirm}
                      onChange={(e) => {
                        setPwdConfirm(e.target.value);
                        setPwdError('');
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && void handleSubmitAdminAuth()}
                      placeholder={t('admin.auth.placeholder')}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>
                )}

                {pwdError && <p className="text-xs text-rose-400">{pwdError}</p>}
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  {t('action.cancel')}
                </button>
                <button
                  type="button"
                  disabled={pwdLoading}
                  onClick={() => void handleSubmitAdminAuth()}
                  className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
                >
                  {adminPwdConfigured ? t('admin.auth.unlock') : t('admin.auth.createAndUnlock')}
                </button>
              </div>
            </div>
          </div>
        )}

        <CommandPalette
          open={paletteOpen}
          snapshot={snapshot}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(nextTab) => {
            const target = NAV_ITEMS.find((n) => n.id === nextTab);
            if (target?.adminOnly && !isAdmin) {
              void openAdminAuthModal(nextTab);
            } else {
              setTab(nextTab);
            }
          }}
          onToggleEntity={handleToggleEntity}
          onWakeOnLan={handleWakeOnLan}
        />
      </div>
    </I18nContext.Provider>
  );
}
