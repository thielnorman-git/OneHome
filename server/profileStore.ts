import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type express from 'express';
import type { FamilyProfile, HubData, NetworkSnapshot, ProfileModuleKey } from '../shared/types.js';
import {
  ALL_PROFILE_MODULES,
  clampUserPreferences,
  getEffectiveCalendarIds,
  getEffectiveTodoListIds,
  resolveEffectiveProfileModules,
  restrictPinlessProfile,
} from '../shared/profilePermissions.js';
import { normalizeProfile } from './hubStore.js';
import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';
import { PROFILE_SESSION_IDLE_MS } from './profileSessions.js';

const DATA_DIR = getDataDir();
export const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
/** Holds the token of a server-verified profile session (see `profileSessions.ts`). */
export const PROFILE_SESSION_COOKIE_NAME = 'oh_profile_session';
/** Former plain-text profile id cookie. Never read any more, only cleared. */
const LEGACY_PROFILE_COOKIE_NAME = 'oh_active_profile';
export const ADMIN_COOKIE_NAME = 'oh_admin_session';

interface ProfilesDiskFile {
  version: 2;
  updatedAt: string;
  profiles: FamilyProfile[];
}

function cleanProfileRecord(raw: Partial<FamilyProfile>): FamilyProfile {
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
      canViewCameras:
        norm.permissions.canViewCameras ?? Boolean(norm.permissions.canAccessAdmin),
      canManageSettings:
        norm.permissions.canManageSettings ?? Boolean(norm.permissions.canAccessAdmin),
      ...(Array.isArray(norm.permissions.allowedCameraIds)
        ? { allowedCameraIds: norm.permissions.allowedCameraIds.filter(Boolean) }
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
      canChangeOwnPin: norm.permissions.canChangeOwnPin ?? (norm.role === 'admin' || norm.role === 'parent'),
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Content of `profiles.json`, or null if the file does not exist yet. A file that is there but cannot
 * be read or has no profile list throws: it must never be mistaken for "no profiles" and replaced.
 */
async function readProfilesFile(): Promise<{ list: FamilyProfile[]; isCurrentFormat: boolean } | null> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(PROFILES_FILE, 'utf8'));
    const list = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed.profiles : undefined;
    if (!Array.isArray(list) || !list.every(isRecord)) throw new Error('it contains no valid profile list');
    return {
      list: list as unknown as FamilyProfile[],
      isCurrentFormat: isRecord(parsed) && parsed.version === 2,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(
      `Cannot load ${PROFILES_FILE}: ${(err as Error).message}. The file was left unchanged; repair it or restore it from a backup.`,
      { cause: err }
    );
  }
}

/**
 * Loads profiles from `data/profiles.json`.
 * If `data/profiles.json` does not exist yet, migrates existing profiles from `hub.familyProfiles` once.
 * A defective file throws and is not overwritten.
 */
export async function loadProfilesStore(legacyHubProfiles?: FamilyProfile[]): Promise<FamilyProfile[]> {
  const stored = await readProfilesFile();
  if (!stored || (stored.list.length === 0 && (legacyHubProfiles?.length ?? 0) > 0)) {
    const migrated = (legacyHubProfiles ?? []).map(cleanProfileRecord);
    await saveProfilesStore(migrated);
    return migrated;
  }
  const hadLegacyRole = stored.list.some(
    (p) =>
      typeof (p as { role?: unknown }).role === 'string' &&
      !['admin', 'parent', 'member'].includes(String((p as { role?: unknown }).role))
  );
  const cleaned = stored.list.map(cleanProfileRecord);
  if (stored.isCurrentFormat && !hadLegacyRole) {
    return cleaned;
  }
  await saveProfilesStore(cleaned);
  return cleaned;
}

export async function saveProfilesStore(profiles: FamilyProfile[]): Promise<FamilyProfile[]> {
  const cleaned = profiles.map(cleanProfileRecord);
  const payload: ProfilesDiskFile = {
    version: 2,
    updatedAt: new Date().toISOString(),
    profiles: cleaned,
  };
  await writeJsonAtomic(PROFILES_FILE, payload);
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
} {
  const explicitGuest =
    req.query?.guest === '1' || req.headers['x-onehome-guest'] === '1';
  if (explicitGuest) {
    return { profileId: undefined, profile: null, isAdmin: false };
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

  return { profileId: profile?.id, profile, isAdmin };
}

export type AdminTokenCheck = (token: string) => boolean;

export interface SessionAuth {
  isValidAdminToken: AdminTokenCheck;
  /** Profile id behind a profile session token, undefined if the token is unknown or expired. */
  getProfileIdForToken: (token: string) => string | undefined;
}

/** Profile session token sent by this request, or '' if it carries none. */
export function getProfileSessionToken(req: express.Request): string {
  return parseCookies(req.headers.cookie)[PROFILE_SESSION_COOKIE_NAME] ?? '';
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

export function filterSnapshotForProfile(
  snap: NetworkSnapshot,
  profile: FamilyProfile | null,
  isAdmin: boolean
): NetworkSnapshot {
  if (isAdmin) return snap;

  const eff = resolveEffectiveProfileModules(profile, false);

  // Guest / Family Mode: strictly public basic data only (no cameras, smartHome, calendars, timetables, services, devices)
  if (!profile) {
    return {
      ...snap,
      devices: [],
      services: [],
      smartHome: [],
      hueScenes: [],
      calendarSources: [],
      calendarEvents: [],
      webUntisData: [],
    };
  }

  let smartHome = eff.visible.smarthome ? snap.smartHome : [];
  if (!eff.visible.cameras) {
    smartHome = smartHome.filter((e) => e.domain !== 'camera');
  }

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
    smartHome,
    hueScenes: eff.visible.smarthome ? snap.hueScenes : [],
    calendarSources,
    calendarEvents,
    webUntisData,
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
  isAdmin: boolean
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
      todoLists: [],
      mealPlan: [],
      shoppingList: [],
      mediaPresets: isolatedPresets,
    };
  }

  const effectiveTodos = new Set(getEffectiveTodoListIds(profile));
  // Admins always see ALL task lists (including newly created lists) so nothing is hidden in Aufgaben or Profile Admin
  const todoLists = !eff.visible.todos
    ? []
    : profile.role === 'admin' || effectiveTodos.size === 0
      ? hub.todoLists ?? []
      : (hub.todoLists ?? []).filter((t) => effectiveTodos.has(t.id));

  return {
    ...hub,
    todoLists,
    mealPlan: eff.visible.meals ? hub.mealPlan : [],
    shoppingList: eff.visible.shopping ? hub.shoppingList : [],
    mediaPresets: isolatedPresets,
  };
}
