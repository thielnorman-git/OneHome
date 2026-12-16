import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canReviewShoppingSuggestions,
  resolveEffectiveProfileModules,
  canProfileViewCamera,
  hasSelectedCamera,
  restrictPinlessProfile,
} from '@shared/profilePermissions';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  CheckSquare,
  Gift,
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
  Plus,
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
  ADMIN_REQUIRED_EVENT,
  SESSION_CHANGED_EVENT,
  HUB_CHANGED_EVENT,
  SHOPPING_SUGGESTIONS_CHANGED_EVENT,
  refreshHueLiveApi,
  setBatteryReplacedApi,
  refreshTransitAlertsApi,
  runAutomationNow,
  saveHubDataApi,
  saveOverviewLayoutApi,
  saveSettings,
  sendDeviceWol,
  sendSmartHomeAction,
  setApiSessionContext,
  setHueSceneBrightnessApi,
  setRoomLights,
  setSessionProfileApi,
  fetchSessionProfileApi,
  syncCalendars,
  toggleDeviceTrust,
  toggleSmartHomeEntity,
  triggerScan,
  unlockAdminApi,
  updateDeviceOverrideApi,
} from './api';
import { I18nContext, translate, type TranslationKey } from './i18n';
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
import { MyProfileView } from './components/MyProfileView';
import { CamerasView } from './components/CamerasView';
import { PinPadModal, ProfileAvatar, ProfileSwitcher } from './components/ProfileSwitcher';
import { ProfileGateModal } from './components/ProfileGateModal';
import { PantryShoppingView } from './components/PantryShoppingView';
import { SuggestionCountBadge, SuggestionNotice } from './components/SuggestionBadges';
import { useOpenSuggestionCount } from './useOpenSuggestionCount';
import { fetchInventoryApi } from './api';
import type { PantryItem } from '@shared/types';
import { AdminCenterView, type AdminSection } from './components/AdminCenterView';
import { CommandPalette } from './components/CommandPalette';
import AppShell from './components/shells/AppShell';
import type { ShellNavItem, ShellProfile } from './components/shells/shellTypes';
import { useLayoutConfig } from './context/LayoutConfigContext';
import { countProfileTasks } from './profileTasks';
import { KioskView } from './components/KioskView';
import { SystemUpdateModal } from './components/SystemUpdateModal';
import { ProfileSelfEditModal } from './components/ProfileSelfEditModal';
import { Dialog } from './components/ui/Dialog';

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
  // Only for profiles with shared cameras but without the Smart Home tab, which hosts them otherwise
  { id: 'cameras', labelKey: 'nav.cameras', icon: Video },
];

