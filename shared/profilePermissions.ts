import type {
  CameraConfig,
  CameraSettings,
  FamilyPermissions,
  FamilyProfile,
  ProfileAdminOverrides,
  ProfileCalendarView,
  ProfileModuleKey,
  ProfileTodoView,
  ProfileUserPreferences,
  ProfileWebUntisView,
} from './types.js';

export const ALL_PROFILE_CALENDAR_VIEWS: readonly ProfileCalendarView[] = [
  'day',
  'five_day',
  'week',
  'month',
  'profiles',
  'agenda',
];

export const ALL_PROFILE_WEBUNTIS_VIEWS: readonly ProfileWebUntisView[] = [
  'day',
  'week_matrix',
  'profiles',
];

export const ALL_PROFILE_TODO_VIEWS: readonly ProfileTodoView[] = ['board', 'list', 'week', 'month'];

export const DEFAULT_CALENDAR_VIEW: ProfileCalendarView = 'week';
export const DEFAULT_WEBUNTIS_VIEW: ProfileWebUntisView = 'week_matrix';
export const DEFAULT_TODO_VIEW: ProfileTodoView = 'week';

export function normalizeProfileCalendarView(value: unknown): ProfileCalendarView | undefined {
  if (typeof value === 'string' && (ALL_PROFILE_CALENDAR_VIEWS as readonly string[]).includes(value)) {
    return value as ProfileCalendarView;
  }
  return undefined;
}

export function normalizeProfileWebUntisView(value: unknown): ProfileWebUntisView | undefined {
  if (typeof value === 'string' && (ALL_PROFILE_WEBUNTIS_VIEWS as readonly string[]).includes(value)) {
    return value as ProfileWebUntisView;
  }
  return undefined;
}

export function normalizeProfileTodoView(value: unknown): ProfileTodoView | undefined {
  if (typeof value === 'string' && (ALL_PROFILE_TODO_VIEWS as readonly string[]).includes(value)) {
    return value as ProfileTodoView;
  }
  return undefined;
}

export function resolveProfileCalendarView(
  profile: Pick<FamilyProfile, 'userPreferences'> | null | undefined
): ProfileCalendarView {
  return normalizeProfileCalendarView(profile?.userPreferences?.defaultCalendarView) ?? DEFAULT_CALENDAR_VIEW;
}

export function resolveProfileWebUntisView(
  profile: Pick<FamilyProfile, 'userPreferences'> | null | undefined
): ProfileWebUntisView {
  return normalizeProfileWebUntisView(profile?.userPreferences?.defaultWebUntisView) ?? DEFAULT_WEBUNTIS_VIEW;
}

export function resolveProfileTodoView(
  profile: Pick<FamilyProfile, 'userPreferences'> | null | undefined
): ProfileTodoView {
  return normalizeProfileTodoView(profile?.userPreferences?.defaultTodoView) ?? DEFAULT_TODO_VIEW;
}

export const ALL_PROFILE_MODULES: ProfileModuleKey[] = [
  'calendars',
  'timetables',
  'todos',
  'shopping',
  'inventory',
  'meals',
  'media',
  'smarthome',
  'security',
  'cameras',
  'transit',
  'services',
];

/** Modules that hang under a parent module: without the parent they are neither allowed nor visible. */
export const MODULE_PARENT: Partial<Record<ProfileModuleKey, ProfileModuleKey>> = { cameras: 'security' };

/**
 * Parent right `Sicherheit` of the permissions object. Missing (profiles from before the category)
 * follows `canViewCameras`, so nobody gains it silently and nobody loses cameras.
 */
export function holdsSecurityRight(p: Partial<FamilyPermissions>): boolean {
  return Boolean(p.canAccessAdmin) || (p.canViewSecurity ?? p.canViewCameras) === true;
}

/** Modules that ONLY Admin (God Mode) may enable/disable or reveal in profile configuration */
export const ADMIN_EXCLUSIVE_MODULES: ProfileModuleKey[] = ['cameras', 'services'];

export type EditDomain = 'shopping' | 'meals' | 'inventory';

