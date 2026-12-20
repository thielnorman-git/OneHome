import { describe, it, expect } from 'vitest';
import {
  ALL_PROFILE_CALENDAR_VIEWS,
  ALL_PROFILE_MODULES,
  ALL_PROFILE_TODO_VIEWS,
  ALL_PROFILE_WEBUNTIS_VIEWS,
  DEFAULT_CALENDAR_VIEW,
  DEFAULT_TODO_VIEW,
  DEFAULT_WEBUNTIS_VIEW,
  canEditDomain,
  clampUserPreferences,
  normalizeProfileCalendarView,
  normalizeProfileTodoView,
  normalizeProfileWebUntisView,
  resolveEffectiveProfileModules,
  resolveProfileCalendarView,
  resolveProfileTodoView,
  resolveProfileWebUntisView,
} from '../../shared/profilePermissions.js';
import type { FamilyProfile } from '../../shared/types.js';

describe('shared/profilePermissions', () => {
  it('grants full module access when isAdmin is true (God Mode)', () => {
    const eff = resolveEffectiveProfileModules(null, true);
    expect(eff.isGuest).toBe(false);
    for (const mod of ALL_PROFILE_MODULES) {
      expect(eff.allowed[mod]).toBe(true);
      expect(eff.visible[mod]).toBe(true);
    }
  });

  it('restricts guest mode (no profile, not admin) to media only', () => {
    const eff = resolveEffectiveProfileModules(null, false);
    expect(eff.isGuest).toBe(true);
    // Transit data needs a session or a paired wall display (the server answers 401)
    expect(eff.visible.transit).toBe(false);
    expect(eff.visible.media).toBe(true);
    expect(eff.visible.calendars).toBe(false);
    expect(eff.visible.timetables).toBe(false);
    expect(eff.visible.smarthome).toBe(false);
    expect(eff.visible.cameras).toBe(false);
    expect(eff.visible.services).toBe(false);
  });

  it('enforces adminOverrides over userPreferences on member profiles', () => {
    const member = {
      id: 'kid-1',
      name: 'Lina',
      role: 'member',
      permissions: {
        canAccessAdmin: false,
        canControlSmartHome: false,
        canViewCameras: false,
      },
      adminOverrides: {
        lockedModules: ['smarthome', 'cameras'],
        enforcedModules: ['timetables'],
      },
      userPreferences: {
        hiddenModules: ['timetables'], // Admin requiredModules must override user hide
      },
    } as unknown as FamilyProfile;

    const eff = resolveEffectiveProfileModules(member, false);
    expect(eff.isGuest).toBe(false);
    expect(eff.visible.smarthome).toBe(false);
    expect(eff.visible.cameras).toBe(false);
    expect(eff.lockedByAdmin.smarthome).toBe(true);
    expect(eff.visible.timetables).toBe(true);
    expect(eff.enforcedByAdmin.timetables).toBe(true);
  });

  it('canEditDomain: admin always, guest never, profiles per permission', () => {
    expect(canEditDomain(null, true, 'shopping')).toBe(true);
    expect(canEditDomain(null, true, 'inventory')).toBe(true);
    expect(canEditDomain(null, false, 'shopping')).toBe(false);
    expect(canEditDomain(undefined, false, 'meals')).toBe(false);

    const readOnlyKid = {
      permissions: { canEditShopping: false, canEditMeals: false, canEditInventory: false },
    } as unknown as FamilyProfile;
    expect(canEditDomain(readOnlyKid, false, 'shopping')).toBe(false);
    expect(canEditDomain(readOnlyKid, false, 'meals')).toBe(false);
    expect(canEditDomain(readOnlyKid, false, 'inventory')).toBe(false);

    const shopperWithoutPantry = {
      permissions: { canEditShopping: true, canEditMeals: false, canEditInventory: false },
    } as unknown as FamilyProfile;
    expect(canEditDomain(shopperWithoutPantry, false, 'shopping')).toBe(true);
    expect(canEditDomain(shopperWithoutPantry, false, 'inventory')).toBe(false);
  });

  it('canEditDomain(inventory) falls back to canEditShopping for profiles saved before canEditInventory existed', () => {
    const legacyShopper = { permissions: { canEditShopping: true } } as unknown as FamilyProfile;
    const legacyKid = { permissions: { canEditShopping: false } } as unknown as FamilyProfile;
    expect(canEditDomain(legacyShopper, false, 'inventory')).toBe(true);
    expect(canEditDomain(legacyKid, false, 'inventory')).toBe(false);
  });
});

