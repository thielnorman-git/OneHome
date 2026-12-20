import crypto from 'node:crypto';
import type { RoomConfig } from '../shared/roomName.js';
import { filterSmartHomeForProfile, isSmartHomeRoomRestricted, sanitizeRoomList } from '../shared/smartHomeRooms.js';
import type express from 'express';
import type {
  CalendarSource,
  FamilyCalendarBundle,
  FamilyProfile,
  HubData,
  NetworkSnapshot,
  ProfileModuleKey,
} from '../shared/types.js';
import {
  ALL_PROFILE_MODULES,
  clampUserPreferences,
  getEffectiveCalendarIds,
  getFullTodoListIds,
  resolveEffectiveProfileModules,
  restrictPinlessProfile,
} from '../shared/profilePermissions.js';
import { normalizeProfile } from './hubStore.js';
import { getTaskAssignedUserIds } from './rewardsStore.js';
import { openDatabase } from './db/connection.js';
import { readProfiles, writeProfiles } from './db/repo.js';
import { PROFILE_SESSION_IDLE_MS } from './profileSessions.js';
import { redactCalendarSources } from './lib/settingsSanitize.js';

/** Holds the token of a server-verified profile session (see `profileSessions.ts`). */
export const PROFILE_SESSION_COOKIE_NAME = 'oh_profile_session';
/** Former plain-text profile id cookie. Never read any more, only cleared. */
const LEGACY_PROFILE_COOKIE_NAME = 'oh_active_profile';
export const ADMIN_COOKIE_NAME = 'oh_admin_session';
/** Token of a paired wall display (see `lib/displayDevice.ts`). Independent of every profile or admin session. */
export const DISPLAY_DEVICE_COOKIE_NAME = 'oh_display_device';

