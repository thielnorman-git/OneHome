import { AGENT_REPLY_TIMEOUT_MS, withDeadline } from './agent/voicePolicy';
import { wakeLog } from './agent/wakeWordDiagnostics';
import type {
  CameraMotionSnapshotItem,
  CameraRecordingItem,
  CameraRuntimeInfo,
  ChefkochRecipe,
  DebugLogEntry,
  DeviceCategory,
  DiscoveredBoschController,
  DiscoveredGoogleCalendar,
  DiscoveredHueBridge,
  FamilyProfile,
  FamilyProfilePayload,
  HubData,
  IntegrationSettings,
  KioskMediaItem,
  MediaLibraryResponse,
  MediaSearchResult,
  NetworkSnapshot,
  ProfileOverviewLayout,
  SmartHomeActionRequest,
  TransitFeedSnapshot,
  TransitFilterConfig,
  TransitMode,
  TransitSeverity,
  WeatherForecastData,
} from '@shared/types';
import type { AgentChatResponse, AgentHistoryTurn, AgentBackendTarget, AgentBackendTestResult, AgentSettings, AgentStatusResponse } from '@shared/agent';
import type { UpdateProgress } from './updateProgress';

// ── Unified Session Binding (Single Source of Truth: Cookie + X-Active-Profile-Id) ──
const SESSION_STORAGE_KEY = 'oh-session-v2';
let currentApiProfileId = '';
let currentApiIsAdmin = false;

export interface StoredClientSession {
  profileId: string;
  isAdmin: boolean;
  chosen: boolean;
}

export function loadClientSession(): StoredClientSession {
  try {
    // Purge legacy keys once so no stale auth/profile state lingers
    localStorage.removeItem('oh-active-profile');
    sessionStorage.removeItem('oh-admin-unlocked');
    sessionStorage.removeItem('oh-session-profile-chosen');
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return { profileId: '', isAdmin: false, chosen: false };
    const parsed = JSON.parse(raw) as Partial<StoredClientSession>;
    return {
      profileId: typeof parsed.profileId === 'string' ? parsed.profileId : '',
      isAdmin: Boolean(parsed.isAdmin),
      chosen: Boolean(parsed.chosen),
    };
  } catch {
    return { profileId: '', isAdmin: false, chosen: false };
  }
}

export function setApiSessionContext(session: StoredClientSession): void {
  currentApiProfileId = session.profileId.trim();
  currentApiIsAdmin = Boolean(session.isAdmin);
  try {
    if (session.chosen) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Fired when the server wants a fresh password/PIN before a sensitive change (`step_up_required`).
 * `detail.resolve(true)` after a successful confirmation repeats the request, `false` drops it.
 */
export const STEP_UP_EVENT = 'oh:step-up';

let pendingStepUp: Promise<boolean> | null = null;

/** Asks the user to confirm with the password/PIN. Parallel requests share one question. */
export function requestStepUp(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (!pendingStepUp) {
    pendingStepUp = new Promise<boolean>((resolve) => {
      window.dispatchEvent(new CustomEvent(STEP_UP_EVENT, { detail: { resolve } }));
    }).finally(() => {
      pendingStepUp = null;
    });
  }
  return pendingStepUp;
}

/** Fired when the server rejected a write because this device holds no admin session. */
export const ADMIN_REQUIRED_EVENT = 'oh:admin-required';

async function announceAdminRequired(res: Response): Promise<void> {
  const body = (await res.json().catch(() => null)) as { code?: string } | null;
  if (body?.code === 'admin_required') window.dispatchEvent(new Event(ADMIN_REQUIRED_EVENT));
}

/**
 * Fired after this device's session cookies changed (admin unlock/logout, profile sign-in/out).
 * The server binds an open `/api/events` stream to the cookies it was opened with.
 */
export const SESSION_CHANGED_EVENT = 'oh:session-changed';

/** Fired when the server signals that tasks or lists changed, or the live stream reconnected. */
export const HUB_CHANGED_EVENT = 'oh:hub-changed';

/** Fired when the kiosk screensaver image library changed (upload, rename, frame toggle, reorder, delete). */
export const KIOSK_MEDIA_CHANGED_EVENT = 'oh:kiosk-media-changed';

function announceSessionChanged(): void {
  window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
}

// Automatically attach X-Active-Profile-Id + same-origin cookies on every /api/* request
if (typeof window !== 'undefined' && !(window as unknown as { __ohFetchWrapped?: boolean }).__ohFetchWrapped) {
  (window as unknown as { __ohFetchWrapped?: boolean }).__ohFetchWrapped = true;
  const init = loadClientSession();
  currentApiProfileId = init.profileId;
  currentApiIsAdmin = init.isAdmin;
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, initOpts?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('/api/')) {
      const headers = new Headers(initOpts?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (currentApiProfileId && !headers.has('X-Active-Profile-Id')) {
        headers.set('X-Active-Profile-Id', currentApiProfileId);
      } else if (!currentApiProfileId && !currentApiIsAdmin && !headers.has('X-Active-Profile-Id')) {
        headers.set('X-OneHome-Guest', '1');
      }
      if (currentApiIsAdmin && !headers.has('x-onehome-admin')) {
        headers.set('x-onehome-admin', '1');
      }
      const method = (initOpts?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const send = () => origFetch(input, { ...initOpts, headers, credentials: 'same-origin' });
      return send().then(async (res) => {
        // A sensitive change needs a fresh password/PIN: ask once, then repeat the very same request
        if (method !== 'GET' && res.status === 403 && typeof input === 'string' && !urlStr.startsWith('/api/admin/auth/')) {
          const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
          if (body?.code === 'step_up_required') {
            if (await requestStepUp()) return send();
            return res;
          }
        }
        if (method !== 'GET' && (res.status === 401 || res.status === 403)) void announceAdminRequired(res.clone());
        return res;
      });
    }
    return origFetch(input, initOpts);
  };
}

export interface SessionProfileResult {
  ok: boolean;
  profileId: string;
  isAdmin: boolean;
  /** `pin_required`, `pin_invalid` or `pin_locked` when the server refused the profile. */
  code?: string;
}

/** Signs this device in to a profile ('' signs out). PIN-protected profiles need their PIN. */
export async function setSessionProfileApi(profileId: string, pin?: string): Promise<SessionProfileResult> {
  const res = await fetch('/api/session/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Active-Profile-Id': profileId },
    body: JSON.stringify({ profileId, pin }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    return { ok: false, profileId: '', isAdmin: false, code: body?.code };
  }
  const result = (await res.json()) as SessionProfileResult;
  announceSessionChanged();
  return result;
}

/** Profile the server has this device signed in to, '' if none. */
export async function fetchSessionProfileApi(): Promise<string> {
  const res = await fetch('/api/session/profile', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { profileId: string }).profileId;
}

export async function fetchSnapshot(signal?: AbortSignal): Promise<NetworkSnapshot> {
  const res = await fetch('/api/snapshot', { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as NetworkSnapshot;
}

export async function triggerScan(): Promise<void> {
  await fetch('/api/scan', { method: 'POST' });
}

export async function syncCalendars(): Promise<void> {
  await fetch('/api/calendars/sync', { method: 'POST' });
}

export async function toggleSmartHomeEntity(
  id: string
): Promise<{ ok: boolean; error?: string; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/smarthome/${encodeURIComponent(id)}/toggle`, { method: 'POST' });
  return (await res.json()) as { ok: boolean; error?: string; snapshot?: NetworkSnapshot };
}

export async function sendSmartHomeAction(
  id: string,
  action: SmartHomeActionRequest
): Promise<{ ok: boolean; error?: string; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/smarthome/${encodeURIComponent(id)}/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  });
  return (await res.json()) as { ok: boolean; error?: string; snapshot?: NetworkSnapshot };
}

export async function setRoomLights(
  room: string,
  state: 'on' | 'off',
  brightness?: number
): Promise<{ ok: boolean; count?: number; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/smarthome/room/${encodeURIComponent(room)}/lights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(typeof brightness === 'number' ? { brightness } : { state }),
  });
  return (await res.json()) as { ok: boolean; count?: number; snapshot?: NetworkSnapshot };
}

export async function setHueSceneBrightnessApi(
  sceneId: string,
  brightness: number
): Promise<{ ok: boolean; count?: number; error?: string; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/hue/scenes/${encodeURIComponent(sceneId)}/brightness`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ brightness }),
  });
  return (await res.json()) as { ok: boolean; count?: number; error?: string; snapshot?: NetworkSnapshot };
}