/**
 * Single source of truth for domain WRITE rights (used by server guards AND UI):
 *   - verified admin session -> always allowed
 *   - guest (no profile) -> never allowed
 *   - child (`member`) profile -> never writes the shopping list, whatever `canEditShopping` says;
 *     it can only suggest items (`canSuggestShopping`)
 *   - profile -> `canEditShopping` / `canEditMeals` / `canEditInventory`
 *     (`canEditInventory` falls back to `canEditShopping` for profiles saved before it existed)
 */
export function canEditDomain(
  profile: Pick<FamilyProfile, 'permissions' | 'role'> | null | undefined,
  isAdmin: boolean,
  domain: EditDomain
): boolean {
  if (isAdmin) return true;
  if (!profile) return false;
  const p = profile.permissions;
  if (domain === 'shopping') return profile.role !== 'member' && p.canEditShopping === true;
  if (domain === 'meals') return p.canEditMeals === true;
  return typeof p.canEditInventory === 'boolean' ? p.canEditInventory : p.canEditShopping === true;
}

/**
 * Who may create, assign, change and delete every task (server guard AND UI): a verified admin session,
 * or parents who may edit to-dos. Pass the effective profile (after `restrictPinlessProfile`), so a
 * parent profile without PIN does not count.
 */
export function canManageTasks(profile: FamilyProfile | null | undefined, isAdmin: boolean): boolean {
  if (isAdmin) return true;
  if (!profile || (profile.role !== 'admin' && profile.role !== 'parent')) return false;
  return profile.permissions.canEditTodos === true && resolveEffectiveProfileModules(profile, false).visible.todos;
}

/**
 * The wall display (kiosk) shows the whole family (all calendars, tasks and timetables) for an admin
 * session or an `admin`/`parent` profile. Pass the effective profile (after `restrictPinlessProfile`),
 * so a profile without PIN counts as `member`. Guests and members keep their own view. Display only:
 * the server filters what each session receives.
 */
export function canViewFamilyInKiosk(profile: FamilyProfile | null | undefined, isAdmin: boolean): boolean {
  if (isAdmin) return true;
  return Boolean(profile && (profile.role === 'admin' || profile.role === 'parent'));
}

/**
 * Who may switch the own shopping view to another Bring! list (server guard AND UI): a verified admin
 * session, or a signed-in profile with role `admin`. Pass the effective profile (after
 * `restrictPinlessProfile`), so an admin profile without PIN does not count. Grants no account
 * management and no change of the household list.
 */
export function canViewOtherBringLists(
  profile: Pick<FamilyProfile, 'role'> | null | undefined,
  isAdmin: boolean
): boolean {
  return isAdmin || profile?.role === 'admin';
}

/** Parents and admins decide about children's shopping suggestions (server guard AND UI). */
export function canReviewShoppingSuggestions(
  profile: Pick<FamilyProfile, 'permissions' | 'role'> | null | undefined,
  isAdmin: boolean
): boolean {
  return canEditDomain(profile, isAdmin, 'shopping');
}

/** Child (`member`) profiles with access to the shopping module suggest instead of adding. */
export function canSuggestShopping(profile: FamilyProfile | null | undefined): boolean {
  return profile?.role === 'member' && resolveEffectiveProfileModules(profile, false).allowed.shopping;
}

/** Modules a paired wall display shows read-only without a profile (see `resolveEffectiveProfileModules`). */
export const FAMILY_DISPLAY_MODULES: readonly ProfileModuleKey[] = ['calendars', 'timetables', 'todos', 'meals'];

export interface EffectiveProfileModules {
  isGuest: boolean;
  /** Whether Admin/Parent permits this profile to access the module at all */
  allowed: Record<ProfileModuleKey, boolean>;
  /** Final visibility after applying Admin > Parent > User preferences */
  visible: Record<ProfileModuleKey, boolean>;
  /** Modules locked/blocked by Admin (cannot be enabled by parent or member) */
  lockedByAdmin: Record<ProfileModuleKey, boolean>;
  /** Modules enforced/required by Admin (cannot be hidden by parent or member) */
  enforcedByAdmin: Record<ProfileModuleKey, boolean>;
  /** Modules locked/blocked by Parent on a member profile (cannot be enabled by member) */
  lockedByParent: Record<ProfileModuleKey, boolean>;
  /** Modules enforced/required by Parent on a member profile (cannot be hidden by member) */
  enforcedByParent: Record<ProfileModuleKey, boolean>;
}

