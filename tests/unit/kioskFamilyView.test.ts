import { describe, expect, it } from 'vitest';
import { canViewFamilyInKiosk } from '../../shared/profilePermissions.js';
import type { FamilyProfile } from '../../shared/types.js';

const profile = (role: FamilyProfile['role']) => ({ id: 'p', role }) as FamilyProfile;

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
