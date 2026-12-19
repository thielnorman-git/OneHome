import { describe, expect, it } from 'vitest';
import type { FamilyPermissions, FamilyProfile } from '../../shared/types';
import {
  actorHoldsModule,
  actorHoldsPermission,
  canProfileViewCamera,
  preserveHiddenRights,
  resolveEffectiveProfileModules,
} from '../../shared/profilePermissions';
import { normalizeProfile } from '../../server/hubStore';

const perms = (extra: Partial<FamilyPermissions> = {}): FamilyPermissions => ({
  canAccessAdmin: false,
  canExitKiosk: false,
  canManageProfiles: false,
  canManageSmartHome: false,
  canEditMeals: false,
  canEditShopping: false,
  canEditTodos: false,
  ...extra,
});

const profile = (id: string, role: FamilyProfile['role'], extra: Partial<FamilyPermissions> = {}, more: Partial<FamilyProfile> = {}) =>
  ({
    id,
    name: id,
    displayName: id,
    role,
    color: '#fff',
    initials: id.slice(0, 2),
    assignedCalendarIds: [],
    assignedTimetableIds: [],
    assignedTodoListIds: [],
    mealWishes: [],
    createdAt: '',
    updatedAt: '',
    permissions: perms(extra),
    ...more,
  }) as unknown as FamilyProfile;

describe('migration: Sicherheit follows the former camera right', () => {
  it('a profile with the camera right gets Sicherheit and keeps Kameras', () => {
    const migrated = normalizeProfile({ id: 'a', name: 'A', role: 'parent', permissions: { canViewCameras: true } as FamilyPermissions });
    expect(migrated.permissions.canViewSecurity).toBe(true);
    expect(migrated.permissions.canViewCameras).toBe(true);
    const eff = resolveEffectiveProfileModules(migrated, false);
    expect(eff.allowed.security).toBe(true);
    expect(eff.allowed.cameras).toBe(true);
  });

  it('a profile without the camera right gets nothing (no silent upgrade)', () => {
    const migrated = normalizeProfile({ id: 'b', name: 'B', role: 'parent', permissions: { canViewCameras: false } as FamilyPermissions });
    expect(migrated.permissions.canViewSecurity).toBe(false);
    const eff = resolveEffectiveProfileModules(migrated, false);
    expect(eff.allowed.security).toBe(false);
    expect(eff.allowed.cameras).toBe(false);
    // Rights saved before the category existed: still derived from the camera right
    const legacy = normalizeProfile({ id: 'c', name: 'C', role: 'member', permissions: {} as FamilyPermissions });
    expect(legacy.permissions.canViewSecurity).toBe(false);
  });

  it('an explicit Sicherheit value is kept', () => {
    const kept = normalizeProfile({ id: 'd', name: 'D', role: 'parent', permissions: { canViewCameras: true, canViewSecurity: false } as FamilyPermissions });
    expect(kept.permissions.canViewSecurity).toBe(false);
  });
});

describe('Kameras hang under Sicherheit', () => {
  it('without the parent right the cameras module is neither allowed nor visible', () => {
    const p = profile('p', 'parent', { canViewCameras: true, canViewSecurity: false });
    const eff = resolveEffectiveProfileModules(p, false);
    expect(eff.allowed.cameras).toBe(false);
    expect(eff.visible.cameras).toBe(false);
    expect(actorHoldsModule(p, 'cameras')).toBe(false);
    expect(actorHoldsModule(p, 'security')).toBe(false);
  });

  it('an admin lock on Sicherheit locks the cameras too', () => {
    const p = profile('p', 'parent', { canViewCameras: true, canViewSecurity: true }, { adminOverrides: { lockedModules: ['security'] } });
    expect(resolveEffectiveProfileModules(p, false).allowed.cameras).toBe(false);
    const camera = { id: 'c', enabled: true, accessMode: 'all_family', allowedProfileIds: [] } as never;
    expect(canProfileViewCamera(camera, p)).toBe(false);
  });

  it('both rights together open category and cameras', () => {
    const p = profile('p', 'parent', { canViewCameras: true, canViewSecurity: true });
    const eff = resolveEffectiveProfileModules(p, false);
    expect(eff.visible.security && eff.visible.cameras).toBe(true);
    expect(actorHoldsPermission(p, 'canViewSecurity')).toBe(true);
  });
});

describe('rights the actor does not hold stay untouched on save', () => {
  const parent = profile('parent', 'parent', { canManageMembers: true });
  const target = profile(
    'kid',
    'member',
    { canViewSecurity: true, canViewCameras: true, canManageSmartHome: true, allowedSmartHomeRooms: ['Kinderzimmer'], allowedCameraIds: ['c1'] },
    { parentOverrides: { lockedModules: ['cameras', 'smarthome'], enforcedModules: ['security'] } }
  );

  it('keeps hidden permissions and parent locks even if the payload clears them', () => {
    const out = preserveHiddenRights(parent, target, {
      permissions: perms({ canEditMeals: true }),
      parentOverrides: { lockedModules: [], enforcedModules: [] },
    });
    expect(out.permissions.canViewSecurity).toBe(true);
    expect(out.permissions.canViewCameras).toBe(true);
    expect(out.permissions.canManageSmartHome).toBe(true);
    expect(out.permissions.allowedSmartHomeRooms).toEqual(['Kinderzimmer']);
    expect(out.permissions.allowedCameraIds).toEqual(['c1']);
    expect(out.permissions.canEditMeals).toBe(true);
    expect(out.parentOverrides?.lockedModules).toEqual(expect.arrayContaining(['cameras', 'smarthome']));
    expect(out.parentOverrides?.enforcedModules).toEqual(['security']);
  });

  it('lets an actor that holds the right change it', () => {
    const rich = profile('rich', 'parent', { canViewSecurity: true, canViewCameras: true, canManageSmartHome: true });
    const out = preserveHiddenRights(rich, target, {
      permissions: { ...target.permissions, canViewCameras: false },
      parentOverrides: { lockedModules: [], enforcedModules: [] },
    });
    expect(out.permissions.canViewCameras).toBe(false);
    expect(out.parentOverrides?.lockedModules).toEqual([]);
  });
});