/**
 * Resolves effective module permissions with strict 3-tier hierarchical precedence:
 *   1. Admin Session (`isAdmin === true`) -> God Mode (full access)
 *   2. Guest / Family Mode (`!profile && !isAdmin`) -> strictly public widgets (Weather, Clock, Transit) + Radio-only MediaPlayer
 *   3. Authenticated Profile -> Admin (`permissions` + `adminOverrides`) > Parent (`parentOverrides`) > User (`userPreferences`)
 */
export function resolveEffectiveProfileModules(
  profile: FamilyProfile | null,
  isAdmin: boolean,
  /** `cameraSelected`: at least one camera names this profile (see `hasSelectedCamera`). */
  options: { cameraSelected?: boolean; familyDisplay?: boolean } = {}
): EffectiveProfileModules {
  const allowed = {} as Record<ProfileModuleKey, boolean>;
  const visible = {} as Record<ProfileModuleKey, boolean>;
  const lockedByAdmin = {} as Record<ProfileModuleKey, boolean>;
  const enforcedByAdmin = {} as Record<ProfileModuleKey, boolean>;
  const lockedByParent = {} as Record<ProfileModuleKey, boolean>;
  const enforcedByParent = {} as Record<ProfileModuleKey, boolean>;

  if (isAdmin) {
    for (const m of ALL_PROFILE_MODULES) {
      allowed[m] = true;
      visible[m] = true;
      lockedByAdmin[m] = false;
      enforcedByAdmin[m] = false;
      lockedByParent[m] = false;
      enforcedByParent[m] = false;
    }
    return {
      isGuest: false,
      allowed,
      visible,
      lockedByAdmin,
      enforcedByAdmin,
      lockedByParent,
      enforcedByParent,
    };
  }

  // Guest / Family Mode: public basic modules (Weather & Clock always on Overview) + Radio-only MediaPlayer
  if (!profile) {
    // A paired wall display ("Familie") also reads the household data the server sends it: calendars,
    // timetables, tasks and the meal plan, plus the transit feed (read only). Nothing else; every
    // write stays locked on the server. A device without pairing gets no transit data (401).
    const familyReadable: readonly ProfileModuleKey[] = options.familyDisplay
      ? [...FAMILY_DISPLAY_MODULES, 'transit']
      : [];
    for (const m of ALL_PROFILE_MODULES) {
      const isPublic = m === 'media' || familyReadable.includes(m);
      allowed[m] = isPublic;
      visible[m] = isPublic;
      lockedByAdmin[m] = !isPublic;
      enforcedByAdmin[m] = false;
      lockedByParent[m] = false;
      enforcedByParent[m] = false;
    }
    return {
      isGuest: true,
      allowed,
      visible,
      lockedByAdmin,
      enforcedByAdmin,
      lockedByParent,
      enforcedByParent,
    };
  }

  const p = profile.permissions;
  const adminOv: ProfileAdminOverrides = profile.adminOverrides ?? {};
  const parentOv: ProfileAdminOverrides =
    profile.role === 'member' ? (profile.parentOverrides ?? {}) : {};
  const prefs: ProfileUserPreferences = profile.userPreferences ?? {};

  const adminLockedSet = new Set<ProfileModuleKey>(adminOv.lockedModules ?? []);
  const adminEnforcedSet = new Set<ProfileModuleKey>(adminOv.enforcedModules ?? []);
  const parentLockedSet = new Set<ProfileModuleKey>(parentOv.lockedModules ?? []);
  const parentEnforcedSet = new Set<ProfileModuleKey>(parentOv.enforcedModules ?? []);
  const userHiddenSet = new Set<ProfileModuleKey>(prefs.hiddenModules ?? []);

  const basePerm: Record<ProfileModuleKey, boolean> = {
    calendars: p.canViewCalendars !== false,
    timetables: p.canViewTimetables !== false,
    todos: p.canViewTodos !== false,
    shopping: p.canViewShopping !== false,
    inventory: p.canViewInventory !== false,
    meals: p.canViewMeals !== false,
    media: p.canUseMedia !== false,
    smarthome: Boolean(p.canManageSmartHome),
    security: holdsSecurityRight(p) || Boolean(options.cameraSelected),
    cameras:
      Boolean(p.canAccessAdmin || p.canViewCameras === true || options.cameraSelected) && !adminOv.lockCameraAccess,
    transit: p.canViewTransit !== false,
    services:
      p.canViewServices !== false && (profile.role !== 'member' || p.canViewServices === true),
  };

  for (const m of ALL_PROFILE_MODULES) {
    const parentModule = MODULE_PARENT[m];
    const isAdminLocked =
      adminLockedSet.has(m) ||
      (m === 'cameras' && Boolean(adminOv.lockCameraAccess)) ||
      !basePerm[m] ||
      // A child module needs its parent (parents come first in ALL_PROFILE_MODULES)
      Boolean(parentModule && !allowed[parentModule]);
    const isAdminEnforced = !isAdminLocked && adminEnforcedSet.has(m);

    // Parent overrides apply only to member profiles and NEVER override Admin locks or Admin enforcements
    const isParentLocked =
      !isAdminLocked && !isAdminEnforced && profile.role === 'member' && parentLockedSet.has(m);
    const isParentEnforced =
      !isAdminLocked &&
      !isAdminEnforced &&
      !isParentLocked &&
      profile.role === 'member' &&
      parentEnforcedSet.has(m);

    const isAllowed = !isAdminLocked && !isParentLocked;
    const isEnforced = isAdminEnforced || isParentEnforced;

    allowed[m] = isAllowed;
    lockedByAdmin[m] = isAdminLocked;
    enforcedByAdmin[m] = isAdminEnforced;
    lockedByParent[m] = isParentLocked;
    enforcedByParent[m] = isParentEnforced;
    visible[m] = isAllowed && (isEnforced || !userHiddenSet.has(m));
  }

  return {
    isGuest: false,
    allowed,
    visible,
    lockedByAdmin,
    enforcedByAdmin,
    lockedByParent,
    enforcedByParent,
  };
}