export async function setBatteryReplacedApi(
  entityId: string,
  replaced: boolean
): Promise<{ ok: boolean; error?: string; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/smarthome/${encodeURIComponent(entityId)}/battery-replaced`, {
    method: replaced ? 'POST' : 'DELETE',
  });
  return (await res.json()) as { ok: boolean; error?: string; snapshot?: NetworkSnapshot };
}

export async function sendDeviceWol(id: string): Promise<{ ok: boolean; mac?: string; error?: string }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}/wol`, { method: 'POST' });
  return (await res.json()) as { ok: boolean; mac?: string; error?: string };
}

export async function toggleDeviceTrust(
  id: string
): Promise<{ ok: boolean; trusted?: boolean; snapshot?: NetworkSnapshot; error?: string }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}/trust`, { method: 'POST' });
  return (await res.json()) as { ok: boolean; trusted?: boolean; snapshot?: NetworkSnapshot; error?: string };
}

export async function updateDeviceOverrideApi(
  id: string,
  payload: { category?: DeviceCategory; customName?: string; reset?: boolean }
): Promise<{ ok: boolean; snapshot?: NetworkSnapshot; error?: string }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; snapshot?: NetworkSnapshot; error?: string };
}

export async function runAutomationNow(id: string): Promise<{ ok: boolean; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/automations/${encodeURIComponent(id)}/run`, { method: 'POST' });
  return (await res.json()) as { ok: boolean; snapshot?: NetworkSnapshot };
}

export async function fetchSettings(): Promise<IntegrationSettings> {
  const res = await fetch('/api/settings');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as IntegrationSettings;
}

export async function saveSettings(settings: IntegrationSettings): Promise<IntegrationSettings> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { settings: IntegrationSettings };
  return data.settings;
}

export async function saveOverviewLayoutApi(
  layout: ProfileOverviewLayout,
  profileKey?: string
): Promise<{ profileKey: string; layout: ProfileOverviewLayout }> {
  const res = await fetch('/api/overview-layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileKey, layout }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { profileKey: string; layout: ProfileOverviewLayout };
  return data;
}

export async function testIntegrationConnection(
  target: 'homeAssistant' | 'hue' | 'boschSmartHome' | 'calendar',
  payload: Record<string, unknown>
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/settings/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, payload }),
  });
  return (await res.json()) as { ok: boolean; message: string };
}

/** The server's error message, or the status if it sent none. */
async function errorText(res: Response): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `HTTP ${res.status}`;
}

export async function discoverHueBridgesApi(): Promise<DiscoveredHueBridge[]> {
  const res = await fetch('/api/hue/discover');
  if (!res.ok) throw new Error(await errorText(res));
  const data = (await res.json()) as { bridges: DiscoveredHueBridge[] };
  return data.bridges ?? [];
}

export async function pairHueBridgeApi(
  bridgeIp: string
): Promise<{
  status: 'paired' | 'link_button_not_pressed' | 'error';
  bridgeIp?: string;
  message: string;
  settings?: IntegrationSettings;
}> {
  const res = await fetch('/api/hue/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bridgeIp }),
  });
  return (await res.json()) as {
    status: 'paired' | 'link_button_not_pressed' | 'error';
    bridgeIp?: string;
    apiKey?: string;
    message: string;
    settings?: IntegrationSettings;
  };
}

export async function refreshHueLiveApi(): Promise<{
  ok: boolean;
  updated?: boolean;
  snapshot?: NetworkSnapshot;
}> {
  const res = await fetch('/api/hue/refresh', { method: 'POST' });
  if (!res.ok) return { ok: false };
  return (await res.json()) as { ok: boolean; updated?: boolean; snapshot?: NetworkSnapshot };
}

export async function discoverBoschControllersApi(ip?: string): Promise<DiscoveredBoschController[]> {
  const qs = ip?.trim() ? `?ip=${encodeURIComponent(ip.trim())}` : '';
  const res = await fetch(`/api/bosch/discover${qs}`);
  if (!res.ok) throw new Error(await errorText(res));
  const data = (await res.json()) as { controllers: DiscoveredBoschController[] };
  return data.controllers ?? [];
}

export async function pairBoschControllerApi(payload: {
  controllerIp: string;
  systemPassword: string;
  clientId?: string;
  clientName?: string;
  clientCertPem?: string;
  clientKeyPem?: string;
  forceNewCert?: boolean;
}): Promise<{
  status: 'paired' | 'pairing_button_not_pressed' | 'error';
  controllerIp?: string;
  clientCertPem?: string;
  clientKeyPem?: string;
  message: string;
  settings?: IntegrationSettings;
}> {
  const res = await fetch('/api/bosch/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    status: 'paired' | 'pairing_button_not_pressed' | 'error';
    controllerIp?: string;
    clientCertPem?: string;
    clientKeyPem?: string;
    message: string;
    settings?: IntegrationSettings;
  };
}

export async function activateHueSceneApi(
  sceneId: string,
  groupId?: string
): Promise<{ ok: boolean; error?: string; snapshot?: NetworkSnapshot }> {
  const res = await fetch(`/api/hue/scenes/${encodeURIComponent(sceneId)}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groupId }),
  });
  return (await res.json()) as { ok: boolean; error?: string; snapshot?: NetworkSnapshot };
}

export async function getGoogleAuthUrlApi(payload: {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
}): Promise<{ ok: boolean; authUrl?: string; state?: string; error?: string }> {
  const res = await fetch('/api/google/auth-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; authUrl?: string; state?: string; error?: string };
}

export async function listGoogleCalendarsApi(
  accessToken: string
): Promise<{ calendars: DiscoveredGoogleCalendar[]; error?: string }> {
  const res = await fetch('/api/google/calendars/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken }),
  });
  return (await res.json()) as { calendars: DiscoveredGoogleCalendar[]; error?: string };
}

export async function fetchWeatherApi(force = false): Promise<WeatherForecastData | null> {
  const res = await fetch(`/api/weather${force ? '?force=1' : ''}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { weather: WeatherForecastData | null };
  return data.weather ?? null;
}

export async function searchWeatherLocationsApi(
  query: string
): Promise<Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>> {
  const res = await fetch(`/api/weather/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results: Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>;
  };
  return data.results ?? [];
}

export async function fetchHubDataApi(signal?: AbortSignal): Promise<HubData> {
  const res = await fetch('/api/hub', { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as HubData;
}

export async function saveHubDataApi(hub: Partial<HubData>): Promise<HubData> {
  const res = await fetch('/api/hub', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(hub),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { hub: HubData };
  return data.hub;
}

export async function fetchAdminLogsApi(): Promise<DebugLogEntry[]> {
  const res = await fetch('/api/admin/logs');
  if (!res.ok) return [];
  const data = (await res.json()) as { logs: DebugLogEntry[] };
  return data.logs ?? [];
}

export async function clearAdminLogsApi(): Promise<DebugLogEntry[]> {
  const res = await fetch('/api/admin/logs', { method: 'DELETE' });
  if (!res.ok) return [];
  const data = (await res.json()) as { logs: DebugLogEntry[] };
  return data.logs ?? [];
}

export async function getSpotifyAuthUrlApi(payload: {
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  profileId?: string;
}): Promise<{ ok: boolean; authUrl?: string; error?: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.profileId) headers['X-Active-Profile-Id'] = payload.profileId;
  const res = await fetch('/api/spotify/auth-url', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; authUrl?: string; error?: string };
}

export async function fetchSpotifyLibraryApi(profileId?: string): Promise<MediaLibraryResponse> {
  // Guest mode (no active profile) must never query or inherit any profile's Spotify library
  if (!profileId) {
    return { ok: true, connected: false, configured: false, sections: [] };
  }
  const qs = `profileId=${encodeURIComponent(profileId)}&t=${Date.now()}`;
  const headers: Record<string, string> = { 'X-Active-Profile-Id': profileId };
  const res = await fetch(`/api/spotify/library?${qs}`, { cache: 'no-store', headers });
  if (!res.ok) return { ok: false, connected: false, sections: [], error: `HTTP ${res.status}` };
  return (await res.json()) as MediaLibraryResponse;
}

export async function fetchYouTubeLibraryApi(): Promise<MediaLibraryResponse> {
  const res = await fetch(`/api/youtube/library?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) return { ok: false, connected: false, sections: [], error: `HTTP ${res.status}` };
  return (await res.json()) as MediaLibraryResponse;
}

export async function searchMediaApi(
  query: string,
  source: 'all' | 'radio' | 'spotify' | 'youtube' = 'all'
): Promise<{ results: MediaSearchResult[]; warnings: string[] }> {
  const guestParam = currentApiProfileId ? '' : '&guest=1';
  const res = await fetch(
    `/api/media/search?q=${encodeURIComponent(query)}&source=${encodeURIComponent(source)}${guestParam}`,
    {
      cache: 'no-store',
      headers: currentApiProfileId
        ? { 'X-Active-Profile-Id': currentApiProfileId }
        : { 'X-OneHome-Guest': '1' },
    }
  );
  if (!res.ok) return { results: [], warnings: [`HTTP ${res.status}`] };
  return (await res.json()) as { results: MediaSearchResult[]; warnings: string[] };
}

export async function resolveMediaUrlApi(url: string): Promise<{
  ok: boolean;
  kind?: 'radio' | 'spotify' | 'youtube';
  title?: string;
  subtitle?: string;
  url?: string;
  artwork?: string;
  error?: string;
}> {
  const res = await fetch('/api/media/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  return (await res.json()) as {
    ok: boolean;
    kind?: 'radio' | 'spotify' | 'youtube';
    title?: string;
    subtitle?: string;
    url?: string;
    artwork?: string;
    error?: string;
  };
}

export interface AdminAuthStatus {
  configured: boolean;
  authenticated?: boolean;
  /** An admin PIN is set (alternative to the password). */
  pinConfigured?: boolean;
  /** Seconds the last password/PIN confirmation of this session still counts, 0 = ask again. */
  stepUpSeconds?: number;
}

export async function fetchAdminAuthStatusApi(): Promise<AdminAuthStatus> {
  const res = await fetch('/api/admin/auth/status');
  if (!res.ok) return { configured: false };
  return (await res.json()) as AdminAuthStatus;
}

export async function unlockAdminApi(
  password: string,
  pin?: string
): Promise<{ ok: boolean; configured?: boolean; error?: string }> {
  const res = await fetch('/api/admin/auth/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pin ? { pin } : { password }),
  });
  const result = (await res.json()) as { ok: boolean; configured?: boolean; error?: string };
  if (result.ok) announceSessionChanged();
  return result;
}