export function cleanProfileRecord(raw: Partial<FamilyProfile>): FamilyProfile {
  const norm = normalizeProfile(raw);
  // Strip any legacy/unknown keys and keep only the clean unified schema
  return {
    id: norm.id,
    name: norm.name,
    displayName: norm.displayName,
    avatar: norm.avatar,
    ...(norm.avatarImageUrl ? { avatarImageUrl: norm.avatarImageUrl } : {}),
    ...(norm.backgroundImageUrl ? { backgroundImageUrl: norm.backgroundImageUrl } : {}),
    initials: norm.initials,
    color: norm.color,
    role: norm.role,
    ...(norm.pinHash ? { pinHash: norm.pinHash } : {}),
    permissions: {
      canAccessAdmin: Boolean(norm.permissions.canAccessAdmin),
      canExitKiosk: Boolean(norm.permissions.canExitKiosk),
      canManageProfiles: Boolean(norm.permissions.canManageProfiles),
      canManageSmartHome: Boolean(norm.permissions.canManageSmartHome),
      canEditMeals: Boolean(norm.permissions.canEditMeals),
      canEditShopping: Boolean(norm.permissions.canEditShopping),
      canEditTodos: Boolean(norm.permissions.canEditTodos),
      canEditInventory: norm.permissions.canEditInventory ?? Boolean(norm.permissions.canEditShopping),
      canViewSecurity: norm.permissions.canViewSecurity ?? Boolean(norm.permissions.canViewCameras),
      canViewCameras:
        norm.permissions.canViewCameras ?? Boolean(norm.permissions.canAccessAdmin),
      canManageSettings:
        norm.permissions.canManageSettings ?? Boolean(norm.permissions.canAccessAdmin),
      ...(Array.isArray(norm.permissions.allowedCameraIds)
        ? { allowedCameraIds: norm.permissions.allowedCameraIds.filter(Boolean) }
        : {}),
      ...(Array.isArray(norm.permissions.allowedSmartHomeRooms)
        ? { allowedSmartHomeRooms: sanitizeRoomList(norm.permissions.allowedSmartHomeRooms) }
        : {}),
      canUseMedia: norm.permissions.canUseMedia ?? true,
      canViewServices: norm.permissions.canViewServices ?? norm.role === 'admin',
      canViewCalendars: norm.permissions.canViewCalendars ?? true,
      canViewTimetables: norm.permissions.canViewTimetables ?? true,
      canViewTodos: norm.permissions.canViewTodos ?? true,
      canViewShopping: norm.permissions.canViewShopping ?? true,
      canViewInventory: norm.permissions.canViewInventory ?? true,
      canViewMeals: norm.permissions.canViewMeals ?? true,
      canViewTransit: norm.permissions.canViewTransit ?? true,
      canManageMembers: norm.permissions.canManageMembers ?? (norm.role === 'admin' || norm.role === 'parent'),
    },
    assignedCalendarIds: Array.from(new Set((norm.assignedCalendarIds ?? []).filter(Boolean))),
    assignedTimetableIds: Array.from(new Set((norm.assignedTimetableIds ?? []).filter(Boolean))),
    assignedTodoListIds: Array.from(new Set((norm.assignedTodoListIds ?? []).filter(Boolean))),
    mealWishes: norm.mealWishes ?? [],
    ...(norm.personalSettings ? { personalSettings: norm.personalSettings } : {}),
    ...(raw.adminOverrides
      ? {
          adminOverrides: {
            lockedModules: Array.from(
              new Set(
                (raw.adminOverrides.lockedModules ?? []).filter((m): m is ProfileModuleKey =>
                  ALL_PROFILE_MODULES.includes(m as ProfileModuleKey)
                )
              )
            ),
            enforcedModules: Array.from(
              new Set(
                (raw.adminOverrides.enforcedModules ?? []).filter((m): m is ProfileModuleKey =>
                  ALL_PROFILE_MODULES.includes(m as ProfileModuleKey)
                )
              )
            ),
            enforcedCalendarIds: Array.from(
              new Set((raw.adminOverrides.enforcedCalendarIds ?? []).filter(Boolean))
            ),
            enforcedTodoListIds: Array.from(
              new Set((raw.adminOverrides.enforcedTodoListIds ?? []).filter(Boolean))
            ),
            ...(raw.adminOverrides.lockCameraAccess ? { lockCameraAccess: true } : {}),
          },
        }
      : {}),
    ...(raw.parentOverrides && norm.role === 'member'
      ? {
          parentOverrides: {
            lockedModules: Array.from(
              new Set(
                (raw.parentOverrides.lockedModules ?? []).filter((m): m is ProfileModuleKey =>
                  ALL_PROFILE_MODULES.includes(m as ProfileModuleKey)
                )
              )
            ),
            enforcedModules: Array.from(
              new Set(
                (raw.parentOverrides.enforcedModules ?? []).filter((m): m is ProfileModuleKey =>
                  ALL_PROFILE_MODULES.includes(m as ProfileModuleKey)
                )
              )
            ),
            enforcedCalendarIds: Array.from(
              new Set((raw.parentOverrides.enforcedCalendarIds ?? []).filter(Boolean))
            ),
            enforcedTodoListIds: Array.from(
              new Set((raw.parentOverrides.enforcedTodoListIds ?? []).filter(Boolean))
            ),
          },
        }
      : {}),
    ...(raw.userPreferences
      ? {
          userPreferences: clampUserPreferences(
            { ...norm, adminOverrides: raw.adminOverrides, parentOverrides: raw.parentOverrides },
            raw.userPreferences
          ),
        }
      : {}),
    createdAt: norm.createdAt,
    updatedAt: norm.updatedAt,
  };
}

/**
 * Loads the profiles from `onehome.db`. The first start imports them from `profiles.json` (see
 * `db/autoImport.ts`); only an empty table falls back to the profiles given by the caller.
 */
export async function loadProfilesStore(legacyHubProfiles?: FamilyProfile[]): Promise<FamilyProfile[]> {
  const stored = readProfiles(openDatabase()).map(cleanProfileRecord);
  if (stored.length > 0 || !legacyHubProfiles?.length) return stored;
  return saveProfilesStore(legacyHubProfiles);
}