/**
 * Checks whether `actor` (or Admin session) is permitted to edit `target` profile.
 * - Admin session: God Mode (can edit any profile). An admin *profile* alone grants nothing.
 * - Parent: may edit `member` profiles if `canManageMembers !== false`
 * - Member: cannot edit other profiles
 */
export function needsPinForElevatedRights(role: FamilyProfile['role'], hasPin: boolean): boolean {
  return !hasPin && role !== 'member';
}

/**
 * Anyone may pick a profile without a PIN, so an `admin` or `parent` profile without one only gets
 * member rights. Applied by the server to the session profile and by the UI to the active profile.
 */
export function restrictPinlessProfile<T extends FamilyProfile>(profile: T, hasPin: boolean): T {
  if (!needsPinForElevatedRights(profile.role, hasPin)) return profile;
  return {
    ...profile,
    role: 'member',
    permissions: {
      ...profile.permissions,
      canAccessAdmin: false,
      canExitKiosk: false,
      canManageProfiles: false,
      canManageMembers: false,
      canManageSmartHome: false,
      canEditMeals: false,
      canViewSecurity: false,
      canViewCameras: false,
      canManageSettings: false,
      canViewServices: false,
    },
  };
}

export function canManageTargetProfile(
  actor: FamilyProfile | null,
  actorIsAdmin: boolean,
  target: FamilyProfile
): boolean {
  if (actorIsAdmin) return true;
  if (
    actor &&
    actor.role === 'parent' &&
    actor.permissions.canManageMembers !== false &&
    target.role === 'member'
  ) {
    return true;
  }
  return false;
}

