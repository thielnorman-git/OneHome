import { describe, expect, it } from 'vitest';
import {
  FAMILY_DISPLAY_MODULES,
  canViewFamilyInKiosk,
  resolveEffectiveProfileModules,
} from '../../shared/profilePermissions.js';
import type { FamilyProfile } from '../../shared/types.js';

const profile = (role: FamilyProfile['role']) => ({ id: 'p', role }) as FamilyProfile;

describe('Familie view of a paired wall display (no profile)', () => {
  it('a plain guest sees only media (the server gives it no transit data)', () => {
    const v = resolveEffectiveProfileModules(null, false).visible;
    expect(v.media).toBe(true);
    expect(v.transit).toBe(false);
    expect(v.calendars || v.todos || v.timetables || v.meals).toBe(false);
  });

  it('a paired display also reads calendars, tasks, timetables, meals and transit, nothing else', () => {
    const v = resolveEffectiveProfileModules(null, false, { familyDisplay: true });
    expect(v.isGuest).toBe(true);
    for (const m of FAMILY_DISPLAY_MODULES) expect(v.visible[m]).toBe(true);
    expect(v.visible.transit).toBe(true);
    for (const m of ['shopping', 'inventory', 'smarthome', 'cameras', 'security', 'services', 'admin'] as const) {
      expect(v.visible[m]).toBeFalsy();
    }
  });

  it('the pairing changes nothing for a signed-in profile', () => {
    const kid = { id: 'k', role: 'member', permissions: {}, visibleModules: {} } as unknown as FamilyProfile;
    expect(resolveEffectiveProfileModules(kid, false, { familyDisplay: true })).toEqual(
      resolveEffectiveProfileModules(kid, false)
    );
  });
});

describe('canViewFamilyInKiosk', () => {
  it('admin session, admin and parent see the family', () => {
    expect(canViewFamilyInKiosk(null, true)).toBe(true);
    expect(canViewFamilyInKiosk(profile('admin'), false)).toBe(true);
    expect(canViewFamilyInKiosk(profile('parent'), false)).toBe(true);
  });

  it('member and guest keep their own view (a PIN-less parent arrives here as member)', () => {
    expect(canViewFamilyInKiosk(profile('member'), false)).toBe(false);
    expect(canViewFamilyInKiosk(null, false)).toBe(false);
  });
});