export async function saveProfilesStore(profiles: FamilyProfile[]): Promise<FamilyProfile[]> {
  const cleaned = profiles.map(cleanProfileRecord);
  writeProfiles(openDatabase(), cleaned);
  return cleaned;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function extractRequestSession(
  req: express.Request,
  profiles: FamilyProfile[],
  auth: SessionAuth
): {
  profileId?: string;
  profile: FamilyProfile | null;
  isAdmin: boolean;
  /** No profile, no admin, but a paired wall display: the read-only "Familie" view. Grants no write right. */
  familyDisplay: boolean;
} {
  const pairedDisplay = Boolean(auth.isValidDisplayToken?.(getDisplayDeviceToken(req)));
  const explicitGuest =
    req.query?.guest === '1' || req.headers['x-onehome-guest'] === '1';
  if (explicitGuest) {
    return { profileId: undefined, profile: null, isAdmin: false, familyDisplay: pairedDisplay };
  }

  // The profile comes from the server-verified session only. A profile id named by the client never
  // grants anything; if it names somebody else than the session (stale tab), it is treated as guest.
  const sessionProfileId = auth.getProfileIdForToken(getProfileSessionToken(req));
  const claimedId =
    (typeof req.headers['x-active-profile-id'] === 'string' && req.headers['x-active-profile-id'].trim()) || '';
  const stored =
    sessionProfileId && (!claimedId || claimedId === sessionProfileId)
      ? profiles.find((p) => p.id === sessionProfileId) ?? null
      : null;

  // Admin privilege requires a verified server-side admin session + matching HttpOnly cookie token.
  // Never trust unverified query params (?admin=1) or client headers (x-onehome-admin).
  const isAdmin =
    hasValidAdminCookie(req, auth.isValidAdminToken) &&
    (!stored || Boolean(stored.permissions.canAccessAdmin));

  const profile = stored && !isAdmin ? restrictPinlessProfile(stored, Boolean(stored.pinHash)) : stored;

  return { profileId: profile?.id, profile, isAdmin, familyDisplay: pairedDisplay && !profile && !isAdmin };
}

export type AdminTokenCheck = (token: string) => boolean;

export interface SessionAuth {
  isValidAdminToken: AdminTokenCheck;
  /** True for the token of a paired wall display. Optional: without it no request counts as a display. */
  isValidDisplayToken?: (token: string) => boolean;
  /** Profile id behind a profile session token, undefined if the token is unknown or expired. */
  getProfileIdForToken: (token: string) => string | undefined;
}

/** Profile session token sent by this request, or '' if it carries none. */
export function getProfileSessionToken(req: express.Request): string {
  return parseCookies(req.headers.cookie)[PROFILE_SESSION_COOKIE_NAME] ?? '';
}

/** Wall display token sent by this request, or '' if it carries none. */
export function getDisplayDeviceToken(req: express.Request): string {
  return parseCookies(req.headers.cookie)[DISPLAY_DEVICE_COOKIE_NAME] ?? '';
}

/** Sets (or, with an empty token, clears) the pairing cookie of this device. Lasts a year. */
export function setDisplayDeviceCookie(res: express.Response, token: string, isHttps: boolean): void {
  const maxAge = token ? 365 * 24 * 3600 : 0;
  res.append('Set-Cookie', `${DISPLAY_DEVICE_COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieFlags(isHttps)}; Max-Age=${maxAge}`);
}

/** Admin session token sent by this request, or '' if it carries none. */
export function getAdminCookieToken(req: express.Request): string {
  return parseCookies(req.headers.cookie)[ADMIN_COOKIE_NAME] ?? '';
}

/** True only if this very request carries the cookie of a running admin session. */
export function hasValidAdminCookie(req: express.Request, isValidAdminToken: AdminTokenCheck): boolean {
  const token = getAdminCookieToken(req);
  return token.length > 0 && isValidAdminToken(token);
}

const cookieFlags = (isHttps: boolean) => `Path=/; SameSite=Lax; HttpOnly${isHttps ? '; Secure' : ''}`;

export function setProfileSessionCookie(res: express.Response, token: string, isHttps: boolean): void {
  const maxAge = token ? Math.floor(PROFILE_SESSION_IDLE_MS / 1000) : 0;
  res.append(
    'Set-Cookie',
    `${PROFILE_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieFlags(isHttps)}; Max-Age=${maxAge}`
  );
}

/** Sets or clears both session cookies of this device. */
export function setSessionCookies(
  res: express.Response,
  profileToken: string,
  adminToken: string,
  isHttps: boolean
): void {
  const baseFlags = cookieFlags(isHttps);
  setProfileSessionCookie(res, profileToken, isHttps);
  res.append('Set-Cookie', `${LEGACY_PROFILE_COOKIE_NAME}=; ${baseFlags}; Max-Age=0`);
  if (adminToken) {
    res.append('Set-Cookie', `${ADMIN_COOKIE_NAME}=${encodeURIComponent(adminToken)}; ${baseFlags}; Max-Age=86400`);
  } else {
    res.append('Set-Cookie', `${ADMIN_COOKIE_NAME}=; ${baseFlags}; Max-Age=0`);
  }
}

/** Measurements and counts of the home network; signed-out clients get none. */
const NO_STATS: NetworkSnapshot['stats'] = {
  totalDevices: 0,
  onlineDevices: 0,
  untrustedDevices: 0,
  smartHomeCount: 0,
  activeLights: 0,
  powerDrawW: 0,
  solarGenW: 0,
  dashboardsCount: 0,
  webServicesCount: 0,
  upcomingEventsCount: 0,
  avgLatencyMs: 0,
};

/**
 * Builds the household-wide bundle of enabled & visible calendars and WebUntis timetables.
 * Shared basis for the active "Alle" family view and the screensaver kiosk (authenticated sessions only).
 */
export function buildFamilyCalendarBundle(snap: NetworkSnapshot): FamilyCalendarBundle {
  const calendarSources = (snap.calendarSources ?? []).filter(
    (s) => s.enabled && s.visible !== false && !s.hidden
  );
  // The bundle only ever reaches clients: never credentials or the feed address
  return buildBundle(snap, redactCalendarSources(calendarSources, false));
}

function buildBundle(snap: NetworkSnapshot, calendarSources: CalendarSource[]): FamilyCalendarBundle {
  const allowedSourceIds = new Set(calendarSources.map((s) => s.id));
  const calendarEvents = (snap.calendarEvents ?? []).filter((ev) => allowedSourceIds.has(ev.sourceId));
  const webUntisData = (snap.webUntisData ?? []).filter((d) => allowedSourceIds.has(d.sourceId));
  return {
    calendarSources,
    calendarEvents,
    webUntisData,
  };
}

export function filterSnapshotForProfile(
  snap: NetworkSnapshot,
  profile: FamilyProfile | null,
  isAdmin: boolean,
  roomConfig: RoomConfig,
  familyDisplay = false
): NetworkSnapshot {
  if (isAdmin) {
    return {
      ...snap,
      // Credentials stay on the server, even for admins (they are edited via the settings)
      calendarSources: redactCalendarSources(snap.calendarSources, false),
      familyCalendarData: buildFamilyCalendarBundle(snap),
    };
  }

  const eff = resolveEffectiveProfileModules(profile, false);

  // Guest / Family Mode: strictly public basic data only (no cameras, smartHome, calendars, timetables, services, devices)
  if (!profile) {
    const { localIp: _localIp, subnet: _subnet, gatewayIp: _gatewayIp, ...scan } = snap.scan;
    const { familyCalendarData: _omitFamily, ...restSnap } = snap;
    // Paired wall display ("Familie"): read-only calendars and timetables of the household, nothing else
    const family = familyDisplay ? buildFamilyCalendarBundle(snap) : null;
    return {
      ...restSnap,
      ...(family ? { familyCalendarData: family } : {}),
      // Warnings can name integration addresses, automations and their log name rooms and devices
      scan: { ...scan, warnings: [] },
      automations: [],
      automationLogs: [],
      // Zeros keep the shape the views rely on; `history` is the same readings over time
      stats: { ...NO_STATS },
      history: [],
      devices: [],
      services: [],
      smartHome: [],
      hueScenes: [],
      calendarSources: family?.calendarSources ?? [],
      calendarEvents: family?.calendarEvents ?? [],
      webUntisData: family?.webUntisData ?? [],
    };
  }

  let smartHome = eff.visible.smarthome ? snap.smartHome : [];
  if (!eff.visible.cameras) {
    smartHome = smartHome.filter((e) => e.domain !== 'camera');
  }

  const rooms = filterSmartHomeForProfile(
    smartHome,
    eff.visible.smarthome ? (snap.hueScenes ?? []) : [],
    roomConfig,
    profile,
    false
  );
  const restricted = isSmartHomeRoomRestricted(profile, false);

  const effectiveCals = new Set(getEffectiveCalendarIds(profile));
  const assignedTimetables = new Set(profile.assignedTimetableIds ?? []);

  const calendarSources = (snap.calendarSources ?? []).filter((s) => {
    if (!s.enabled || s.visible === false || s.hidden) return false;
    if (s.type === 'webuntis') {
      if (!eff.visible.timetables) return false;
      return assignedTimetables.size === 0 || assignedTimetables.has(s.id);
    }
    if (!eff.visible.calendars) return false;
    return effectiveCals.size === 0 || effectiveCals.has(s.id);
  });
  const allowedSourceIds = new Set(calendarSources.map((s) => s.id));

  const calendarEvents = eff.visible.calendars
    ? (snap.calendarEvents ?? []).filter((ev) => allowedSourceIds.has(ev.sourceId))
    : [];
  const webUntisData = eff.visible.timetables
    ? (snap.webUntisData ?? []).filter((d) => allowedSourceIds.has(d.sourceId))
    : [];

  return {
    ...snap,
    services: eff.visible.services ? snap.services : [],
    smartHome: rooms.entities,
    hueScenes: rooms.scenes,
    // Automations and their log name devices of all rooms
    ...(restricted ? { automations: [], automationLogs: [] } : {}),
    calendarSources: redactCalendarSources(calendarSources, false),
    calendarEvents,
    webUntisData,
    familyCalendarData: buildFamilyCalendarBundle(snap),
  };
}

/**
 * Strictly isolates mediaPresets per profile:
 * - Spotify favorites/presets are ALWAYS private to their owning profileId (never visible to other profiles or Guest).
 * - Non-Spotify (radio/youtube) presets are visible if shared (!profileId) or owned by the active profile.
 */
export function filterMediaPresetsForProfile(
  presets: HubData['mediaPresets'],
  profile: FamilyProfile | null
): HubData['mediaPresets'] {
  const list = Array.isArray(presets) ? presets : [];
  if (!profile) {
    // Guest mode: never expose any Spotify favorites or any profile-owned presets
    return list.filter((p) => p.kind !== 'spotify' && !p.profileId);
  }
  return list.filter((p) => {
    if (p.kind === 'spotify') {
      return Boolean(p.profileId && p.profileId === profile.id);
    }
    return !p.profileId || p.profileId === profile.id;
  });
}

export function filterHubForProfile(
  hub: HubData,
  profile: FamilyProfile | null,
  isAdmin: boolean,
  familyDisplay = false
): HubData {
  const isolatedPresets = filterMediaPresetsForProfile(hub.mediaPresets, profile);
  if (isAdmin) {
    return {
      ...hub,
      mediaPresets: isolatedPresets,
    };
  }

  const eff = resolveEffectiveProfileModules(profile, false);

  // Guest / Family Mode: keep only familyProfiles list for Startup Modal (and zero Spotify presets)
  if (!profile) {
    return {
      ...hub,
      // Paired wall display ("Familie"): tasks of everybody, read-only; the shopping list stays closed
      todoLists: familyDisplay ? hub.todoLists ?? [] : [],
      mealPlan: familyDisplay ? hub.mealPlan : [],
      shoppingList: [],
      mediaPresets: isolatedPresets,
    };
  }

  // Admins always see ALL task lists (including newly created lists) so nothing is hidden in Aufgaben or Profile Admin
  const fullListIds = getFullTodoListIds(profile);
  const todoLists = !eff.visible.todos
    ? []
    : fullListIds === null
      ? hub.todoLists ?? []
      : (hub.todoLists ?? []).flatMap((list) => {
          if (fullListIds.has(list.id)) return [list];
          // A task assigned to this profile has to reach it, whichever list it lives in
          const own = list.items.filter((item) => getTaskAssignedUserIds(item).includes(profile.id));
          return own.length > 0 ? [{ ...list, items: own }] : [];
        });

  return {
    ...hub,
    todoLists,
    mealPlan: eff.visible.meals ? hub.mealPlan : [],
    shoppingList: eff.visible.shopping ? hub.shoppingList : [],
    mediaPresets: isolatedPresets,
  };
}
