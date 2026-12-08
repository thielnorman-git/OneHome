import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveEffectiveProfileModules } from '@shared/profilePermissions';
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
  LayoutDashboard,
  Lock,
  LogOut,
  Maximize2,
  Menu,
  Monitor,
  Moon,
  Music,
  Package,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Terminal,
  TrainFront,
  Users,
  UtensilsCrossed,
  Video,
  Palette,
  X,
} from 'lucide-react';
import type {
  AppLanguage,
  AutomationRule,
  ColorMode,
  DashboardPrefs,
  DesignPreset,
  DeviceCategory,
  FamilyProfile,
  HubData,
  IntegrationSettings,
  KioskModuleConfig,
  NavLayout,
  NetworkSnapshot,
  ProfileOverviewLayout,
  ServiceKind,
  SmartHomeActionRequest,
  TabStyle,
  TodoList,
  TransitFeedSnapshot,
  WeatherForecastData,
} from '@shared/types';
import {
  activateHueSceneApi,
  fetchAdminAuthStatusApi,
  fetchHubDataApi,
  fetchSettings,
  fetchSnapshot,
  fetchTransitAlertsApi,
  fetchWeatherApi,
  heartbeatAdminSessionApi,
  loadClientSession,
  logoutAdminSessionApi,
  refreshHueLiveApi,
  refreshTransitAlertsApi,
  runAutomationNow,
  saveHubDataApi,
  saveSettings,
  sendDeviceWol,
  sendSmartHomeAction,
  setApiSessionContext,
  setRoomLights,
  setSessionProfileApi,
  syncCalendars,
  toggleDeviceTrust,
  toggleSmartHomeEntity,
  triggerScan,
  unlockAdminApi,
  updateDeviceOverrideApi,
} from './api';
import { I18nContext, translate, type TranslationKey } from './i18n';
import {
  UiStyleContext,
  applyUiStyleToDocument,
  getInitialUiStyle,
  getStoredUiStyle,
  storeUiStyle,
  type UiStyle,
} from './uiStyle';
import {
  applyThemeToDocument,
  getInitialColorMode,
  getInitialDesignPreset,
  getInitialNavLayout,
  getInitialTabStyle,
  normalizeColorMode,
  normalizeDesignPreset,
  normalizeNavLayout,
  normalizeTabStyle,
  persistNavPrefsToStorage,
} from './theme';
import { OverviewView, type NavTab } from './components/OverviewView';
import { SmartHomeView, type SmartHomeDrillView } from './components/SmartHomeView';
import { ServicesDashboardsView } from './components/ServicesDashboardsView';
import { CalendarsView } from './components/CalendarsView';
import { TimetablesView } from './components/TimetablesView';
import { TransitAlertsView } from './components/TransitAlertsView';
import { TodoListsView } from './components/TodoListsView';
import { EmbeddedWebViewer } from './components/EmbeddedWebViewer';
import {
  MediaPlayerView,
  type MediaControllerHandle,
} from './components/MediaPlayerView';
import { MediaMiniPlayer } from './components/MediaMiniPlayer';
import { useMediaPlayback } from './context/MediaPlaybackContext';
import { MealsRecipesView } from './components/MealsRecipesView';
import { ShoppingListView } from './components/ShoppingListView';
import { MyProfileView } from './components/MyProfileView';
import { PinPadModal, ProfileSwitcher } from './components/ProfileSwitcher';
import { ProfileGateModal } from './components/ProfileGateModal';
import { PantryShoppingView } from './components/PantryShoppingView';
import { fetchInventoryApi } from './api';
import type { PantryItem } from '@shared/types';
import { AdminCenterView, type AdminSection } from './components/AdminCenterView';
import { CommandPalette } from './components/CommandPalette';
import { KioskView } from './components/KioskView';

const PRIMARY_NAV_ITEMS: Array<{
  id: NavTab;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', labelKey: 'nav.hub', icon: LayoutDashboard },
  { id: 'smarthome', labelKey: 'nav.smarthome', icon: Home },
  { id: 'calendars', labelKey: 'nav.calendars', icon: Calendar },
  { id: 'timetables', labelKey: 'nav.timetables', icon: GraduationCap },
  { id: 'transit', labelKey: 'nav.transit', icon: TrainFront },
  { id: 'meals', labelKey: 'nav.meals', icon: UtensilsCrossed },
  { id: 'shopping', labelKey: 'nav.shopping', icon: ShoppingCart },
  { id: 'todos', labelKey: 'nav.todos', icon: CheckSquare },
  { id: 'media', labelKey: 'nav.media', icon: Music },
  { id: 'services', labelKey: 'nav.services', icon: Globe },
];

const ADMIN_SUB_ITEMS: Array<{
  id: AdminSection;
  labelKey: TranslationKey;
  icon: typeof Settings;
}> = [
  { id: 'family', labelKey: 'nav.family', icon: Users },
  { id: 'cameras', labelKey: 'nav.cameras', icon: Video },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings },
  { id: 'devices', labelKey: 'nav.devices', icon: Server },
  { id: 'services', labelKey: 'nav.services', icon: Globe },
  { id: 'automations', labelKey: 'nav.automations', icon: Bot },
  { id: 'logs', labelKey: 'nav.logs', icon: Terminal },
];

