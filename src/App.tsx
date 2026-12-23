import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canReviewShoppingSuggestions,
  canViewFamilyInKiosk,
  resolveEffectiveProfileModules,
  canProfileViewCamera,
  hasSelectedCamera,
  restrictPinlessProfile,
} from '@shared/profilePermissions';
import { smartHomeRoomOptions } from '@shared/smartHomeRooms';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  CheckSquare,
  Eraser,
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
  Network,
  Plug,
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
  KioskMediaItem,
  KioskModuleConfig,
  NavLayout,
  NetworkSnapshot,
  ProfileOverviewLayout,
  ServiceKind,
  SmartHomeActionRequest,
  TodoList,
  TransitFeedSnapshot,
  WeatherForecastData,
} from '@shared/types';
import {
  activateHueSceneApi,
  fetchAdminAuthStatusApi,
  fetchHubDataApi,
  fetchKioskMediaApi,
  fetchSettings,
  fetchSnapshot,
  fetchSystemUpdateStatusApi,
  fetchTransitAlertsApi,
  fetchWeatherApi,
  heartbeatAdminSessionApi,
  loadClientSession,
  logoutAdminSessionApi,
  ADMIN_REQUIRED_EVENT,
  requestStepUp,
  resetStepUpApi,
  SESSION_CHANGED_EVENT,
  HUB_CHANGED_EVENT,
  KIOSK_MEDIA_CHANGED_EVENT,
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
  clearDeviceAppearanceOverrides,
  getInitialColorMode,
  getInitialDesignPreset,
  getInitialNavLayout,
  hasDeviceAppearanceOverrides,
  normalizeColorMode,
  normalizeDesignPreset,
  normalizeNavLayout,
  persistNavPrefsToStorage,
  readDeviceAppearanceOverrides,
  resolveEffectiveAppearance,
  saveDeviceAppearanceOverrides,
  type DeviceAppearanceOverrides,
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
import { KitchenTimerDialog, KitchenTimerFloating } from './components/KitchenTimerFloating';
import { useMediaPlayback } from './context/MediaPlaybackContext';
import { AgentPanel } from './components/AgentPanel';
import { AgentWakeSlot } from './components/AgentWakeSlot';
import { MealsRecipesView } from './components/MealsRecipesView';
import { MyProfileView } from './components/MyProfileView';
import { StepUpDialog } from './components/StepUpDialog';
import { AdminPinUnlock } from './components/AdminPinUnlock';
import { CamerasView } from './components/CamerasView';
import { PinPadModal, ProfileAvatar, ProfileSwitcher } from './components/ProfileSwitcher';
import { ProfileGateModal } from './components/ProfileGateModal';
import { PantryShoppingView } from './components/PantryShoppingView';
import { SuggestionCountBadge, SuggestionNotice } from './components/SuggestionBadges';
import { useOpenSuggestionCount } from './useOpenSuggestionCount';
import { fetchInventoryApi } from './api';
import type { PantryItem } from '@shared/types';
import { AdminCenterView } from './components/AdminCenterView';
import { resolveAdminTarget, type AdminSection } from './adminSections';
import { CommandPalette } from './components/CommandPalette';
import AppShell from './components/shells/AppShell';
import { HeaderWeatherPill } from './components/shells/ShellHeader';
import WeatherOverlay from './components/shells/WeatherOverlay';
import type { ShellNavItem, ShellProfile } from './components/shells/shellTypes';
import { useLayoutConfig } from './context/LayoutConfigContext';
import { countProfileTasks } from './profileTasks';
import { KioskView } from './components/KioskView';
import { resolveTimeZone } from '@shared/timeZone';
import { ScreensaverKioskView } from './components/ScreensaverKioskView';
import { SleepModeOverlay } from './components/SleepModeOverlay';
import { SystemRestartDialog } from './components/SystemRestartDialog';
import { SystemUpdateModal } from './components/SystemUpdateModal';
import { ProfileMenu } from './components/ProfileMenu';
import { ChildProfilesView } from './components/ChildProfilesView';
import { Dialog } from './components/ui/Dialog';
import { OneHomeMark, OneHomeWordmark } from './components/ui/OneHomeLogo';
import { DeviceAppearanceMenu } from './components/DeviceAppearanceMenu';
import { canControlWallDisplay, isFullyKioskUserAgent } from '../shared/wallDisplay';
import {
  fetchDisplayPairing,
  fetchSleepPausedUntil,
  reportSleepInhibit,
  setSleepSchedulePaused,
  setWallDisplaySleep,
} from './wallDisplayApi';
import { useKitchenTimers } from './context/KitchenTimerContext';
import { isMediaPlaying, kioskTimers } from './kioskActivity';
import { SLEEP_PAUSE_MS, normalizeKioskSleepSchedule, shouldActivateSleepMode } from '@shared/kioskSleep';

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

// Admincenter: fünf Bereiche (alte Bereichs-IDs bleiben als Sprungziel gültig, siehe adminSections.ts)
const ADMIN_SUB_ITEMS: Array<{
  id: AdminSection;
  labelKey: TranslationKey;
  icon: typeof Settings;
}> = [
  { id: 'users', labelKey: 'nav.adminUsers', icon: Users },
  { id: 'integrations', labelKey: 'nav.adminIntegrations', icon: Plug },
  { id: 'network', labelKey: 'nav.adminNetwork', icon: Network },
  { id: 'maintenance', labelKey: 'nav.adminMaintenance', icon: Eraser },
  { id: 'security', labelKey: 'nav.adminSecurity', icon: Lock },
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
  const [hasDeviceOverride, setHasDeviceOverride] = useState<boolean>(() => hasDeviceAppearanceOverrides());
  const isCardBoard = designPreset === 'card_board';
  const isClassic = designPreset === 'classic';
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [screensaverOpen, setScreensaverOpen] = useState(false);
  /** Anker des Profilmenüs (Profilfoto bzw. Profil-Pille); null = zu. */
  const [profileMenuAnchor, setProfileMenuAnchor] = useState<HTMLElement | null>(null);
  const [familyAllView, setFamilyAllViewState] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('oh-family-all-view') === '1';
    } catch {
      return false;
    }
  });
  const setFamilyAllView = useCallback((next: boolean) => {
    setFamilyAllViewState(next);
    try {
      if (next) sessionStorage.setItem('oh-family-all-view', '1');
      else sessionStorage.removeItem('oh-family-all-view');
    } catch {
      // ignore storage error
    }
  }, []);
  const {
    drawer: layoutDrawer,
    deviceClass: layoutDeviceClass,
  } = useLayoutConfig();
  const [daylightClock, setDaylightClock] = useState<string>(() =>
    new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  );
  useEffect(() => {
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
  }, [lang]);
  const [navLayout, setNavLayout] = useState<NavLayout>(() => getInitialNavLayout());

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
  const [headerWeatherOpen, setHeaderWeatherOpen] = useState(false);
  const [kioskMediaItems, setKioskMediaItems] = useState<KioskMediaItem[]>([]);
  const [manualSleep, setManualSleep] = useState(false);
  const [sleepWokeUntilMs, setSleepWokeUntilMs] = useState<number | null>(null);
  const [sleepActive, setSleepActive] = useState(false);
  const [restartDialogOpen, setRestartDialogOpen] = useState(false);
  const [restartDialogMode, setRestartDialogMode] = useState<'choose' | 'confirm-server'>('choose');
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
    playPrevious: mediaPlayPrevious,
    playNext: mediaPlayNext,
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
      const overrides = readDeviceAppearanceOverrides();
      const resolved = resolveEffectiveAppearance(cfg.dashboardPrefs, overrides);
      setDesignPreset(resolved.designPreset);
      setColorMode(resolved.colorMode);
      setNavLayout(resolved.navLayout);
      setHasDeviceOverride(Object.keys(overrides).length > 0);
      applyThemeToDocument(resolved.designPreset, resolved.colorMode);
      persistNavPrefsToStorage(resolved.navLayout);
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
    } catch {
      // Without the rights (401/403) or offline the last feed stays
    } finally {
      setTransitRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    void loadAuxData();
  }, [loadSnapshot, loadAuxData]);

  // Load kiosk screensaver images on startup and whenever the library changes
  useEffect(() => {
    let active = true;
    const loadMedia = () => {
      void fetchKioskMediaApi(false)
        .then((res) => {
          if (active && res.ok && Array.isArray(res.items)) setKioskMediaItems(res.items);
        })
        .catch(() => {
          // ignore transient errors
        });
    };
    loadMedia();
    window.addEventListener(KIOSK_MEDIA_CHANGED_EVENT, loadMedia);
    return () => {
      active = false;
      window.removeEventListener(KIOSK_MEDIA_CHANGED_EVENT, loadMedia);
    };
  }, []);

  // Scheduled & manual sleep mode (deep-black screen-off overlay)
  const sleepSchedule = useMemo(
    () => normalizeKioskSleepSchedule(settings?.dashboardPrefs?.kioskSleepSchedule),
    [settings?.dashboardPrefs?.kioskSleepSchedule]
  );

  // "3 Stunden Ruhe": server-held pause of the schedule (all devices share it), refreshed regularly
  const [sleepPausedUntilMs, setSleepPausedUntilMs] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void fetchSleepPausedUntil().then((v) => alive && setSleepPausedUntilMs(v));
    load();
    const id = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // Sleep inhibitor: a running/ringing timer, the recipe view or playing music keep the schedule from sleeping
  const { timers: sleepTimers, nowMs: sleepNowMs } = useKitchenTimers();
  const sleepInhibited =
    kioskTimers(sleepTimers, sleepNowMs).length > 0 || tab === 'meals' || isMediaPlaying(mediaPlayback);
  const sleepInhibitedRef = useRef(false);
  sleepInhibitedRef.current = sleepInhibited;

  useEffect(() => {
    const evaluate = () => {
      setSleepActive(
        shouldActivateSleepMode(sleepSchedule, new Date(), sleepWokeUntilMs, manualSleep, {
          pausedUntilMs: sleepPausedUntilMs,
          inhibited: sleepInhibited,
        })
      );
    };
    evaluate();
    const id = window.setInterval(evaluate, 15_000);
    return () => window.clearInterval(id);
  }, [sleepSchedule, sleepWokeUntilMs, manualSleep, sleepPausedUntilMs, sleepInhibited]);

  // Tell the server (it switches the real wall display) while this client is busy; heartbeat, then a short buffer
  useEffect(() => {
    // Only the wall display itself or a controlling profile speaks for the display (a phone timer must not hold it awake)
    if (!sleepInhibited || !(kioskMode || isFullyKioskUserAgent(navigator.userAgent) || wallDisplayAllowedRef.current)) return;
    void reportSleepInhibit(true);
    const id = window.setInterval(() => void reportSleepInhibit(true), 60_000);
    return () => {
      window.clearInterval(id);
      void reportSleepInhibit(false);
    };
  }, [sleepInhibited, kioskMode]);

  // Sensitive areas drop their confirmation when the display goes to sleep; everyday views stay open without a PIN
  useEffect(() => {
    if (!sleepActive) return;
    void resetStepUpApi();
    setTab((t) => (t === 'children' ? 'overview' : t));
  }, [sleepActive]);

  const handleToggleSleepPause = useCallback(async () => {
    const paused = !(sleepPausedUntilMs !== null && sleepPausedUntilMs > Date.now());
    const res = await setSleepSchedulePaused(paused);
    if (res.ok) setSleepPausedUntilMs(res.pausedUntil);
  }, [sleepPausedUntilMs]);

  useEffect(() => {
    if (sleepActive) document.documentElement.setAttribute('data-sleep-mode', 'true');
    else document.documentElement.removeAttribute('data-sleep-mode');
    return () => document.documentElement.removeAttribute('data-sleep-mode');
  }, [sleepActive]);

  // With Fully Kiosk configured the same sleep mode also switches the wall display (server side, once per change).
  // The black overlay always works on its own; a refused or failed display command never affects it.
  const wallDisplayAllowedRef = useRef(false);

  const handleEnterSleepMode = useCallback(() => {
    setSleepWokeUntilMs(null);
    setManualSleep(true);
    setSleepActive(true);
    if (wallDisplayAllowedRef.current) void setWallDisplaySleep(true);
  }, []);

  const handleWakeFromSleep = useCallback(() => {
    const graceMs = (sleepSchedule.wakeGraceMinutes ?? 5) * 60_000;
    setManualSleep(false);
    setSleepWokeUntilMs(Date.now() + graceMs);
    setSleepActive(false);
    // Only a wake on the wall display itself wakes the wall display (a tap on an iPad must not)
    const onWallDisplay = kioskMode || isFullyKioskUserAgent(navigator.userAgent);
    if (wallDisplayAllowedRef.current && onWallDisplay) void setWallDisplaySleep(false);
  }, [sleepSchedule.wakeGraceMinutes, kioskMode]);

  const handleOpenRestartDialog = useCallback((mode: 'choose' | 'confirm-server' = 'choose') => {
    setRestartDialogMode(mode);
    setRestartDialogOpen(true);
  }, []);

  // Lightweight update badge check on startup and every 30 minutes (paused while sleeping)
  useEffect(() => {
    if (sleepActive) return;
    let active = true;
    const probe = () => {
      void fetchSystemUpdateStatusApi()
        .then((res) => {
          if (active) setUpdateAvailable(Boolean(res?.updateAvailable));
        })
        .catch(() => {
          // ignore offline / local-only check errors
        });
    };
    probe();
    const id = window.setInterval(probe, 30 * 60_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [sleepActive]);

  // Screensaver Kiosk auto-activation after configurable idle minutes
  const kioskIdleMinutes = settings?.dashboardPrefs?.kioskIdleMinutes ?? 5;

  // "3 Stunden Ruhe" for the automatic screensaver: per device (localStorage), same toggle as the sleep schedule
  const SCREENSAVER_PAUSE_KEY = 'onehome_screensaver_pause_until';
  const [screensaverPausedUntilMs, setScreensaverPausedUntilMs] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem(SCREENSAVER_PAUSE_KEY));
      return Number.isFinite(v) && v > Date.now() ? v : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (screensaverPausedUntilMs === null) return;
    const id = window.setTimeout(() => setScreensaverPausedUntilMs(null), Math.max(0, screensaverPausedUntilMs - Date.now()) + 50);
    return () => window.clearTimeout(id);
  }, [screensaverPausedUntilMs]);
  const handleToggleScreensaverPause = useCallback(() => {
    const next = screensaverPausedUntilMs !== null && screensaverPausedUntilMs > Date.now() ? null : Date.now() + SLEEP_PAUSE_MS;
    try {
      if (next === null) localStorage.removeItem(SCREENSAVER_PAUSE_KEY);
      else localStorage.setItem(SCREENSAVER_PAUSE_KEY, String(next));
    } catch {
      // storage unavailable: the pause then only lasts for this page
    }
    setScreensaverPausedUntilMs(next);
  }, [screensaverPausedUntilMs]);

  useEffect(() => {
    if (!kioskIdleMinutes || kioskIdleMinutes <= 0) return;
    if (screensaverOpen || kioskMode || profileGateOpen || sleepActive || screensaverPausedUntilMs !== null) return;
    let timer: number | null = null;
    const resetTimer = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setScreensaverOpen(true);
      }, kioskIdleMinutes * 60_000);
    };
    resetTimer();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
    for (const ev of events) window.addEventListener(ev, resetTimer, { passive: true });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, resetTimer);
    };
  }, [kioskIdleMinutes, screensaverOpen, kioskMode, profileGateOpen, sleepActive, screensaverPausedUntilMs]);

  // The live stream keeps the rights it was opened with: reopen it after every sign-in or sign-out
  const [sessionEpoch, setSessionEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setSessionEpoch((n) => n + 1);
    window.addEventListener(SESSION_CHANGED_EVENT, bump);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, bump);
  }, []);

  // Transit data needs a session (401/403 otherwise): load it again with the new rights
  useEffect(() => {
    if (sessionEpoch === 0) return;
    let cancelled = false;
    fetchTransitAlertsApi(false)
      .then((tr) => {
        if (!cancelled) setTransitFeed(tr);
      })
      .catch(() => {
        if (!cancelled) setTransitFeed(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionEpoch]);

  // This device is a paired wall display: without a profile it shows the read-only "Familie" view
  const [displayPaired, setDisplayPaired] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void fetchDisplayPairing().then((r) => {
      if (!cancelled) setDisplayPaired(r.paired);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionEpoch]);

  useEffect(() => {
    if (sleepActive) return;
    const es = new EventSource('/api/events');
    const hubChanged = () => {
      window.dispatchEvent(new Event(HUB_CHANGED_EVENT));
      window.dispatchEvent(new Event(SHOPPING_SUGGESTIONS_CHANGED_EVENT));
    };
    const kioskMediaChanged = () => {
      window.dispatchEvent(new Event(KIOSK_MEDIA_CHANGED_EVENT));
    };
    es.addEventListener('hub-changed', hubChanged);
    es.addEventListener('kiosk-media-changed', kioskMediaChanged);
    // A reconnect (sleeping tablet, server restart) may have missed signals
    let connected = false;
    es.addEventListener('open', () => {
      if (connected) {
        hubChanged();
        kioskMediaChanged();
      }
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
  }, [sessionEpoch, sleepActive]);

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

  /**
   * Gerätebezogene Ansichts-/Shell-Wahl: speichert ausschließlich im localStorage dieses Browsers,
   * erfordert keinen Admin-Zugang und überschreibt keine anderen Geräte.
   */
  const handleUpdateDeviceAppearance = useCallback(
    (patch: DeviceAppearanceOverrides) => {
      const savedOverrides = saveDeviceAppearanceOverrides(patch);
      const resolved = resolveEffectiveAppearance(settings?.dashboardPrefs, savedOverrides);
      setDesignPreset(resolved.designPreset);
      setColorMode(resolved.colorMode);
      setNavLayout(resolved.navLayout);
      setHasDeviceOverride(Object.keys(savedOverrides).length > 0);
      applyThemeToDocument(resolved.designPreset, resolved.colorMode);
      persistNavPrefsToStorage(resolved.navLayout);
    },
    [settings?.dashboardPrefs]
  );

  const handleResetDeviceAppearance = useCallback(() => {
    clearDeviceAppearanceOverrides();
    const resolved = resolveEffectiveAppearance(settings?.dashboardPrefs, {});
    setDesignPreset(resolved.designPreset);
    setColorMode(resolved.colorMode);
    setNavLayout(resolved.navLayout);
    setHasDeviceOverride(false);
    applyThemeToDocument(resolved.designPreset, resolved.colorMode);
    persistNavPrefsToStorage(resolved.navLayout);
  }, [settings?.dashboardPrefs]);

  /**
   * Globaler Admin-Fallback-Standard für neue Geräte (SettingsView).
   * Geräte mit eigener lokaler Auswahl behalten ihre lokale Einstellung.
   */
  const handleUpdateServerAppearanceDefaults = useCallback(
    async (patch: {
      designPreset?: DesignPreset;
      colorMode?: ColorMode;
      navLayout?: NavLayout;
    }) => {
      const current = settings ?? (await fetchSettings().catch(() => null));
      if (!current) return;
      const safePreset = normalizeDesignPreset(patch.designPreset ?? current.dashboardPrefs?.designPreset);
      const safeMode = normalizeColorMode(patch.colorMode ?? current.dashboardPrefs?.colorMode);
      const safeNav = normalizeNavLayout(patch.navLayout ?? current.dashboardPrefs?.navLayout);
      const saved = await saveSettings({
        ...current,
        dashboardPrefs: {
          ...current.dashboardPrefs,
          designPreset: safePreset,
          colorMode: safeMode,
          navLayout: safeNav,
        },
      }).catch(() => null);
      if (saved) {
        setSettings(saved);
        const overrides = readDeviceAppearanceOverrides();
        const resolved = resolveEffectiveAppearance(saved.dashboardPrefs, overrides);
        setDesignPreset(resolved.designPreset);
        setColorMode(resolved.colorMode);
        setNavLayout(resolved.navLayout);
        setHasDeviceOverride(Object.keys(overrides).length > 0);
        applyThemeToDocument(resolved.designPreset, resolved.colorMode);
        persistNavPrefsToStorage(resolved.navLayout);
      }
    },
    [settings]
  );

  const cycleColorMode = () => {
    const order: ColorMode[] = ['light', 'dark', 'system'];
    const next = order[(order.indexOf(colorMode) + 1) % order.length];
    handleUpdateDeviceAppearance({ colorMode: next });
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
    async (password: string, pin?: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await unlockAdminApi(password, pin);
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
    const enter = () => {
      setEmbeddedTarget(null);
      if (targetSection) setAdminSection(targetSection);
      setTab('admin');
    };
    // An open admin session is not enough to enter the admin center: unless the password/PIN was
    // entered a moment ago, ask again (switching between admin sections never asks).
    if (!isAdmin || tab === 'admin') {
      enter();
      return;
    }
    void (async () => {
      const status = await fetchAdminAuthStatusApi().catch(() => null);
      if (status && (status.stepUpSeconds ?? 0) <= 0 && !(await requestStepUp())) return;
      enter();
    })();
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

  /** What happens after a successful unlock from the auth dialog (password or PIN). */
  const finishAdminUnlock = async () => {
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
      await finishAdminUnlock();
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
    const overrides = readDeviceAppearanceOverrides();
    const resolved = resolveEffectiveAppearance(saved.dashboardPrefs, overrides);
    setDesignPreset(resolved.designPreset);
    setColorMode(resolved.colorMode);
    setNavLayout(resolved.navLayout);
    setHasDeviceOverride(Object.keys(overrides).length > 0);
    applyThemeToDocument(resolved.designPreset, resolved.colorMode);
    persistNavPrefsToStorage(resolved.navLayout);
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

  // A task tapped in the calendar continues in the task view
  const [openTaskRequest, setOpenTaskRequest] = useState<{ listId: string; itemId: string } | null>(null);

  const handleSaveTodoLists = async (todoLists: TodoList[]) => {
    await handleSaveHub({ todoLists });
  };

  /** "Kinderprofile verwalten" always asks for the password/PIN again, even in an open admin/parent session. */
  const openChildProfiles = async () => {
    await resetStepUpApi();
    if (!(await requestStepUp())) return;
    selectTab('children');
  };

  // Leaving the child management drops the confirmation again
  useEffect(() => {
    if (tab !== 'children') return;
    return () => void resetStepUpApi();
  }, [tab]);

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
    setFamilyAllView(false);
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
      tab === 'children' ||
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

  // Wall display (Fully Kiosk) control: admin session or admin/parent with PIN; the server decides again
  const wallDisplayAllowed = canControlWallDisplay(activeProfile, isAdmin);
  wallDisplayAllowedRef.current = wallDisplayAllowed;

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
    setFamilyAllView(false);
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

  const familyAllSnapshot = useMemo<NetworkSnapshot | null>(() => {
    if (!snapshot) return null;
    if (!snapshot.familyCalendarData) return snapshot;
    return {
      ...snapshot,
      calendarSources: snapshot.familyCalendarData.calendarSources,
      calendarEvents: snapshot.familyCalendarData.calendarEvents,
      webUntisData: snapshot.familyCalendarData.webUntisData,
    };
  }, [snapshot]);

  const canToggleFamilyAllView = Boolean((activeProfile || isAdmin) && familyProfiles.length > 0);
  const isFamilyAllActive = canToggleFamilyAllView && familyAllView;

  /** „Kinderprofile verwalten“: nur Admin und Eltern (mit PIN, siehe restrictPinlessProfile), und nur wenn es Kinder gibt. */
  const canManageChildren = Boolean(
    activeProfile &&
      !isFamilyAllActive &&
      (activeProfile.role === 'admin' ||
        (activeProfile.role === 'parent' && activeProfile.permissions.canManageMembers !== false)) &&
      familyProfiles.some((p) => p.role === 'member')
  );
  const openProfileMenu = (anchor: HTMLElement) => {
    // Im Kiosk-Modus bleibt das Profilfoto ohne Menü; ohne Profil geht es wie bisher zur Profilwahl
    if (kioskMode) return;
    if (isFamilyAllActive || !activeProfile) {
      setProfileGateOpen(true);
      return;
    }
    setProfileMenuAnchor(anchor);
  };
  const effectiveSnapshot = isFamilyAllActive ? familyAllSnapshot : snapshot;
  /** Zone of the household: configured -> server system zone -> this device. */
  const householdTimeZone = resolveTimeZone(settings?.timeZone, settings?.systemTimeZone);

  const hiddenServiceIds = settings?.dashboardPrefs?.hiddenServiceIds ?? [];
  const isCalendarSourceShown = (s: { enabled: boolean; visible?: boolean; hidden?: boolean }) =>
    Boolean(s.enabled && s.visible !== false && !s.hidden);
  const enabledCalendarSources = (effectiveSnapshot?.calendarSources ?? []).filter(isCalendarSourceShown);
  const enabledCalendarIdSet = new Set(enabledCalendarSources.map((s) => s.id));
  const enabledRegularCalIds = new Set(
    enabledCalendarSources.filter((s) => s.type !== 'webuntis').map((s) => s.id)
  );
  const manualVisibleCalendarIds = settings?.dashboardPrefs?.visibleCalendarIds ?? [];
  const hasExplicitCalFilter =
    !isFamilyAllActive &&
    (manualVisibleCalendarIds.length > 0 ||
      Boolean(activeProfile && activeProfile.assignedCalendarIds.length > 0));
  const rawVisibleCalendarIds = isFamilyAllActive
    ? []
    : manualVisibleCalendarIds.length > 0
      ? manualVisibleCalendarIds
      : activeProfile && activeProfile.assignedCalendarIds.length > 0
        ? activeProfile.assignedCalendarIds
        : [];
  const filteredVisibleCalIds = rawVisibleCalendarIds.filter((id) => enabledRegularCalIds.has(id));
  // Wall display: the whole family for admin/parent (own profile filter ignored, only the calendar
  // filter chosen on the display itself counts); members and guests keep their own view.
  // A paired wall display without a chosen profile ("Familie") sees the family too; the server only
  // sends it the household data it may read (no write, no admin).
  const kioskFamilyView = canViewFamilyInKiosk(activeProfile, isAdmin) || (displayPaired && !activeProfile && !isAdmin);
  const kioskVisibleCalendarIds = kioskFamilyView
    ? manualVisibleCalendarIds.filter((id) => enabledRegularCalIds.has(id))
    : null;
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
      : tab === 'children'
        ? lang === 'de'
          ? 'Kinderprofile verwalten'
          : 'Manage child profiles'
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
    showMiniPlayer && !screensaverOpen && !(kioskMode && kioskMediaWidgetVisible);

  const effectiveModules = useMemo(
    () => resolveEffectiveProfileModules(activeProfile, isAdmin, { cameraSelected, familyDisplay: displayPaired }),
    [activeProfile, isAdmin, cameraSelected, displayPaired]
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

  const tabButtonClasses = (active: boolean, isAdminTab: boolean, orientation: 'horizontal' | 'vertical') => {
    const idleAccent = isAdminTab
      ? 'text-slate-400 hover:bg-slate-900 hover:text-amber-400'
      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100';

    if (isClassic) {
      return `inline-flex min-h-[44px] shrink-0 items-center ${orientation === 'vertical' ? 'w-full justify-between' : 'gap-2'} rounded-xl border px-3 py-1.5 text-xs font-medium tracking-wide transition-colors ${
        active
          ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-300'
          : `border-transparent ${idleAccent}`
      }`;
    }

    // Technical Swiss Grid register tab
    if (orientation === 'vertical') {
      return `inline-flex min-h-[44px] w-full shrink-0 items-center justify-between rounded-none border-l-2 px-3 py-2 text-xs font-medium tracking-wide transition-colors ${
        active
          ? 'border-amber-400 bg-slate-900 text-amber-400'
          : `border-transparent ${idleAccent}`
      }`;
    }
    return `inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-none border-b-2 px-3.5 py-2.5 text-xs font-medium tracking-wide transition-colors ${
      active
        ? 'border-amber-400 bg-slate-900/60 text-amber-400'
        : `border-transparent ${idleAccent}`
    }`;
  };

  const renderPrimaryTabItems = (orientation: 'horizontal' | 'vertical') => (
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
            className={tabButtonClasses(active, false, orientation)}
          >
            <span className="flex items-center gap-2">
              <Icon className="h-3.5 w-3.5" />
              <span>{t(item.labelKey)}</span>
            </span>
            {badge !== undefined && <SuggestionCountBadge count={badge} />}
          </button>
        );
      })}
    </>
  );

  const renderAdminTabButton = (orientation: 'horizontal' | 'vertical') => {
    if (!isAdmin) return null;
    const active = tab === 'admin';
    return (
      <button
        role="tab"
        aria-selected={active}
        type="button"
        onClick={() => openAdminArea()}
        className={tabButtonClasses(active, true, orientation)}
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
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
            isAdmin
              ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-400'
              : 'border-slate-800 bg-slate-950 text-slate-400'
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

  // Im Card Board entfällt der doppelte Admin-Tab in der Rail; Admin & Einstellungen liegen zentral im Rechts-Drawer.
  const shellItems: ShellNavItem[] = visibleNavItems.map((item) => ({
    id: item.id,
    label: t(item.labelKey),
    icon: item.icon,
    badge: getTabBadge(item.id),
  }));
  const handleShellSelect = (id: string) => {
    if (id === 'admin') openAdminArea();
    else selectTab(id as NavTab);
  };
  const handleExitScreensaver = useCallback(() => {
    setScreensaverOpen(false);
    if (familyProfiles.length > 0) {
      setProfileGateAdminOnly(false);
      setProfileGateNotice(null);
      setProfileGateOpen(true);
    }
  }, [familyProfiles.length]);
  const shellProfiles: ShellProfile[] = familyProfiles.map((prof) => ({
    id: prof.id,
    name: prof.displayName || prof.name,
    avatar: <ProfileAvatar profile={prof} size="md" />,
    color: prof.color,
    openTasks: countProfileTasks(prof, hub.todoLists).open,
    active: !isFamilyAllActive && activeProfile?.id === prof.id,
  }));
  const handleSelectShellProfile = (id: string) => {
    if (isFamilyAllActive && activeProfile?.id === id) {
      setFamilyAllView(false);
      return;
    }
    setFamilyAllView(false);
    requestSelectProfile(id);
  };
  const handleToggleFamilyAllView = () => {
    setFamilyAllView(!isFamilyAllActive);
  };
  const shellWeatherLabel = weather
    ? `${Math.round(weather.current.temp)}°`
    : undefined;
  const mainContent = (
          <div className="flex min-w-0 flex-1 flex-col">

          {(errorMsg || toast || (isAdmin && (snapshot?.scan.warnings.length ?? 0) > 0)) && (
            <div className="space-y-2 px-4 pt-4 sm:px-6">
              {errorMsg && (
                <div role="alert" className="flex items-center gap-2.5 rounded-xl border border-rose-500/50 border-l-2 border-l-rose-500 bg-slate-900 px-4 py-2.5 text-xs text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {toast && !kioskMode && (
                <div role="status" aria-live="polite" className="flex items-center gap-2.5 rounded-xl border border-slate-800 border-l-2 border-l-cyan-400 bg-slate-900 px-4 py-2.5 text-xs text-slate-200">
                  <Activity className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
                  <span>{toast}</span>
                </div>
              )}
              {isAdmin &&
                snapshot?.scan.warnings.map((w, i) => (
                  <div
                    key={i}
                    role="status"
                    className="flex items-center gap-2.5 rounded-xl border border-slate-800 border-l-2 border-l-amber-400 bg-slate-900 px-4 py-2 text-xs text-amber-300"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                    <span>{w}</span>
                  </div>
                ))}
            </div>
          )}

          <main
            id="onehome-main"
            className={
              isCardBoard
                ? `oh-main-shell flex-1${effectiveShowMiniPlayer ? ' pb-24' : ''}`
                : `oh-main-shell flex-1 p-3 sm:p-5 lg:p-6 ${
                    effectiveShowMiniPlayer
                      ? 'pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:pb-24'
                      : 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]'
                  }`
            }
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
                    timeZone={householdTimeZone}
                    cameraSelected={cameraSelected}
                    familyDisplay={displayPaired}
                    key={activeProfile?.id || 'family'}
                    snapshot={effectiveSnapshot ?? snapshot}
                    weather={weather}
                    transitFeed={transitFeed}
                    hub={hub}
                    profiles={familyProfiles}
                    todoLists={hub.todoLists}
                    activeProfile={activeProfile}
                    familyAllView={isFamilyAllActive}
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
                    onOpenCameraAdminSettings={canAccessAdmin ? () => openAdminArea('cameras') : undefined}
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
                    timeZone={householdTimeZone}
                    events={(effectiveSnapshot ?? snapshot).calendarEvents.filter(
                      (e) => e.sourceType !== 'webuntis' && enabledCalendarIdSet.has(e.sourceId)
                    )}
                    sources={enabledCalendarSources.filter((s) => s.type !== 'webuntis')}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    todoLists={hub.todoLists}
                    familyAllView={isFamilyAllActive}
                    isAdmin={isAdmin}
                    onTodoListsChanged={(next) => setHub((prev) => ({ ...prev, todoLists: next }))}
                    onOpenTask={(listId, itemId) => {
                      setOpenTaskRequest({ listId, itemId });
                      selectTab('todos');
                    }}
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
                    events={(effectiveSnapshot ?? snapshot).calendarEvents.filter(
                      (e) => e.sourceType === 'webuntis' && enabledCalendarIdSet.has(e.sourceId)
                    )}
                    sources={enabledCalendarSources.filter((s) => s.type === 'webuntis')}
                    webUntisData={((effectiveSnapshot ?? snapshot).webUntisData ?? []).filter((d) =>
                      enabledCalendarIdSet.has(d.sourceId)
                    )}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    familyAllView={isFamilyAllActive}
                    onSyncCalendars={handleSyncCalendars}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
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
                      if (isAdmin) openAdminArea('transit');
                      else void openAdminAuthModal('transit');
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
                    deviceAppearance={{
                      designPreset,
                      navLayout,
                      colorMode,
                      hasDeviceOverride,
                      onChange: handleUpdateDeviceAppearance,
                      onReset: handleResetDeviceAppearance,
                    }}
                    smartHomeRooms={smartHomeRoomOptions(snapshot.smartHome, snapshot.hueScenes ?? [], {
                      aliases: settings?.dashboardPrefs?.roomNameAliases,
                      roomless: settings?.roomlessDeviceRooms,
                    })}
                  />
                )}
                {tab === 'children' && activeProfile && canManageChildren && (
                  <ChildProfilesView
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    calendarSources={enabledCalendarSources}
                    todoLists={hub.todoLists}
                    smartHomeRooms={smartHomeRoomOptions(snapshot.smartHome, snapshot.hueScenes ?? [], {
                      aliases: settings?.dashboardPrefs?.roomNameAliases,
                      roomless: settings?.roomlessDeviceRooms,
                    })}
                    onProfilesChanged={handleProfilesChanged}
                    onTodoListsChanged={handleSaveTodoLists}
                    onRequestSelectProfile={(id) => requestSelectProfile(id)}
                  />
                )}
                {tab === 'todos' && (
                  <TodoListsView
                    isAdmin={isAdmin}
                    todoLists={hub.todoLists}
                    profiles={familyProfiles}
                    activeProfile={activeProfile}
                    familyAllView={isFamilyAllActive}
                    onSaveTodoLists={handleSaveTodoLists}
                    onTodoListsChanged={(next) => setHub((prev) => ({ ...prev, todoLists: next }))}
                    openTaskRequest={openTaskRequest}
                    onOpenTaskRequestHandled={() => setOpenTaskRequest(null)}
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
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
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
                    onUpdateAppearance={handleUpdateServerAppearanceDefaults}
                    onEnterSleepMode={handleEnterSleepMode}
                    onOpenRestartDialog={handleOpenRestartDialog}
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
          timeZone={householdTimeZone}
          key={activeProfile?.id || 'family'}
          snapshot={kioskFamilyView ? (familyAllSnapshot ?? snapshot) : snapshot}
          familyView={kioskFamilyView}
          weather={weather}
          transitFeed={transitFeed}
          hub={hub}
          profiles={familyProfiles}
          activeProfile={activeProfile}
          showNetworkStats={!effectiveModules.isGuest}
          hiddenServiceIds={hiddenServiceIds}
          visibleCalendarIds={kioskVisibleCalendarIds ?? visibleCalendarIds}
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
          onEnterSleepMode={handleEnterSleepMode}
          wallDisplayAllowed={wallDisplayAllowed}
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
            : isCardBoard || isClassic
              ? `flex min-h-screen flex-col overflow-x-clip text-slate-100${isClassic && navLayout === 'left' ? ' oh-classic-left-nav' : ''}`
              : 'flex min-h-screen flex-col overflow-x-clip bg-slate-950 text-slate-100'
        }
      >
        {isCardBoard ? (
          <AppShell
            items={shellItems}
            activeId={tab}
            onSelect={handleShellSelect}
            navLayout={navLayout}
            designPreset={designPreset}
            hasDeviceOverride={hasDeviceOverride}
            title={activeTitle}
            clock={daylightClock}
            weather={weather}
            weatherLabel={shellWeatherLabel}
            profileName={activeProfile?.displayName || (isAdmin ? (lang === 'de' ? 'Verwaltung' : 'Administration') : (lang === 'de' ? 'Familie' : 'Family'))}
            activeProfileAvatar={activeProfile ? <ProfileAvatar profile={activeProfile} size="sm" /> : undefined}
            activeProfileColor={activeProfile?.color || (isAdmin ? '#f59e0b' : '#0ea5e9')}
            familyAllView={isFamilyAllActive}
            canToggleFamilyAllView={canToggleFamilyAllView}
            onToggleFamilyAllView={handleToggleFamilyAllView}
            drawer={layoutDrawer}
            deviceClass={layoutDeviceClass}
            lang={lang === 'de' ? 'de' : 'en'}
            colorMode={colorMode}
            onChangeDesignPreset={(next) => handleUpdateDeviceAppearance({ designPreset: next })}
            onChangeNavLayout={(next) => handleUpdateDeviceAppearance({ navLayout: next })}
            onChangeColorMode={(next) => handleUpdateDeviceAppearance({ colorMode: next })}
            onResetDeviceAppearance={handleResetDeviceAppearance}
            onOpenProfile={openProfileMenu}
            onOpenSettings={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
            onOpenUpdateModal={() => setUpdateModalOpen(true)}
            updateAvailable={updateAvailable}
            onEnterScreensaver={() => setScreensaverOpen(true)}
            onEnterSleepMode={handleEnterSleepMode}
            screensaverPause={
              kioskIdleMinutes > 0
                ? { pausedUntilMs: screensaverPausedUntilMs, onToggle: handleToggleScreensaverPause }
                : undefined
            }
            sleepPause={
              wallDisplayAllowed && sleepSchedule.enabled
                ? { pausedUntilMs: sleepPausedUntilMs, onToggle: () => void handleToggleSleepPause() }
                : undefined
            }
            onOpenRestart={() => handleOpenRestartDialog('choose')}
            profiles={shellProfiles}
            onSelectProfile={handleSelectShellProfile}
          >
            {mainContent}
          </AppShell>
        ) : (
        <>
        {/* Global Persistent Top Shell (OneHome Klassisch / Swiss Grid) */}
        {isClassic ? (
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
                  data-testid="shell-brand-update"
                  title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
                  className="flex min-h-[44px] items-center gap-2 rounded-2xl px-1.5 text-left transition hover:bg-slate-800/40"
                >
                  <span className="oh-header-brand-logo oh-brand-mark-box relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                    <OneHomeMark className="h-7 w-7" />
                    {updateAvailable && (
                      <span
                        className="oh-update-dot"
                        data-testid="update-available-badge"
                        aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
                      />
                    )}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="oh-header-brand-logo flex items-center gap-1.5">
                      <OneHomeWordmark className="text-sm font-bold tracking-tight sm:text-base" />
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
                        {isFamilyAllActive
                          ? lang === 'de'
                            ? 'Alle · Familie'
                            : 'All · Family'
                          : activeProfile?.displayName || (lang === 'de' ? 'Familie' : 'Family')}
                      </span>
                    </div>
                  </div>
                </button>
                <HeaderWeatherPill
                  weather={weather}
                  weatherLabel={shellWeatherLabel}
                  lang={lang === 'de' ? 'de' : 'en'}
                  onOpenWeather={() => setHeaderWeatherOpen(true)}
                />
                <span className="hidden rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-300 xl:inline-flex">
                  {activeTitle}
                </span>
              </div>

              {/* Right: Device View Switcher + Sun/Moon/Auto + Family Profile Avatars + Kiosk + Settings Gear */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <DeviceAppearanceMenu
                  designPreset={designPreset}
                  navLayout={navLayout}
                  colorMode={colorMode}
                  hasDeviceOverride={hasDeviceOverride}
                  lang={lang === 'de' ? 'de' : 'en'}
                  onChange={handleUpdateDeviceAppearance}
                  onReset={handleResetDeviceAppearance}
                  onOpenRestart={() => handleOpenRestartDialog('choose')}
                />
                {/* Sun / Moon / Auto Color Mode Toggle */}
                <button
                  type="button"
                  onClick={cycleColorMode}
                  title={
                    lang === 'de'
                      ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'Auto / System'} (Klick zum Wechseln)`
                      : `Color Mode: ${colorMode} (click to switch)`
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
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
                    {canToggleFamilyAllView && (
                      <button
                        type="button"
                        onClick={handleToggleFamilyAllView}
                        aria-pressed={isFamilyAllActive}
                        data-testid="classic-profile-all"
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                          isFamilyAllActive
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 ring-2 ring-cyan-400/50'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white'
                        }`}
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{lang === 'de' ? 'Alle' : 'All'}</span>
                      </button>
                    )}
                    {familyProfiles.map((prof) => {
                      const isCurrent = !isFamilyAllActive && activeProfile?.id === prof.id;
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
                          onClick={(e) => (isCurrent ? openProfileMenu(e.currentTarget) : handleSelectShellProfile(prof.id))}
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

                {/* Kiosk / Bildschirmschoner */}
                <button
                  type="button"
                  onClick={() => setScreensaverOpen(true)}
                  title={t('action.kiosk')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                >
                  <Maximize2 className="h-4 w-4 text-slate-400" />
                  <span className="hidden md:inline">{t('action.kiosk')}</span>
                </button>

                {/* Settings / Profile Gear */}
                <button
                  type="button"
                  onClick={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
                  title={lang === 'de' ? 'Einstellungen, Sprache & Design' : 'Settings, Language & Design'}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-cyan-500/50 hover:text-white"
                >
                  <Settings className="h-4 w-4" />
                </button>

                {(activeProfile || isAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleLogout()}
                    title={lang === 'de' ? 'Abmelden' : 'Logout'}
                    className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/20"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            {/* Top Navigation Bar für OneHome Klassisch bei navLayout === 'top' */}
            {navLayout === 'top' && (
              <div className="oh-tabbar oh-desktop-nav border-t border-slate-800/80" data-testid="classic-topbar">
                <div className="mx-auto flex max-w-[1780px] items-center justify-between gap-2 px-4 sm:px-5 py-1">
                  <nav
                    role="tablist"
                    aria-label="OneHome Navigation"
                    className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
                  >
                    {renderPrimaryTabItems('horizontal')}
                  </nav>
                  <div className="flex shrink-0 items-center border-l border-slate-800 pl-2">
                    {renderAdminTabButton('horizontal')}
                  </div>
                </div>
              </div>
            )}
            <AgentWakeSlot place="classic" />
          </header>
        ) : (
        <header className="oh-header sticky top-0 z-40 border-b border-slate-800">
          {/* Row 1: Brand & System Telemetry Bar */}
          <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 sm:py-2.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
                aria-expanded={mobileNavOpen}
                className="oh-mobile-trigger shrink-0 rounded-lg border border-slate-700 bg-slate-900 text-slate-100 transition-colors hover:border-amber-500/60 hover:text-amber-400"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                data-testid="shell-brand-update"
                title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
                className="oh-header-brand-logo oh-brand-mark-box--swiss relative flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg transition-colors"
              >
                <OneHomeMark className="h-7 w-7" />
                {updateAvailable && (
                  <span
                    className="oh-update-dot"
                    data-testid="update-available-badge"
                    aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="flex min-h-[44px] min-w-0 flex-col justify-center text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="oh-header-brand-logo text-sm font-semibold tracking-wider text-slate-100 uppercase">
                    OneHome
                  </span>
                  <span className="oh-header-brand-logo hidden h-3 w-px bg-slate-800 sm:inline-block" />
                  <span className="truncate text-xs font-medium tracking-wide text-slate-300 sm:text-[11px] sm:text-slate-400">
                    {activeTitle}
                  </span>
                </div>
                <div className="oh-header-brand-logo mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="truncate font-medium text-slate-400">
                    ... just another Family Hub
                  </span>
                </div>
              </button>
              <HeaderWeatherPill
                weather={weather}
                weatherLabel={shellWeatherLabel}
                lang={lang === 'de' ? 'de' : 'en'}
                onOpenWeather={() => setHeaderWeatherOpen(true)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Device-local Shell / View Switcher (Swiss Grid) */}
              <DeviceAppearanceMenu
                designPreset={designPreset}
                navLayout={navLayout}
                colorMode={colorMode}
                hasDeviceOverride={hasDeviceOverride}
                lang={lang === 'de' ? 'de' : 'en'}
                onChange={handleUpdateDeviceAppearance}
                onReset={handleResetDeviceAppearance}
                onOpenRestart={() => handleOpenRestartDialog('choose')}
              />
              {/* Quick Color Mode Toggle (Sun / Moon / Auto) */}
              <button
                type="button"
                onClick={cycleColorMode}
                title={
                  lang === 'de'
                    ? `Farbmodus: ${colorMode === 'dark' ? 'Dunkel' : colorMode === 'light' ? 'Hell' : 'System / Auto'}`
                    : `Color Mode: ${colorMode}`
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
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

              {/* Global Family Profile Switcher + Alle-Ansicht (Swiss Grid) */}
              {canToggleFamilyAllView && (
                <button
                  type="button"
                  onClick={handleToggleFamilyAllView}
                  aria-pressed={isFamilyAllActive}
                  data-testid="swiss-profile-all"
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    isFamilyAllActive
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{lang === 'de' ? 'Alle' : 'All'}</span>
                </button>
              )}
              {familyProfiles.length > 0 && (
                <ProfileSwitcher
                  profiles={familyProfiles}
                  activeProfile={activeProfile}
                  isAdmin={isAdmin}
                  variant="header"
                  onRequestSelectProfile={handleSelectShellProfile}
                  onSelectAdmin={handleOpenAdminProfilePrompt}
                  onOpenMyProfile={() => selectTab('profile')}
                  onOpenChildProfiles={canManageChildren ? () => void openChildProfiles() : undefined}
                  onLogout={() => handleLogout()}
                />
              )}

              {/* Kiosk / Bildschirmschoner */}
              <button
                type="button"
                onClick={() => setScreensaverOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.kiosk')}</span>
              </button>

              {/* Settings Gear Icon */}
              <button
                type="button"
                onClick={() => (isAdmin ? openAdminArea('settings') : void openAdminAuthModal('settings'))}
                title={lang === 'de' ? 'Einstellungen, Sprache & Design' : 'Settings, Language & Design'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
              >
                <Settings className="h-4 w-4" />
              </button>

              {/* Unified Logout Button (Swiss) */}
              {(activeProfile || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  title={lang === 'de' ? 'Abmelden (Profil & Admin zurücksetzen)' : 'Logout (Reset Profile & Admin)'}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-200"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{lang === 'de' ? 'Abmelden' : 'Logout'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Persistent Top Tab Bar (Desktop >= 1200px only) */}
          <div className={`oh-tabbar oh-desktop-nav border-t border-slate-800 ${navLayout === 'left' ? 'min-[1200px]:hidden' : ''}`} data-testid="swiss-topbar">
            <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-2 px-4 sm:px-6">
              <nav
                role="tablist"
                aria-label="OneHome Navigation"
                className="flex min-w-0 flex-1 items-center gap-0 overflow-x-auto"
              >
                {renderPrimaryTabItems('horizontal')}
              </nav>
              <div className="flex shrink-0 items-center border-l border-slate-800 pl-2">
                {renderAdminTabButton('horizontal')}
              </div>
            </div>
          </div>
          <AgentWakeSlot place="classic" />
        </header>
        )}

        {/* Body Shell: OneHome Klassisch Left Rail OR Swiss Grid Left Sidebar */}
        <div className={`mx-auto flex w-full min-w-0 flex-1 ${isClassic ? 'max-w-[1780px]' : 'max-w-[1680px]'}`}>
          {isClassic && navLayout === 'left' ? (
            <aside className="oh-daylight-rail hidden w-[88px] shrink-0 flex-col items-center justify-between px-2 py-3 md:flex lg:w-[96px]" data-testid="classic-rail">
              <nav
                role="tablist"
                aria-label="OneHome Daylight Navigation"
                className="sticky top-[74px] flex max-h-[calc(100dvh-5.5rem)] w-full flex-col items-center justify-between gap-2 overflow-y-auto pb-2"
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
          ) : !isClassic && navLayout === 'left' && (
            <aside
              data-testid="swiss-sidebar"
              className="oh-tabbar oh-desktop-nav hidden w-60 shrink-0 border-r border-slate-800 p-3 min-[1200px]:block"
            >
              <nav
                role="tablist"
                aria-label="OneHome Sidebar Navigation"
                className="sticky top-16 max-h-[calc(100dvh-4.5rem)] space-y-0.5 overflow-y-auto pr-1"
              >
                {renderPrimaryTabItems('vertical')}
                <div className="my-3 border-t border-slate-800 pt-3">
                  <div className="mb-1.5 px-3 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    {t('nav.section.admin')}
                  </div>
                  {renderAdminTabButton('vertical')}
                  {isAdmin && (
                    <div className="mt-1 space-y-0.5 border-l border-slate-800 pl-2">
                      {ADMIN_SUB_ITEMS.map((sub) => {
                        const Icon = sub.icon;
                        const active = tab === 'admin' && resolveAdminTarget(adminSection).tab === sub.id;
                        const badge = sub.id === 'users' ? familyProfiles.length : undefined;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => openAdminArea(sub.id)}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'bg-amber-500/10 text-amber-400'
                                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-3.5 w-3.5" />
                              <span>{t(sub.labelKey)}</span>
                            </span>
                            {badge !== undefined && (
                              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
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
          onEnterScreensaver={() => setScreensaverOpen(true)}
          onOpenUpdateModal={() => setUpdateModalOpen(true)}
          onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
        />
      </div>

      {/* Persistent Floating Mini-Player (hidden on full MediaPlayerView & when Kiosk Mini-Player widget is active) */}
      {effectiveShowMiniPlayer && (
        <MediaMiniPlayer
          state={mediaPlayback}
          onTogglePlay={mediaTogglePlay}
          onPrevious={mediaPlayPrevious}
          onNext={mediaPlayNext}
          onToggleMute={mediaToggleMute}
          onChangeVolume={mediaSetVolume}
          onStop={mediaStopAll}
          onOpenMediaView={mediaOpenView}
        />
      )}

      {/* Persistent Floating Kitchen Timer Pill (visible while >= 1 timer exists, hidden during screensaver) */}
      <KitchenTimerFloating hidden={screensaverOpen} />
      <AgentPanel hidden={sleepActive} overScreensaver={screensaverOpen} kiosk={kioskMode} liftForMiniPlayer={effectiveShowMiniPlayer} />
      <KitchenTimerDialog />

      {!isCardBoard && headerWeatherOpen && weather && (
        <WeatherOverlay
          open={headerWeatherOpen}
          weather={weather}
          lang={lang === 'de' ? 'de' : 'en'}
          onClose={() => setHeaderWeatherOpen(false)}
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
          className={`absolute top-0 bottom-0 left-0 flex w-[290px] max-w-[85vw] flex-col border-r border-slate-800 bg-slate-950 text-slate-100 shadow-2xl transition-transform duration-200 ease-out ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
          style={{
            paddingTop: 'env(safe-area-inset-top)',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setUpdateModalOpen(true);
              }}
              data-testid="mobile-drawer-brand-update"
              title={lang === 'de' ? 'OneHome · Version & GitHub-Update prüfen' : 'OneHome · Version & GitHub Update Check'}
              className="flex min-h-[44px] items-center gap-2.5 rounded-xl pr-2 text-left transition hover:bg-slate-800/50"
            >
              <span className="oh-brand-mark-box relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                <OneHomeMark className="h-6 w-6" />
                {updateAvailable && (
                  <span
                    className="oh-update-dot"
                    aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
                  />
                )}
              </span>
              <div>
                <div className="text-sm font-bold">
                  <OneHomeWordmark className="text-sm font-bold" />
                </div>
                <div className="text-[10px] text-slate-400">
                  {activeProfile
                    ? activeProfile.displayName || activeProfile.name
                    : isAdmin
                      ? lang === 'de'
                        ? 'Verwaltung'
                        : 'Administration'
                      : lang === 'de'
                        ? 'Familie'
                        : 'Family'}
                </div>
              </div>
            </button>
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
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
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
                    tab === 'admin' && resolveAdminTarget(adminSection).tab === 'integrations'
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
                    openAdminArea('users');
                    setMobileNavOpen(false);
                  }}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    tab === 'admin' && resolveAdminTarget(adminSection).tab !== 'integrations'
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

            {/* Device-local Shell / View Switcher inside Legacy Mobile Drawer */}
            <div className="mt-3 border-t border-slate-800/80 pt-3">
              <DeviceAppearanceMenu
                designPreset={designPreset}
                navLayout={navLayout}
                colorMode={colorMode}
                hasDeviceOverride={hasDeviceOverride}
                lang={lang === 'de' ? 'de' : 'en'}
                variant="inline"
                onChange={handleUpdateDeviceAppearance}
                onReset={handleResetDeviceAppearance}
                onOpenRestart={() => handleOpenRestartDialog('choose')}
                onAfterSelect={() => setMobileNavOpen(false)}
              />
            </div>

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
                            <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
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
                      <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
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
          <div className="space-y-1.5 border-t border-slate-800 p-3">
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setScreensaverOpen(true);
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
          onUnlockAdmin={async (pwd, pin) => {
            const res = await handleUnlockAdminDirect(pwd, pin);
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

      <StepUpDialog lang={lang} />

      {/* Password-Protected Admin Unlock / First-Time Setup Modal — rendered outside the main shell so it
          stays visible in Kiosk mode (the shell is hidden there; also used as Kiosk-exit fallback) */}
      {authModalOpen && (
        <Dialog
          onClose={() => setAuthModalOpen(false)}
          ariaLabelledBy="admin-auth-modal-title"
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          panelClassName="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-none"
        >
            <div className="flex items-center gap-3 border-b border-slate-800 pb-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/50 bg-slate-950 text-amber-400">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="admin-auth-modal-title" className="text-sm font-semibold tracking-tight text-slate-100">
                  {adminPwdConfigured ? t('admin.auth.title') : t('admin.auth.setupTitle')}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {adminAuthSubtitle}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="admin-auth-password" className="mb-1.5 block text-xs font-medium tracking-wider text-slate-400 uppercase">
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
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>

              {!adminPwdConfigured && (
                <div>
                  <label htmlFor="admin-auth-password-confirm" className="mb-1.5 block text-xs font-medium tracking-wider text-slate-400 uppercase">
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
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              )}

              {pwdError && <p role="alert" className="font-mono text-xs text-rose-400">{pwdError}</p>}
              {adminPwdConfigured && (
                <AdminPinUnlock
                  lang={lang}
                  onUnlock={async (password, pin) => {
                    const res = await handleUnlockAdminDirect(password, pin);
                    if (res.ok) await finishAdminUnlock();
                    return res;
                  }}
                />
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                disabled={pwdLoading}
                onClick={() => void handleSubmitAdminAuth()}
                className="rounded-lg border border-amber-500 bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
              >
                {adminPwdConfigured ? t('admin.auth.unlock') : t('admin.auth.createAndUnlock')}
              </button>
            </div>
        </Dialog>
      )}

      {/* Kiosk-mode toast: the main shell (and its toast area) is hidden while Kiosk mode is active */}
      {kioskMode && toast && (
        <div
          role="status"
          aria-live="polite"
          data-kiosk-toast
          className="fixed bottom-6 left-1/2 z-[60] flex max-w-[min(92vw,40rem)] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-4 py-3 text-sm text-cyan-200 shadow-2xl"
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
      {/* Profilmenü am Profilfoto (im Kiosk-Modus gibt es keins) */}
      {!kioskMode && (
        <ProfileMenu
          anchor={profileMenuAnchor}
          lang={lang === 'de' ? 'de' : 'en'}
          canManageChildren={canManageChildren}
          onClose={() => setProfileMenuAnchor(null)}
          onOpenMyProfile={() => selectTab('profile')}
          onOpenChildProfiles={() => void openChildProfiles()}
          onSwitchProfile={() => setProfileGateOpen(true)}
          onSignOut={() => requestSelectProfile('')}
        />
      )}

      {/* Bildschirmschoner-Kioskmodus (Kioskmode.jpeg): nutzt stets die vollständige Familien-„Alle“-Datenbasis; Tippen öffnet ohne Passwort direkt den Profilwechsel */}
      <ScreensaverKioskView
        open={screensaverOpen}
        snapshot={familyAllSnapshot}
        profiles={familyProfiles}
        activeProfile={activeProfile}
        weather={weather}
        backgroundUrl={settings?.dashboardPrefs?.kioskBackgroundUrl}
        mediaItems={kioskMediaItems}
        displayMode={settings?.dashboardPrefs?.kioskDisplayMode}
        rotationIntervalSec={settings?.dashboardPrefs?.kioskRotationIntervalSec}
        paused={sleepActive}
        media={mediaPlayback}
        onToggleMedia={mediaTogglePlay}
        lang={lang === 'de' ? 'de' : 'en'}
        todoLists={hub.todoLists}
        timeZone={householdTimeZone}
        familyView={kioskFamilyView}
        onExit={handleExitScreensaver}
      />

      {/* Zeitgesteuerter / manueller Ruhemodus (Screen off / Nachtmodus) */}
      <SleepModeOverlay
        open={sleepActive}
        lang={lang === 'de' ? 'de' : 'en'}
        onWake={handleWakeFromSleep}
      />

      {/* Neustart-Dialog (Client/App neu laden & Server/Container neu starten) */}
      <SystemRestartDialog
        open={restartDialogOpen}
        isAdmin={isAdmin && !kioskMode}
        initialMode={restartDialogMode}
        onClose={() => setRestartDialogOpen(false)}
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