export interface StepUpResult {
  ok: boolean;
  error?: string;
  code?: string;
  /** Seconds until a locked password/PIN may be tried again (429). */
  retryAfter?: number;
}

/** Confirms the current session with the admin password/PIN (admin session) or the profile PIN. */
export async function stepUpApi(secret: { password?: string; pin?: string }): Promise<StepUpResult> {
  const res = await fetch('/api/admin/auth/step-up', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(secret),
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
  return {
    ok: res.ok && body.ok === true,
    error: body.error,
    code: body.code,
    retryAfter: Number(res.headers.get('Retry-After')) || undefined,
  };
}

/** Drops the step-up confirmation of this device (leaving sensitive areas, sleep mode). */
export async function resetStepUpApi(): Promise<void> {
  await fetch('/api/admin/auth/step-up/reset', { method: 'POST' }).catch(() => undefined);
}

export type ModuleReset ={ module: 'rewards' } | { module: 'tasks'; mode: 'progress' | 'all' };

/**
 * Admin cleanup: resets one module on purpose. The server wants the admin session, a fresh
 * password/PIN (the fetch wrapper asks for it) and the matching confirmation word.
 */
export async function resetModuleApi(
  reset: ModuleReset
): Promise<{ ok: boolean; error?: string; accounts?: number; vouchers?: number; tasks?: number }> {
  const isTasks = reset.module === 'tasks';
  const res = await fetch(`/api/admin/reset/${reset.module}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      isTasks
        ? { mode: reset.mode, confirm: reset.mode === 'all' ? 'tasks-all' : 'tasks' }
        : { confirm: 'rewards' }
    ),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    accounts?: number;
    vouchers?: number;
    tasks?: number;
  };
  return { ...body, ok: res.ok && body.ok === true };
}

/** Sets (4-8 digits) or removes (empty) the admin PIN; needs the current admin password. */
export async function setAdminPinApi(currentPassword: string, pin: string): Promise<{ ok: boolean; error?: string; pinConfigured?: boolean }> {
  const res = await fetch('/api/admin/auth/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, pin }),
  });
  const result = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; error?: string; pinConfigured?: boolean };
  if (result.ok) announceSessionChanged();
  return result;
}

export async function updateAdminPasswordApi(payload: {
  currentPassword?: string;
  newPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/admin/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = (await res.json()) as { ok: boolean; error?: string };
  if (result.ok) announceSessionChanged();
  return result;
}

export async function searchChefkochApi(
  query: string,
  options?: { limit?: number; offset?: number }
): Promise<{
  ok: boolean;
  recipes: ChefkochRecipe[];
  totalCount?: number;
  limit?: number;
  offset?: number;
  hasMore?: boolean;
  error?: string;
}> {
  const params = new URLSearchParams({ q: query });
  if (typeof options?.limit === 'number') params.set('limit', String(options.limit));
  if (typeof options?.offset === 'number') params.set('offset', String(options.offset));
  const res = await fetch(`/api/recipes/chefkoch/search?${params.toString()}`);
  if (!res.ok) return { ok: false, recipes: [], error: `HTTP ${res.status}` };
  return (await res.json()) as {
    ok: boolean;
    recipes: ChefkochRecipe[];
    totalCount?: number;
    limit?: number;
    offset?: number;
    hasMore?: boolean;
    error?: string;
  };
}

export async function previewChefkochApi(
  urlOrId: string
): Promise<{ ok: boolean; recipe?: ChefkochRecipe; error?: string }> {
  const res = await fetch(`/api/recipes/chefkoch/preview?url=${encodeURIComponent(urlOrId)}`);
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  return (await res.json()) as { ok: boolean; recipe?: ChefkochRecipe; error?: string };
}

export async function importChefkochApi(
  url: string,
  saveToBook = true
): Promise<{
  ok: boolean;
  recipe?: ChefkochRecipe;
  savedRecipe?: import('@shared/types').MealRecipe;
  recipes?: import('@shared/types').MealRecipe[];
  error?: string;
}> {
  const res = await fetch('/api/recipes/chefkoch/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, saveToBook }),
  });
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  return (await res.json()) as {
    ok: boolean;
    recipe?: ChefkochRecipe;
    savedRecipe?: import('@shared/types').MealRecipe;
    recipes?: import('@shared/types').MealRecipe[];
    error?: string;
  };
}

export async function listBringListsApi(payload?: {
  email?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  userUuid?: string;
}): Promise<{ ok: boolean; lists: Array<{ listUuid: string; name: string }>; error?: string }> {
  const res = await fetch('/api/bring/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  return (await res.json()) as { ok: boolean; lists: Array<{ listUuid: string; name: string }>; error?: string };
}

/** List names for the list view, loaded with the stored account. */
export async function fetchBringViewListsApi(): Promise<{
  ok: boolean;
  lists?: Array<{ listUuid: string; name: string }>;
  error?: string;
}> {
  const res = await fetch('/api/bring/lists', { cache: 'no-store' });
  return (await res.json()) as { ok: boolean; lists?: Array<{ listUuid: string; name: string }>; error?: string };
}

/** Admin view of another Bring! list; the household list and its default stay untouched. */
async function bringViewListRequest(
  listUuid: string,
  path: 'items' | 'check',
  method: 'GET' | 'POST' | 'DELETE',
  body?: object
): Promise<{ ok: boolean; items?: Array<{ name: string; specification: string }>; error?: string }> {
  const res = await fetch(`/api/bring/lists/${encodeURIComponent(listUuid)}/${path}`, {
    method,
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res.json()) as {
    ok: boolean;
    items?: Array<{ name: string; specification: string }>;
    error?: string;
  };
}

export const fetchBringViewItemsApi = (listUuid: string) => bringViewListRequest(listUuid, 'items', 'GET');
export const addBringViewItemsApi = (listUuid: string, items: Array<{ name: string; quantity?: string }>) =>
  bringViewListRequest(listUuid, 'items', 'POST', { items });
export const checkBringViewItemApi = (listUuid: string, name: string) =>
  bringViewListRequest(listUuid, 'check', 'POST', { name });
export const deleteBringViewItemApi = (listUuid: string, name: string) =>
  bringViewListRequest(listUuid, 'items', 'DELETE', { name });

// ── Children's shopping suggestions ──────────────────────────────────────────

export interface ShoppingSuggestionsResponse {
  ok: boolean;
  suggestions?: import('@shared/types').ShoppingSuggestion[];
  /** For a child: what was decided about the own suggestions, newest first. */
  decisions?: import('@shared/types').ShoppingSuggestionDecision[];
  /** After an approval: the household list and, with Bring! connected, the sync result. */
  shoppingList?: HubData['shoppingList'];
  bring?: { ok: boolean; error?: string };
  error?: string;
}

/** Fired after this device created, withdrew, rejected or approved a suggestion. */
export const SHOPPING_SUGGESTIONS_CHANGED_EVENT = 'oh:shopping-suggestions-changed';

async function suggestionRequest(
  path: string,
  method: 'GET' | 'POST' | 'DELETE',
  body?: object
): Promise<ShoppingSuggestionsResponse> {
  const res = await fetch(`/api/shopping-suggestions${path}`, {
    method,
    cache: 'no-store',
    headers: { ...getActiveProfileHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // Also after a refusal: somebody else may have decided meanwhile
  if (method !== 'GET') window.dispatchEvent(new Event(SHOPPING_SUGGESTIONS_CHANGED_EVENT));
  return (await res.json()) as ShoppingSuggestionsResponse;
}

export const fetchShoppingSuggestionsApi = () => suggestionRequest('', 'GET');
export const createShoppingSuggestionApi = (
  name: string,
  quantity?: string,
  category?: import('@shared/types').ShoppingCategory
) => suggestionRequest('', 'POST', { name, quantity, category });
export const deleteShoppingSuggestionApi = (id: string) =>
  suggestionRequest(`/${encodeURIComponent(id)}`, 'DELETE');
export const approveShoppingSuggestionApi = (id: string, name: string, quantity: string) =>
  suggestionRequest(`/${encodeURIComponent(id)}/approve`, 'POST', { name, quantity });

export async function connectBringApi(payload: {
  authProvider?: 'email' | 'apple' | 'google' | 'facebook' | 'token';
  email?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  userUuid?: string;
  listUuid?: string;
  listName?: string;
}): Promise<{
  ok: boolean;
  lists: Array<{ listUuid: string; name: string }>;
  bring?: IntegrationSettings['bring'];
  /** Server-computed connection status (see `configuredSecrets.bringConnected`). */
  connected?: boolean;
  error?: string;
}> {
  const res = await fetch('/api/bring/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    lists: Array<{ listUuid: string; name: string }>;
    bring?: IntegrationSettings['bring'];
    connected?: boolean;
    error?: string;
  };
}

export async function disconnectBringApi(): Promise<{
  ok: boolean;
  bring?: IntegrationSettings['bring'];
  connected?: boolean;
}> {
  const res = await fetch('/api/bring/disconnect', { method: 'POST' });
  return (await res.json()) as { ok: boolean; bring?: IntegrationSettings['bring']; connected?: boolean };
}

export async function reconcileBringApi(): Promise<{
  ok: boolean;
  changed: boolean;
  removedCount: number;
  pulledCount: number;
  pushedCount: number;
  bookedCount: number;
  shoppingList?: HubData['shoppingList'];
  inventory?: HubData['inventory'];
  pantry?: import('@shared/types').PantryItem[];
  error?: string;
}> {
  const res = await fetch('/api/bring/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return (await res.json()) as {
    ok: boolean;
    changed: boolean;
    removedCount: number;
    pulledCount: number;
    pushedCount: number;
    bookedCount: number;
    shoppingList?: HubData['shoppingList'];
    inventory?: HubData['inventory'];
    pantry?: import('@shared/types').PantryItem[];
    error?: string;
  };
}

export async function fetchInventoryApi(): Promise<import('@shared/types').PantryItem[]> {
  try {
    const res = await fetch('/api/inventory');
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; items?: import('@shared/types').PantryItem[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function createInventoryItemApi(
  payload: Partial<import('@shared/types').PantryItem>
): Promise<{ ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string }> {
  const res = await fetch('/api/inventory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string };
}

export async function updateInventoryItemApi(
  id: string,
  payload: Partial<import('@shared/types').PantryItem> & { extendDays?: number }
): Promise<{ ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string }> {
  const res = await fetch(`/api/inventory/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string };
}

export async function deleteInventoryItemApi(
  id: string
): Promise<{ ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string }> {
  const res = await fetch(`/api/inventory/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return (await res.json()) as { ok: boolean; items?: import('@shared/types').PantryItem[]; error?: string };
}

export async function importKitchenBasicsApi(): Promise<{
  ok: boolean;
  addedCount?: number;
  items?: import('@shared/types').PantryItem[];
  error?: string;
}> {
  const res = await fetch('/api/inventory/import-basics', { method: 'POST' });
  return (await res.json()) as {
    ok: boolean;
    addedCount?: number;
    items?: import('@shared/types').PantryItem[];
    error?: string;
  };
}

export async function bookInventoryPurchaseApi(
  items: Array<{ name: string; quantity?: string }>
): Promise<{ ok: boolean; bookedCount?: number; items?: import('@shared/types').PantryItem[] }> {
  const res = await fetch('/api/inventory/book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  return (await res.json()) as { ok: boolean; bookedCount?: number; items?: import('@shared/types').PantryItem[] };
}

export async function cookRecipeDeductInventoryApi(
  ingredients: string[],
  portionFactor: number
): Promise<{
  ok: boolean;
  deductedCount?: number;
  deductedDetails?: Array<{ name: string; deducted: number; remaining: number; unit: string }>;
  items?: import('@shared/types').PantryItem[];
  error?: string;
}> {
  const res = await fetch('/api/inventory/consume-recipe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ingredients, portionFactor }),
  });
  return (await res.json()) as {
    ok: boolean;
    deductedCount?: number;
    deductedDetails?: Array<{ name: string; deducted: number; remaining: number; unit: string }>;
    items?: import('@shared/types').PantryItem[];
    error?: string;
  };
}

export async function addMissingRecipeIngredientsApi(
  ingredients: string[],
  portionFactor: number,
  selectedItems?: Array<{ name: string; quantity?: string }>
): Promise<{
  ok: boolean;
  addedCount?: number;
  shoppingList?: HubData['shoppingList'];
  error?: string;
}> {
  const res = await fetch('/api/shopping-list/from-recipe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ingredients, portionFactor, ...(selectedItems ? { selectedItems } : {}) }),
  });
  return (await res.json()) as {
    ok: boolean;
    addedCount?: number;
    shoppingList?: HubData['shoppingList'];
    error?: string;
  };
}

export async function fetchRecipesApi(): Promise<import('@shared/types').MealRecipe[]> {
  try {
    const res = await fetch('/api/recipes');
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; recipes?: import('@shared/types').MealRecipe[] };
    return Array.isArray(data.recipes) ? data.recipes : [];
  } catch {
    return [];
  }
}

export async function updateRecipeApi(
  id: string,
  recipe: Partial<import('@shared/types').MealRecipe>
): Promise<{
  ok: boolean;
  recipe?: import('@shared/types').MealRecipe;
  recipes?: import('@shared/types').MealRecipe[];
  mealCalendar?: HubData['mealCalendar'];
  error?: string;
}> {
  const res = await fetch(`/api/recipes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(recipe),
  });
  return (await res.json()) as {
    ok: boolean;
    recipe?: import('@shared/types').MealRecipe;
    recipes?: import('@shared/types').MealRecipe[];
    mealCalendar?: HubData['mealCalendar'];
    error?: string;
  };
}

