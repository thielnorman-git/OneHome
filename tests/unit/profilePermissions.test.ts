import { describe, it, expect } from 'vitest';
import {
  ALL_PROFILE_MODULES,
  resolveEffectiveProfileModules,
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

  it('restricts guest mode (no profile, not admin) to transit and media only', () => {
    const eff = resolveEffectiveProfileModules(null, false);
    expect(eff.isGuest).toBe(true);
    expect(eff.visible.transit).toBe(true);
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
});
