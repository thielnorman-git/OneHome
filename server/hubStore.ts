import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FamilyPermissions, FamilyProfile, FamilyRole, HubData } from '../shared/types.js';

import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';
import { openDatabase } from './db/connection.js';
import { readShopping, readTodoLists, writeShopping, writeTodoLists } from './db/repo.js';

const DATA_DIR = getDataDir();
const HUB_FILE = path.join(DATA_DIR, 'hub.json');

export function deriveInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'OH';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function defaultPermissionsForRole(role: FamilyRole): FamilyPermissions {
  if (role === 'admin') {
    return {
      canAccessAdmin: true,
      canExitKiosk: true,
      canManageProfiles: true,
      canManageMembers: true,
      canChangeOwnPin: true,
      canManageSmartHome: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditTodos: true,
      canEditInventory: true,
      canViewCameras: true,
      canManageSettings: true,
      canUseMedia: true,
      canViewServices: true,
      canViewCalendars: true,
      canViewTimetables: true,
      canViewTodos: true,
      canViewShopping: true,
      canViewInventory: true,
      canViewMeals: true,
      canViewTransit: true,
    };
  }
  if (role === 'parent') {
    return {
      canAccessAdmin: false,
      canExitKiosk: true,
      canManageProfiles: false,
      canManageMembers: true,
      canChangeOwnPin: true,
      canManageSmartHome: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditTodos: true,
      canEditInventory: true,
      canViewCameras: false,
      canManageSettings: false,
      canUseMedia: true,
      canViewServices: false,
      canViewCalendars: true,
      canViewTimetables: true,
      canViewTodos: true,
      canViewShopping: true,
      canViewInventory: true,
      canViewMeals: true,
      canViewTransit: true,
    };
  }
  return {
    canAccessAdmin: false,
    canExitKiosk: false,
    canManageProfiles: false,
    canManageMembers: false,
    canChangeOwnPin: false,
    canManageSmartHome: false,
    canEditMeals: false,
    canEditShopping: true,
    canEditTodos: true,
    canViewCameras: false,
    canManageSettings: false,
    canUseMedia: true,
    canViewServices: false,
    canViewCalendars: true,
    canViewTimetables: true,
    canViewTodos: true,
    canViewShopping: true,
    canViewMeals: true,
    canViewTransit: true,
  };
}

const SCRYPT_PREFIX = 'scrypt$v1$';

export function hashProfilePin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

export function isLegacyProfilePinHash(pinHash?: string): boolean {
  return Boolean(pinHash && !pinHash.startsWith(SCRYPT_PREFIX));
}