export async function deleteRecipeApi(
  id: string
): Promise<{
  ok: boolean;
  recipes?: import('@shared/types').MealRecipe[];
  error?: string;
}> {
  const res = await fetch(`/api/recipes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return (await res.json()) as {
    ok: boolean;
    recipes?: import('@shared/types').MealRecipe[];
    error?: string;
  };
}

export async function fetchProductCatalogApi(): Promise<import('@shared/types').ProductCatalogEntry[]> {
  try {
    const res = await fetch('/api/catalog');
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; entries?: import('@shared/types').ProductCatalogEntry[] };
    return Array.isArray(data.entries) ? data.entries : [];
  } catch {
    return [];
  }
}

export async function createProductCatalogEntryApi(
  payload: Partial<import('@shared/types').ProductCatalogEntry>
): Promise<{ ok: boolean; entries?: import('@shared/types').ProductCatalogEntry[]; error?: string }> {
  const res = await fetch('/api/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    entries?: import('@shared/types').ProductCatalogEntry[];
    error?: string;
  };
}

export async function updateProductCatalogEntryApi(
  id: string,
  payload: Partial<import('@shared/types').ProductCatalogEntry>
): Promise<{ ok: boolean; entries?: import('@shared/types').ProductCatalogEntry[]; error?: string }> {
  const res = await fetch(`/api/catalog/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    entries?: import('@shared/types').ProductCatalogEntry[];
    error?: string;
  };
}