describe('server/hubStore normalizeProfile — canEditInventory migration', () => {
  it('derives a missing canEditInventory from canEditShopping (no privilege escalation)', async () => {
    const { normalizeProfile } = await import('../../server/hubStore.js');
    const kid = normalizeProfile({
      id: 'kid',
      name: 'Lina',
      role: 'member',
      permissions: { canEditShopping: false } as FamilyProfile['permissions'],
    });
    expect(kid.permissions.canEditInventory).toBe(false);

    const parent = normalizeProfile({ id: 'p', name: 'Paula', role: 'parent' });
    expect(parent.permissions.canEditInventory).toBe(true);

    const explicit = normalizeProfile({
      id: 'x',
      name: 'X',
      role: 'member',
      permissions: { canEditShopping: true, canEditInventory: false } as FamilyProfile['permissions'],
    });
    expect(explicit.permissions.canEditInventory).toBe(false);
  });
});

describe('profile default calendar & WebUntis sub-views', () => {
  it('validates and resolves defaultCalendarView with fallback to week', () => {
    expect(DEFAULT_CALENDAR_VIEW).toBe('week');
    for (const v of ALL_PROFILE_CALENDAR_VIEWS) {
      expect(normalizeProfileCalendarView(v)).toBe(v);
      expect(resolveProfileCalendarView({ userPreferences: { defaultCalendarView: v } })).toBe(v);
    }
    expect(normalizeProfileCalendarView('')).toBeUndefined();
    expect(normalizeProfileCalendarView('year')).toBeUndefined();
    expect(normalizeProfileCalendarView(null)).toBeUndefined();
    expect(resolveProfileCalendarView(null)).toBe('week');
    expect(resolveProfileCalendarView({ userPreferences: {} })).toBe('week');
    expect(resolveProfileCalendarView({ userPreferences: { defaultCalendarView: 'invalid' as never } })).toBe('week');
  });

  it('validates and resolves defaultWebUntisView with fallback to week_matrix', () => {
    expect(DEFAULT_WEBUNTIS_VIEW).toBe('week_matrix');
    for (const v of ALL_PROFILE_WEBUNTIS_VIEWS) {
      expect(normalizeProfileWebUntisView(v)).toBe(v);
      expect(resolveProfileWebUntisView({ userPreferences: { defaultWebUntisView: v } })).toBe(v);
    }
    expect(normalizeProfileWebUntisView('')).toBeUndefined();
    expect(normalizeProfileWebUntisView('month')).toBeUndefined();
    expect(normalizeProfileWebUntisView(123)).toBeUndefined();
    expect(resolveProfileWebUntisView(undefined)).toBe('week_matrix');
    expect(resolveProfileWebUntisView({ userPreferences: {} })).toBe('week_matrix');
    expect(resolveProfileWebUntisView({ userPreferences: { defaultWebUntisView: 'invalid' as never } })).toBe(
      'week_matrix'
    );
  });

  it('preserves valid sub-views and drops invalid ones in clampUserPreferences', () => {
    const profile = {
      id: 'p1',
      name: 'Anna',
      role: 'parent',
      permissions: { canViewCalendars: true, canViewTimetables: true },
    } as unknown as FamilyProfile;

    expect(
      clampUserPreferences(profile, {
        hiddenModules: [],
        defaultCalendarView: 'month',
        defaultWebUntisView: 'day',
        defaultTodoView: 'week',
      })
    ).toEqual({
      hiddenModules: [],
      defaultCalendarView: 'month',
      defaultWebUntisView: 'day',
      defaultTodoView: 'week',
    });

    expect(
      clampUserPreferences(profile, {
        hiddenModules: [],
        defaultCalendarView: 'bogus' as never,
        defaultWebUntisView: 'bogus' as never,
        defaultTodoView: 'bogus' as never,
      })
    ).toEqual({
      hiddenModules: [],
    });

    expect(DEFAULT_TODO_VIEW).toBe('week');
    for (const v of ALL_PROFILE_TODO_VIEWS) {
      expect(normalizeProfileTodoView(v)).toBe(v);
      expect(resolveProfileTodoView({ userPreferences: { defaultTodoView: v } })).toBe(v);
    }
    expect(resolveProfileTodoView(null)).toBe('week');
    expect(resolveProfileTodoView({ userPreferences: { defaultTodoView: 'invalid' as never } })).toBe('week');
  });
});