export function verifyProfilePin(pin: string, pinHash?: string): boolean {
  if (!pinHash) return true;
  if (pinHash.startsWith(SCRYPT_PREFIX)) {
    const rest = pinHash.slice(SCRYPT_PREFIX.length);
    const [salt, storedHex] = rest.split('$');
    if (!salt || !storedHex) return false;
    try {
      const derived = crypto.scryptSync(pin, salt, 64);
      const stored = Buffer.from(storedHex, 'hex');
      if (derived.length !== stored.length) return false;
      return crypto.timingSafeEqual(stored, derived);
    } catch {
      return false;
    }
  }
  // Backward-compatible verification for legacy unsalted SHA-256 PIN hashes
  const legacyCandidate = crypto
    .createHash('sha256')
    .update(`onehome-profile-pin-v1:${pin}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(pinHash, 'hex'), Buffer.from(legacyCandidate, 'hex'));
  } catch {
    return pinHash === legacyCandidate;
  }
}

export function normalizeRole(raw: unknown): FamilyRole {
  if (raw === 'admin') return 'admin';
  if (raw === 'parent' || raw === 'adult') return 'parent';
  // Migrate legacy 'child', 'user', 'guest' cleanly to unified 'member' role
  return 'member';
}

export function normalizeProfile(raw: Partial<FamilyProfile> & { role?: unknown }): FamilyProfile {
  const role = normalizeRole(raw.role);
  const name = String(raw.name ?? '').trim() || 'Familie';
  const displayName = String(raw.displayName ?? '').trim() || name;
  const defaults = defaultPermissionsForRole(role);
  const p = (raw.permissions ?? {}) as Partial<FamilyPermissions>;
  return {
    id: String(raw.id || `profile-${Date.now()}`),
    name,
    displayName,
    avatar: typeof raw.avatar === 'string' ? raw.avatar.trim() : '',
    initials: String(raw.initials ?? '').trim().slice(0, 3).toUpperCase() || deriveInitials(displayName),
    color: typeof raw.color === 'string' && raw.color.startsWith('#') ? raw.color : '#06b6d4',
    ...(typeof raw.avatarImageUrl === 'string' && raw.avatarImageUrl.startsWith('/api/profile-avatars/')
      ? { avatarImageUrl: raw.avatarImageUrl.trim() }
      : {}),
    ...(typeof raw.backgroundImageUrl === 'string' && raw.backgroundImageUrl.startsWith('/api/profile-backgrounds/')
      ? { backgroundImageUrl: raw.backgroundImageUrl.trim() }
      : {}),
    role,
    pinHash: typeof raw.pinHash === 'string' && raw.pinHash ? raw.pinHash : undefined,
    permissions: {
      canAccessAdmin: typeof p.canAccessAdmin === 'boolean' ? p.canAccessAdmin : defaults.canAccessAdmin,
      canExitKiosk: typeof p.canExitKiosk === 'boolean' ? p.canExitKiosk : defaults.canExitKiosk,
      canManageProfiles: typeof p.canManageProfiles === 'boolean' ? p.canManageProfiles : defaults.canManageProfiles,
      canManageSmartHome: typeof p.canManageSmartHome === 'boolean' ? p.canManageSmartHome : defaults.canManageSmartHome,
      canEditMeals: typeof p.canEditMeals === 'boolean' ? p.canEditMeals : defaults.canEditMeals,
      canEditShopping: typeof p.canEditShopping === 'boolean' ? p.canEditShopping : defaults.canEditShopping,
      canEditTodos: typeof p.canEditTodos === 'boolean' ? p.canEditTodos : defaults.canEditTodos,
      // Migration without privilege escalation: missing -> same as (normalized) canEditShopping
      canEditInventory:
        typeof p.canEditInventory === 'boolean'
          ? p.canEditInventory
          : typeof p.canEditShopping === 'boolean'
            ? p.canEditShopping
            : defaults.canEditShopping,
      canViewCameras:
        typeof p.canViewCameras === 'boolean' ? p.canViewCameras : Boolean(p.canAccessAdmin ?? defaults.canAccessAdmin),
      canManageSettings:
        typeof p.canManageSettings === 'boolean'
          ? p.canManageSettings
          : Boolean(p.canAccessAdmin ?? defaults.canAccessAdmin),
      ...(Array.isArray(p.allowedCameraIds) ? { allowedCameraIds: p.allowedCameraIds.map(String).filter(Boolean) } : {}),
      canUseMedia: typeof p.canUseMedia === 'boolean' ? p.canUseMedia : true,
      canViewServices: typeof p.canViewServices === 'boolean' ? p.canViewServices : role === 'admin',
      canViewCalendars: typeof p.canViewCalendars === 'boolean' ? p.canViewCalendars : true,
      canViewTimetables: typeof p.canViewTimetables === 'boolean' ? p.canViewTimetables : true,
      canViewTodos: typeof p.canViewTodos === 'boolean' ? p.canViewTodos : true,
      canViewShopping: typeof p.canViewShopping === 'boolean' ? p.canViewShopping : true,
      canViewInventory: typeof p.canViewInventory === 'boolean' ? p.canViewInventory : true,
      canViewMeals: typeof p.canViewMeals === 'boolean' ? p.canViewMeals : true,
      canViewTransit: typeof p.canViewTransit === 'boolean' ? p.canViewTransit : true,
      canChangeOwnPin:
        typeof p.canChangeOwnPin === 'boolean' ? p.canChangeOwnPin : defaults.canChangeOwnPin,
      canManageMembers:
        typeof p.canManageMembers === 'boolean' ? p.canManageMembers : defaults.canManageMembers,
    },
    ...(raw.adminOverrides ? { adminOverrides: raw.adminOverrides } : {}),
    ...(raw.parentOverrides ? { parentOverrides: raw.parentOverrides } : {}),
    ...(raw.userPreferences ? { userPreferences: raw.userPreferences } : {}),
    assignedCalendarIds: Array.isArray(raw.assignedCalendarIds) ? raw.assignedCalendarIds.map(String) : [],
    assignedTimetableIds: Array.isArray(raw.assignedTimetableIds) ? raw.assignedTimetableIds.map(String) : [],
    assignedTodoListIds: Array.isArray(raw.assignedTodoListIds) ? raw.assignedTodoListIds.map(String) : [],
    mealWishes: Array.isArray(raw.mealWishes) ? raw.mealWishes.map(String).filter(Boolean) : [],
    personalSettings: raw.personalSettings
      ? {
          spotifyUrl: typeof raw.personalSettings.spotifyUrl === 'string' ? raw.personalSettings.spotifyUrl.trim() : '',
          spotifyLabel: typeof raw.personalSettings.spotifyLabel === 'string' ? raw.personalSettings.spotifyLabel.trim() : '',
          youtubeUrl: typeof raw.personalSettings.youtubeUrl === 'string' ? raw.personalSettings.youtubeUrl.trim() : '',
          youtubeLabel: typeof raw.personalSettings.youtubeLabel === 'string' ? raw.personalSettings.youtubeLabel.trim() : '',
          spotifyConnected: Boolean(raw.personalSettings.spotifyConnected),
          spotifyProvider:
            raw.personalSettings.spotifyProvider === 'google' ||
            raw.personalSettings.spotifyProvider === 'apple' ||
            raw.personalSettings.spotifyProvider === 'facebook' ||
            raw.personalSettings.spotifyProvider === 'spotify'
              ? raw.personalSettings.spotifyProvider
              : undefined,
          ...(typeof raw.personalSettings.spotifyClientId === 'string' && raw.personalSettings.spotifyClientId.trim()
            ? { spotifyClientId: raw.personalSettings.spotifyClientId.trim() }
            : {}),
          ...(typeof raw.personalSettings.spotifyClientSecret === 'string' && raw.personalSettings.spotifyClientSecret.trim()
            ? { spotifyClientSecret: raw.personalSettings.spotifyClientSecret.trim() }
            : {}),
          ...(typeof raw.personalSettings.spotifyAccessToken === 'string' && raw.personalSettings.spotifyAccessToken.trim()
            ? { spotifyAccessToken: raw.personalSettings.spotifyAccessToken.trim() }
            : {}),
          ...(typeof raw.personalSettings.spotifyRefreshToken === 'string' && raw.personalSettings.spotifyRefreshToken.trim()
            ? { spotifyRefreshToken: raw.personalSettings.spotifyRefreshToken.trim() }
            : {}),
          ...(typeof raw.personalSettings.spotifyTokenExpiry === 'number' && Number.isFinite(raw.personalSettings.spotifyTokenExpiry)
            ? { spotifyTokenExpiry: raw.personalSettings.spotifyTokenExpiry }
            : {}),
          ...(typeof raw.personalSettings.spotifyDisplayName === 'string' && raw.personalSettings.spotifyDisplayName.trim()
            ? { spotifyDisplayName: raw.personalSettings.spotifyDisplayName.trim() }
            : {}),
          ...(typeof raw.personalSettings.spotifyScopes === 'string' && raw.personalSettings.spotifyScopes.trim()
            ? { spotifyScopes: raw.personalSettings.spotifyScopes.trim() }
            : {}),
          youtubeConnected: Boolean(raw.personalSettings.youtubeConnected),
          homeTransitStop:
            raw.personalSettings.homeTransitStop &&
            raw.personalSettings.homeTransitStop.id &&
            raw.personalSettings.homeTransitStop.name
              ? {
                  id: String(raw.personalSettings.homeTransitStop.id),
                  name: String(raw.personalSettings.homeTransitStop.name),
                }
              : null,
        }
      : undefined,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export function sanitizeProfileForClient(profile: FamilyProfile): FamilyProfile {
  const { pinHash, personalSettings, ...rest } = profile;
  let safePersonalSettings = personalSettings;
  if (personalSettings) {
    const {
      spotifyClientSecret,
      spotifyAccessToken,
      spotifyRefreshToken,
      ...publicPersonal
    } = personalSettings;
    const scopeSet = new Set((publicPersonal.spotifyScopes ?? '').split(/\s+/).filter(Boolean));
    safePersonalSettings = {
      ...publicPersonal,
      hasSpotifyClientSecret: Boolean(spotifyClientSecret?.trim()),
      hasSpotifyLibraryAuth: Boolean(spotifyRefreshToken?.trim() || spotifyAccessToken?.trim()),
      hasSpotifyStreamingScope:
        scopeSet.has('streaming') &&
        scopeSet.has('playlist-read-private') &&
        scopeSet.has('playlist-read-collaborative') &&
        scopeSet.has('user-library-read') &&
        scopeSet.has('user-read-playback-state') &&
        scopeSet.has('user-modify-playback-state'),
    };
  }
  return {
    ...rest,
    ...(safePersonalSettings ? { personalSettings: safePersonalSettings } : {}),
    hasPin: Boolean(pinHash),
  };
}

export function sanitizeHubForClient(hub: HubData): HubData {
  return {
    ...hub,
    familyProfiles: (hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  };
}

export const DEFAULT_HUB_DATA: HubData = {
  mealPlan: [],
  shoppingList: [
    { id: 'shop-1', name: 'Milk', quantity: '2L', category: 'Dairy', checked: false, addedAt: new Date().toISOString() },
    { id: 'shop-2', name: 'Fresh Berries', quantity: '250g', category: 'Produce', checked: false, addedAt: new Date().toISOString() },
    { id: 'shop-3', name: 'Coffee Beans', quantity: '500g', category: 'Pantry', checked: false, addedAt: new Date().toISOString() },
  ],
  mediaPresets: [
    {
      id: 'radio-somafm-groove',
      kind: 'radio',
      title: 'SomaFM Groove Salad',
      subtitle: 'Ambient / Downtempo',
      url: 'https://ice1.somafm.com/groovesalad-128-mp3',
    },
    {
      id: 'radio-somafm-lush',
      kind: 'radio',
      title: 'SomaFM Lush',
      subtitle: 'Electronic & Chill',
      url: 'https://ice1.somafm.com/lush-128-mp3',
    },
    {
      id: 'radio-dlf',
      kind: 'radio',
      title: 'Deutschlandfunk',
      subtitle: 'News & Culture (DE)',
      url: 'https://st01.sslstream.dlf.de/dlf/01/128/mp3/stream.mp3',
    },
    {
      id: 'spotify-lofi',
      kind: 'spotify',
      title: 'Lo-Fi Beats Focus',
      subtitle: 'Spotify Playlist',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn',
    },
    {
      id: 'yt-lofi',
      kind: 'youtube',
      title: 'Lofi Girl Radio',
      subtitle: 'YouTube Stream',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    },
  ],
  todoLists: [
    {
      id: 'todo-home',
      name: 'Haushalt',
      color: '#06b6d4',
      items: [
        {
          id: 'task-1',
          title: 'Pflanzen gießen',
          done: false,
          priority: 'normal',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'task-2',
          title: 'Batterien für Thermostate prüfen',
          done: false,
          priority: 'high',
          createdAt: new Date().toISOString(),
        },
      ],
    },
    {
      id: 'todo-family',
      name: 'Familie',
      color: '#10b981',
      items: [],
    },
  ],
  savedRecipes: [
    {
      id: 'rec-pasta-pesto',
      title: 'Cremige Basilikum-Pesto-Pasta',
      servings: '4',
      prepTime: '20 min',
      ingredients: ['400g Spaghetti', '1 Glas Basilikum-Pesto', '200g Kirschtomaten', '60g Parmesan', '30g Pinienkerne'],
      instructions:
        '1. Pasta in reichlich Salzwasser al dente kochen und eine Tasse Kochwasser auffangen.\n2. Pinienkerne in einer trockenen Pfanne goldbraun rösten, Kirschtomaten halbieren.\n3. Nudeln abgießen, mit Pesto, etwas Kochwasser und Tomaten vermengen.\n4. Mit geriebenem Parmesan und Pinienkernen servieren.',
      tags: ['Schnell', 'Vegetarisch'],
    },
  ],
  familyProfiles: [
    {
      id: 'profile-parents',
      name: 'Eltern',
      displayName: 'Eltern',
      avatar: '👨‍👩‍👧‍👦',
      initials: 'EL',
      color: '#06b6d4',
      role: 'admin',
      permissions: defaultPermissionsForRole('admin'),
      assignedCalendarIds: [],
      assignedTimetableIds: [],
      assignedTodoListIds: ['todo-home', 'todo-family'],
      mealWishes: ['Cremige Basilikum-Pesto-Pasta'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'profile-kids',
      name: 'Kinder',
      displayName: 'Kinder',
      avatar: '🧒',
      initials: 'KI',
      color: '#f59e0b',
      role: 'member',
      permissions: defaultPermissionsForRole('member'),
      assignedCalendarIds: [],
      assignedTimetableIds: [],
      assignedTodoListIds: ['todo-family'],
      mealWishes: ['Pfannkuchen', 'Selbstgemachte Pizza'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
};

/** Profiles that `hub.json` of old installations carried, or the defaults, with at least one admin. */
export function normalizeHubProfiles(stored: unknown): FamilyProfile[] {
  const profiles =
    Array.isArray(stored) && stored.length
      ? stored.map((p) => normalizeProfile(p))
      : (DEFAULT_HUB_DATA.familyProfiles ?? []).map((p) => normalizeProfile(p));
  // Guarantee at least one admin profile exists even after migrating legacy data
  if (profiles.length > 0 && !profiles.some((p) => p.role === 'admin')) {
    profiles[0] = {
      ...profiles[0],
      role: 'admin',
      permissions: { ...profiles[0].permissions, ...defaultPermissionsForRole('admin') },
    };
  }
  return profiles;
}

/**
 * The household document. Task lists, shopping list and purchase log come from `onehome.db`, the
 * rest still from `hub.json`.
 */
export async function loadHubData(): Promise<HubData> {
  // Outside the try: a database error must never be answered with defaults that the next save writes
  const db = openDatabase();
  const todoLists = readTodoLists(db);
  const { shoppingList, inventory } = readShopping(db);
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(HUB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<HubData>;
    return {
      mealPlan: Array.isArray(parsed.mealPlan) ? parsed.mealPlan : [],
      mealCalendar:
        parsed.mealCalendar && typeof parsed.mealCalendar === 'object' ? parsed.mealCalendar : {},
      savedRecipes: Array.isArray(parsed.savedRecipes) ? parsed.savedRecipes : DEFAULT_HUB_DATA.savedRecipes,
      shoppingList,
      mediaPresets: Array.isArray(parsed.mediaPresets) && parsed.mediaPresets.length ? parsed.mediaPresets : DEFAULT_HUB_DATA.mediaPresets,
      todoLists,
      familyProfiles: normalizeHubProfiles(parsed.familyProfiles),
      ...(parsed.knownDevices && typeof parsed.knownDevices === 'object' && !Array.isArray(parsed.knownDevices)
        ? { knownDevices: parsed.knownDevices }
        : {}),
      ...(Array.isArray(parsed.manualDevices) ? { manualDevices: parsed.manualDevices } : {}),
      ...(Array.isArray(parsed.deletedDeviceIds) ? { deletedDeviceIds: parsed.deletedDeviceIds } : {}),
      ...(Array.isArray(parsed.ignoredDeviceIds) ? { ignoredDeviceIds: parsed.ignoredDeviceIds } : {}),
      ...(inventory ? { inventory } : {}),
    };
  } catch {
    return {
      ...structuredClone(DEFAULT_HUB_DATA),
      mealCalendar: {},
      shoppingList,
      todoLists,
      ...(inventory ? { inventory } : {}),
    };
  }
}

export async function saveHubData(next: HubData): Promise<HubData> {
  // Single Source of Truth: familyProfiles live in the profile store, tasks, shopping list and purchase
  // log in `onehome.db`. None of them is written to `data/hub.json`; the full object is returned.
  const { familyProfiles: _omittedProfiles, todoLists, shoppingList, inventory, ...diskPayload } = next;
  const db = openDatabase();
  db.transaction(() => {
    writeTodoLists(db, todoLists ?? []);
    writeShopping(db, shoppingList ?? [], inventory);
  })();
  await writeJsonAtomic(HUB_FILE, diskPayload);
  return next;
}