export async function deleteProductCatalogEntryApi(
  id: string
): Promise<{ ok: boolean; entries?: import('@shared/types').ProductCatalogEntry[]; error?: string }> {
  const res = await fetch(`/api/catalog/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return (await res.json()) as {
    ok: boolean;
    entries?: import('@shared/types').ProductCatalogEntry[];
    error?: string;
  };
}

export async function syncBringItemsApi(
  items: Array<{ name: string; quantity?: string }>
): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  const res = await fetch('/api/bring/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  return (await res.json()) as { ok: boolean; sentCount: number; error?: string };
}

// ── Family Profiles CRUD & PIN Verification ──────────────────────────────────

export async function fetchAdminTodoListsApi(): Promise<{
  ok: boolean;
  todoLists?: import('@shared/types').TodoList[];
  error?: string;
}> {
  const res = await fetch(`/api/admin/todo-lists?t=${Date.now()}`, {
    cache: 'no-store',
    headers: getActiveProfileHeaders(),
  });
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  return (await res.json()) as {
    ok: boolean;
    todoLists?: import('@shared/types').TodoList[];
    error?: string;
  };
}

export async function createFamilyProfileApi(
  payload: FamilyProfilePayload
): Promise<{
  ok: boolean;
  profile?: FamilyProfile;
  profiles?: FamilyProfile[];
  todoLists?: import('@shared/types').TodoList[];
  error?: string;
}> {
  const res = await fetch('/api/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    todoLists?: import('@shared/types').TodoList[];
    error?: string;
  };
}

export async function updateFamilyProfileApi(
  id: string,
  payload: Partial<FamilyProfilePayload>
): Promise<{
  ok: boolean;
  profile?: FamilyProfile;
  profiles?: FamilyProfile[];
  todoLists?: import('@shared/types').TodoList[];
  error?: string;
}> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    todoLists?: import('@shared/types').TodoList[];
    error?: string;
  };
}

export async function deleteFamilyProfileApi(
  id: string
): Promise<{ ok: boolean; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return (await res.json()) as { ok: boolean; profiles?: FamilyProfile[]; error?: string };
}

export async function reorderFamilyProfilesApi(
  orderedIds: string[]
): Promise<{ ok: boolean; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch('/api/profiles/reorder', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  });
  return (await res.json()) as { ok: boolean; profiles?: FamilyProfile[]; error?: string };
}

export async function uploadProfileBackgroundApi(
  id: string,
  dataUrl: string
): Promise<{ ok: boolean; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/background`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
}

export async function deleteProfileBackgroundApi(
  id: string
): Promise<{ ok: boolean; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/background`, {
    method: 'DELETE',
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
}

export async function uploadProfileAvatarApi(
  id: string,
  dataUrl: string
): Promise<{ ok: boolean; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/avatar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
}

export async function deleteProfileAvatarApi(
  id: string
): Promise<{ ok: boolean; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/avatar`, {
    method: 'DELETE',
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
}

export interface SystemUpdateStatus {
  ok: boolean;
  appName?: string;
  subtitle?: string;
  branch?: string;
  currentCommit?: string;
  remoteCommit?: string;
  behindCount?: number;
  updateAvailable?: boolean;
  latestMessage?: string;
  canUpdate?: boolean;
  executionMode?: 'script' | 'host_trigger';
  hostWatcherReady?: boolean;
  updatePending?: boolean;
  updateRunning?: boolean;
  lastUpdateResult?: {
    ok: boolean;
    finishedAt?: string;
    commit?: string;
    exitCode?: number;
    message?: string;
    logTail?: string;
  };
  updateCommand?: string;
  installWatcherCommand?: string;
  checkedAt?: string;
  error?: string;
}

export async function fetchSystemUpdateStatusApi(): Promise<SystemUpdateStatus> {
  const res = await fetch('/api/system/update-status');
  return (await res.json()) as SystemUpdateStatus;
}

/** `null` while the server is unreachable or still an older version without this route. */
export async function fetchSystemUpdateProgressApi(): Promise<UpdateProgress | null> {
  try {
    const res = await fetch('/api/system/update-progress', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as UpdateProgress;
  } catch {
    return null;
  }
}

export async function fetchHealthApi(): Promise<{
  ok: boolean;
  commit?: string;
  startedAt?: string;
} | null> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as { ok: boolean; commit?: string; startedAt?: string };
  } catch {
    return null;
  }
}

export async function triggerSystemRestartApi(): Promise<{
  ok: boolean;
  restarting?: boolean;
  mode?: 'container' | 'process';
  startedAt?: string;
  message?: string;
  error?: string;
}> {
  const res = await fetch('/api/system/restart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
  return (await res.json()) as {
    ok: boolean;
    restarting?: boolean;
    mode?: 'container' | 'process';
    startedAt?: string;
    message?: string;
    error?: string;
  };
}

/** Updates any registered service workers (best-effort) and reloads the frontend. */
export async function reloadClientApp(): Promise<void> {
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker?.getRegistrations) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            await reg.update();
            if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } catch {
            // ignore update failure
          }
        })
      );
    }
  } catch {
    // ignore service worker errors
  }
  window.location.reload();
}

export async function fetchKioskMediaApi(
  activeOnly = false
): Promise<{ ok: boolean; items: KioskMediaItem[]; error?: string }> {
  const res = await fetch(activeOnly ? '/api/kiosk/media?activeOnly=1' : '/api/kiosk/media', {
    cache: 'no-store',
  });
  return (await res.json()) as { ok: boolean; items: KioskMediaItem[]; error?: string };
}

export async function uploadKioskMediaApi(
  dataUrl: string,
  name?: string
): Promise<{ ok: boolean; item?: KioskMediaItem; items?: KioskMediaItem[]; error?: string }> {
  const res = await fetch('/api/kiosk/media', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, name, frameEnabled: true }),
  });
  let json: { ok?: boolean; item?: KioskMediaItem; items?: KioskMediaItem[]; error?: string } | null = null;
  try {
    json = (await res.json()) as { ok?: boolean; item?: KioskMediaItem; items?: KioskMediaItem[]; error?: string };
  } catch {
    json = null;
  }
  if (!res.ok || !json?.ok) {
    if (res.status === 401 || res.status === 403) {
      window.dispatchEvent(new Event(ADMIN_REQUIRED_EVENT));
    }
    const fallbackError =
      res.status === 413
        ? 'Bild ist zu groß (maximal 10 MB).'
        : res.status === 401 || res.status === 403
          ? 'Admin-Sitzung erforderlich oder abgelaufen. Bitte erneut entsperren.'
          : `Upload fehlgeschlagen (HTTP ${res.status}).`;
    return { ok: false, error: json?.error || fallbackError };
  }
  window.dispatchEvent(new Event(KIOSK_MEDIA_CHANGED_EVENT));
  return { ok: true, item: json.item, items: json.items };
}

export async function updateKioskMediaApi(
  id: string,
  patch: { name?: string; frameEnabled?: boolean }
): Promise<{ ok: boolean; item?: KioskMediaItem; items?: KioskMediaItem[]; error?: string }> {
  const res = await fetch(`/api/kiosk/media/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const json = (await res.json()) as { ok: boolean; item?: KioskMediaItem; items?: KioskMediaItem[]; error?: string };
  if (json.ok) window.dispatchEvent(new Event(KIOSK_MEDIA_CHANGED_EVENT));
  return json;
}

export async function reorderKioskMediaApi(
  orderedIds: string[]
): Promise<{ ok: boolean; items?: KioskMediaItem[]; error?: string }> {
  const res = await fetch('/api/kiosk/media/reorder', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  });
  const json = (await res.json()) as { ok: boolean; items?: KioskMediaItem[]; error?: string };
  if (json.ok) window.dispatchEvent(new Event(KIOSK_MEDIA_CHANGED_EVENT));
  return json;
}

export async function deleteKioskMediaApi(
  id: string
): Promise<{ ok: boolean; items?: KioskMediaItem[]; error?: string }> {
  const res = await fetch(`/api/kiosk/media/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const json = (await res.json()) as { ok: boolean; items?: KioskMediaItem[]; error?: string };
  if (json.ok) window.dispatchEvent(new Event(KIOSK_MEDIA_CHANGED_EVENT));
  return json;
}

export async function triggerSystemUpdateApi(targetCommit?: string): Promise<{
  ok: boolean;
  status?: 'started' | 'queued';
  started?: boolean;
  mode?: 'script' | 'host_trigger';
  hostWatcherReady?: boolean;
  updateCommand?: string;
  installWatcherCommand?: string;
  message?: string;
  error?: string;
}> {
  const res = await fetch('/api/system/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(targetCommit ? { targetCommit } : {}),
  });
  return (await res.json()) as {
    ok: boolean;
    status?: 'started' | 'queued';
    started?: boolean;
    mode?: 'script' | 'host_trigger';
    hostWatcherReady?: boolean;
    updateCommand?: string;
    installWatcherCommand?: string;
    message?: string;
    error?: string;
  };
}

export async function verifyFamilyProfilePinApi(
  id: string,
  pin: string
): Promise<{ ok: boolean; error?: string; code?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/verify-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return (await res.json()) as { ok: boolean; error?: string; code?: string };
}

// ── Public Transit Social Alerts (X/Twitter & Instagram) ─────────────────────

export async function fetchTransitAlertsApi(force = false): Promise<TransitFeedSnapshot> {
  const res = await fetch(force ? '/api/transit?force=1' : '/api/transit');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as TransitFeedSnapshot;
}

