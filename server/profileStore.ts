import fs from 'node:fs/promises';
import path from 'node:path';
import type express from 'express';
import type { FamilyProfile, HubData, NetworkSnapshot } from '../shared/types.js';
import { normalizeProfile } from './hubStore.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
export const PROFILE_COOKIE_NAME = 'oh_active_profile';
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
      canViewCameras:
        norm.permissions.canViewCameras ?? Boolean(norm.permissions.canAccessAdmin),
      canManageSettings:
        norm.permissions.canManageSettings ?? Boolean(norm.permissions.canAccessAdmin),
      ...(Array.isArray(norm.permissions.allowedCameraIds)
        ? { allowedCameraIds: norm.permissions.allowedCameraIds.filter(Boolean) }
        : {}),
      canUseMedia: norm.permissions.canUseMedia ?? true,
      canViewServices: norm.permissions.canViewServices ?? norm.role !== 'child',
      canViewCalendars: norm.permissions.canViewCalendars ?? true,
      canViewTransit: norm.permissions.canViewTransit ?? true,
    },
    assignedCalendarIds: Array.from(new Set((norm.assignedCalendarIds ?? []).filter(Boolean))),
    assignedTimetableIds: Array.from(new Set((norm.assignedTimetableIds ?? []).filter(Boolean))),
    assignedTodoListIds: Array.from(new Set((norm.assignedTodoListIds ?? []).filter(Boolean))),
    mealWishes: norm.mealWishes ?? [],
    ...(norm.personalSettings ? { personalSettings: norm.personalSettings } : {}),
    createdAt: norm.createdAt,
    updatedAt: norm.updatedAt,
  };
}

/**
 * Loads profiles from `data/profiles.json`.
 * If `data/profiles.json` does not exist yet, migrates existing profiles from `hub.familyProfiles` once.
 */
export async function loadProfilesStore(legacyHubProfiles?: FamilyProfile[]): Promise<FamilyProfile[]> {
  try {
    const raw = await fs.readFile(PROFILES_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ProfilesDiskFile> | FamilyProfile[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.profiles)
        ? parsed.profiles
        : [];
    const cleaned = list.map(cleanProfileRecord);
    if (!Array.isArray(parsed) && parsed.version === 2) {
      return cleaned;
    }
    await saveProfilesStore(cleaned);
    return cleaned;
  } catch {
    const migrated = (legacyHubProfiles ?? []).map(cleanProfileRecord);
    await saveProfilesStore(migrated);
    return migrated;
  }
}

export async function saveProfilesStore(profiles: FamilyProfile[]): Promise<FamilyProfile[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const cleaned = profiles.map(cleanProfileRecord);
  const payload: ProfilesDiskFile = {
    version: 2,
    updatedAt: new Date().toISOString(),
    profiles: cleaned,
  };
  await fs.writeFile(PROFILES_FILE, JSON.stringify(payload, null, 2), 'utf8');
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
  adminSessionValid: boolean
): {
  profileId?: string;
  profile: FamilyProfile | null;
  isAdmin: boolean;
} {
  const cookies = parseCookies(req.headers.cookie);
  const headerProfile =
    (typeof req.headers['x-active-profile-id'] === 'string' && req.headers['x-active-profile-id']) ||
    (typeof req.headers['x-onehome-profile'] === 'string' && req.headers['x-onehome-profile']) ||
    (typeof req.query.profileId === 'string' && req.query.profileId) ||
    cookies[PROFILE_COOKIE_NAME] ||
    '';

  const profileId = headerProfile.trim() || undefined;
  const profile = profileId ? profiles.find((p) => p.id === profileId) ?? null : null;

  const adminFlag =
    req.query.admin === '1' ||
    req.headers['x-onehome-admin'] === '1' ||
    cookies[ADMIN_COOKIE_NAME] === '1';

  const isAdmin =
    adminFlag &&
    adminSessionValid &&
    (!profile || Boolean(profile.permissions.canAccessAdmin));

  return { profileId, profile, isAdmin };
}

export function setSessionCookies(
  res: express.Response,
  profileId: string,
  isAdmin: boolean,
  isHttps: boolean
): void {
  const baseFlags = `Path=/; SameSite=Lax${isHttps ? '; Secure' : ''}`;
  if (profileId) {
    res.append('Set-Cookie', `${PROFILE_COOKIE_NAME}=${encodeURIComponent(profileId)}; ${baseFlags}; Max-Age=86400`);
  } else {
    res.append('Set-Cookie', `${PROFILE_COOKIE_NAME}=; ${baseFlags}; Max-Age=0`);
  }
  if (isAdmin) {
    res.append('Set-Cookie', `${ADMIN_COOKIE_NAME}=1; ${baseFlags}; Max-Age=86400`);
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

  // Strict Default-Deny: without an authenticated profile, expose NO cameras, private calendars, or timetables
  if (!profile) {
    return {
      ...snap,
      smartHome: snap.smartHome.filter((e) => e.domain !== 'camera'),
      calendarSources: [],
      calendarEvents: [],
      webUntisData: [],
    };
  }

  const p = profile.permissions;
  const canViewCameras = Boolean(p.canAccessAdmin || p.canViewCameras === true);
  const smartHome = canViewCameras
    ? snap.smartHome
    : snap.smartHome.filter((e) => e.domain !== 'camera');

  const assignedCals = new Set(profile.assignedCalendarIds ?? []);
  const assignedTimetables = new Set(profile.assignedTimetableIds ?? []);

  const calendarSources = (snap.calendarSources ?? []).filter((s) => {
    if (!s.enabled || s.visible === false || s.hidden) return false;
    if (s.type === 'webuntis') {
      return assignedTimetables.size === 0 || assignedTimetables.has(s.id);
    }
    if (p.canViewCalendars === false) return false;
    return assignedCals.size === 0 || assignedCals.has(s.id);
  });
  const allowedSourceIds = new Set(calendarSources.map((s) => s.id));

  const calendarEvents = (snap.calendarEvents ?? []).filter((ev) => allowedSourceIds.has(ev.sourceId));
  const webUntisData = (snap.webUntisData ?? []).filter((d) => allowedSourceIds.has(d.sourceId));

  return {
    ...snap,
    smartHome,
    calendarSources,
    calendarEvents,
    webUntisData,
  };
}

export function filterHubForProfile(
  hub: HubData,
  profile: FamilyProfile | null,
  isAdmin: boolean
): HubData {
  if (isAdmin) return hub;
  // Strict Default-Deny: without an active profile, keep only familyProfiles list for Startup Modal
  if (!profile) {
    return {
      ...hub,
      todoLists: [],
      mealPlan: [],
      shoppingList: [],
    };
  }
  const assignedTodos = new Set(profile.assignedTodoListIds ?? []);
  if (assignedTodos.size === 0) return hub;
  return {
    ...hub,
    todoLists: (hub.todoLists ?? []).filter((t) => assignedTodos.has(t.id)),
  };
}