const ADMIN_SUBTAB_IDS = new Set<NavTab>(['family', 'devices', 'automations', 'logs', 'settings']);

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
  const [designPreset, setDesignPreset] = useState<DesignPreset>(() => getInitialDesignPreset());
  const [colorMode, setColorMode] = useState<ColorMode>(() => getInitialColorMode());
  const [uiStyle, setUiStyle] = useState<UiStyle>(() => getInitialUiStyle());
  const classicUi = uiStyle === 'classic';
  const isDaylightPastel = designPreset === 'daylight_pastel';
  const [daylightClock, setDaylightClock] = useState<string>(() =>
    new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  );
  useEffect(() => {
    if (!isDaylightPastel) return;
    const updateClock = () =>
      setDaylightClock(
        new Date().toLocaleTimeString(lang === 'en' ? 'en-GB' : 'de-DE', {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    updateClock();
    const id = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(id);
  }, [isDaylightPastel, lang]);
  const [navLayout, setNavLayout] = useState<NavLayout>(() => getInitialNavLayout());
  const [tabStyle, setTabStyle] = useState<TabStyle>(() => getInitialTabStyle());

  // Password-protected Admin state (persists within current browser tab session until explicitly locked)
  const initialSession = useMemo(() => loadClientSession(), []);
  const [isAdmin, setIsAdmin] = useState<boolean>(initialSession.isAdmin);
  const [adminSection, setAdminSection] = useState<AdminSection>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const drawerTouchStartXRef = useRef<number | null>(null);
  const profileReloadAbortRef = useRef<AbortController | null>(null);
  const [profileGateOpen, setProfileGateOpen] = useState<boolean>(() => !initialSession.chosen);
  const [profileGateAdminOnly, setProfileGateAdminOnly] = useState(false);
  const [profileGateNotice, setProfileGateNotice] = useState<string | null>(null);
  const lastAdminActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);
  const [adminPwdConfigured, setAdminPwdConfigured] = useState<boolean>(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingAdminSection, setPendingAdminSection] = useState<AdminSection | null>(null);
  const [pwdInput, setPwdInput] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdLoading, setPwdLoading] = useState(false);

  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [weather, setWeather] = useState<WeatherForecastData | null>(null);
  const [transitFeed, setTransitFeed] = useState<TransitFeedSnapshot | null>(null);
  const [transitRefreshing, setTransitRefreshing] = useState(false);
  const [hub, setHub] = useState<HubData>(EMPTY_HUB);
  const [pantryItems, setPantryItems] = useState<PantryItem[]>([]);
  const [pendingEditRecipe, setPendingEditRecipe] = useState<import('@shared/types').MealRecipe | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);

  // Persistent background media state (mounted once so Radio/Spotify/YouTube never drop on tab switch)
  const [mediaMounted, setMediaMounted] = useState(false);
  const [externalMediaPlay, setExternalMediaPlay] = useState<{
    kind: 'spotify' | 'youtube';
    title: string;
    url: string;
    nonce: number;
  } | null>(null);
  const mediaControllerRef = useRef<MediaControllerHandle | null>(null);
  const {
    state: mediaPlayback,
    setPlayerPageActive,
    registerOpenMediaView,
    togglePlay: mediaTogglePlay,
    toggleMute: mediaToggleMute,
    setVolume: mediaSetVolume,
    stopAll: mediaStopAll,
    openMediaView: mediaOpenView,
  } = useMediaPlayback();

  // Active profile local cache for instant session hydration + PIN verification modal
  const [cachedProfileId, setCachedProfileId] = useState<string>(() => initialSession.profileId);
  const [pendingPinPrompt, setPendingPinPrompt] = useState<{
    profile: FamilyProfile;
    reason?: string;
    onVerified: () => void;
  } | null>(null);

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
    const [cfg, w, h, authStatus, tr] = await Promise.all([
      fetchSettings().catch(() => null),
      fetchWeatherApi(forceWeather).catch(() => null),
      fetchHubDataApi().catch(() => null),
      fetchAdminAuthStatusApi().catch(() => ({ configured: true })),
      fetchTransitAlertsApi(false).catch(() => null),
    ]);
    if (cfg) {
      setSettings(cfg);
      if (cfg.dashboardPrefs?.language === 'de' || cfg.dashboardPrefs?.language === 'en') {
        setLangState(cfg.dashboardPrefs.language);
        localStorage.setItem('np-lang', cfg.dashboardPrefs.language);
      }
      const nextPreset = normalizeDesignPreset(cfg.dashboardPrefs?.designPreset);
      const nextMode = normalizeColorMode(cfg.dashboardPrefs?.colorMode);
      const nextNav = normalizeNavLayout(cfg.dashboardPrefs?.navLayout);
      const nextTabStyle = normalizeTabStyle(cfg.dashboardPrefs?.tabStyle);
      setDesignPreset(nextPreset);
      setColorMode(nextMode);
      setNavLayout(nextNav);
      setTabStyle(nextTabStyle);
      applyThemeToDocument(nextPreset, nextMode);
      persistNavPrefsToStorage(nextNav, nextTabStyle);
    }
    if (w !== undefined) setWeather(w);
    if (h) setHub(h);
    if (tr) setTransitFeed(tr);
    setAdminPwdConfigured(authStatus.configured);
  }, []);

  const handleRefreshTransit = useCallback(async () => {
    setTransitRefreshing(true);
    try {
      const fresh = await refreshTransitAlertsApi();
      setTransitFeed(fresh);
    } finally {
      setTransitRefreshing(false);
    }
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

  // Trigger an immediate lightweight Hue bridge sync when opening Smart Home / Overview or waking the browser tab
  useEffect(() => {
    const syncHueNow = () => {
      void refreshHueLiveApi()
        .then((res) => {
          if (res.ok && res.snapshot) setSnapshot(res.snapshot);
        })
        .catch(() => {
          // ignore transient network errors
        });
    };
    if (tab === 'smarthome' || tab === 'overview') {
      syncHueNow();
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && (tab === 'smarthome' || tab === 'overview')) {
        syncHueNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [tab]);

  useEffect(() => {
    applyThemeToDocument(designPreset, colorMode);
    if (colorMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeToDocument(designPreset, 'system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [designPreset, colorMode]);

  const handleUpdateAppearance = useCallback(
    async (patch: {
      designPreset?: DesignPreset;
      colorMode?: ColorMode;
      navLayout?: NavLayout;
      tabStyle?: TabStyle;
    }) => {
      const safePreset = normalizeDesignPreset(patch.designPreset ?? designPreset);
      const safeMode = normalizeColorMode(patch.colorMode ?? colorMode);
      const safeNav = normalizeNavLayout(patch.navLayout ?? navLayout);
      const safeTab = normalizeTabStyle(patch.tabStyle ?? tabStyle);
      setDesignPreset(safePreset);
      setColorMode(safeMode);
      setNavLayout(safeNav);
      setTabStyle(safeTab);
      applyThemeToDocument(safePreset, safeMode);
      persistNavPrefsToStorage(safeNav, safeTab);
      const current = settings ?? (await fetchSettings().catch(() => null));
      if (!current) return;
      const saved = await saveSettings({
        ...current,
        dashboardPrefs: {
          ...current.dashboardPrefs,
          designPreset: safePreset,
          colorMode: safeMode,
          navLayout: safeNav,
          tabStyle: safeTab,
        },
      }).catch(() => null);
      if (saved) setSettings(saved);
    },
    [designPreset, colorMode, navLayout, tabStyle, settings]
  );

  const cycleColorMode = () => {
    const order: ColorMode[] = ['dark', 'light', 'system'];
    const next = order[(order.indexOf(colorMode) + 1) % order.length];
    void handleUpdateAppearance({ colorMode: next });
  };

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

  const setAdminUnlockedState = useCallback((unlocked: boolean) => {
    setIsAdmin(unlocked);
    setApiSessionContext({
      profileId: unlocked ? '' : cachedProfileId,
      isAdmin: unlocked,
      chosen: unlocked || Boolean(cachedProfileId),
    });
  }, [cachedProfileId]);

  const handleUnlockAdminDirect = useCallback(
    async (password: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await unlockAdminApi(password);
      if (!res.ok) return { ok: false, error: res.error || 'Invalid password' };
      setAdminPwdConfigured(true);
      setAdminUnlockedState(true);
      return { ok: true };
    },
    [setAdminUnlockedState]
  );

  const handleLockAdmin = useCallback(() => {
    void logoutAdminSessionApi();
    setAdminUnlockedState(false);
    setAdminSection('dashboard');
    setTab((cur) => (cur === 'admin' ? 'overview' : cur));
  }, [setAdminUnlockedState]);

  const openAdminArea = (targetSection?: AdminSection) => {
    setEmbeddedTarget(null);
    if (targetSection) setAdminSection(targetSection);
    setTab('admin');
  };

  const openAdminAuthModal = async (targetSection?: AdminSection) => {
    if (activeProfile && !activeProfile.permissions.canAccessAdmin) {
      openAdminArea(targetSection ?? 'dashboard');
      return;
    }
    const status = await fetchAdminAuthStatusApi().catch(() => ({ configured: adminPwdConfigured }));
    setAdminPwdConfigured(status.configured);
    setPendingAdminSection(targetSection ?? 'dashboard');
    setPwdInput('');
    setPwdConfirm('');
    setPwdError('');
    setAuthModalOpen(true);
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
      const res = await handleUnlockAdminDirect(pwdInput);
      if (!res.ok) {
        setPwdError(res.error || 'Invalid password');
        return;
      }
      setAuthModalOpen(false);
      setEmbeddedTarget(null);
      setAdminSection(pendingAdminSection ?? 'dashboard');
      setTab('admin');
      setPendingAdminSection(null);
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

  const handleRoomLights = async (room: string, state: 'on' | 'off', brightness?: number) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return;
    }
    const res = await setRoomLights(room, state, brightness);
    if (res.snapshot) setSnapshot(res.snapshot);
    if (typeof brightness === 'number') {
      showToast(`${room}: ${brightness}% (${res.count ?? 0})`);
    } else {
      showToast(`Turned ${state.toUpperCase()} ${res.count ?? 0} lights in ${room === 'ALL' ? 'all rooms' : room}`);
    }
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

  const handleUpdateDevice = async (
    id: string,
    patch: { category?: DeviceCategory; customName?: string; reset?: boolean }
  ) => {
    const res = await updateDeviceOverrideApi(id, patch);
    if (!res.ok) {
      showToast(res.error || (lang === 'de' ? 'Gerät konnte nicht aktualisiert werden' : 'Could not update device'));
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
    showToast(lang === 'de' ? 'Gerätetyp gespeichert' : 'Device updated');
  };

  const handleToggleHiddenDeviceCategory = async (cat: DeviceCategory) => {
    const current = settings ?? (await fetchSettings());
    const set = new Set(current.dashboardPrefs?.hiddenDeviceCategories ?? []);
    if (set.has(cat)) set.delete(cat);
    else set.add(cat);
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        hiddenDeviceCategories: Array.from(set),
      },
    });
    setSettings(saved);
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
    const nextPreset = normalizeDesignPreset(saved.dashboardPrefs?.designPreset);
    const nextMode = normalizeColorMode(saved.dashboardPrefs?.colorMode);
    const nextNav = normalizeNavLayout(saved.dashboardPrefs?.navLayout);
    const nextTab = normalizeTabStyle(saved.dashboardPrefs?.tabStyle);
    setDesignPreset(nextPreset);
    setColorMode(nextMode);
    setNavLayout(nextNav);
    setTabStyle(nextTab);
    applyThemeToDocument(nextPreset, nextMode);
    persistNavPrefsToStorage(nextNav, nextTab);
    await loadSnapshot();
    const w = await fetchWeatherApi(true).catch(() => null);
    setWeather(w);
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
    const allIds = (snapshot?.calendarSources ?? [])
      .filter((s) => s.enabled && s.type !== 'webuntis')
      .map((s) => s.id);
    const allIdSet = new Set(allIds);
    const prevVisible = (
      (current.dashboardPrefs?.visibleCalendarIds?.length ?? 0) > 0
        ? (current.dashboardPrefs?.visibleCalendarIds ?? [])
        : activeProfile && activeProfile.assignedCalendarIds.length > 0
          ? activeProfile.assignedCalendarIds
          : []
    ).filter((id) => allIdSet.has(id));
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

  const handleUpdateOverviewLayout = async (next: ProfileOverviewLayout) => {
    const current = settings ?? (await fetchSettings());
    const profileKey = activeProfileId || '__family__';
    const prevMap = current.dashboardPrefs?.profileOverviewLayouts ?? {};
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: {
        ...current.dashboardPrefs,
        overviewOrder: profileKey === '__family__' ? next.order : current.dashboardPrefs?.overviewOrder,
        profileOverviewLayouts: {
          ...prevMap,
          [profileKey]: next,
        },
      },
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

  const handleUpdateKioskHiddenRooms = async (kioskHiddenRooms: string[]) => {
    const current = settings ?? (await fetchSettings());
    const saved = await saveSettings({
      ...current,
      dashboardPrefs: { ...current.dashboardPrefs, kioskHiddenRooms },
    });
    setSettings(saved);
  };

  const handleSaveTodoLists = async (todoLists: TodoList[]) => {
    await handleSaveHub({ todoLists });
  };

  const selectTab = (next: NavTab) => {
    setEmbeddedTarget(null);
    if (next === 'media') setMediaMounted(true);
    if (ADMIN_SUBTAB_IDS.has(next)) {
      setAdminSection(next as AdminSection);
      setTab('admin');
      return;
    }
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

  const handleProfilesChanged = (familyProfiles: FamilyProfile[]) => {
    setHub((prev) => ({ ...prev, familyProfiles }));
    if (activeProfileId && !familyProfiles.some((p) => p.id === activeProfileId)) {
      void handleSelectActiveProfile('');
    }
  };

  const reloadProfileScopedData = useCallback(async () => {
    profileReloadAbortRef.current?.abort();
    const controller = new AbortController();
    profileReloadAbortRef.current = controller;
    try {
      const [freshSnap, freshHub] = await Promise.all([
        fetchSnapshot(controller.signal),
        fetchHubDataApi(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setSnapshot(freshSnap);
      setHub(freshHub);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }, []);

  const handleSelectActiveProfile = async (profileId: string | '') => {
    const targetProf = familyProfiles.find((p) => p.id === profileId);
    const keepAdmin = Boolean(isAdmin && (!targetProf || targetProf.permissions.canAccessAdmin));

    setCachedProfileId(profileId);
    setApiSessionContext({
      profileId,
      isAdmin: keepAdmin,
      chosen: Boolean(profileId) || keepAdmin,
    });

    // Immediately clear transient UI states so no data/modals from the previous profile remain
    setMobileNavOpen(false);
    setPaletteOpen(false);
    setEmbeddedTarget(null);
    if (profileId) {
      setProfileGateOpen(false);
      setProfileGateAdminOnly(false);
      setProfileGateNotice(null);
    }

    // If switching to a profile without admin rights, immediately lock admin mode
    if (targetProf && !targetProf.permissions.canAccessAdmin && isAdmin) {
      setIsAdmin(false);
    }

    // Redirect cleanly to overview if current tab is not permitted for the newly selected profile
    if (targetProf) {
      const p = targetProf.permissions;
      const tabForbidden =
        (tab === 'admin' && !p.canAccessAdmin) ||
        (tab === 'smarthome' && !p.canManageSmartHome) ||
        (tab === 'services' && (p.canViewServices === false || (targetProf.role === 'member' && p.canViewServices !== true))) ||
        (tab === 'media' && p.canUseMedia === false) ||
        (tab === 'calendars' && p.canViewCalendars === false) ||
        (tab === 'transit' && p.canViewTransit === false);
      if (tabForbidden) {
        setTab('overview');
      }
    }

    // Bind active profile to server session cookie + reset in-memory calendar filter + reload profile-scoped data
    setSettings((prev) =>
      prev
        ? {
            ...prev,
            dashboardPrefs: {
              ...prev.dashboardPrefs,
              visibleCalendarIds: [],
            },
          }
        : prev
    );
    await setSessionProfileApi(profileId);
    void reloadProfileScopedData();
  };

  const familyProfiles = hub.familyProfiles ?? [];
  const activeProfileId = cachedProfileId;
  const activeProfile = familyProfiles.find((p) => p.id === activeProfileId) ?? null;

  // Per-profile design style (Swiss Grid / Classic): every family member keeps their own choice
  useEffect(() => {
    setUiStyle(getStoredUiStyle(activeProfileId || null));
  }, [activeProfileId]);

  useEffect(() => {
    applyUiStyleToDocument(uiStyle);
  }, [uiStyle]);

  const cycleUiStyle = () => {
    const next: UiStyle = uiStyle === 'swiss' ? 'classic' : 'swiss';
    setUiStyle(next);
    storeUiStyle(activeProfileId || null, next);
  };
  const activeOverviewKey = activeProfile?.id || '__family__';
  const activeOverviewLayout =
    settings?.dashboardPrefs?.profileOverviewLayouts?.[activeOverviewKey] ?? {
      order: settings?.dashboardPrefs?.overviewOrder ?? [],
      hidden: [],
    };

  const handleLogout = (autoTimeoutNotice?: string) => {
    profileReloadAbortRef.current?.abort();
    void logoutAdminSessionApi();
    setIsAdmin(false);
    setCachedProfileId('');
    setApiSessionContext({ profileId: '', isAdmin: false, chosen: false });
    setAdminSection('dashboard');
    setPendingPinPrompt(null);
    setMobileNavOpen(false);
    setPaletteOpen(false);
    setEmbeddedTarget(null);
    setTab('overview');
    setProfileGateAdminOnly(false);
    setProfileGateNotice(autoTimeoutNotice ?? null);
    setProfileGateOpen(true);
    void setSessionProfileApi('');
  };

  const handleOpenAdminProfilePrompt = () => {
    if (isAdmin) {
      openAdminArea('dashboard');
      return;
    }
    setProfileGateNotice(null);
    setProfileGateAdminOnly(true);
    setProfileGateOpen(true);
  };

  // Configurable automatic Admin logout on inactivity (default: 60 minutes; 0 = disabled)
  const adminAutoLogoutMinutes =
    typeof settings?.dashboardPrefs?.adminAutoLogoutMinutes === 'number'
      ? settings.dashboardPrefs.adminAutoLogoutMinutes
      : 60;

  useEffect(() => {
    if (!isAdmin || adminAutoLogoutMinutes <= 0) return;
    lastAdminActivityRef.current = Date.now();
    let lastHeartbeatMs = Date.now();

    const markActive = () => {
      const now = Date.now();
      lastAdminActivityRef.current = now;
      if (now - lastHeartbeatMs > 60_000) {
        lastHeartbeatMs = now;
        void heartbeatAdminSessionApi().then((r) => {
          if (r.expired) {
            handleLogout(
              lang === 'de'
                ? 'Verwaltungs-Sitzung nach Inaktivität automatisch abgemeldet.'
                : 'Administration session automatically logged out due to inactivity.'
            );
          }
        });
      }
    };

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    for (const ev of events) window.addEventListener(ev, markActive, { passive: true });

    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastAdminActivityRef.current;
      if (idleMs >= adminAutoLogoutMinutes * 60_000) {
        handleLogout(
          lang === 'de'
            ? `Verwaltungs-Sitzung nach ${adminAutoLogoutMinutes} Min. Inaktivität automatisch abgemeldet.`
            : `Administration session logged out after ${adminAutoLogoutMinutes} min of inactivity.`
        );
      }
    }, 15_000);

    return () => {
      for (const ev of events) window.removeEventListener(ev, markActive);
      window.clearInterval(interval);
    };
  }, [isAdmin, adminAutoLogoutMinutes, lang]);

  const requestSelectProfile = (profileId: string | '') => {
    if (!profileId) {
      // In Kiosk mode under a child profile that cannot exit Kiosk, require an admin PIN if one is configured
      if (kioskMode && activeProfile && !activeProfile.permissions.canExitKiosk) {
        const pinAdmin = familyProfiles.find((p) => p.role === 'admin' && p.hasPin);
        if (pinAdmin) {
          setPendingPinPrompt({
            profile: pinAdmin,
            reason:
              lang === 'de'
                ? 'Admin-PIN zum Abmelden des Profils'
                : 'Admin PIN required to sign out profile',
            onVerified: () => {
              setPendingPinPrompt(null);
              void handleSelectActiveProfile('');
            },
          });
          return;
        }
      }
      void handleSelectActiveProfile('');
      return;
    }

    const target = familyProfiles.find((p) => p.id === profileId);
    if (!target) return;

    if (target.hasPin && target.id !== activeProfile?.id) {
      setPendingPinPrompt({
        profile: target,
        reason: lang === 'de' ? '4-stelligen Profil-PIN eingeben' : 'Enter 4-digit profile PIN',
        onVerified: () => {
          setPendingPinPrompt(null);
          void handleSelectActiveProfile(target.id);
        },
      });
      return;
    }
    void handleSelectActiveProfile(target.id);
  };

  const handleRequestExitKiosk = () => {
    if (activeProfile && !activeProfile.permissions.canExitKiosk) {
      const pinAdmin = familyProfiles.find((p) => p.role === 'admin' && p.hasPin);
      if (pinAdmin) {
        setPendingPinPrompt({
          profile: pinAdmin,
          reason:
            lang === 'de'
              ? 'Admin-PIN zum Verlassen des Kiosk-Modus'
              : 'Admin PIN required to exit Kiosk mode',
          onVerified: () => {
            setPendingPinPrompt(null);
            if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
            setKioskMode(false);
            void handleSelectActiveProfile(pinAdmin.id);
          },
        });
        return;
      }
      showToast(
        lang === 'de'
          ? `Profil „${activeProfile.displayName}“ darf den Kiosk-Modus nicht verlassen. Wechsle zu einem Admin-Profil.`
          : `Profile "${activeProfile.displayName}" cannot exit Kiosk mode. Switch to an Admin profile.`
      );
      return;
    }
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    setKioskMode(false);
  };

  const hiddenServiceIds = settings?.dashboardPrefs?.hiddenServiceIds ?? [];
  const isCalendarSourceShown = (s: { enabled: boolean; visible?: boolean; hidden?: boolean }) =>
    Boolean(s.enabled && s.visible !== false && !s.hidden);
  const enabledCalendarSources = (snapshot?.calendarSources ?? []).filter(isCalendarSourceShown);
  const enabledCalendarIdSet = new Set(enabledCalendarSources.map((s) => s.id));
  const enabledRegularCalIds = new Set(
    enabledCalendarSources.filter((s) => s.type !== 'webuntis').map((s) => s.id)
  );
  const manualVisibleCalendarIds = settings?.dashboardPrefs?.visibleCalendarIds ?? [];
  const hasExplicitCalFilter =
    manualVisibleCalendarIds.length > 0 ||
    Boolean(activeProfile && activeProfile.assignedCalendarIds.length > 0);
  const rawVisibleCalendarIds =
    manualVisibleCalendarIds.length > 0
      ? manualVisibleCalendarIds
      : activeProfile && activeProfile.assignedCalendarIds.length > 0
        ? activeProfile.assignedCalendarIds
        : [];
  const filteredVisibleCalIds = rawVisibleCalendarIds.filter((id) => enabledRegularCalIds.has(id));
  // If a profile or manual filter was set, but all assigned calendars are hidden/disabled in settings,
  // pass sentinel ['__none__'] so views show 0 events instead of falling back to all calendars.
  const visibleCalendarIds =
    hasExplicitCalFilter && filteredVisibleCalIds.length === 0
      ? ['__none__']
      : filteredVisibleCalIds;
  const mediaBackgroundMode = settings?.dashboardPrefs?.mediaBackgroundMode ?? 'mini_player';

  const activeNav = PRIMARY_NAV_ITEMS.find((n) => n.id === tab);
  const activeTitle =
    tab === 'admin'
      ? lang === 'de'
        ? 'Admin-Zentrale'
        : 'Admin Center'
      : tab === 'profile'
        ? lang === 'de'
          ? 'Mein Profil'
          : 'My Profile'
        : activeNav
          ? t(activeNav.labelKey)
          : t('nav.hub');
  const isMediaViewVisible = !kioskMode && !embeddedTarget && tab === 'media';
  const showMiniPlayer =
    mediaBackgroundMode === 'mini_player' &&
    mediaPlayback.activeSource !== 'none' &&
    mediaPlayback.sessionActive &&
    !isMediaViewVisible;

  useEffect(() => {
    setPlayerPageActive(isMediaViewVisible);
  }, [isMediaViewVisible, setPlayerPageActive]);

  useEffect(() => {
    registerOpenMediaView(() => {
      if (kioskMode) setKioskMode(false);
      selectTab('media');
    });
    return () => registerOpenMediaView(null);
  }, [kioskMode, registerOpenMediaView]);

  const getTabBadge = (id: NavTab): number | undefined => {
    if (id === 'smarthome') return snapshot?.stats.smartHomeCount;
    if (id === 'devices') return snapshot?.stats.totalDevices;
    if (id === 'services') return (snapshot?.services ?? []).filter((s) => !hiddenServiceIds.includes(s.id)).length;
    if (id === 'calendars')
      return (snapshot?.calendarEvents ?? []).filter((e) => {
        if (e.sourceType === 'webuntis') return false;
        if (!enabledRegularCalIds.has(e.sourceId)) return false;
        if (visibleCalendarIds.length > 0 && !visibleCalendarIds.includes(e.sourceId)) return false;
        return new Date(e.end).getTime() >= Date.now();
      }).length;
    if (id === 'timetables')
      return (snapshot?.calendarEvents ?? []).filter(
        (e) => e.sourceType === 'webuntis' && new Date(e.end).getTime() >= Date.now()
      ).length;
    if (id === 'transit') return transitFeed?.alerts.length;
    if (id === 'todos')
      return hub.todoLists.reduce((acc, l) => acc + l.items.filter((i) => !i.done).length, 0);
    if (id === 'meals')
      return (hub.savedRecipes?.length ?? 0) + Object.keys(hub.mealCalendar ?? {}).length;
    if (id === 'shopping') return hub.shoppingList.filter((i) => !i.checked).length;
    if (id === 'family') return familyProfiles.length;
    if (id === 'automations') return snapshot?.automations.filter((r) => r.enabled).length;
    return undefined;
  };

  const ColorModeIcon = colorMode === 'light' ? Sun : colorMode === 'system' ? Monitor : Moon;

  const allSmartHomeRooms = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of snapshot?.smartHome ?? []) {
      const room = (e.room || '').trim();
      if (!room) continue;
      map.set(room, (map.get(room) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([room, count]) => ({ room, count }))
      .sort((a, b) => b.count - a.count || a.room.localeCompare(b.room));
  }, [snapshot?.smartHome]);

  const smartHomeLightRooms = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of snapshot?.smartHome ?? []) {
      if (!e.controllable || e.domain !== 'light') continue;
      const room = e.room || (lang === 'de' ? 'Allgemein' : 'General');
      map.set(room, (map.get(room) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([room, count]) => ({ room, count }))
      .sort((a, b) => b.count - a.count || a.room.localeCompare(b.room));
  }, [snapshot?.smartHome, lang]);

  const accessibleCamerasCount = useMemo(() => {
    const camCfg = settings?.cameras;
    if (!camCfg?.enabled) return 0;
    const hasProfilePerm =
      isAdmin ||
      Boolean(
        activeProfile &&
          (activeProfile.permissions.canAccessAdmin || activeProfile.permissions.canViewCameras === true)
      );
    if (!hasProfilePerm) return 0;
    return (camCfg.cameras ?? []).filter((c) => {
      if (!c.enabled) return false;
      if (isAdmin || activeProfile?.permissions.canAccessAdmin) return true;
      if (c.accessMode === 'admin_only') return false;
      if (c.accessMode === 'selected_profiles') {
        return Boolean(activeProfile && c.allowedProfileIds.includes(activeProfile.id));
      }
      return c.accessMode === 'all_family';
    }).length;
  }, [settings?.cameras, isAdmin, activeProfile]);

  const kioskMediaWidgetVisible = useMemo(() => {
    const kl = settings?.dashboardPrefs?.kioskLayout;
    if (!kl?.length) return true;
    const found = kl.find((m) => m.id === 'media');
    return found ? found.visible : true;
  }, [settings?.dashboardPrefs?.kioskLayout]);

  const effectiveShowMiniPlayer =
    showMiniPlayer && !(kioskMode && kioskMediaWidgetVisible);

  const tabButtonClassesClassic = (active: boolean, isAdminTab: boolean, orientation: 'horizontal' | 'vertical') => {
    const activeAccent = isAdminTab
      ? 'text-amber-200 border-amber-500/60 bg-amber-500/15'
      : 'text-cyan-200 border-cyan-500/60 bg-cyan-500/15';
    const idleAccent = isAdminTab
      ? 'text-amber-300/70 hover:bg-amber-500/10 hover:text-amber-200'
      : 'text-slate-400 hover:bg-slate-900/70 hover:text-slate-100';

    if (tabStyle === 'pills') {
      return `inline-flex shrink-0 items-center ${orientation === 'vertical' ? 'w-full justify-between' : 'gap-2'} rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
        active ? `${activeAccent} shadow-sm` : `border-transparent ${idleAccent}`
      }`;
    }
    if (tabStyle === 'compact') {
      return `inline-flex shrink-0 items-center ${orientation === 'vertical' ? 'w-full justify-between' : 'gap-1.5'} rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
        active ? activeAccent : `border-transparent ${idleAccent}`
      }`;
    }
    // classic register-tab style
    if (orientation === 'vertical') {
      return `inline-flex w-full shrink-0 items-center justify-between rounded-r-xl border-l-2 px-3 py-2 text-xs font-semibold transition ${
        active
          ? isAdminTab
            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
            : 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
          : `border-transparent ${idleAccent}`
      }`;
    }
    return `inline-flex shrink-0 items-center gap-2 rounded-t-xl border-b-2 px-3.5 py-2 text-xs font-semibold transition ${
      active
        ? isAdminTab
          ? 'border-amber-400 bg-amber-500/10 text-amber-200'
          : 'border-cyan-400 bg-cyan-500/10 text-cyan-200'
        : `border-transparent ${idleAccent}`
    }`;
  };

  const effectiveModules = useMemo(
    () => resolveEffectiveProfileModules(activeProfile, isAdmin),
    [activeProfile, isAdmin]
  );

  useEffect(() => {
    if (!effectiveModules.visible.inventory) {
      setPantryItems([]);
      return;
    }
    void fetchInventoryApi().then(setPantryItems);
  }, [effectiveModules.visible.inventory, activeProfile?.id, isAdmin]);

  const canAccessAdmin = isAdmin || Boolean(activeProfile?.permissions.canAccessAdmin);
  const canViewCameras = effectiveModules.visible.cameras;

  const visibleNavItems = useMemo(() => {
    const v = effectiveModules.visible;
    return PRIMARY_NAV_ITEMS.filter((item) => {
      if (item.id === 'overview') return true;
      if (item.id === 'smarthome') return v.smarthome;
      if (item.id === 'services') return v.services;
      if (item.id === 'media') return v.media;
      if (item.id === 'calendars') return v.calendars;
      if (item.id === 'timetables') return v.timetables;
      if (item.id === 'todos') return v.todos;
      if (item.id === 'shopping') return v.shopping || v.inventory;
      if (item.id === 'meals') return v.meals;
      if (item.id === 'transit') return v.transit;
      if (item.id === 'profile') return Boolean(activeProfile);
      return true;
    });
  }, [effectiveModules, activeProfile]);

  const renderPrimaryTabItemsClassic = (orientation: 'horizontal' | 'vertical') => (
    <>
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        const active = tab === item.id;
        const badge = getTabBadge(item.id);
        return (
          <button
            key={item.id}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => selectTab(item.id)}
            className={tabButtonClassesClassic(active, false, orientation)}
          >
            <span className="flex items-center gap-2">
              <Icon className={tabStyle === 'compact' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
              <span>{t(item.labelKey)}</span>
            </span>
            {badge !== undefined && (
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                  active ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-900/80 text-slate-400'
                }`}
              >
                {badge}
              </span>
            )}
          </button>
        );
      })}
    </>
  );

  const renderAdminTabButtonClassic = (orientation: 'horizontal' | 'vertical') => {
    if (!isAdmin) return null;
    const active = tab === 'admin';
    return (
      <button
        role="tab"
        aria-selected={active}
        type="button"
        onClick={() => openAdminArea()}
        className={tabButtonClassesClassic(active, true, orientation)}
      >
        <span className="flex items-center gap-2">
          {isAdmin ? (
            <ShieldCheck className={tabStyle === 'compact' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          ) : (
            <Shield className={tabStyle === 'compact' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          )}
          <span>{t('nav.admin')}</span>
        </span>
        <span
          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
            isAdmin ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-900/80 text-amber-300/80'
          }`}
        >
          {isAdmin ? '●' : <Lock className="h-2.5 w-2.5" />}
        </span>
      </button>
    );
  };

  const tabButtonClassesSwiss = (active: boolean, isAdminTab: boolean, orientation: 'horizontal' | 'vertical') => {
    const idleAccent = isAdminTab
      ? 'text-zinc-400 hover:bg-zinc-900 hover:text-amber-400'
      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100';

    if (tabStyle === 'pills') {
      return `inline-flex shrink-0 items-center ${orientation === 'vertical' ? 'w-full justify-between' : 'gap-2'} rounded-[2px] border px-3 py-1.5 text-xs font-medium tracking-wide transition-colors ${
        active
          ? 'border-amber-500/60 bg-amber-500/10 text-amber-400'
          : `border-transparent ${idleAccent}`
      }`;
    }
    if (tabStyle === 'compact') {
      return `inline-flex shrink-0 items-center ${orientation === 'vertical' ? 'w-full justify-between' : 'gap-1.5'} rounded-[2px] border px-2 py-1 text-[11px] font-medium tracking-wide transition-colors ${
        active
          ? 'border-amber-500/60 bg-amber-500/10 text-amber-400'
          : `border-transparent ${idleAccent}`
      }`;
    }
    // Technical Swiss Grid register tab
    if (orientation === 'vertical') {
      return `inline-flex w-full shrink-0 items-center justify-between rounded-none border-l-2 px-3 py-2 text-xs font-medium tracking-wide transition-colors ${
        active
          ? 'border-amber-400 bg-zinc-900 text-amber-400'
          : `border-transparent ${idleAccent}`
      }`;
    }
    return `inline-flex shrink-0 items-center gap-2 rounded-none border-b-2 px-3.5 py-2.5 text-xs font-medium tracking-wide transition-colors ${
      active
        ? 'border-amber-400 bg-zinc-900/60 text-amber-400'
        : `border-transparent ${idleAccent}`
    }`;
  };

  const renderPrimaryTabItemsSwiss = (orientation: 'horizontal' | 'vertical') => (
    <>
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        const active = tab === item.id;
        const badge = getTabBadge(item.id);
        return (
          <button
            key={item.id}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => selectTab(item.id)}
            className={tabButtonClassesSwiss(active, false, orientation)}
          >
            <span className="flex items-center gap-2">
              <Icon className={tabStyle === 'compact' ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5'} />
              <span>{t(item.labelKey)}</span>
            </span>
            {badge !== undefined && (
              <span
                className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                  active
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-400'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                }`}
              >
                {badge}
              </span>
            )}
          </button>
        );
      })}
    </>
  );

  const renderAdminTabButtonSwiss = (orientation: 'horizontal' | 'vertical') => {
    if (!isAdmin) return null;
    const active = tab === 'admin';
    return (
      <button
        role="tab"
        aria-selected={active}
        type="button"
        onClick={() => openAdminArea()}
        className={tabButtonClassesSwiss(active, true, orientation)}
      >
        <span className="flex items-center gap-2">
          {isAdmin ? (
            <ShieldCheck className="h-3.5 w-3.5" />
          ) : (
            <Shield className="h-3.5 w-3.5" />
          )}
          <span>{t('nav.admin')}</span>
        </span>
        <span
          className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
            isAdmin
              ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-400'
              : 'border-zinc-800 bg-zinc-950 text-zinc-400'
          }`}
        >
          {isAdmin ? (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          ) : (
            <Lock className="h-2.5 w-2.5" />
          )}
        </span>
      </button>
    );
  };

  const tabButtonClasses = (active: boolean, isAdminTab: boolean, orientation: 'horizontal' | 'vertical') =>
    classicUi
      ? tabButtonClassesClassic(active, isAdminTab, orientation)
      : tabButtonClassesSwiss(active, isAdminTab, orientation);

  const renderPrimaryTabItems = (orientation: 'horizontal' | 'vertical') =>
    classicUi ? renderPrimaryTabItemsClassic(orientation) : renderPrimaryTabItemsSwiss(orientation);

  const renderAdminTabButton = (orientation: 'horizontal' | 'vertical') =>
    classicUi ? renderAdminTabButtonClassic(orientation) : renderAdminTabButtonSwiss(orientation);

  return (
    <I18nContext.Provider value={i18nValue}>
      <UiStyleContext.Provider value={uiStyle}>
      {kioskMode && snapshot && (
        <KioskView
          key={activeProfile?.id || 'family'}
          snapshot={snapshot}
          weather={weather}
          transitFeed={transitFeed}
          hub={hub}
          profiles={familyProfiles}
          activeProfile={activeProfile}
          hiddenServiceIds={hiddenServiceIds}
          visibleCalendarIds={visibleCalendarIds}
          kioskLayout={settings?.dashboardPrefs?.kioskLayout}
          kioskHiddenRooms={settings?.dashboardPrefs?.kioskHiddenRooms}
          mediaPlayback={mediaPlayback}
          onMediaTogglePlay={mediaTogglePlay}
          onMediaToggleMute={mediaToggleMute}
          onMediaChangeVolume={mediaSetVolume}
          onMediaStop={mediaStopAll}
          onOpenMediaFromKiosk={() => {
            setKioskMode(false);
            selectTab('media');
          }}
          onRequestSelectProfile={requestSelectProfile}
          onUpdateKioskLayout={handleUpdateKioskLayout}
          onUpdateKioskHiddenRooms={handleUpdateKioskHiddenRooms}
          onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
          onExitKiosk={handleRequestExitKiosk}
          onRoomLights={handleRoomLights}
          onActivateScene={handleActivateScene}
          onSmartAction={handleSmartAction}
        />
      )}

      <div
        className={
          kioskMode && snapshot
            ? 'pointer-events-none fixed right-0 bottom-0 -z-10 h-[220px] w-[360px] opacity-[0.02]'
            : isDaylightPastel
              ? 'flex min-h-screen flex-col text-slate-800'
              : classicUi
                ? 'flex min-h-screen flex-col text-slate-100'
                : 'flex min-h-screen flex-col bg-zinc-950 text-zinc-100'
        }
      >
        {/* Global Persistent Top Shell (Daylight Pastel / Classic / Swiss Grid) */}
        {isDaylightPastel ? (
          <header className="oh-header sticky top-0 z-40 border-b border-slate-200/90 backdrop-blur-md">
            <div className="mx-auto flex max-w-[1780px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
              {/* Left: Mobile drawer button + HH:MM | Name/Familie */}
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
                  aria-expanded={mobileNavOpen}
                  className="oh-mobile-trigger shrink-0 rounded-xl border border-slate-200 bg-white text-slate-700 shadow-xs transition hover:border-blue-300 hover:bg-blue-50/60"
                >
                  <Menu className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('overview')}
                  className="flex min-h-[40px] items-center gap-2 rounded-2xl px-1.5 text-left transition hover:bg-slate-100/80"
                >
                  <span className="font-mono text-lg font-bold tracking-tight text-slate-900 tabular-nums sm:text-xl">
                    {daylightClock}
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="truncate text-base font-semibold text-slate-800 sm:text-lg">
                    {activeProfile?.displayName || (lang === 'de' ? 'Familie' : 'Family')}
                  </span>
                </button>
                <span className="hidden rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 lg:inline-flex">
                  {activeTitle}
                </span>
              </div>

              {/* Right: Round Family Avatars with subtle task counts + Quick Actions + Settings */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {familyProfiles.length > 0 && (
                  <div className="hidden items-center gap-1.5 sm:flex">
                    {familyProfiles.map((prof) => {
                      const isCurrent = activeProfile?.id === prof.id;
                      const openCount = (hub.todoLists ?? []).reduce((sum, list) => {
                        const assignedToProfile =
                          (prof.assignedTodoListIds ?? []).includes(list.id);
                        return (
                          sum +
                          list.items.filter((it) => {
                            if (it.done) return false;
                            const ids = it.assignedUserIds ?? [];
                            if (ids.length > 0) return ids.includes(prof.id);
                            return assignedToProfile;
                          }).length
                        );
                      }, 0);
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => requestSelectProfile(prof.id)}
                          title={prof.displayName}
                          className={`relative flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold transition ${
                            isCurrent
                              ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white'
                              : 'opacity-85 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: prof.color || '#3b82f6' }}
                        >
                          <span className="oh-avatar-badge">
                            {prof.avatar || prof.displayName.slice(0, 1).toUpperCase()}
                          </span>
                          {openCount > 0 && (
                            <span className="oh-avatar-badge absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-slate-800 px-1 font-mono text-[10px] font-bold leading-none shadow-xs">
                              {openCount > 99 ? '99+' : openCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  title={lang === 'de' ? 'Schnellsuche (Ctrl+K)' : 'Quick Search (Ctrl+K)'}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
                >
                  <Command className="h-4 w-4 text-blue-600" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Suche' : 'Search'}</span>
                </button>

                {/* Quick Switch back to Dark Standard Preset */}
                <button
                  type="button"
                  onClick={() =>
                    void handleUpdateAppearance({
                      designPreset: 'default',
                      colorMode: 'dark',
                    })
                  }
                  title={
                    lang === 'de'
                      ? 'Zurück zum dunklen Design wechseln'
                      : 'Switch back to Dark design'
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
                >
                  <Moon className="h-4 w-4 text-slate-600" />
                  <span className="hidden xl:inline">{lang === 'de' ? 'Dunkel' : 'Dark'}</span>
                </button>

                {/* Kiosk Mode */}
                <button
                  type="button"
                  onClick={() => setKioskMode(true)}
                  title={t('action.kiosk')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
                >
                  <Maximize2 className="h-4 w-4 text-slate-600" />
                  <span className="hidden md:inline">{t('action.kiosk')}</span>
                </button>

                {/* Settings / Profile Gear */}
                <button
                  type="button"
                  onClick={() => (isAdmin ? openAdminArea('settings') : selectTab('profile'))}
                  title={lang === 'de' ? 'Einstellungen & Design' : 'Settings & Design'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
                >
                  <Settings className="h-4 w-4" />
                </button>

                {(activeProfile || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleLogout()}
                    title={lang === 'de' ? 'Abmelden' : 'Logout'}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </header>
        ) : classicUi ? (
<header className="oh-header sticky top-0 z-40 border-b border-slate-800/80 backdrop-blur-md">
          {/* Row 1: Brand & Global Controls (always outside changing tab content) */}
          <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 sm:py-2.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
                aria-expanded={mobileNavOpen}
                className="oh-mobile-trigger shrink-0 rounded-xl border border-slate-700 bg-slate-900 text-slate-100 transition hover:border-cyan-500/50 hover:text-cyan-300"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => selectTab('overview')}
                className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/20 xl:flex"
              >
                <Activity className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-bold tracking-tight text-white sm:text-base xl:hidden">
                    {activeTitle}
                  </span>
                  <span className="hidden text-base font-bold tracking-tight text-white xl:inline">OneHome</span>
                  <span className="hidden text-[11px] text-slate-400 xl:inline">
                    ... just another Family Hub
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="font-medium text-slate-300">{activeTitle}</span>
                  <span>·</span>
                  <span>
                    {snapshot?.scan.running
                      ? `${snapshot.scan.phase} (${snapshot.scan.percent}%)`
                      : snapshot?.scan.completedAt
                        ? `Live · ${new Date(snapshot.scan.completedAt).toLocaleTimeString(i18nValue.locale)}`
                        : 'Initializing…'}
                  </span>
                  {snapshot?.scan.subnet && (
                    <code className="hidden rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 xl:inline">
                      {snapshot.scan.subnet}
                    </code>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title={lang === 'de' ? 'Schnellsuche (Ctrl+K)' : 'Quick Search (Ctrl+K)'}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-300 hover:border-cyan-500/40 hover:text-white"
              >
                <Command className="h-3.5 w-3.5 text-cyan-400" />
                <span className="hidden md:inline">{lang === 'de' ? 'Suche' : 'Search'}</span>
                <kbd className="hidden rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-400 lg:inline">
                  Ctrl+K
                </kbd>
              </button>

              {/* Global Family Profile Switcher */}
              {familyProfiles.length > 0 && (
                <ProfileSwitcher
                  profiles={familyProfiles}
                  activeProfile={activeProfile}
                  isAdmin={isAdmin}
                  variant="header"
                  onRequestSelectProfile={requestSelectProfile}
                  onSelectAdmin={handleOpenAdminProfilePrompt}
                  onOpenMyProfile={() => selectTab('profile')}
                  onLogout={() => handleLogout()}
                />
              )}

              {/* Unified Logout Button (Classic) */}
              {(activeProfile || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  title={lang === 'de' ? 'Abmelden (Profil & Admin zurücksetzen)' : 'Logout (Reset Profile & Admin)'}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
                </button>
              )}

              {/* Quick Color Mode Toggle (Dark / Light / System) */}
              <button
                type="button"
                onClick={cycleColorMode}
                title={
                  lang === 'de'
                    ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'System / Auto'} (Klick zum Wechseln)`
                    : `Color Mode: ${colorMode} (click to switch)`
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
              >
                <ColorModeIcon className="h-3.5 w-3.5 text-cyan-400" />
                <span className="hidden xl:inline">
                  {colorMode === 'dark'
                    ? lang === 'de'
                      ? 'Dunkel'
                      : 'Dark'
                    : colorMode === 'light'
                      ? lang === 'de'
                        ? 'Hell'
                        : 'Light'
                      : 'Auto'}
                </span>
              </button>

              {/* Design Style Switch (Classic -> Swiss Grid) */}
              <button
                type="button"
                onClick={cycleUiStyle}
                title={
                  lang === 'de'
                    ? 'Design: Klassisch (Klick wechselt zu Swiss Grid)'
                    : 'Design: Classic (click to switch to Swiss Grid)'
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
              >
                <Palette className="h-3.5 w-3.5 text-cyan-400" />
                <span className="hidden sm:inline">{lang === 'de' ? 'Klassisch' : 'Classic'}</span>
              </button>

              {/* DE / EN Language Switcher */}
              <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => void setLang('de')}
                  className={`rounded-lg px-2 py-1 transition ${
                    lang === 'de' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  DE
                </button>
                <button
                  type="button"
                  onClick={() => void setLang('en')}
                  className={`rounded-lg px-2 py-1 transition ${
                    lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  EN
                </button>
              </div>

              {/* Kiosk Mode */}
              <button
                type="button"
                onClick={() => setKioskMode(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.kiosk')}</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={handleScan}
                  disabled={snapshot?.scan.running}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${snapshot?.scan.running ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">
                    {snapshot?.scan.running ? t('action.scanning') : t('action.scan')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Persistent Top Tab Bar (Desktop >= 1200px only) */}
          <div className={`oh-tabbar oh-desktop-nav border-t border-slate-800/70 ${navLayout === 'left' ? 'xl:hidden' : ''}`}>
            <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-2 px-4 sm:px-6">
              <nav
                role="tablist"
                aria-label="OneHome Navigation"
                className={`flex min-w-0 flex-1 items-center overflow-x-auto ${
                  tabStyle === 'classic' ? 'gap-0.5 pt-1' : tabStyle === 'compact' ? 'gap-1 py-1' : 'gap-1.5 py-1.5'
                }`}
              >
                {renderPrimaryTabItems('horizontal')}
              </nav>
              <div
                className={`flex shrink-0 items-center border-l border-slate-800/80 pl-2 ${
                  tabStyle === 'classic' ? 'pt-1' : 'py-1'
                }`}
              >
                {renderAdminTabButton('horizontal')}
              </div>
            </div>
          </div>

          {snapshot?.scan.running && (
            <div className="h-1 w-full overflow-hidden bg-slate-800">
              <div
                className="h-full bg-cyan-400 transition-all duration-300"
                style={{ width: `${snapshot.scan.percent}%` }}
              />
            </div>
          )}
        </header>
        ) : (
<header className="oh-header sticky top-0 z-40 border-b border-zinc-800">
          {/* Row 1: Brand & System Telemetry Bar */}
          <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 sm:py-2.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
                aria-expanded={mobileNavOpen}
                className="oh-mobile-trigger shrink-0 rounded-[2px] border border-zinc-700 bg-zinc-900 text-zinc-100 transition-colors hover:border-amber-500/60 hover:text-amber-400"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => selectTab('overview')}
                className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-amber-500/60 bg-zinc-900 text-amber-400 transition-colors hover:bg-amber-500 hover:text-zinc-950 xl:flex"
              >
                <Activity className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <span className="truncate text-sm font-semibold tracking-wide text-zinc-100 xl:hidden">
                    {activeTitle}
                  </span>
                  <span className="hidden text-sm font-semibold tracking-wider text-zinc-100 uppercase xl:inline">
                    OneHome
                  </span>
                  <span className="hidden h-3 w-px bg-zinc-800 xl:inline-block" />
                  <span className="hidden text-[11px] font-medium tracking-wide text-zinc-400 xl:inline">
                    {activeTitle}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-zinc-400 tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        snapshot?.scan.running
                          ? 'animate-pulse bg-cyan-400'
                          : snapshot?.scan.completedAt
                            ? 'bg-emerald-400'
                            : 'bg-zinc-600'
                      }`}
                    />
                    <span className={snapshot?.scan.running ? 'text-cyan-400' : 'text-zinc-400'}>
                      {snapshot?.scan.running
                        ? `${snapshot.scan.phase.toUpperCase()} ${snapshot.scan.percent}%`
                        : snapshot?.scan.completedAt
                          ? `LIVE ${new Date(snapshot.scan.completedAt).toLocaleTimeString(i18nValue.locale)}`
                          : 'INIT'}
                    </span>
                  </span>
                  {snapshot?.scan.subnet && (
                    <>
                      <span className="text-zinc-700">/</span>
                      <code className="hidden text-[10px] text-zinc-500 xl:inline">
                        {snapshot.scan.subnet}
                      </code>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title={lang === 'de' ? 'Schnellsuche (Ctrl+K)' : 'Quick Search (Ctrl+K)'}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <Command className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden md:inline">{lang === 'de' ? 'Suche' : 'Search'}</span>
                <kbd className="hidden border border-zinc-700 bg-zinc-950 px-1 py-0.5 font-mono text-[10px] leading-none text-zinc-400 lg:inline">
                  ⌘K
                </kbd>
              </button>

              {/* Global Family Profile Switcher */}
              {familyProfiles.length > 0 && (
                <ProfileSwitcher
                  profiles={familyProfiles}
                  activeProfile={activeProfile}
                  isAdmin={isAdmin}
                  variant="header"
                  onRequestSelectProfile={requestSelectProfile}
                  onSelectAdmin={handleOpenAdminProfilePrompt}
                  onOpenMyProfile={() => selectTab('profile')}
                  onLogout={() => handleLogout()}
                />
              )}

              {/* Unified Logout Button (Swiss) */}
              {(activeProfile || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  title={lang === 'de' ? 'Abmelden (Profil & Admin zurücksetzen)' : 'Logout (Reset Profile & Admin)'}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[2px] border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
                </button>
              )}

              {/* Quick Color Mode Toggle */}
              <button
                type="button"
                onClick={cycleColorMode}
                title={
                  lang === 'de'
                    ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'System / Auto'}`
                    : `Color Mode: ${colorMode}`
                }
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <ColorModeIcon className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden xl:inline">
                  {colorMode === 'dark'
                    ? lang === 'de'
                      ? 'Dunkel'
                      : 'Dark'
                    : colorMode === 'light'
                      ? lang === 'de'
                        ? 'Hell'
                        : 'Light'
                      : 'Auto'}
                </span>
              </button>

              {/* Design Style Switch (Swiss Grid -> Classic) */}
              <button
                type="button"
                onClick={cycleUiStyle}
                title={
                  lang === 'de'
                    ? 'Design: Swiss Grid (Klick wechselt zu Klassisch)'
                    : 'Design: Swiss Grid (click to switch to Classic)'
                }
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <Palette className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden sm:inline">Swiss</span>
              </button>

              {/* DE / EN Language Switcher */}
              <div className="flex rounded-[2px] border border-zinc-800 bg-zinc-900 font-mono text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => void setLang('de')}
                  className={`px-2 py-1.5 transition-colors ${
                    lang === 'de' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  DE
                </button>
                <button
                  type="button"
                  onClick={() => void setLang('en')}
                  className={`border-l border-zinc-800 px-2 py-1.5 transition-colors ${
                    lang === 'en' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  EN
                </button>
              </div>

              {/* Kiosk Mode */}
              <button
                type="button"
                onClick={() => setKioskMode(true)}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.kiosk')}</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={handleScan}
                  disabled={snapshot?.scan.running}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-amber-500 bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${snapshot?.scan.running ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">
                    {snapshot?.scan.running ? t('action.scanning') : t('action.scan')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Persistent Top Tab Bar (Desktop >= 1200px only) */}
          <div className={`oh-tabbar oh-desktop-nav border-t border-zinc-800 ${navLayout === 'left' ? 'xl:hidden' : ''}`}>
            <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-2 px-4 sm:px-6">
              <nav
                role="tablist"
                aria-label="OneHome Navigation"
                className={`flex min-w-0 flex-1 items-center overflow-x-auto ${
                  tabStyle === 'classic' ? 'gap-0' : 'gap-1 py-1'
                }`}
              >
                {renderPrimaryTabItems('horizontal')}
              </nav>
              <div className="flex shrink-0 items-center border-l border-zinc-800 pl-2">
                {renderAdminTabButton('horizontal')}
              </div>
            </div>
          </div>

          {snapshot?.scan.running && (
            <div className="h-[2px] w-full overflow-hidden bg-zinc-900">
              <div
                className="h-full bg-cyan-400 transition-all duration-300"
                style={{ width: `${snapshot.scan.percent}%` }}
              />
            </div>
          )}
        </header>
        )}

        {/* Body Shell: Daylight Pastel Left Icon Rail OR Top-Tab / Left-Sidebar Layout */}
        <div className={`mx-auto flex w-full min-w-0 flex-1 ${isDaylightPastel ? 'max-w-[1780px]' : 'max-w-[1680px]'}`}>
          {isDaylightPastel ? (
            <aside className="oh-daylight-rail hidden w-[88px] shrink-0 flex-col items-center justify-between px-2 py-3 md:flex lg:w-[96px]">
              <nav
                role="tablist"
                aria-label="OneHome Daylight Navigation"
                className="sticky top-[74px] flex max-h-[calc(100vh-5.5rem)] w-full flex-col items-center justify-between gap-2 overflow-y-auto pb-2"
              >
                <div className="flex w-full flex-col items-center gap-1">
                  {visibleNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    const badge = getTabBadge(item.id);
                    return (
                      <button
                        key={item.id}
                        role="tab"
                        aria-selected={active}
                        type="button"
                        onClick={() => selectTab(item.id)}
                        className="oh-daylight-rail-item relative"
                      >
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="max-w-full truncate px-0.5">{t(item.labelKey)}</span>
                        {badge !== undefined && (
                          <span className="absolute top-1.5 right-1.5 rounded-full bg-blue-100 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-blue-700 tabular-nums">
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {isAdmin && (
                    <button
                      role="tab"
                      aria-selected={tab === 'admin'}
                      type="button"
                      onClick={() => openAdminArea()}
                      className="oh-daylight-rail-item mt-1 border-t border-slate-200/80 pt-2"
                    >
                      <ShieldCheck className="h-5 w-5 shrink-0 text-amber-600" />
                      <span className="max-w-full truncate px-0.5">{t('nav.admin')}</span>
                    </button>
                  )}
                </div>

                {/* Prominent Round '+' Quick-Action Button at Bottom of Rail */}
                <div className="mt-3 flex w-full justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    title={lang === 'de' ? 'Schnellaktion / Suche (Ctrl+K)' : 'Quick Action / Search (Ctrl+K)'}
                    aria-label={lang === 'de' ? 'Schnellaktion öffnen' : 'Open quick action'}
                    className="oh-daylight-fab inline-flex items-center justify-center"
                  >
                    <Plus className="h-6 w-6" />
                  </button>
                </div>
              </nav>
            </aside>
          ) : navLayout === 'left' && (
            classicUi ? (
<aside
              className={`oh-tabbar oh-desktop-nav hidden shrink-0 border-r border-slate-800/80 p-3 xl:block ${
                tabStyle === 'compact' ? 'w-52' : 'w-60'
              }`}
            >
              <nav
                role="tablist"
                aria-label="OneHome Sidebar Navigation"
                className="sticky top-20 max-h-[calc(100vh-5.5rem)] space-y-1 overflow-y-auto pr-1"
              >
                {renderPrimaryTabItems('vertical')}
                <div className="my-2.5 border-t border-slate-800/80 pt-2">
                  <div className="mb-1 px-2 text-[10px] font-semibold tracking-wider text-amber-400/80 uppercase">
                    {t('nav.section.admin')}
                  </div>
                  {renderAdminTabButton('vertical')}
                  {isAdmin && (
                    <div className="mt-1 space-y-0.5 pl-2">
                      {ADMIN_SUB_ITEMS.map((sub) => {
                        const Icon = sub.icon;
                        const active = tab === 'admin' && adminSection === sub.id;
                        const badge =
                          sub.id === 'family'
                            ? familyProfiles.length
                            : sub.id === 'cameras'
                              ? settings?.cameras?.cameras?.length ?? 0
                              : sub.id === 'devices'
                              ? snapshot?.stats.totalDevices
                              : sub.id === 'services'
                                ? snapshot?.services.length
                                : sub.id === 'automations'
                                  ? snapshot?.automations.filter((r) => r.enabled).length
                                  : undefined;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => openAdminArea(sub.id)}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
                              active
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'text-slate-400 hover:bg-slate-900/70 hover:text-amber-200'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-3.5 w-3.5" />
                              <span>{t(sub.labelKey)}</span>
                            </span>
                            {badge !== undefined && (
                              <span className="rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 tabular-nums">
                                {badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </nav>
            </aside>
            ) : (
<aside
              className={`oh-tabbar oh-desktop-nav hidden shrink-0 border-r border-zinc-800 p-3 xl:block ${
                tabStyle === 'compact' ? 'w-52' : 'w-60'
              }`}
            >
              <nav
                role="tablist"
                aria-label="OneHome Sidebar Navigation"
                className="sticky top-16 max-h-[calc(100vh-4.5rem)] space-y-0.5 overflow-y-auto pr-1"
              >
                {renderPrimaryTabItems('vertical')}
                <div className="my-3 border-t border-zinc-800 pt-3">
                  <div className="mb-1.5 px-3 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                    {t('nav.section.admin')}
                  </div>
                  {renderAdminTabButton('vertical')}
                  {isAdmin && (
                    <div className="mt-1 space-y-0.5 border-l border-zinc-800 pl-2">
                      {ADMIN_SUB_ITEMS.map((sub) => {
                        const Icon = sub.icon;
                        const active = tab === 'admin' && adminSection === sub.id;
                        const badge =
                          sub.id === 'family'
                            ? familyProfiles.length
                            : sub.id === 'cameras'
                              ? settings?.cameras?.cameras?.length ?? 0
                              : sub.id === 'devices'
                              ? snapshot?.stats.totalDevices
                              : sub.id === 'services'
                                ? snapshot?.services.length
                                : sub.id === 'automations'
                                  ? snapshot?.automations.filter((r) => r.enabled).length
                                  : undefined;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => openAdminArea(sub.id)}
                            className={`flex w-full items-center justify-between rounded-[2px] px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'bg-amber-500/10 text-amber-400'
                                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-3.5 w-3.5" />
                              <span>{t(sub.labelKey)}</span>
                            </span>
                            {badge !== undefined && (
                              <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                                {badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </nav>
            </aside>
            )
          )}

          {/* Main Content */}
          <div className="flex min-w-0 flex-1 flex-col">

          {(errorMsg || toast || (isAdmin && (snapshot?.scan.warnings.length ?? 0) > 0)) && (
            classicUi ? (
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
            ) : (
              <div className="space-y-2 px-4 pt-4 sm:px-6">
              {errorMsg && (
                <div className="flex items-center gap-2.5 rounded-[2px] border border-rose-500/50 border-l-2 border-l-rose-500 bg-zinc-900 px-4 py-2.5 text-xs text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {toast && (
                <div className="flex items-center gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-cyan-400 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-200">
                  <Activity className="h-4 w-4 shrink-0 text-cyan-400" />
                  <span>{toast}</span>
                </div>
              )}
              {isAdmin &&
                snapshot?.scan.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-amber-400 bg-zinc-900 px-4 py-2 text-xs text-amber-300"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
            </div>
            )
          )}

          <main
            className={`oh-main-shell flex-1 p-3 sm:p-5 lg:p-6 ${
              effectiveShowMiniPlayer
                ? 'pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:pb-24'
                : 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]'
            }`}
          >
            {/* Persistent MediaPlayerView: stays unclipped in-viewport (opacity 0.02) when backgrounded so Chromium/Edge/Safari never throttle Spotify/YouTube/Radio */}
            {(mediaMounted || tab === 'media') && (
              <div
                className={
                  isMediaViewVisible
                    ? 'block'
                    : 'pointer-events-none fixed right-0 bottom-0 -z-10 h-[220px] w-[360px] opacity-[0.02]'
                }
              >
                <MediaPlayerView
                  presets={
                    effectiveModules.isGuest
                      ? hub.mediaPresets.filter((p) => p.kind === 'radio' && !p.profileId)
                      : hub.mediaPresets
                  }
                  activeProfile={activeProfile}
                  guestRadioOnly={effectiveModules.isGuest}
                  externalPlayRequest={externalMediaPlay}
                  youtube={settings?.youtube}
                  mediaAccounts={settings?.dashboardPrefs?.mediaAccounts}
                  backgroundMode={mediaBackgroundMode}
                  isViewVisible={isMediaViewVisible}
                  controllerRef={mediaControllerRef}
                  onSavePresets={(mediaPresets) => handleSaveHub({ mediaPresets })}
                  onUpdateMediaAccounts={handleUpdateMediaAccounts}
                  onOpenMyProfile={() => selectTab('profile')}
                />
              </div>
            )}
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
                    key={activeProfile?.id || 'family'}
                    snapshot={snapshot}
                    weather={weather}
                    transitFeed={transitFeed}
                    hub={hub}
                    todoLists={hub.todoLists}
                    activeProfile={activeProfile}
                    hiddenServiceIds={hiddenServiceIds}
                    visibleCalendarIds={visibleCalendarIds}
                    hiddenDashboardRooms={settings?.dashboardPrefs?.hiddenDashboardRooms ?? []}
                    roomNameAliases={settings?.dashboardPrefs?.roomNameAliases ?? {}}
                    overviewLayout={activeOverviewLayout}
                    isAdmin={isAdmin}
                    onRefreshWeather={() => void fetchWeatherApi(true).then(setWeather)}
                    onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
                    onUpdateOverviewLayout={handleUpdateOverviewLayout}
                    onNavigate={selectTab}
                    onOpenSmartHomeDrill={(drill) => {
                      setSmartHomeDrill(drill);
                      selectTab('smarthome');
                    }}
                    onToggleRoomLights={async (rawRooms, state) => {
                      for (const rm of rawRooms) {
                        await handleRoomLights(rm, state);
                      }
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
                    isAdmin={isAdmin}
                    activeProfile={activeProfile}
                    accessibleCamerasCount={canViewCameras ? accessibleCamerasCount : 0}
                    onOpenCameraAdminSettings={canAccessAdmin ? () => openAdminArea('settings') : undefined}
                    onAction={handleSmartAction}
                    onRoomLights={handleRoomLights}
                    onActivateScene={handleActivateScene}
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
                    events={snapshot.calendarEvents.filter(
                      (e) => e.sourceType !== 'webuntis' && enabledCalendarIdSet.has(e.sourceId)
                    )}
                    sources={enabledCalendarSources.filter((s) => s.type !== 'webuntis')}
                    profiles={familyProfiles}
                    canManageCalendars={
                      isAdmin ||
                      activeProfile?.role === 'admin' ||
                      activeProfile?.role === 'parent'
                    }
                    visibleCalendarIds={visibleCalendarIds}
                    onToggleCalendarVisibility={(id) => void handleToggleCalendarVisibility(id)}
                    onSyncCalendars={handleSyncCalendars}
                    onProfilesChanged={(nextProfiles) =>
                      setHub((prev) => (prev ? { ...prev, familyProfiles: nextProfiles } : prev))
                    }
                  />
                )}
                {tab === 'timetables' && (
                  <TimetablesView
                    events={snapshot.calendarEvents.filter(
                      (e) => e.sourceType === 'webuntis' && enabledCalendarIdSet.has(e.sourceId)
                    )}
                    sources={enabledCalendarSources.filter((s) => s.type === 'webuntis')}
                    webUntisData={(snapshot.webUntisData ?? []).filter((d) =>
                      enabledCalendarIdSet.has(d.sourceId)
                    )}
                    activeProfile={activeProfile}
                    onSyncCalendars={handleSyncCalendars}
                  />
                )}
                {tab === 'transit' && (
                  <TransitAlertsView
                    feed={transitFeed}
                    activeProfile={activeProfile}
                    refreshing={transitRefreshing}
                    isAdmin={isAdmin}
                    onRefresh={handleRefreshTransit}
                    onOpenSettings={() => {
                      if (isAdmin) openAdminArea('settings');
                      else void openAdminAuthModal('settings');
                    }}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                  />
                )}
                {tab === 'profile' && (
                  <MyProfileView
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    todoLists={hub.todoLists}
                    calendarSources={enabledCalendarSources}
                    onProfilesChanged={handleProfilesChanged}
                    onSaveTodoLists={handleSaveTodoLists}
                    onRequestSelectProfile={(id) => requestSelectProfile(id)}
                    onPlayPersonalMedia={(item) => {
                      setMediaMounted(true);
                      setExternalMediaPlay({ ...item, nonce: Date.now() });
                      selectTab('media');
                    }}
                    onOpenTransit={() => selectTab('transit')}
                    onOpenTodos={() => selectTab('todos')}
                    onOpenMeals={() => selectTab('meals')}
                  />
                )}
                {tab === 'todos' && (
                  <TodoListsView
                    todoLists={hub.todoLists}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    onSaveTodoLists={handleSaveTodoLists}
                  />
                )}
                {tab === 'meals' && (
                  <MealsRecipesView
                    hub={hub}
                    bring={settings?.bring}
                    activeProfile={activeProfile}
                    pantryItems={pantryItems}
                    initialEditRecipe={pendingEditRecipe}
                    onClearInitialEditRecipe={() => setPendingEditRecipe(null)}
                    onSaveHub={handleSaveHub}
                    onRecipesHydrated={(freshRecipes) =>
                      setHub((prev) => ({ ...prev, savedRecipes: freshRecipes }))
                    }
                    onPantryChanged={setPantryItems}
                    onOpenShoppingList={() => selectTab('shopping')}
                  />
                )}
                {(tab === 'shopping' || tab === 'inventory') &&
                  (effectiveModules.visible.shopping || effectiveModules.visible.inventory) && (
                    <PantryShoppingView
                      hub={hub}
                      bring={settings?.bring}
                      activeProfile={activeProfile}
                      pantryItems={pantryItems}
                      canViewShopping={effectiveModules.visible.shopping}
                      canViewInventory={effectiveModules.visible.inventory}
                      initialSubTab={tab === 'inventory' ? 'inventory' : undefined}
                      onSaveHub={handleSaveHub}
                      onBringSettingsChanged={(nextBring) =>
                        setSettings((prev) => (prev ? { ...prev, bring: nextBring } : prev))
                      }
                      onPantryChanged={setPantryItems}
                      onOpenEditRecipe={(rec) => {
                        setPendingEditRecipe(rec);
                        selectTab('meals');
                      }}
                    />
                  )}
                {tab === 'admin' && (
                  <AdminCenterView
                    isAdmin={isAdmin}
                    adminPwdConfigured={adminPwdConfigured}
                    section={adminSection}
                    onSelectSection={setAdminSection}
                    onUnlock={handleUnlockAdminDirect}
                    onLock={handleLockAdmin}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    adminProfiles={familyProfiles.filter((p) => p.permissions.canAccessAdmin)}
                    calendarSources={snapshot.calendarSources}
                    todoLists={hub.todoLists}
                    onTodoListsChanged={(next) => setHub((prev) => ({ ...prev, todoLists: next }))}
                    onProfilesChanged={handleProfilesChanged}
                    onSwitchToProfile={requestSelectProfile}
                    snapshot={snapshot}
                    settings={settings}
                    hiddenServiceIds={hiddenServiceIds}
                    smartHomeRooms={smartHomeLightRooms}
                    allSmartHomeRooms={allSmartHomeRooms}
                    onScan={handleScan}
                    onSyncCalendars={handleSyncCalendars}
                    onWakeOnLan={handleWakeOnLan}
                    onToggleTrust={handleToggleTrust}
                    onUpdateDevice={handleUpdateDevice}
                    onToggleHiddenDeviceCategory={handleToggleHiddenDeviceCategory}
                    onToggleServiceVisibility={(id) => void handleToggleServiceVisibility(id)}
                    onPinService={handlePinService}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                    onSaveRules={handleSaveRules}
                    onRunRule={handleRunRule}
                    onSaveSettings={handleSaveSettings}
                    onUpdateAppearance={handleUpdateAppearance}
                  />
                )}
              </>
            )}
          </main>
          </div>
        </div>

        {/* Password-Protected Admin Unlock / First-Time Setup Modal */}
        {authModalOpen && (
          classicUi ? (
<div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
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
          ) : (
<div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          >
            <div
              className="w-full max-w-sm rounded-[2px] border border-zinc-700 bg-zinc-900 p-6 shadow-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 border-b border-zinc-800 pb-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-[2px] border border-amber-500/50 bg-zinc-950 text-amber-400">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold tracking-tight text-zinc-100">
                    {adminPwdConfigured ? t('admin.auth.title') : t('admin.auth.setupTitle')}
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    {adminPwdConfigured ? t('admin.auth.subtitle') : t('admin.auth.setupSubtitle')}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium tracking-wider text-zinc-400 uppercase">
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
                    className="w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                {!adminPwdConfigured && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium tracking-wider text-zinc-400 uppercase">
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
                      className="w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                )}

                {pwdError && <p className="font-mono text-xs text-rose-400">{pwdError}</p>}
              </div>

              <div className="mt-5 flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="rounded-[2px] border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100"
                >
                  {t('action.cancel')}
                </button>
                <button
                  type="button"
                  disabled={pwdLoading}
                  onClick={() => void handleSubmitAdminAuth()}
                  className="rounded-[2px] border border-amber-500 bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
                >
                  {adminPwdConfigured ? t('admin.auth.unlock') : t('admin.auth.createAndUnlock')}
                </button>
              </div>
            </div>
          </div>
          )
        )}

        <CommandPalette
          open={paletteOpen}
          snapshot={snapshot}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(nextTab) => {
            if (kioskMode) setKioskMode(false);
            if (nextTab === 'admin' || ADMIN_SUBTAB_IDS.has(nextTab)) {
              const targetSection: AdminSection =
                nextTab === 'admin' ? 'dashboard' : (nextTab as AdminSection);
              if (isAdmin) openAdminArea(targetSection);
              else void openAdminAuthModal(targetSection);
            } else {
              selectTab(nextTab);
            }
          }}
          onToggleEntity={handleToggleEntity}
          onWakeOnLan={handleWakeOnLan}
        />
      </div>

      {/* Persistent Floating Mini-Player (hidden on full MediaPlayerView & when Kiosk Mini-Player widget is active) */}
      {effectiveShowMiniPlayer && (
        <MediaMiniPlayer
          state={mediaPlayback}
          onTogglePlay={mediaTogglePlay}
          onToggleMute={mediaToggleMute}
          onChangeVolume={mediaSetVolume}
          onStop={mediaStopAll}
          onOpenMediaView={mediaOpenView}
        />
      )}

      {/* Mobile & Tablet Slide-Over Hamburger Navigation Drawer (< 1200px) */}
      <div
        className={`oh-mobile-drawer-root fixed inset-0 z-50 transition-opacity duration-200 ${
          mobileNavOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!mobileNavOpen}
      >
        {/* Darkened Backdrop */}
        <div
          onClick={() => setMobileNavOpen(false)}
          className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
        />

        {/* Slide-Over Panel from Left */}
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main Navigation'}
          onTouchStart={(e) => {
            drawerTouchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const startX = drawerTouchStartXRef.current;
            const endX = e.changedTouches[0]?.clientX ?? null;
            drawerTouchStartXRef.current = null;
            if (startX !== null && endX !== null && endX - startX < -55) {
              setMobileNavOpen(false);
            }
          }}
          className={`absolute top-0 bottom-0 left-0 flex w-[290px] max-w-[85vw] flex-col border-r shadow-2xl transition-transform duration-200 ease-out ${
            classicUi
              ? 'border-slate-800 bg-slate-950 text-slate-100'
              : 'border-zinc-800 bg-zinc-950 text-zinc-100'
          } ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}
          style={{
            paddingTop: 'env(safe-area-inset-top)',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          {/* Drawer Header */}
          <div
            className={`flex items-center justify-between border-b px-4 py-3 ${
              classicUi ? 'border-slate-800' : 'border-zinc-800'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-8 w-8 items-center justify-center ${
                  classicUi
                    ? 'rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950'
                    : 'rounded-[2px] border border-amber-500/60 bg-zinc-900 text-amber-400'
                }`}
              >
                <Activity className="h-4 w-4" />
              </span>
              <div>
                <div className="text-sm font-bold">OneHome</div>
                <div className="text-[10px] text-slate-400">
                  {activeProfile
                    ? activeProfile.displayName || activeProfile.name
                    : isAdmin
                      ? lang === 'de'
                        ? 'Verwaltung'
                        : 'Administration'
                      : lang === 'de'
                        ? 'Gast / Familie'
                        : 'Guest / Family'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label={lang === 'de' ? 'Menü schließen' : 'Close menu'}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Vertical Main Navigation List (strictly filtered by active profile permissions) */}
          <nav className="flex-1 space-y-1 overflow-y-auto p-3">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              const badge = getTabBadge(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    selectTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    active
                      ? classicUi
                        ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40'
                        : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </span>
                  {badge !== undefined && badge > 0 && (
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Settings & Admin Entries — strictly hidden when profile lacks admin permission */}
            {canAccessAdmin && (
              <>
                <div className="my-2 border-t border-slate-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    openAdminArea('settings');
                    setMobileNavOpen(false);
                  }}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    tab === 'admin' && adminSection === 'settings'
                      ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Settings className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{lang === 'de' ? 'Einstellungen' : 'Settings'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    openAdminArea('dashboard');
                    setMobileNavOpen(false);
                  }}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    tab === 'admin' && adminSection !== 'settings'
                      ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Shield className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{lang === 'de' ? 'Admin-Zentrale' : 'Admin Center'}</span>
                </button>
              </>
            )}

            {/* Quick Touch-Friendly Profile Switcher inside Drawer */}
            {familyProfiles.length > 0 && (
              <div className="mt-3 border-t border-slate-800/80 pt-3">
                <div className="mb-1.5 px-2 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  {lang === 'de' ? 'Profil wechseln' : 'Switch Profile'}
                </div>
                <div className="space-y-1">
                  {familyProfiles.map((prof) => {
                    const isCurrent = activeProfile?.id === prof.id;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => {
                          setMobileNavOpen(false);
                          requestSelectProfile(prof.id);
                        }}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                          isCurrent
                            ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40'
                            : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white"
                            style={{ backgroundColor: prof.color || '#0ea5e9' }}
                          >
                            {prof.avatar || prof.initials || prof.name.slice(0, 2).toUpperCase()}
                          </span>
                          <span className="truncate">{prof.displayName || prof.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {prof.hasPin && !isCurrent && <Lock className="h-3 w-3 text-slate-500" />}
                          {isCurrent && (
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                              {lang === 'de' ? 'Aktiv' : 'Active'}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}

                  {/* System Entry: Verwaltung / Administration */}
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      handleOpenAdminProfilePrompt();
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                      isAdmin && !activeProfile
                        ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40'
                        : 'text-amber-300/90 hover:bg-slate-900 hover:text-amber-200'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
                        <Shield className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate">{lang === 'de' ? 'Verwaltung' : 'Administration'}</span>
                    </span>
                    {isAdmin ? (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        {lang === 'de' ? 'Aktiv' : 'Active'}
                      </span>
                    ) : (
                      <Lock className="h-3 w-3 text-amber-400/70" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </nav>

          {/* Drawer Footer: Quick Kiosk + Logout */}
          <div
            className={`space-y-1.5 border-t p-3 ${
              classicUi ? 'border-slate-800' : 'border-zinc-800'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setKioskMode(true);
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              <Maximize2 className="h-4 w-4 text-cyan-400" />
              <span>{lang === 'de' ? 'Kiosk-Modus' : 'Kiosk Mode'}</span>
            </button>
            {(activeProfile || isAdmin) && (
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  handleLogout();
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
              >
                <LogOut className="h-4 w-4" />
                <span>{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Startup Profile Selection Pop-up & Administration Password Gate */}
      {profileGateOpen && !kioskMode && familyProfiles.length > 0 && (
        <ProfileGateModal
          profiles={familyProfiles}
          adminPwdConfigured={adminPwdConfigured}
          initialAdminPrompt={profileGateAdminOnly}
          notice={profileGateNotice}
          onSelectProfile={(pid) => {
            setProfileGateOpen(false);
            setProfileGateAdminOnly(false);
            setProfileGateNotice(null);
            requestSelectProfile(pid);
          }}
          onUnlockAdmin={async (pwd) => {
            const res = await handleUnlockAdminDirect(pwd);
            if (res.ok) {
              lastAdminActivityRef.current = Date.now();
              setApiSessionContext({ profileId: '', isAdmin: true, chosen: true });
              setCachedProfileId('');
              setProfileGateOpen(false);
              setProfileGateAdminOnly(false);
              setProfileGateNotice(null);
              void reloadProfileScopedData();
              openAdminArea('dashboard');
            }
            return res;
          }}
          onContinueAsGuest={
            !profileGateAdminOnly
              ? () => {
                  setApiSessionContext({ profileId: '', isAdmin: false, chosen: true });
                  setCachedProfileId('');
                  setProfileGateOpen(false);
                  setProfileGateAdminOnly(false);
                  setProfileGateNotice(null);
                  setTab('overview');
                  void reloadProfileScopedData();
                }
              : undefined
          }
          onClose={
            profileGateAdminOnly
              ? () => {
                  setProfileGateOpen(false);
                  setProfileGateAdminOnly(false);
                }
              : undefined
          }
        />
      )}

      {/* 4-Digit Profile PIN Verification Modal (works across Main Shell & Kiosk Mode) */}
      {pendingPinPrompt && (
        <PinPadModal
          profile={pendingPinPrompt.profile}
          reason={pendingPinPrompt.reason}
          onSuccess={pendingPinPrompt.onVerified}
          onCancel={() => setPendingPinPrompt(null)}
        />
      )}
      </UiStyleContext.Provider>
    </I18nContext.Provider>
  );
}