export async function refreshTransitAlertsApi(): Promise<TransitFeedSnapshot> {
  const res = await fetch('/api/transit/refresh', { method: 'POST' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as TransitFeedSnapshot;
}

export async function searchTransitCatalogApi(
  q: string,
  platform: 'all' | 'bluesky' | 'mastodon' | 'x' | 'instagram' = 'all'
): Promise<
  Array<{
    platform: 'bluesky' | 'mastodon' | 'x' | 'instagram';
    handle: string;
    label: string;
    operator: string;
    region: string;
  }>
> {
  const res = await fetch(
    `/api/transit/catalog?q=${encodeURIComponent(q)}&platform=${encodeURIComponent(platform)}`
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{
      platform: 'bluesky' | 'mastodon' | 'x' | 'instagram';
      handle: string;
      label: string;
      operator: string;
      region: string;
    }>;
  };
  return data.results ?? [];
}

export async function updateProfilePersonalSettingsApi(
  id: string,
  payload: {
    personalSettings?: FamilyProfile['personalSettings'];
    mealWishes?: string[];
    assignedTodoListIds?: string[];
    userPreferences?: FamilyProfile['userPreferences'];
    pin?: string;
  }
): Promise<{ ok: boolean; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/personal`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
}

/** Own PIN: first PIN freely, later changes with the current PIN (`newPin: ''` removes it). */
export async function setProfilePinApi(
  id: string,
  payload: { currentPin?: string; newPin: string }
): Promise<{ ok: boolean; code?: string; profile?: FamilyProfile; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/profiles/${encodeURIComponent(id)}/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    profile?: FamilyProfile;
    profiles?: FamilyProfile[];
    error?: string;
  };
  return { ...data, ok: res.ok && data.ok !== false };
}

export interface CreateCalendarEventPayload {
  sourceId: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  description?: string;
  location?: string;
}

export interface WritableCalendar {
  id: string;
  name: string;
  /** `family`: shared household calendar (admin/parent only), `own`: this profile's own calendar. */
  kind: 'family' | 'own';
}

/** Calendars the server lets this session create events in (empty for guests and when none is writable). */
export async function fetchWritableCalendarsApi(): Promise<WritableCalendar[]> {
  try {
    const res = await fetch('/api/calendars/writable', { cache: 'no-store' });
    if (!res.ok) return [];
    const json = (await res.json()) as { calendars?: WritableCalendar[] };
    return Array.isArray(json.calendars) ? json.calendars : [];
  } catch {
    return [];
  }
}

/** Deletes a Google event: `single` = this occurrence only, `series` = the whole series. Rights are checked on the server. */
export async function deleteCalendarEventApi(
  sourceId: string,
  eventId: string,
  scope: 'single' | 'series'
): Promise<{ ok: boolean; removedIds?: string[]; error?: string }> {
  try {
    const res = await fetch(
      `/api/calendars/events/${encodeURIComponent(sourceId)}/${encodeURIComponent(eventId)}?scope=${scope}`,
      { method: 'DELETE' }
    );
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; removedIds?: string[]; error?: string };
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: json.error || (res.status === 403 ? 'Keine Berechtigung für diesen Kalender.' : `HTTP ${res.status}`),
      };
    }
    return { ok: true, removedIds: json.removedIds };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Netzwerkfehler beim Löschen des Termins.' };
  }
}

export async function createCalendarEventApi(payload: CreateCalendarEventPayload): Promise<{
  ok: boolean;
  event?: import('@shared/types').CalendarEvent;
  insufficientScope?: boolean;
  needsReconnect?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/calendars/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      event?: import('@shared/types').CalendarEvent;
      insufficientScope?: boolean;
      needsReconnect?: boolean;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        insufficientScope: json.insufficientScope,
        needsReconnect: json.needsReconnect,
        error:
          json.error ||
          (res.status === 403
            ? json.insufficientScope
              ? 'Fehlender Google-Schreib-Scope — bitte den Kalender unter Einstellungen → Kalender → Google Account & Calendar Picker einmalig neu verbinden.'
              : 'Keine Berechtigung für diesen Kalender.'
            : `HTTP ${res.status}`),
      };
    }
    return { ok: true, event: json.event };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Netzwerkfehler beim Erstellen des Termins.',
    };
  }
}

export async function createGoogleCalendarSourceApi(payload: {
  name: string;
  googleCalendarId?: string;
  url?: string;
  color?: string;
  enabled?: boolean;
  visible?: boolean;
  assignProfileIds?: string[];
}): Promise<{ ok: boolean; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch('/api/calendars/sources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; profiles?: FamilyProfile[]; error?: string };
}

export async function deleteGoogleCalendarSourceApi(
  id: string
): Promise<{ ok: boolean; profiles?: FamilyProfile[]; error?: string }> {
  const res = await fetch(`/api/calendars/sources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return (await res.json()) as { ok: boolean; profiles?: FamilyProfile[]; error?: string };
}

export async function searchBvgStopsApi(
  q: string
): Promise<Array<{ id: string; name: string }>> {
  const res = await fetch(`/api/transit/stops?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { stops?: Array<{ id: string; name: string }> };
  return data.stops ?? [];
}

export async function fetchStopDeparturesApi(
  stopId: string,
  stopName: string
): Promise<TransitFeedSnapshot['departures']> {
  const res = await fetch(
    `/api/transit/stop-departures?stopId=${encodeURIComponent(stopId)}&stopName=${encodeURIComponent(stopName)}`
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { departures?: TransitFeedSnapshot['departures'] };
  return data.departures ?? [];
}

// ── Admin-Controlled RTSP Cameras ─────────────────────────────────────────────

export async function fetchCamerasApi(opts: {
  isAdmin?: boolean;
  profileId?: string;
}): Promise<{
  ok: boolean;
  enabled: boolean;
  ffmpegAvailable: boolean;
  ffmpegPath?: string;
  cameras: CameraRuntimeInfo[];
}> {
  const qs = new URLSearchParams();
  if (opts.isAdmin) qs.set('admin', '1');
  if (opts.profileId) qs.set('profileId', opts.profileId);
  const res = await fetch(`/api/cameras?${qs.toString()}`);
  if (!res.ok) return { ok: false, enabled: false, ffmpegAvailable: false, cameras: [] };
  return (await res.json()) as {
    ok: boolean;
    enabled: boolean;
    ffmpegAvailable: boolean;
    ffmpegPath?: string;
    cameras: CameraRuntimeInfo[];
  };
}

export async function startCameraRecordingApi(cameraId: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/recording/start?admin=1`, {
    method: 'POST',
    headers: { 'x-onehome-admin': '1' },
  });
  return (await res.json()) as { ok: boolean; error?: string };
}

export async function stopCameraRecordingApi(cameraId: string): Promise<{ ok: boolean; stopped?: boolean }> {
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/recording/stop?admin=1`, {
    method: 'POST',
    headers: { 'x-onehome-admin': '1' },
  });
  return (await res.json()) as { ok: boolean; stopped?: boolean };
}

export async function fetchCameraRecordingsApi(
  cameraId: string,
  opts: { isAdmin?: boolean; profileId?: string }
): Promise<CameraRecordingItem[]> {
  const qs = new URLSearchParams();
  if (opts.isAdmin) qs.set('admin', '1');
  if (opts.profileId) qs.set('profileId', opts.profileId);
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/recordings?${qs.toString()}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { recordings?: CameraRecordingItem[] };
  return data.recordings ?? [];
}

export async function deleteCameraRecordingApi(cameraId: string, fileName: string): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/cameras/${encodeURIComponent(cameraId)}/recordings/${encodeURIComponent(fileName)}?admin=1`,
    { method: 'DELETE', headers: { 'x-onehome-admin': '1' } }
  );
  return (await res.json()) as { ok: boolean };
}

export async function toggleCameraMotionApi(
  cameraId: string,
  enabled: boolean
): Promise<{ ok: boolean; enabled?: boolean; error?: string }> {
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/motion/toggle?admin=1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-onehome-admin': '1' },
    body: JSON.stringify({ enabled }),
  });
  return (await res.json()) as { ok: boolean; enabled?: boolean; error?: string };
}

export async function fetchCameraMotionSnapshotsApi(
  cameraId: string,
  opts: { isAdmin?: boolean; profileId?: string }
): Promise<CameraMotionSnapshotItem[]> {
  const qs = new URLSearchParams();
  if (opts.isAdmin) qs.set('admin', '1');
  if (opts.profileId) qs.set('profileId', opts.profileId);
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/motion/snapshots?${qs.toString()}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { snapshots?: CameraMotionSnapshotItem[] };
  return data.snapshots ?? [];
}