/**
 * Sanitizes a profile owner's userPreferences so that Admin & Parent locks/enforcements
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
          !eff.enforcedByAdmin[m as ProfileModuleKey] &&
          !eff.enforcedByParent[m as ProfileModuleKey]
      )
    )
  );
  const validCalendarView = normalizeProfileCalendarView(incoming?.defaultCalendarView);
  const validWebUntisView = normalizeProfileWebUntisView(incoming?.defaultWebUntisView);
  const validTodoView = normalizeProfileTodoView(incoming?.defaultTodoView);
  return {
    hiddenModules: validHidden,
    ...(validCalendarView ? { defaultCalendarView: validCalendarView } : {}),
    ...(validWebUntisView ? { defaultWebUntisView: validWebUntisView } : {}),
    ...(validTodoView ? { defaultTodoView: validTodoView } : {}),
  };
}

/**
 * Returns the effective calendar IDs for a profile, guaranteeing Admin & Parent-enforced IDs are always included.
 */
export function getEffectiveCalendarIds(profile: FamilyProfile): string[] {
  const base = profile.assignedCalendarIds ?? [];
  const enforcedAdmin = profile.adminOverrides?.enforcedCalendarIds ?? [];
  const enforcedParent = profile.role === 'member' ? (profile.parentOverrides?.enforcedCalendarIds ?? []) : [];
  if (base.length === 0 && enforcedAdmin.length === 0 && enforcedParent.length === 0) return [];
  return Array.from(new Set([...base, ...enforcedAdmin, ...enforcedParent].filter(Boolean)));
}

/**
 * To-do lists a profile sees and saves as a whole; `null` means all of them (admin role, or nothing
 * assigned). Of any other list it only sees the tasks assigned to it, and cannot write to it.
 */
export function getFullTodoListIds(profile: FamilyProfile): Set<string> | null {
  if (profile.role === 'admin') return null;
  const ids = getEffectiveTodoListIds(profile);
  return ids.length > 0 ? new Set(ids) : null;
}

/**
 * Returns the effective to-do list IDs for a profile, guaranteeing Admin & Parent-enforced IDs are always included.
 */
export function getEffectiveTodoListIds(profile: FamilyProfile): string[] {
  const base = profile.assignedTodoListIds ?? [];
  const enforcedAdmin = profile.adminOverrides?.enforcedTodoListIds ?? [];
  const enforcedParent = profile.role === 'member' ? (profile.parentOverrides?.enforcedTodoListIds ?? []) : [];
  if (base.length === 0 && enforcedAdmin.length === 0 && enforcedParent.length === 0) return [];
  return Array.from(new Set([...base, ...enforcedAdmin, ...enforcedParent].filter(Boolean)));
}

// ── Cameras ───────────────────────────────────────────────────────────────────

/** Admin or parent lock on the cameras module. It beats a camera's profile selection. */
export function isCameraAccessLocked(profile: FamilyProfile): boolean {
  const adminOv: ProfileAdminOverrides = profile.adminOverrides ?? {};
  if (
    adminOv.lockCameraAccess ||
    adminOv.lockedModules?.includes('cameras') ||
    adminOv.lockedModules?.includes('security')
  ) {
    return true;
  }
  if (adminOv.enforcedModules?.includes('cameras')) return false;
  const parentLocked = profile.parentOverrides?.lockedModules;
  return profile.role === 'member' && Boolean(parentLocked?.includes('cameras') || parentLocked?.includes('security'));
}

/**
 * Whether a signed-in profile (without admin session) may watch one camera. Naming the profile under
 * "selected profiles" grants exactly that camera; everything else needs the camera permission.
 */
export function canProfileViewCamera(camera: CameraConfig, profile: FamilyProfile): boolean {
  if (!camera.enabled || isCameraAccessLocked(profile)) return false;
  const p = profile.permissions;
  const allowlist = p.allowedCameraIds;
  if (!p.canAccessAdmin && Array.isArray(allowlist) && allowlist.length > 0 && !allowlist.includes(camera.id)) {
    return false;
  }
  if (camera.accessMode === 'selected_profiles') return camera.allowedProfileIds.includes(profile.id);
  if (!p.canAccessAdmin && (p.canViewCameras !== true || !holdsSecurityRight(p))) return false;
  if (camera.accessMode === 'admin_only') return Boolean(p.canAccessAdmin);
  return camera.accessMode === 'all_family';
}

