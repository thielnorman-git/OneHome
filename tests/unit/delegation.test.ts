import { describe, expect, it } from 'vitest';
import type { FamilyPermissions, FamilyProfile } from '../../shared/types';
import { actorHoldsModule, actorHoldsPermission, delegationViolations } from '../../shared/profilePermissions';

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

const kid = profile('kid', 'member');

describe('delegation is a strict subset of the own rights', () => {
  it('a parent without camera right cannot give cameras or camera lists', () => {
    const parent = profile('p', 'parent', { canManageMembers: true });
    expect(delegationViolations(parent, kid, { permissions: { ...kid.permissions, canViewCameras: true } }, [])).toContain('canViewCameras');
    expect(delegationViolations(parent, kid, { permissions: { ...kid.permissions, allowedCameraIds: ['c1'] } }, ['c1'])).toContain('allowedCameraIds');
    expect(actorHoldsModule(parent, 'cameras')).toBe(false);
  });

  it('with the camera right it may hand on only cameras it can watch', () => {
    const parent = profile('p', 'parent', { canViewCameras: true });
    expect(delegationViolations(parent, kid, { permissions: { ...kid.permissions, canViewCameras: true } }, ['c1'])).toEqual([]);
    expect(delegationViolations(parent, kid, { permissions: { ...kid.permissions, allowedCameraIds: ['c1'] } }, ['c1'])).toEqual([]);
    expect(delegationViolations(parent, kid, { permissions: { ...kid.permissions, allowedCameraIds: ['c2'] } }, ['c1'])).toContain('allowedCameraIds');
    // A parent limited to some cameras cannot widen the child to "all cameras"
    const limited = profile('p', 'parent', { canViewCameras: true, allowedCameraIds: ['c1'] });
    const listedKid = profile('kid', 'member', { allowedCameraIds: ['c1'] });
    expect(delegationViolations(limited, listedKid, { permissions: { ...listedKid.permissions, allowedCameraIds: [] } }, ['c1'])).toContain('allowedCameraIds');
  });

  it('an admin lock on the child and an admin lock on the parent both win', () => {
    const parent = profile('p', 'parent', { canViewCameras: true });
    const lockedKid = profile('kid', 'member', {}, { adminOverrides: { lockCameraAccess: true } });
    expect(delegationViolations(parent, lockedKid, { permissions: { ...lockedKid.permissions, canViewCameras: true } }, [])).toContain('canViewCameras');
    const lockedParent = profile('p', 'parent', { canViewCameras: true }, { adminOverrides: { lockCameraAccess: true } });
    expect(actorHoldsPermission(lockedParent, 'canViewCameras')).toBe(false);
    expect(delegationViolations(lockedParent, kid, { permissions: { ...kid.permissions, canViewCameras: true } }, [])).toContain('canViewCameras');
  });

  it('rooms need the own smart home right; the admin-only rights are never delegated', () => {
    const noHome = profile('p', 'parent');
    const home = profile('p', 'parent', { canManageSmartHome: true });
    const withRoom = { permissions: { ...kid.permissions, allowedSmartHomeRooms: ['Büro'] } };
    expect(delegationViolations(noHome, kid, withRoom, [])).toContain('allowedSmartHomeRooms');
    expect(delegationViolations(home, kid, withRoom, [])).toEqual([]);
    for (const key of ['canAccessAdmin', 'canManageProfiles', 'canViewServices', 'canManageMembers'] as const) {
      expect(actorHoldsPermission(home, key)).toBe(false);
      expect(delegationViolations(home, kid, { permissions: { ...kid.permissions, [key]: true } }, [])).toContain(key);
    }
  });

  it('unchanged and withdrawn rights are no violation', () => {
    const parent = profile('p', 'parent');
    const richKid = profile('kid', 'member', { canManageSmartHome: true, canViewCameras: true });
    expect(delegationViolations(parent, richKid, { permissions: { ...richKid.permissions } }, [])).toEqual([]);
    expect(delegationViolations(parent, richKid, { permissions: { ...richKid.permissions, canManageSmartHome: false, canViewCameras: false } }, [])).toEqual([]);
  });
});