export async function deleteCameraMotionSnapshotApi(
  cameraId: string,
  fileName: string
): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/cameras/${encodeURIComponent(cameraId)}/motion/snapshots/${encodeURIComponent(fileName)}?admin=1`,
    { method: 'DELETE', headers: { 'x-onehome-admin': '1' } }
  );
  return (await res.json()) as { ok: boolean };
}

export async function clearCameraMotionSnapshotsApi(cameraId: string): Promise<{ ok: boolean; deleted?: number }> {
  const res = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/motion/snapshots?admin=1`, {
    method: 'DELETE',
    headers: { 'x-onehome-admin': '1' },
  });
  return (await res.json()) as { ok: boolean; deleted?: number };
}

export async function testCameraConnectionApi(
  url: string,
  ffmpegPath?: string
): Promise<{ ok: boolean; tcpReachable: boolean; ffmpegAvailable: boolean; message: string }> {
  const res = await fetch('/api/cameras/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, ffmpegPath }),
  });
  return (await res.json()) as {
    ok: boolean;
    tcpReachable: boolean;
    ffmpegAvailable: boolean;
    message: string;
  };
}

export async function testTransitFilterApi(
  text: string,
  filter?: TransitFilterConfig
): Promise<{
  ok: boolean;
  result: {
    relevant: boolean;
    relevanceScore: number;
    lines: string[];
    modes: TransitMode[];
    severity: TransitSeverity;
    matchedKeywords: string[];
    excludedBy?: string;
  };
}> {
  const res = await fetch('/api/transit/test-filter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, filter }),
  });
  return (await res.json()) as {
    ok: boolean;
    result: {
      relevant: boolean;
      relevanceScore: number;
      lines: string[];
      modes: TransitMode[];
      severity: TransitSeverity;
      matchedKeywords: string[];
      excludedBy?: string;
    };
  };
}


function getActiveProfileHeaders(): Record<string, string> {
  return currentApiProfileId ? { 'X-Active-Profile-Id': currentApiProfileId } : {};
}

export async function fetchCleanupAuditApi(): Promise<import('@shared/types').CleanupAuditResponse> {
  const res = await fetch(`/api/cleanup/audit?t=${Date.now()}`, {
    cache: 'no-store',
    headers: getActiveProfileHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as import('@shared/types').CleanupAuditResponse;
}

export async function purgeCleanupItemsApi(payload: {
  itemIds?: string[];
  category?: import('@shared/types').CleanupCategory | 'all';
}): Promise<import('@shared/types').CleanupPurgeResult> {
  const res = await fetch('/api/cleanup/purge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as import('@shared/types').CleanupPurgeResult;
}


export async function fetchSpotifyTokenApi(profileId?: string): Promise<{
  ok: boolean;
  connected: boolean;
  accessToken?: string;
  accountName?: string;
}> {
  if (!profileId) {
    return { ok: true, connected: false };
  }
  const qs = `profileId=${encodeURIComponent(profileId)}&t=${Date.now()}`;
  const headers: Record<string, string> = { 'X-Active-Profile-Id': profileId };
  const res = await fetch(`/api/spotify/token?${qs}`, { cache: 'no-store', headers });
  if (!res.ok) return { ok: false, connected: false };
  return (await res.json()) as {
    ok: boolean;
    connected: boolean;
    accessToken?: string;
    accountName?: string;
  };
}

export async function fetchSpotifyContextApi(
  uri: string,
  profileId?: string
): Promise<import('@shared/types').SpotifyContextResponse> {
  const params = new URLSearchParams({ uri, t: String(Date.now()) });
  if (profileId) params.set('profileId', profileId);
  const headers: Record<string, string> = {};
  if (profileId) headers['X-Active-Profile-Id'] = profileId;
  const res = await fetch(`/api/spotify/context?${params.toString()}`, {
    cache: 'no-store',
    headers,
  });
  if (!res.ok) return { ok: false, tracks: [], error: `HTTP ${res.status}` };
  return (await res.json()) as import('@shared/types').SpotifyContextResponse;
}

export async function disconnectSpotifyApi(profileId?: string): Promise<{ ok: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (profileId) headers['X-Active-Profile-Id'] = profileId;
  const res = await fetch('/api/spotify/disconnect', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profileId }),
  });
  return { ok: res.ok };
}

export async function disconnectYouTubeApi(): Promise<{ ok: boolean }> {
  const res = await fetch('/api/youtube/disconnect', { method: 'POST' });
  return { ok: res.ok };
}


export async function addManualDeviceApi(payload: {
  name: string;
  ip: string;
  mac?: string;
  category?: import('@shared/types').DeviceCategory;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/devices/manual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; error?: string };
}