/** True if a camera's profile selection gives this profile access to the cameras module. */
export function hasSelectedCamera(settings: CameraSettings | undefined, profile: FamilyProfile | null): boolean {
  if (!profile || !settings?.enabled) return false;
  return (settings.cameras ?? []).some(
    (camera) => camera.accessMode === 'selected_profiles' && canProfileViewCamera(camera, profile)
  );
}

// ── Profile overrides (exceptions to the role) ───────────────────────────────

/** Functions that can be allowed or denied for one profile regardless of its role. */
export type ProfileOverrideKey = 'cameras' | 'smartHome' | 'system';
export const PROFILE_OVERRIDE_KEYS: ProfileOverrideKey[] = ['cameras', 'smartHome', 'system'];
/** `null` = the role decides; `allow`/`deny` = an exception to what the role would give. */
export type ProfileOverrideState = 'allow' | 'deny' | null;

/** What the role alone gives for a function (the baseline an exception is measured against). */
function roleBaseline(role: FamilyProfile['role'], key: ProfileOverrideKey): boolean {
  if (key === 'smartHome') return role !== 'member';
  return role === 'admin';
}

/** Whether the profile may use the function right now (role plus exception). */
export function isProfileFunctionAllowed(profile: FamilyProfile, key: ProfileOverrideKey): boolean {
  const p = profile.permissions;
  const locked = new Set(profile.adminOverrides?.lockedModules ?? []);
  if (key === 'cameras') {
    return (
      !isCameraAccessLocked(profile) &&
      Boolean(p.canAccessAdmin || (p.canViewCameras === true && holdsSecurityRight(p)))
    );
  }
  if (key === 'smartHome') return Boolean(p.canManageSmartHome) && !locked.has('smarthome');
  return Boolean(p.canManageSettings);
}

/** The exception this profile has for a function (derived from the stored rights, no extra data). */
export function getProfileOverride(profile: FamilyProfile, key: ProfileOverrideKey): ProfileOverrideState {
  const effective = isProfileFunctionAllowed(profile, key);
  const baseline = roleBaseline(profile.role, key);
  if (effective === baseline) return null;
  return effective ? 'allow' : 'deny';
}

/**
 * The rights a profile gets when the exception for one function is set to `state`
 * (`null` = back to what the role gives). Only the fields that belong to that function change.
 */
export function applyProfileOverride(
  profile: FamilyProfile,
  key: ProfileOverrideKey,
  state: ProfileOverrideState
): { permissions: FamilyPermissions; adminOverrides: ProfileAdminOverrides } {
  const on = state === null ? roleBaseline(profile.role, key) : state === 'allow';
  const permissions: FamilyPermissions = { ...profile.permissions };
  const adminOverrides: ProfileAdminOverrides = { ...(profile.adminOverrides ?? {}) };
  const without = (mod: ProfileModuleKey) => (adminOverrides.lockedModules ?? []).filter((m) => m !== mod);
  if (key === 'cameras') {
    permissions.canViewCameras = on;
    // Cameras hang under `Sicherheit`: allowing them also opens the category
    if (on) permissions.canViewSecurity = true;
    adminOverrides.lockCameraAccess = !on;
    adminOverrides.lockedModules = without('cameras').filter((m) => !on || m !== 'security');
  } else if (key === 'smartHome') {
    permissions.canManageSmartHome = on;
    adminOverrides.lockedModules = on ? without('smarthome') : adminOverrides.lockedModules ?? [];
  } else {
    permissions.canManageSettings = on;
    permissions.canViewServices = on;
  }
  return { permissions, adminOverrides };
}

// ── Delegation: nur eine Teilmenge der eigenen Rechte ────────────────────────────

/** Rechte, die nie delegiert werden: nur die Admin-Sitzung vergibt sie. */
export const ADMIN_ONLY_PERMISSION_KEYS: ReadonlyArray<keyof FamilyPermissions> = [
  'canAccessAdmin',
  'canManageProfiles',
  'canManageSettings',
  'canViewServices',
  'canManageMembers',
];

