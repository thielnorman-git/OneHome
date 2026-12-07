import type {
  FamilyProfile,
  ProfileAdminOverrides,
  ProfileModuleKey,
  ProfileUserPreferences,
} from './types.js';

export const ALL_PROFILE_MODULES: ProfileModuleKey[] = [
  'calendars',
  'timetables',
  'todos',
  'shopping',
  'meals',
  'media',
  'smarthome',
  'cameras',
  'transit',
  'services',
];

export interface EffectiveProfileModules {
  isGuest: boolean;
  /** Whether the Admin permits this profile to access the module at all */
  allowed: Record<ProfileModuleKey, boolean>;
  /** Final visibility after applying Admin overrides > User preferences */
  visible: Record<ProfileModuleKey, boolean>;
  /** Modules locked/blocked by Admin (cannot be enabled by profile owner) */
  lockedByAdmin: Record<ProfileModuleKey, boolean>;
  /** Modules enforced/required by Admin (cannot be hidden by profile owner) */
  enforcedByAdmin: Record<ProfileModuleKey, boolean>;
}

/**
 * Resolves effective module permissions with strict hierarchical precedence:
 *   1. Admin Session (`isAdmin === true`) -> full access
 *   2. Guest / Family Mode (`!profile && !isAdmin`) -> strictly public basic widgets only (Transit/Weather/Clock)
 *   3. Authenticated Profile -> Admin `permissions` & `adminOverrides` ALWAYS override `userPreferences`
 */
export function resolveEffectiveProfileModules(
  profile: FamilyProfile | null,
  isAdmin: boolean
): EffectiveProfileModules {
  const allowed = {} as Record<ProfileModuleKey, boolean>;
  const visible = {} as Record<ProfileModuleKey, boolean>;
  const lockedByAdmin = {} as Record<ProfileModuleKey, boolean>;
  const enforcedByAdmin = {} as Record<ProfileModuleKey, boolean>;

  if (isAdmin) {
    for (const m of ALL_PROFILE_MODULES) {
      allowed[m] = true;
      visible[m] = true;
      lockedByAdmin[m] = false;
      enforcedByAdmin[m] = false;
    }
    return { isGuest: false, allowed, visible, lockedByAdmin, enforcedByAdmin };
  }

  // Guest / Family Mode: only public basic modules (Transit; Weather & Clock are always visible on Overview)
  if (!profile) {
    for (const m of ALL_PROFILE_MODULES) {
      const isPublic = m === 'transit';
      allowed[m] = isPublic;
      visible[m] = isPublic;
      lockedByAdmin[m] = !isPublic;
      enforcedByAdmin[m] = false;
    }
    return { isGuest: true, allowed, visible, lockedByAdmin, enforcedByAdmin };
  }

  const p = profile.permissions;
  const overrides: ProfileAdminOverrides = profile.adminOverrides ?? {};
  const prefs: ProfileUserPreferences = profile.userPreferences ?? {};
  const lockedSet = new Set<ProfileModuleKey>(overrides.lockedModules ?? []);
  const enforcedSet = new Set<ProfileModuleKey>(overrides.enforcedModules ?? []);
  const userHiddenSet = new Set<ProfileModuleKey>(prefs.hiddenModules ?? []);

  const basePerm: Record<ProfileModuleKey, boolean> = {
    calendars: p.canViewCalendars !== false,
    timetables: p.canViewTimetables !== false,
    todos: p.canViewTodos !== false,
    shopping: p.canViewShopping !== false,
    meals: p.canViewMeals !== false,
    media: p.canUseMedia !== false,
    smarthome: Boolean(p.canManageSmartHome),
    cameras: Boolean(p.canAccessAdmin || p.canViewCameras === true) && !overrides.lockCameraAccess,
    transit: p.canViewTransit !== false,
    services:
      p.canViewServices !== false && (profile.role !== 'child' || p.canViewServices === true),
  };

  for (const m of ALL_PROFILE_MODULES) {
    const isLocked = lockedSet.has(m) || (m === 'cameras' && Boolean(overrides.lockCameraAccess));
    const isAllowed = basePerm[m] && !isLocked;
    const isEnforced = isAllowed && enforcedSet.has(m);

    allowed[m] = isAllowed;
    lockedByAdmin[m] = !isAllowed;
    enforcedByAdmin[m] = isEnforced;
    // Admin overrides always win: user can only hide modules that are allowed AND not enforced
    visible[m] = isAllowed && (isEnforced || !userHiddenSet.has(m));
  }

  return { isGuest: false, allowed, visible, lockedByAdmin, enforcedByAdmin };
}

/**
 * Sanitizes a profile owner's userPreferences so that Admin locks & enforced modules
 * can NEVER be bypassed or overridden by client requests.
 */
export function clampUserPreferences(
  profile: FamilyProfile,
  incoming?: ProfileUserPreferences
): ProfileUserPreferences {
  const eff = resolveEffectiveProfileModules(profile, false);
  const rawHidden = Array.isArray(incoming?.hiddenModules) ? incoming.hiddenModules : [];
  const validHidden = Array.from(
    new Set(
      rawHidden.filter(
        (m): m is ProfileModuleKey =>
          ALL_PROFILE_MODULES.includes(m as ProfileModuleKey) &&
          eff.allowed[m as ProfileModuleKey] &&
          !eff.enforcedByAdmin[m as ProfileModuleKey]
      )
    )
  );
  return {
    hiddenModules: validHidden,
  };
}

/**
 * Returns the effective calendar IDs for a profile, guaranteeing Admin-enforced IDs are always included.
 */
export function getEffectiveCalendarIds(profile: FamilyProfile): string[] {
  const base = profile.assignedCalendarIds ?? [];
  const enforced = profile.adminOverrides?.enforcedCalendarIds ?? [];
  if (base.length === 0 && enforced.length === 0) return [];
  return Array.from(new Set([...base, ...enforced].filter(Boolean)));
}

/**
 * Returns the effective to-do list IDs for a profile, guaranteeing Admin-enforced IDs are always included.
 */
export function getEffectiveTodoListIds(profile: FamilyProfile): string[] {
  const base = profile.assignedTodoListIds ?? [];
  const enforced = profile.adminOverrides?.enforcedTodoListIds ?? [];
  if (base.length === 0 && enforced.length === 0) return [];
  return Array.from(new Set([...base, ...enforced].filter(Boolean)));
}