// ── To-Do Workflow, Rewards, Streaks & Treasure Chests API ──────────────────
export async function fetchRewardsApi(): Promise<{
  ok: boolean;
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  templates?: import('@shared/types').TodoTaskTemplate[];
  error?: string;
}> {
  const res = await fetch(`/api/rewards?t=${Date.now()}`, {
    cache: 'no-store',
    headers: getActiveProfileHeaders(),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    templates?: import('@shared/types').TodoTaskTemplate[];
    error?: string;
  };
}

export async function saveRewardsConfigApi(payload: {
  chests?: import('@shared/types').TreasureChestConfig[];
  rewards?: import('@shared/types').RewardPoolItem[];
  streakRule?: import('@shared/types').StreakRuleConfig;
}): Promise<{ ok: boolean; rewards?: import('@shared/rewardsVisibility').RewardsView; error?: string }> {
  const res = await fetch('/api/rewards/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function deleteRewardApi(
  rewardId: string
): Promise<{ ok: boolean; rewards?: import('@shared/rewardsVisibility').RewardsView; error?: string }> {
  const res = await fetch(`/api/rewards/items/${encodeURIComponent(rewardId)}`, {
    method: 'DELETE',
    headers: getActiveProfileHeaders(),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function adjustMemberPointsApi(payload: {
  profileId: string;
  delta: number;
  reason?: string;
}): Promise<{ ok: boolean; rewards?: import('@shared/rewardsVisibility').RewardsView; error?: string }> {
  const res = await fetch('/api/rewards/points/adjust', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function adjustMemberStreakApi(payload: {
  profileId: string;
  currentStreak?: number;
  reset?: boolean;
}): Promise<{ ok: boolean; rewards?: import('@shared/rewardsVisibility').RewardsView; error?: string }> {
  const res = await fetch('/api/rewards/streak/adjust', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function openTreasureChestApi(payload: {
  chestId?: string;
  bonusChestId?: string;
  profileId?: string;
}): Promise<{
  ok: boolean;
  voucher?: import('@shared/types').MemberVoucher;
  reward?: import('@shared/types').RewardPoolItem;
  chest?: import('@shared/types').TreasureChestConfig;
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch('/api/rewards/chests/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    voucher?: import('@shared/types').MemberVoucher;
    reward?: import('@shared/types').RewardPoolItem;
    chest?: import('@shared/types').TreasureChestConfig;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function redeemDirectRewardApi(payload: {
  rewardId: string;
  profileId?: string;
}): Promise<{
  ok: boolean;
  voucher?: import('@shared/types').MemberVoucher;
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch('/api/rewards/direct/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    voucher?: import('@shared/types').MemberVoucher;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function fulfillVoucherApi(voucherId: string): Promise<{
  ok: boolean;
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch(`/api/rewards/vouchers/${encodeURIComponent(voucherId)}/fulfill`, {
    method: 'POST',
    headers: getActiveProfileHeaders(),
  });
  return (await res.json()) as {
    ok: boolean;
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function completeTodoItemApi(
  listId: string,
  itemId: string,
  profileId?: string,
  /** Parents and admins only: who did it, `null` for "without points". */
  awardTo?: string | null
): Promise<{
  ok: boolean;
  awardedToProfileId?: string;
  pendingApproval?: boolean;
  alreadyAwarded?: boolean;
  pointsAwarded?: number;
  streakUpdated?: boolean;
  bonusChestsGranted?: Array<{ id: string; chestName: string; reason: string }>;
  todoLists?: import('@shared/types').TodoList[];
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch(
    `/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
      body: JSON.stringify({ profileId, awardTo }),
    }
  );
  return (await res.json()) as {
    ok: boolean;
    awardedToProfileId?: string;
    pendingApproval?: boolean;
    alreadyAwarded?: boolean;
    pointsAwarded?: number;
    streakUpdated?: boolean;
    bonusChestsGranted?: Array<{ id: string; chestName: string; reason: string }>;
    todoLists?: import('@shared/types').TodoList[];
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function approveTodoItemApi(
  listId: string,
  itemId: string,
  profileId?: string,
  awardTo?: string | null
): Promise<{
  ok: boolean;
  alreadyAwarded?: boolean;
  pointsAwarded?: number;
  streakUpdated?: boolean;
  bonusChestsGranted?: Array<{ id: string; chestName: string; reason: string }>;
  todoLists?: import('@shared/types').TodoList[];
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch(
    `/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/approve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
      body: JSON.stringify({ profileId, awardTo }),
    }
  );
  return (await res.json()) as {
    ok: boolean;
    alreadyAwarded?: boolean;
    pointsAwarded?: number;
    streakUpdated?: boolean;
    bonusChestsGranted?: Array<{ id: string; chestName: string; reason: string }>;
    todoLists?: import('@shared/types').TodoList[];
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function rejectTodoItemApi(
  listId: string,
  itemId: string,
  profileId?: string
): Promise<{
  ok: boolean;
  todoLists?: import('@shared/types').TodoList[];
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch(
    `/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/reject`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
      body: JSON.stringify(profileId ? { profileId } : {}),
    }
  );
  return (await res.json()) as {
    ok: boolean;
    todoLists?: import('@shared/types').TodoList[];
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function deleteTodoItemApi(
  listId: string,
  itemId: string
): Promise<{ ok: boolean; todoLists?: import('@shared/types').TodoList[]; error?: string }> {
  const res = await fetch(`/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
    headers: getActiveProfileHeaders(),
  });
  return (await res.json()) as { ok: boolean; todoLists?: import('@shared/types').TodoList[]; error?: string };
}

/** Ticks one day of a repeating task (no points, no approval) off or back on. */
export async function setTaskOccurrenceApi(
  listId: string,
  itemId: string,
  date: string,
  done: boolean
): Promise<{ ok: boolean; todoLists?: import('@shared/types').TodoList[]; error?: string }> {
  const res = await fetch(`/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/occurrence`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify({ date, done }),
  });
  return (await res.json()) as { ok: boolean; todoLists?: import('@shared/types').TodoList[]; error?: string };
}

export async function reopenTodoItemApi(
  listId: string,
  itemId: string,
  profileId?: string
): Promise<{
  ok: boolean;
  todoLists?: import('@shared/types').TodoList[];
  rewards?: import('@shared/rewardsVisibility').RewardsView;
  error?: string;
}> {
  const res = await fetch(
    `/api/todos/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/reopen`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
      body: JSON.stringify(profileId ? { profileId } : {}),
    }
  );
  return (await res.json()) as {
    ok: boolean;
    todoLists?: import('@shared/types').TodoList[];
    rewards?: import('@shared/rewardsVisibility').RewardsView;
    error?: string;
  };
}

export async function seedDefaultFamilyTasksApi(listId?: string): Promise<{
  ok: boolean;
  addedCount?: number;
  todoLists?: import('@shared/types').TodoList[];
  error?: string;
}> {
  const res = await fetch('/api/todos/seed-defaults', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActiveProfileHeaders() },
    body: JSON.stringify({ listId }),
  });
  return (await res.json()) as {
    ok: boolean;
    addedCount?: number;
    todoLists?: import('@shared/types').TodoList[];
    error?: string;
  };
}

export async function deleteDeviceApi(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getActiveProfileHeaders(),
  });
  return { ok: res.ok };
}

export async function cleanupOfflineDevicesApi(): Promise<{ ok: boolean; removedCount: number }> {
  const res = await fetch('/api/devices/cleanup', {
    method: 'POST',
    headers: getActiveProfileHeaders(),
  });
  if (!res.ok) return { ok: false, removedCount: 0 };
  return (await res.json()) as { ok: boolean; removedCount: number };
}


export async function fetchIgnoredDevicesApi(): Promise<string[]> {
  const res = await fetch('/api/devices/ignored', { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as { ignored?: string[] };
  return data.ignored ?? [];
}

export async function ignoreDeviceApi(id: string): Promise<{ ok: boolean; ignored: string[] }> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}/ignore`, { method: 'POST' });
  if (!res.ok) return { ok: false, ignored: [] };
  return (await res.json()) as { ok: boolean; ignored: string[] };
}

export async function unignoreDevicesApi(id?: string): Promise<{ ok: boolean; ignored: string[] }> {
  const res = await fetch('/api/devices/unignore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { id } : {}),
  });
  if (!res.ok) return { ok: false, ignored: [] };
  return (await res.json()) as { ok: boolean; ignored: string[] };
}


export async function logoutAdminSessionApi(): Promise<void> {
  await fetch('/api/admin/auth/logout', { method: 'POST' }).catch(() => undefined);
  announceSessionChanged();
}

export async function heartbeatAdminSessionApi(): Promise<{
  ok: boolean;
  expired: boolean;
  timeoutMinutes: number;
}> {
  const res = await fetch('/api/admin/auth/heartbeat', { method: 'POST' }).catch(() => null);
  if (!res || !res.ok) return { ok: true, expired: false, timeoutMinutes: 60 };
  return (await res.json()) as { ok: boolean; expired: boolean; timeoutMinutes: number };
}

// ── KI agent ────────────────────────────────────────────────────────────────

/** `null`: no session (guest, 403) or the server is not reachable. */
export async function fetchAgentStatusApi(): Promise<AgentStatusResponse | null> {
  const res = await fetch('/api/agent/status', { cache: 'no-store' }).catch(() => null);
  if (!res || !res.ok) return null;
  return (await res.json()) as AgentStatusResponse;
}

export type AgentApiFailure = { ok: false; status: number; code?: string; error?: string };

async function agentFailure(res: Response | null): Promise<AgentApiFailure> {
  if (!res) return { ok: false, status: 0, code: 'network', error: 'Keine Verbindung zum Server.' };
  const body = (await res.json().catch(() => null)) as { code?: string; error?: string } | null;
  return { ok: false, status: res.status, code: body?.code, error: body?.error };
}

export async function sendAgentChatApi(
  text: string,
  history: AgentHistoryTurn[] = [],
  timeoutMs: number = AGENT_REPLY_TIMEOUT_MS
): Promise<{ ok: true; data: AgentChatResponse } | AgentApiFailure> {
  // ?wakeDebug=1: how long "thinking" took and how much of it the server needed (never the text)
  const started = Date.now();
  let server = '?';
  let status = 0;
  // The deadline covers the body as well
  const result = await withDeadline(timeoutMs, async (signal) => {
    const res = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The last turns of a running conversation (context for a follow-up); the server keeps nothing of it
      body: JSON.stringify(history.length > 0 ? { text, history } : { text }),
      signal,
    }).catch(() => null);
    status = res?.status ?? 0;
    server = /dur=(\d+)/.exec(res?.headers?.get('server-timing') ?? '')?.[1] ?? '?';
    if (!res || !res.ok) return agentFailure(res);
    return { ok: true as const, data: (await res.json()) as AgentChatResponse };
  });
  const stage = !result.timedOut && result.value.ok ? result.value.data.stage : 'none';
  wakeLog(`chat ms=${Date.now() - started} serverMs=${server} status=${status} stage=${stage}${result.timedOut ? ' timeout' : ''}`);
  return result.timedOut ? { ok: false, status: 0, code: 'timeout' } : result.value;
}

/** `confirm` writes the proposed action, `discard` drops it. 409: already decided, 410: expired or gone. */
export async function decideAgentActionApi(
  id: string,
  decision: 'confirm' | 'discard'
): Promise<{ ok: true } | AgentApiFailure> {
  const res = await fetch('/api/agent/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, decision }),
  }).catch(() => null);
  if (!res || !res.ok) return agentFailure(res);
  return { ok: true };
}

/** Is a proposal still open? `gone` = 410 (expired, restart, off), `decided` = 409. */
export async function checkAgentPendingApi(id: string): Promise<'open' | 'gone' | 'decided' | 'unknown'> {
  const res = await fetch(`/api/agent/pending/${encodeURIComponent(id)}`, { cache: 'no-store' }).catch(() => null);
  if (!res) return 'unknown';
  if (res.ok) return 'open';
  if (res.status === 410 || res.status === 503 || res.status === 403) return 'gone';
  if (res.status === 409) return 'decided';
  return 'unknown';
}

/** Admin: asks one backend (form values, saved or not) a fixed question. */
export async function testAgentBackendApi(
  target: AgentBackendTarget,
  agent: Partial<AgentSettings>
): Promise<{ ok: true; result: AgentBackendTestResult } | AgentApiFailure> {
  const res = await fetch('/api/agent/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, agent }),
  }).catch(() => null);
  if (!res || !res.ok) return agentFailure(res);
  return { ok: true, result: (await res.json()) as AgentBackendTestResult };
}

export async function toggleAgentApi(enabled: boolean): Promise<AgentStatusResponse | AgentApiFailure> {
  const res = await fetch('/api/agent/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  }).catch(() => null);
  if (!res || !res.ok) return agentFailure(res);
  return (await res.json()) as AgentStatusResponse;
}