/** Rechte, die einem Modul entsprechen (Ansehen bzw. Nutzen). */
const PERMISSION_MODULE: Partial<Record<keyof FamilyPermissions, ProfileModuleKey>> = {
  canManageSmartHome: 'smarthome',
  canViewSecurity: 'security',
  canUseMedia: 'media',
  canViewCalendars: 'calendars',
  canViewTimetables: 'timetables',
  canViewTodos: 'todos',
  canViewShopping: 'shopping',
  canViewInventory: 'inventory',
  canViewMeals: 'meals',
  canViewTransit: 'transit',
};

/** Rechte, die ohne Angabe eingeschaltet sind (nur ein ausdrückliches `false` schaltet sie ab). */
const DEFAULT_ON_KEYS: ReadonlyArray<keyof FamilyPermissions> = [
  'canUseMedia',
  'canViewCalendars',
  'canViewTimetables',
  'canViewTodos',
  'canViewShopping',
  'canViewInventory',
  'canViewMeals',
  'canViewTransit',
];

function isPermissionOn(perms: Partial<FamilyPermissions> | undefined, key: keyof FamilyPermissions): boolean {
  const value = perms?.[key];
  return DEFAULT_ON_KEYS.includes(key) ? value !== false : value === true;
}

/**
 * Whether the acting profile itself holds a right right now (role, exceptions, admin locks and the
 * PIN rule included; pass the effective profile after `restrictPinlessProfile`).
 */
export function actorHoldsPermission(actor: FamilyProfile, key: keyof FamilyPermissions): boolean {
  if (ADMIN_ONLY_PERMISSION_KEYS.includes(key)) return false;
  if (key === 'canViewCameras') return isProfileFunctionAllowed(actor, 'cameras');
  if (key === 'canManageSmartHome') return isProfileFunctionAllowed(actor, 'smartHome');
  if (key === 'canExitKiosk') return actor.permissions.canExitKiosk === true;
  if (key === 'canEditTodos') return actor.permissions.canEditTodos === true;
  if (key === 'canEditShopping') return canEditDomain(actor, false, 'shopping');
  if (key === 'canEditMeals') return canEditDomain(actor, false, 'meals');
  if (key === 'canEditInventory') return canEditDomain(actor, false, 'inventory');
  const module = PERMISSION_MODULE[key];
  if (module) return resolveEffectiveProfileModules(actor, false).allowed[module];
  return false;
}

/** Whether the acting profile may offer this module's options to a child at all. */
export function actorHoldsModule(actor: FamilyProfile, module: ProfileModuleKey): boolean {
  if (module === 'cameras') return isProfileFunctionAllowed(actor, 'cameras');
  if (module === 'services') return false;
  return resolveEffectiveProfileModules(actor, false).allowed[module];
}

/**
 * Rights, rooms and cameras that `actor` would newly give to a child but does not hold itself
 * (strict subset: nothing is delegated beyond the own rights). Empty = fine. Hard admin locks on the
 * target win as well: a locked module cannot be granted. `viewableCameraIds` are the cameras the
 * actor itself may watch. Not an admin session: callers skip this for it.
 */