const ADMIN_SUB_ITEMS: Array<{
  id: AdminSection;
  labelKey: TranslationKey;
  icon: typeof Settings;
}> = [
  { id: 'family', labelKey: 'nav.family', icon: Users },
  { id: 'rewards', labelKey: 'nav.rewards', icon: Gift },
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
  const classicUi = false;
  const isDaylightPastel = designPreset === 'daylight_pastel';
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const {
    shell: layoutShell,
    shellActive,
    drawer: layoutDrawer,
    deviceClass: layoutDeviceClass,
  } = useLayoutConfig();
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
  // What a successful admin unlock should do: open the admin area (default) or leave Kiosk mode /
  // sign out the kiosk profile (fallback when no admin profile with a PIN exists).
  const [authModalPurpose, setAuthModalPurpose] = useState<'admin' | 'exit-kiosk' | 'kiosk-sign-out'>('admin');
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
  const [kioskMode, setKioskModeState] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('oh-kiosk-mode') === '1';
    } catch {
      return false;
    }
  });
  const setKioskMode = (next: boolean) => {
    setKioskModeState(next);
    try {
      if (next) sessionStorage.setItem('oh-kiosk-mode', '1');
      else sessionStorage.removeItem('oh-kiosk-mode');
    } catch {
      // ignore storage error
    }
  };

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
    onVerified: (pin: string) => void;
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
  }, [loadSnapshot, loadAuxData]);

  // The live stream keeps the rights it was opened with: reopen it after every sign-in or sign-out
  const [sessionEpoch, setSessionEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setSessionEpoch((n) => n + 1);
    window.addEventListener(SESSION_CHANGED_EVENT, bump);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, bump);
  }, []);

  useEffect(() => {
    const es = new EventSource('/api/events');
    const hubChanged = () => {
      window.dispatchEvent(new Event(HUB_CHANGED_EVENT));
      window.dispatchEvent(new Event(SHOPPING_SUGGESTIONS_CHANGED_EVENT));
    };
    es.addEventListener('hub-changed', hubChanged);
    // A reconnect (sleeping tablet, server restart) may have missed signals
    let connected = false;
    es.addEventListener('open', () => {
      if (connected) hubChanged();
      connected = true;
    });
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
  }, [sessionEpoch]);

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
    // Settings are redacted without an admin session — reload them with the new rights
    if (unlocked) void loadAuxData();
  }, [cachedProfileId, loadAuxData]);

  // The server decides whether this device still holds an admin session (restart, timeout, new password)
  const syncAdminSession = useCallback(async () => {
    if (!isAdmin) return;
    const status = await fetchAdminAuthStatusApi().catch(() => null);
    if (status?.authenticated !== false) return;
    setIsAdmin(false);
    setApiSessionContext({ profileId: cachedProfileId, isAdmin: false, chosen: Boolean(cachedProfileId) });
  }, [isAdmin, cachedProfileId]);

  useEffect(() => {
    void syncAdminSession();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncAdminSession();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncAdminSession]);

  useEffect(() => {
    const onAdminRequired = () => {
      showToast(
        lang === 'de'
          ? 'Nicht gespeichert: Dafür ist die Anmeldung mit dem Admin-Passwort nötig.'
          : 'Not saved: sign in with the admin password first.'
      );
      void syncAdminSession();
    };
    window.addEventListener(ADMIN_REQUIRED_EVENT, onAdminRequired);
    return () => window.removeEventListener(ADMIN_REQUIRED_EVENT, onAdminRequired);
  }, [lang, showToast, syncAdminSession]);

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

  const openAdminAuthModal = async (
    targetSection?: AdminSection,
    purpose: 'admin' | 'exit-kiosk' | 'kiosk-sign-out' = 'admin'
  ) => {
    const status = await fetchAdminAuthStatusApi().catch(() => ({ configured: adminPwdConfigured }));
    setAdminPwdConfigured(status.configured);
    if (purpose !== 'admin' && !status.configured) {
      // Never let a locked kiosk profile create the initial admin password via the exit fallback
      showToast(
        lang === 'de'
          ? 'Kein Admin-Passwort eingerichtet. Kiosk-Modus kann nur ein Admin-Profil mit PIN beenden.'
          : 'No admin password configured. Only an admin profile with a PIN can exit Kiosk mode.'
      );
      return;
    }
    setAuthModalPurpose(purpose);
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
      if (authModalPurpose !== 'admin') {
        // Kiosk fallback: the verified admin session replaces the restricted kiosk profile
        // (the unlock endpoint clears the profile cookie — mirror the profile gate's admin unlock)
        lastAdminActivityRef.current = Date.now();
        setApiSessionContext({ profileId: '', isAdmin: true, chosen: true });
        setCachedProfileId('');
        void reloadProfileScopedData();
        setPendingAdminSection(null);
        setAuthModalPurpose('admin');
        if (authModalPurpose === 'exit-kiosk') leaveKioskMode();
        return;
      }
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
      return false;
    }
    const res = await sendSmartHomeAction(id, action);
    if (!res.ok) {
      showToast(res.error || 'Action failed');
      return false;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
    return true;
  };

  const handleRoomLights = async (room: string, state: 'on' | 'off', brightness?: number) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return false;
    }
    const res = await setRoomLights(room, state, brightness);
    if (res.snapshot) setSnapshot(res.snapshot);
    if (typeof brightness === 'number') {
      showToast(`${room}: ${brightness}% (${res.count ?? 0})`);
    } else {
      showToast(`Turned ${state.toUpperCase()} ${res.count ?? 0} lights in ${room === 'ALL' ? 'all rooms' : room}`);
    }
    return res.ok;
  };

  const handleSceneBrightness = async (sceneId: string, brightness: number) => {
    if (activeProfile && !activeProfile.permissions.canManageSmartHome) {
      showToast(
        lang === 'de'
          ? `Profil "${activeProfile.name}" darf Smart Home nicht steuern`
          : `Profile "${activeProfile.name}" cannot control Smart Home`
      );
      return false;
    }
    const res = await setHueSceneBrightnessApi(sceneId, brightness);
    if (!res.ok) {
      showToast(res.error || (lang === 'de' ? 'Szene konnte nicht gedimmt werden' : 'Could not dim the scene'));
      return false;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
    return true;
  };

  const handleBatteryReplaced = async (entityId: string, replaced: boolean) => {
    const res = await setBatteryReplacedApi(entityId, replaced);
    if (!res.ok) {
      showToast(res.error || (lang === 'de' ? 'Batteriestand konnte nicht geändert werden' : 'Could not update the battery'));
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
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

  /** Mirrors a Bring! change the server already saved, so later settings saves don't revert it. */
  const handleBringSettingsChanged = (nextBring: IntegrationSettings['bring'], connected: boolean) => {
    setSettings((prev) =>
      prev
        ? {
            ...prev,
            bring: nextBring,
            configuredSecrets: prev.configuredSecrets
              ? { ...prev.configuredSecrets, bringConnected: connected }
              : prev.configuredSecrets,
          }
        : prev
    );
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
    const profileKey = activeProfile?.id || '__family__';
    // Optimistically update local settings state so S/M/L, presets & reorder react immediately
    setSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        dashboardPrefs: {
          ...prev.dashboardPrefs,
          overviewOrder:
            profileKey === '__family__' && next.order.length > 0
              ? next.order
              : prev.dashboardPrefs?.overviewOrder,
          profileOverviewLayouts: {
            ...(prev.dashboardPrefs?.profileOverviewLayouts ?? {}),
            [profileKey]: next,
          },
        },
      };
    });

    if (!activeProfile && !isAdmin) {
      try {
        localStorage.setItem('oh-guest-overview-layout', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return;
    }

    try {
      const saved = await saveOverviewLayoutApi(next, profileKey);
      setSettings((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          dashboardPrefs: {
            ...prev.dashboardPrefs,
            overviewOrder:
              saved.profileKey === '__family__' && saved.layout.order.length > 0
                ? saved.layout.order
                : prev.dashboardPrefs?.overviewOrder,
            profileOverviewLayouts: {
              ...(prev.dashboardPrefs?.profileOverviewLayouts ?? {}),
              [saved.profileKey]: saved.layout,
            },
          },
        };
      });
    } catch {
      showToast(lang === 'de' ? 'Layout konnte nicht gespeichert werden.' : 'Failed to save layout.');
    }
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

  useEffect(() => {
    const reload = () => void reloadProfileScopedData();
    window.addEventListener(HUB_CHANGED_EVENT, reload);
    return () => window.removeEventListener(HUB_CHANGED_EVENT, reload);
  }, [reloadProfileScopedData]);

  /** Counts profile switches, so a session check started before one cannot undo it. */
  const profileSwitchSeqRef = useRef(0);

  const handleSelectActiveProfile = async (profileId: string | '', pin?: string) => {
    const targetProf = familyProfiles.find((p) => p.id === profileId);
    // The server decides first: without its session the profile has no rights
    profileSwitchSeqRef.current += 1;
    const session = await setSessionProfileApi(profileId, pin).catch(() => null);
    if (profileId && !session?.ok) {
      if (session?.code === 'pin_required' && targetProf) {
        promptProfilePin(targetProf);
        return;
      }
      showToast(
        session?.code === 'pin_locked'
          ? lang === 'de'
            ? 'Zu viele Fehlversuche. Bitte später erneut.'
            : 'Too many attempts. Try again later.'
          : lang === 'de'
            ? 'Anmeldung am Profil fehlgeschlagen.'
            : 'Could not sign in to the profile.'
      );
      return;
    }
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

    // If switching to a profile without admin rights or guest, immediately lock admin mode
    const nextIsAdmin = Boolean(isAdmin && targetProf?.permissions.canAccessAdmin);
    if (!nextIsAdmin && isAdmin) {
      setIsAdmin(false);
    }

    // Redirect cleanly to overview if current tab is not permitted for the newly selected profile (or guest)
    const nextEff = resolveEffectiveProfileModules(targetProf ?? null, nextIsAdmin);
    const tabForbidden =
      (tab === 'admin' && !nextIsAdmin && !targetProf?.permissions.canAccessAdmin) ||
      (tab === 'profile' && !targetProf) ||
      (tab === 'smarthome' && !nextEff.visible.smarthome) ||
      (tab === 'services' && !nextEff.visible.services) ||
      (tab === 'media' && !nextEff.visible.media) ||
      (tab === 'calendars' && !nextEff.visible.calendars) ||
      (tab === 'timetables' && !nextEff.visible.timetables) ||
      (tab === 'transit' && !nextEff.visible.transit) ||
      tab === 'cameras' ||
      (tab === 'todos' && !nextEff.visible.todos) ||
      (tab === 'meals' && !nextEff.visible.meals) ||
      (tab === 'shopping' && !nextEff.visible.shopping) ||
      (tab === 'inventory' && !nextEff.visible.inventory);
    if (tabForbidden) {
      setTab('overview');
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
    void reloadProfileScopedData();
  };

  const familyProfiles = hub.familyProfiles ?? [];
  const activeProfileId = cachedProfileId;
  const storedActiveProfile = familyProfiles.find((p) => p.id === activeProfileId) ?? null;
  // Same rule as on the server: without a PIN, admin/parent profiles only get member rights
  let activeProfile = storedActiveProfile;
  if (storedActiveProfile && !isAdmin) {
    const restricted = restrictPinlessProfile(storedActiveProfile, Boolean(storedActiveProfile.hasPin));
    // The way into the admin area stays visible: it is protected by the admin password anyway
    activeProfile = {
      ...restricted,
      permissions: {
        ...restricted.permissions,
        canAccessAdmin: storedActiveProfile.permissions.canAccessAdmin,
      },
    };
  }

  useEffect(() => {
    document.documentElement.dataset.uiStyle = 'swiss';
  }, []);

  const activeOverviewKey = activeProfile?.id || '__family__';
  const guestSavedLayout = useMemo<ProfileOverviewLayout | null>(() => {
    if (activeProfile || isAdmin) return null;
    try {
      const raw = localStorage.getItem('oh-guest-overview-layout');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ProfileOverviewLayout;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }, [activeProfile, isAdmin]);
  const activeOverviewLayout =
    settings?.dashboardPrefs?.profileOverviewLayouts?.[activeOverviewKey] ??
    guestSavedLayout ?? {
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

  // The server session can end behind the UI's back (PIN changed, profile deleted, long unused).
  // A locked Kiosk keeps showing the profile: falling back to guest would unlock it.
  const syncProfileSession = async () => {
    if (!cachedProfileId || isAdmin || kioskMode) return;
    const seq = profileSwitchSeqRef.current;
    const sessionProfileId = await fetchSessionProfileApi().catch(() => null);
    if (sessionProfileId === null || sessionProfileId === cachedProfileId) return;
    // PIN-less profiles are signed in again silently
    const renewed = await setSessionProfileApi(cachedProfileId).catch(() => null);
    if (seq !== profileSwitchSeqRef.current || !renewed) return;
    if (renewed.ok) {
      void reloadProfileScopedData();
      return;
    }
    setCachedProfileId('');
    setApiSessionContext({ profileId: '', isAdmin: false, chosen: false });
    setTab('overview');
    setProfileGateAdminOnly(false);
    setProfileGateNotice(lang === 'de' ? 'Bitte melde dich erneut an.' : 'Please sign in again.');
    setProfileGateOpen(true);
    void reloadProfileScopedData();
  };
  const syncProfileSessionRef = useRef(syncProfileSession);
  syncProfileSessionRef.current = syncProfileSession;

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void syncProfileSessionRef.current();
    };
    check();
    const interval = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener(ADMIN_REQUIRED_EVENT, check);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener(ADMIN_REQUIRED_EVENT, check);
    };
  }, [cachedProfileId, isAdmin, kioskMode]);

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

  /** Kiosk is locked for the active profile: no admin session and the profile lacks `canExitKiosk`. */
  const isKioskLockedForActiveProfile = () =>
    !isAdmin && Boolean(activeProfile && !activeProfile.permissions.canExitKiosk);

  const promptProfilePin = (target: FamilyProfile) => {
    setPendingPinPrompt({
      profile: target,
      reason: lang === 'de' ? '4-stelligen Profil-PIN eingeben' : 'Enter 4-digit profile PIN',
      onVerified: (pin) => {
        setPendingPinPrompt(null);
        void handleSelectActiveProfile(target.id, pin);
      },
    });
  };

  const requestSelectProfile = (profileId: string | '') => {
    if (!profileId) {
      // In Kiosk mode under a child profile that cannot exit Kiosk, require an admin PIN — or, if no
      // admin profile has a PIN, the admin password (otherwise signing out would bypass the lock).
      if (kioskMode && isKioskLockedForActiveProfile()) {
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
        void openAdminAuthModal(undefined, 'kiosk-sign-out');
        return;
      }
      void handleSelectActiveProfile('');
      return;
    }

    const target = familyProfiles.find((p) => p.id === profileId);
    if (!target) return;

    if (target.hasPin && target.id !== activeProfile?.id) {
      promptProfilePin(target);
      return;
    }
    void handleSelectActiveProfile(target.id);
  };

  const leaveKioskMode = () => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    setKioskMode(false);
  };

  const handleRequestExitKiosk = () => {
    // An active admin session may always leave Kiosk mode
    if (activeProfile && isKioskLockedForActiveProfile()) {
      const pinAdmin = familyProfiles.find((p) => p.role === 'admin' && p.hasPin);
      if (pinAdmin) {
        setPendingPinPrompt({
          profile: pinAdmin,
          reason:
            lang === 'de'
              ? 'Admin-PIN zum Verlassen des Kiosk-Modus'
              : 'Admin PIN required to exit Kiosk mode',
          onVerified: (pin) => {
            setPendingPinPrompt(null);
            // Switch first, so the restricted profile is never shown outside Kiosk mode
            void handleSelectActiveProfile(pinAdmin.id, pin).finally(leaveKioskMode);
          },
        });
        return;
      }
      // No admin profile with a PIN: fall back to the admin password (dialog is rendered outside
      // the hidden main shell, so it is visible in Kiosk mode) and explain why it appears.
      showToast(
        lang === 'de'
          ? `Profil „${activeProfile.displayName}“ darf den Kiosk-Modus nicht verlassen. Zum Beenden Admin-Passwort eingeben.`
          : `Profile "${activeProfile.displayName}" cannot exit Kiosk mode. Enter the admin password to exit.`
      );
      void openAdminAuthModal(undefined, 'exit-kiosk');
      return;
    }
    leaveKioskMode();
  };

  const adminAuthSubtitle =
    authModalPurpose === 'exit-kiosk'
      ? lang === 'de'
        ? 'Admin-Passwort eingeben, um den Kiosk-Modus zu beenden.'
        : 'Enter the admin password to exit Kiosk mode.'
      : authModalPurpose === 'kiosk-sign-out'
        ? lang === 'de'
          ? 'Admin-Passwort eingeben, um das Profil im Kiosk-Modus abzumelden.'
          : 'Enter the admin password to sign out the profile in Kiosk mode.'
        : adminPwdConfigured
          ? t('admin.auth.subtitle')
          : t('admin.auth.setupSubtitle');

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
      if (kioskMode) {
        if (isAdmin || activeProfile?.permissions?.canExitKiosk) {
          setKioskMode(false);
          selectTab('media');
        } else {
          handleRequestExitKiosk();
        }
        return;
      }
      selectTab('media');
    });
    return () => registerOpenMediaView(null);
  }, [kioskMode, isAdmin, activeProfile, registerOpenMediaView]);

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

  // Camera rights as the server sees them: without a PIN even an admin profile has member rights
  const cameraProfile =
    storedActiveProfile && !isAdmin
      ? restrictPinlessProfile(storedActiveProfile, Boolean(storedActiveProfile.hasPin))
      : activeProfile;
  const accessibleCamerasCount = useMemo(() => {
    const camCfg = settings?.cameras;
    if (!camCfg?.enabled) return 0;
    return (camCfg.cameras ?? []).filter(
      (c) => c.enabled && (isAdmin || Boolean(cameraProfile && canProfileViewCamera(c, cameraProfile)))
    ).length;
  }, [settings?.cameras, isAdmin, cameraProfile]);
  const cameraSelected = hasSelectedCamera(settings?.cameras, cameraProfile);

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
    () => resolveEffectiveProfileModules(activeProfile, isAdmin, { cameraSelected }),
    [activeProfile, isAdmin, cameraSelected]
  );

  // Parents and admins see on every page that children wait for an approval
  const openSuggestions = useOpenSuggestionCount(
    effectiveModules.visible.shopping && canReviewShoppingSuggestions(activeProfile, isAdmin),
    `${activeProfile?.id ?? ''}:${isAdmin}`
  );
  const getTabBadge = (id: NavTab): number | undefined =>
    id === 'shopping' && openSuggestions > 0 ? openSuggestions : undefined;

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
      if (item.id === 'cameras') return !v.smarthome && v.cameras && accessibleCamerasCount > 0;
      if (item.id === 'profile') return Boolean(activeProfile);
      return true;
    });
  }, [effectiveModules, activeProfile, accessibleCamerasCount]);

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
            {badge !== undefined && <SuggestionCountBadge count={badge} />}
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
            {badge !== undefined && <SuggestionCountBadge count={badge} />}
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

  const renderPrimaryTabItems = (orientation: 'horizontal' | 'vertical') =>
    classicUi ? renderPrimaryTabItemsClassic(orientation) : renderPrimaryTabItemsSwiss(orientation);

  const renderAdminTabButton = (orientation: 'horizontal' | 'vertical') =>
    classicUi ? renderAdminTabButtonClassic(orientation) : renderAdminTabButtonSwiss(orientation);

  const shellItems: ShellNavItem[] = [
    ...visibleNavItems.map((item) => ({
      id: item.id,
      label: t(item.labelKey),
      icon: item.icon,
      badge: getTabBadge(item.id),
    })),
    ...(isAdmin ? [{ id: 'admin', label: t('nav.admin'), icon: ShieldCheck }] : []),
  ];
  const handleShellSelect = (id: string) => {
    if (id === 'admin') openAdminArea();
    else selectTab(id as NavTab);
  };
  const shellProfiles: ShellProfile[] = familyProfiles.map((prof) => ({
    id: prof.id,
    name: prof.displayName || prof.name,
    avatar: <ProfileAvatar profile={prof} size="md" />,
    color: prof.color,
    openTasks: countProfileTasks(prof, hub.todoLists).open,
    active: activeProfile?.id === prof.id,
  }));
  const shellWeatherLabel = weather
    ? `${Math.round(weather.current.temp)}°`
    : undefined;
  const mainContent = (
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
              {toast && !kioskMode && (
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
                <div role="alert" className="flex items-center gap-2.5 rounded-[2px] border border-rose-500/50 border-l-2 border-l-rose-500 bg-zinc-900 px-4 py-2.5 text-xs text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {toast && !kioskMode && (
                <div role="status" aria-live="polite" className="flex items-center gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-cyan-400 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-200">
                  <Activity className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
                  <span>{toast}</span>
                </div>
              )}
              {isAdmin &&
                snapshot?.scan.warnings.map((w, i) => (
                  <div
                    key={i}
                    role="status"
                    className="flex items-center gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-amber-400 bg-zinc-900 px-4 py-2 text-xs text-amber-300"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                    <span>{w}</span>
                  </div>
                ))}
            </div>
            )
          )}

          <main
            id="onehome-main"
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
                {tab === 'overview' && openSuggestions > 0 && (
                  <SuggestionNotice count={openSuggestions} onOpen={() => selectTab('shopping')} />
                )}
                {tab === 'overview' && (
                  <OverviewView
                    cameraSelected={cameraSelected}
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
                    roomAliases={settings?.dashboardPrefs?.roomNameAliases}
                    roomlessRooms={settings?.roomlessDeviceRooms}
                    history={snapshot.history}
                    initialDrill={smartHomeDrill}
                    isAdmin={isAdmin}
                    activeProfile={activeProfile}
                    accessibleCamerasCount={canViewCameras ? accessibleCamerasCount : 0}
                    onOpenCameraAdminSettings={canAccessAdmin ? () => openAdminArea('settings') : undefined}
                    onAction={handleSmartAction}
                    onRoomLights={handleRoomLights}
                    onActivateScene={handleActivateScene}
                    onSceneBrightness={handleSceneBrightness}
                    onBatteryReplaced={handleBatteryReplaced}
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
                {tab === 'cameras' && canViewCameras && (
                  <CamerasView isAdmin={isAdmin} activeProfile={activeProfile} />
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
                    isAdmin={isAdmin}
                    todoLists={hub.todoLists}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    onSaveTodoLists={handleSaveTodoLists}
                    onTodoListsChanged={(next) => setHub((prev) => ({ ...prev, todoLists: next }))}
                  />
                )}
                {tab === 'meals' && (
                  <MealsRecipesView
                    hub={hub}
                    bring={settings?.bring}
                    bringConnected={Boolean(settings?.configuredSecrets?.bringConnected)}
                    isAdmin={isAdmin}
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
                      bringConnected={Boolean(settings?.configuredSecrets?.bringConnected)}
                      isAdmin={isAdmin}
                      activeProfile={activeProfile}
                      pantryItems={pantryItems}
                      canViewShopping={effectiveModules.visible.shopping}
                      canViewInventory={effectiveModules.visible.inventory}
                      initialSubTab={tab === 'inventory' ? 'inventory' : undefined}
                      onSaveHub={handleSaveHub}
                      onShoppingSynced={(patch) => setHub((prev) => ({ ...prev, ...patch }))}
                      onBringSettingsChanged={handleBringSettingsChanged}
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
                    onBringSettingsChanged={handleBringSettingsChanged}
                    onUpdateAppearance={handleUpdateAppearance}
                  />
                )}
              </>
            )}
          </main>
          </div>
  );

  return (
    <I18nContext.Provider value={i18nValue}>
      {kioskMode && snapshot && (
        <KioskView
          key={activeProfile?.id || 'family'}
          snapshot={snapshot}
          weather={weather}
          transitFeed={transitFeed}
          hub={hub}
          profiles={familyProfiles}
          activeProfile={activeProfile}
          showNetworkStats={!effectiveModules.isGuest}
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
            if (isAdmin || activeProfile?.permissions?.canExitKiosk) {
              setKioskMode(false);
              selectTab('media');
            } else {
              handleRequestExitKiosk();
            }
          }}
          onRequestSelectProfile={requestSelectProfile}
          onOpenUpdateModal={() => setUpdateModalOpen(true)}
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
              ? 'flex min-h-screen flex-col text-slate-100'
              : classicUi
                ? 'flex min-h-screen flex-col text-slate-100'
                : 'flex min-h-screen flex-col bg-zinc-950 text-zinc-100'
        }
      >
        {shellActive ? (
          <AppShell
            shell={layoutShell}
            items={shellItems}
            activeId={tab}
            onSelect={handleShellSelect}
            title={activeTitle}
            clock={daylightClock}
            weather={weather}
            weatherLabel={shellWeatherLabel}
            profileName={activeProfile?.displayName || (lang === 'de' ? 'Familie' : 'Family')}
            drawer={layoutDrawer}
            deviceClass={layoutDeviceClass}
            lang={lang === 'de' ? 'de' : 'en'}
            onOpenProfile={() => (activeProfile ? setProfileEditOpen(true) : setProfileGateOpen(true))}
            onOpenSettings={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
            onOpenQuickAction={() => setPaletteOpen(true)}
            profiles={shellProfiles}
            onSelectProfile={requestSelectProfile}
          >
            {mainContent}
          </AppShell>
        ) : (
        <>
        {/* Global Persistent Top Shell (Daylight Pastel Light/Dark / Classic / Swiss Grid) */}
        {isDaylightPastel ? (
          <header className="oh-header sticky top-0 z-40 border-b border-slate-800/90 backdrop-blur-md">
            <div className="mx-auto flex max-w-[1780px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
              {/* Left: Mobile drawer button + OneHome Logo (Update/Info) + HH:MM | Name/Familie */}
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
                  aria-expanded={mobileNavOpen}
                  className="oh-mobile-trigger shrink-0 rounded-xl border border-slate-800 bg-slate-900 text-slate-200 shadow-xs transition hover:border-cyan-500/50 hover:text-white"
                >
                  <Menu className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setUpdateModalOpen(true)}
                  title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
                  className="flex min-h-[40px] items-center gap-2 rounded-2xl px-1.5 text-left transition hover:bg-slate-800/40"
                >
                  <span className="oh-avatar-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 shadow-xs">
                    <Activity className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold tracking-tight text-slate-100 sm:text-base">
                        OneHome
                      </span>
                      <span className="hidden text-[11px] text-slate-400 2xl:inline">
                        ... just another Family Hub
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-400">
                      <span className="font-mono font-semibold tabular-nums text-slate-200">
                        {daylightClock}
                      </span>
                      <span className="text-slate-600">|</span>
                      <span className="truncate font-medium text-slate-300">
                        {activeProfile?.displayName || (lang === 'de' ? 'Familie' : 'Family')}
                      </span>
                    </div>
                  </div>
                </button>
                <span className="hidden rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-300 xl:inline-flex">
                  {activeTitle}
                </span>
              </div>

              {/* Right: Sun/Moon/Auto + Family Profile Avatars + Kiosk + Settings Gear */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {/* Sun / Moon / Auto Color Mode Toggle */}
                <button
                  type="button"
                  onClick={cycleColorMode}
                  title={
                    lang === 'de'
                      ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'Auto / System'} (Klick zum Wechseln)`
                      : `Color Mode: ${colorMode} (click to switch)`
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                >
                  <ColorModeIcon className="h-4 w-4 text-amber-400" />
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

                {familyProfiles.length > 0 && (
                  <div className="hidden items-center gap-2 sm:flex">
                    {familyProfiles.map((prof) => {
                      const isCurrent = activeProfile?.id === prof.id;
                      let assignedTotal = 0;
                      let assignedDone = 0;
                      for (const list of hub.todoLists ?? []) {
                        const listAssigned = (prof.assignedTodoListIds ?? []).includes(list.id);
                        for (const it of list.items) {
                          const ids = it.assignedUserIds?.length
                            ? it.assignedUserIds
                            : it.assignedToProfileId
                              ? [it.assignedToProfileId]
                              : [];
                          const belongs = ids.length > 0 ? ids.includes(prof.id) : listAssigned;
                          if (!belongs) continue;
                          assignedTotal += 1;
                          const userCompletion = it.completionsByUser?.[prof.id];
                          const isDone =
                            it.done ||
                            userCompletion?.status === 'done' ||
                            userCompletion?.status === 'pending_approval';
                          if (isDone) assignedDone += 1;
                        }
                      }
                      const progressRatio = assignedTotal > 0 ? assignedDone / assignedTotal : 0;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => (isCurrent ? setProfileEditOpen(true) : requestSelectProfile(prof.id))}
                          title={`${prof.displayName}${assignedTotal > 0 ? ` (${assignedDone}/${assignedTotal})` : ''}`}
                          className={`relative inline-flex items-center justify-center rounded-full transition ${
                            isCurrent
                              ? 'scale-105 ring-2 ring-cyan-400/70 ring-offset-2 ring-offset-slate-900'
                              : 'opacity-85 hover:opacity-100'
                          }`}
                        >
                          <ProfileAvatar profile={prof} size="md" progress={progressRatio} />
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Kiosk Mode */}
                <button
                  type="button"
                  onClick={() => setKioskMode(true)}
                  title={t('action.kiosk')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                >
                  <Maximize2 className="h-4 w-4 text-slate-400" />
                  <span className="hidden md:inline">{t('action.kiosk')}</span>
                </button>

                {/* Settings / Profile Gear */}
                <button
                  type="button"
                  onClick={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
                  title={lang === 'de' ? 'Einstellungen, Sprache & Design' : 'Settings, Language & Design'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-cyan-500/50 hover:text-white"
                >
                  <Settings className="h-4 w-4" />
                </button>

                {(activeProfile || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleLogout()}
                    title={lang === 'de' ? 'Abmelden' : 'Logout'}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/20"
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
                onClick={() => setUpdateModalOpen(true)}
                title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110"
              >
                <Activity className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="min-w-0 text-left"
              >
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                    OneHome
                  </span>
                  <span className="hidden text-[11px] text-slate-400 xl:inline">
                    ... just another Family Hub
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="font-medium text-slate-300">{activeTitle}</span>
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {/* Quick Color Mode Toggle (Sun / Moon / Auto) */}
              <button
                type="button"
                onClick={cycleColorMode}
                title={
                  lang === 'de'
                    ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'System / Auto'} (Klick zum Wechseln)`
                    : `Color Mode: ${colorMode} (click to switch)`
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
              >
                <ColorModeIcon className="h-4 w-4 text-cyan-400" />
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

              {/* Kiosk Mode */}
              <button
                type="button"
                onClick={() => setKioskMode(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.kiosk')}</span>
              </button>

              {/* Settings Gear Icon */}
              <button
                type="button"
                onClick={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
                title={lang === 'de' ? 'Einstellungen, Sprache & Design' : 'Settings, Language & Design'}
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
              >
                <Settings className="h-4 w-4" />
              </button>

              {/* Unified Logout Button (Classic) */}
              {(activeProfile || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  title={lang === 'de' ? 'Abmelden (Profil & Admin zurücksetzen)' : 'Logout (Reset Profile & Admin)'}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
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
                onClick={() => setUpdateModalOpen(true)}
                title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-amber-500/60 bg-zinc-900 text-amber-400 transition-colors hover:bg-amber-500 hover:text-zinc-950"
              >
                <Activity className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="min-w-0 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-semibold tracking-wider text-zinc-100 uppercase">
                    OneHome
                  </span>
                  <span className="hidden h-3 w-px bg-zinc-800 sm:inline-block" />
                  <span className="hidden truncate text-[11px] font-medium tracking-wide text-zinc-400 sm:inline">
                    {activeTitle}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-400">
                  <span className="truncate font-medium text-zinc-400">
                    ... just another Family Hub
                  </span>
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Quick Color Mode Toggle (Sun / Moon / Auto) */}
              <button
                type="button"
                onClick={cycleColorMode}
                title={
                  lang === 'de'
                    ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'System / Auto'}`
                    : `Color Mode: ${colorMode}`
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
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

              {/* Kiosk Mode */}
              <button
                type="button"
                onClick={() => setKioskMode(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.kiosk')}</span>
              </button>

              {/* Settings Gear Icon */}
              <button
                type="button"
                onClick={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
                title={lang === 'de' ? 'Einstellungen, Sprache & Design' : 'Settings, Language & Design'}
                className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-[2px] border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <Settings className="h-4 w-4" />
              </button>

              {/* Unified Logout Button (Swiss) */}
              {(activeProfile || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  title={lang === 'de' ? 'Abmelden (Profil & Admin zurücksetzen)' : 'Logout (Reset Profile & Admin)'}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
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
                        {badge !== undefined && <SuggestionCountBadge count={badge} className="absolute top-1.5 right-1.5" />}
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
          {mainContent}
        </div>
        </>
        )}


        <CommandPalette
          open={paletteOpen}
          snapshot={snapshot}
          isAdmin={isAdmin}
          activeProfile={activeProfile}
          effectiveModules={effectiveModules}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(nextTab) => {
            if (kioskMode) {
              if (!isAdmin && !activeProfile?.permissions?.canExitKiosk) {
                handleRequestExitKiosk();
                return;
              }
              setKioskMode(false);
            }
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
        inert={!mobileNavOpen ? true : undefined}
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
                  {badge !== undefined && <SuggestionCountBadge count={badge} />}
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

            {activeProfile && (
              <>
                <div className="my-2 border-t border-slate-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    selectTab('profile');
                    setMobileNavOpen(false);
                  }}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    tab === 'profile'
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <ProfileAvatar profile={activeProfile} size="xs" />
                  <span>{lang === 'de' ? 'Mein Profil' : 'My Profile'}</span>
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
                          <ProfileAvatar profile={prof} size="xs" />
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
                  void setSessionProfileApi('');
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

      {/* Password-Protected Admin Unlock / First-Time Setup Modal — rendered outside the main shell so it
          stays visible in Kiosk mode (the shell is hidden there; also used as Kiosk-exit fallback) */}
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
                  {adminAuthSubtitle}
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
          <Dialog
            onClose={() => setAuthModalOpen(false)}
            ariaLabelledBy="admin-auth-modal-title"
            backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            panelClassName="w-full max-w-sm rounded-[2px] border border-zinc-700 bg-zinc-900 p-6 shadow-none"
          >
            <div className="flex items-center gap-3 border-b border-zinc-800 pb-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-[2px] border border-amber-500/50 bg-zinc-950 text-amber-400">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="admin-auth-modal-title" className="text-sm font-semibold tracking-tight text-zinc-100">
                  {adminPwdConfigured ? t('admin.auth.title') : t('admin.auth.setupTitle')}
                </h3>
                <p className="text-[11px] text-zinc-400">
                  {adminAuthSubtitle}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="admin-auth-password" className="mb-1.5 block text-xs font-medium tracking-wider text-zinc-400 uppercase">
                  {t('admin.auth.password')}
                </label>
                <input
                  id="admin-auth-password"
                  type="password"
                  autoFocus
                  aria-invalid={Boolean(pwdError)}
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
                  <label htmlFor="admin-auth-password-confirm" className="mb-1.5 block text-xs font-medium tracking-wider text-zinc-400 uppercase">
                    {t('admin.auth.confirmPassword')}
                  </label>
                  <input
                    id="admin-auth-password-confirm"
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

              {pwdError && <p role="alert" className="font-mono text-xs text-rose-400">{pwdError}</p>}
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
          </Dialog>
        )
      )}

      {/* Kiosk-mode toast: the main shell (and its toast area) is hidden while Kiosk mode is active */}
      {kioskMode && toast && (
        <div
          role="status"
          aria-live="polite"
          data-kiosk-toast
          className="fixed bottom-6 left-1/2 z-[60] flex max-w-[min(92vw,40rem)] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-4 py-3 text-sm text-cyan-100 shadow-2xl"
        >
          <Activity className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
          <span>{toast}</span>
        </div>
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
      <ProfileSelfEditModal
        open={profileEditOpen}
        profile={activeProfile}
        onClose={() => setProfileEditOpen(false)}
        onProfilesChanged={handleProfilesChanged}
        onOpenPersonalSettings={() => selectTab('profile')}
      />

      {/* OneHome Version & GitHub System Update Modal (No Backdrop Close) */}
      <SystemUpdateModal
        open={updateModalOpen}
        isAdmin={isAdmin && !kioskMode}
        onClose={() => setUpdateModalOpen(false)}
        onRequestAdminUnlock={handleOpenAdminProfilePrompt}
      />
    </I18nContext.Provider>
  );
}