export function delegationViolations(
  actor: FamilyProfile,
  target: Pick<FamilyProfile, 'permissions' | 'adminOverrides' | 'parentOverrides'> | null,
  next: { permissions?: Partial<FamilyPermissions>; parentOverrides?: ProfileAdminOverrides },
  viewableCameraIds: readonly string[]
): string[] {
  const out: string[] = [];
  const prev = target?.permissions;
  const locked = new Set(target?.adminOverrides?.lockedModules ?? []);
  const cameraLocked = Boolean(target?.adminOverrides?.lockCameraAccess) || locked.has('cameras');

  if (next.permissions) {
    for (const key of Object.keys(next.permissions) as Array<keyof FamilyPermissions>) {
      if (key === 'allowedCameraIds' || key === 'allowedSmartHomeRooms') continue;
      if (!(isPermissionOn(next.permissions, key) && !isPermissionOn(prev, key))) continue;
      const module = key === 'canViewCameras' ? 'cameras' : PERMISSION_MODULE[key];
      if (!actorHoldsPermission(actor, key)) out.push(key);
      else if (module && (locked.has(module) || (module === 'cameras' && cameraLocked))) out.push(key);
    }

    // Cameras: a camera list only changes with the own camera right, and only to cameras the actor sees
    const nextIds = next.permissions.allowedCameraIds;
    const prevIds = prev?.allowedCameraIds ?? [];
    if (Array.isArray(nextIds) && !sameSet(nextIds, prevIds)) {
      const holds = isProfileFunctionAllowed(actor, 'cameras');
      const added = nextIds.filter((id) => !prevIds.includes(id));
      const actorList = actor.permissions.allowedCameraIds ?? [];
      // An empty list means "every camera"; an actor limited to some cameras cannot hand that out
      const widensToAll = nextIds.length === 0 && actorList.length > 0 && !actor.permissions.canAccessAdmin;
      if (!holds || cameraLocked || widensToAll || added.some((id) => !viewableCameraIds.includes(id))) {
        out.push('allowedCameraIds');
      }
    }

    // Rooms: only with the own smart-home right (a parent sees every room of it)
    const nextRooms = next.permissions.allowedSmartHomeRooms;
    const prevRooms = prev?.allowedSmartHomeRooms ?? [];
    if (Array.isArray(nextRooms) && nextRooms.some((room) => !prevRooms.includes(room))) {
      if (!isProfileFunctionAllowed(actor, 'smartHome') || locked.has('smarthome')) out.push('allowedSmartHomeRooms');
    }
  }

  // A parent cannot enforce a module it does not have itself
  const prevEnforced = target?.parentOverrides?.enforcedModules ?? [];
  for (const m of next.parentOverrides?.enforcedModules ?? []) {
    if (!prevEnforced.includes(m) && !actorHoldsModule(actor, m)) out.push(`enforcedModules:${m}`);
  }
  return out;
}

/**
 * Rights a non-admin actor does not hold are invisible to it, so a save must never touch them: the
 * values of the target stay as they are (no silent overwrite with `false`, no lock removed).
 * Covers the module rights, the camera and room lists, and the parent locks/enforcements of modules
 * the actor does not hold. Additions are refused earlier by `delegationViolations`.
 */
export function preserveHiddenRights(
  actor: FamilyProfile,
  target: Pick<FamilyProfile, 'permissions' | 'parentOverrides'>,
  next: { permissions?: FamilyPermissions; parentOverrides?: ProfileAdminOverrides }
): { permissions: FamilyPermissions; parentOverrides: ProfileAdminOverrides | undefined } {
  const permissions: FamilyPermissions = { ...(next.permissions ?? target.permissions) };
  const hidden: Array<keyof FamilyPermissions> = (
    Object.keys(PERMISSION_MODULE) as Array<keyof FamilyPermissions>
  ).filter((key) => !actorHoldsPermission(actor, key));
  if (!actorHoldsPermission(actor, 'canViewCameras')) hidden.push('canViewCameras', 'allowedCameraIds');
  if (!isProfileFunctionAllowed(actor, 'smartHome')) hidden.push('allowedSmartHomeRooms');
  for (const key of hidden) {
    if (target.permissions[key] === undefined) delete (permissions as unknown as Record<string, unknown>)[key];
    else (permissions as unknown as Record<string, unknown>)[key] = target.permissions[key];
  }

  const hiddenModules = ALL_PROFILE_MODULES.filter((m) => !actorHoldsModule(actor, m));
  const source = next.parentOverrides ?? target.parentOverrides;
  if (!source) return { permissions, parentOverrides: undefined };
  const merge = (field: 'lockedModules' | 'enforcedModules'): ProfileModuleKey[] => [
    ...(source[field] ?? []).filter((m) => !hiddenModules.includes(m)),
    ...(target.parentOverrides?.[field] ?? []).filter((m) => hiddenModules.includes(m)),
  ];
  return {
    permissions,
    parentOverrides: {
      ...source,
      lockedModules: Array.from(new Set(merge('lockedModules'))),
      enforcedModules: Array.from(new Set(merge('enforcedModules'))),
    },
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
