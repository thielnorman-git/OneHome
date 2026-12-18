import { describe, it, expect } from 'vitest';
import {
  applyProfileOverride,
  canProfileViewCamera,
  getProfileOverride,
  isCameraAccessLocked,
} from '../../shared/profilePermissions';
import { normalizeProfile } from '../../server/hubStore';
import type { CameraConfig, FamilyProfile } from '../../shared/types';

const camera = {
  id: 'cam-1',
  enabled: true,
  accessMode: 'all_family',
  allowedProfileIds: [],
} as unknown as CameraConfig;

const make = (role: FamilyProfile['role'], extra: Partial<FamilyProfile> = {}): FamilyProfile =>
  normalizeProfile({ id: `p-${role}`, name: role, role, ...extra });

/** What the stored profile looks like after an exception was applied and saved. */
const withOverride = (p: FamilyProfile, key: Parameters<typeof applyProfileOverride>[1], state: 'allow' | 'deny' | null) =>
  normalizeProfile({ ...p, ...applyProfileOverride(p, key, state) });

describe('profile overrides (exceptions to the role)', () => {
  it('shows no exception for the plain roles', () => {
    for (const role of ['admin', 'parent', 'member'] as const) {
      const p = make(role);
      for (const key of ['cameras', 'smartHome', 'system'] as const) {
        expect(getProfileOverride(p, key), `${role}/${key}`).toBeNull();
      }
    }
  });

  it('camera example: profile A (admin or parent) may use cameras, profile B (parent) may not', () => {
    const a = withOverride(make('parent', { id: 'a' }), 'cameras', 'allow');
    const b = make('parent', { id: 'b' });
    expect(getProfileOverride(a, 'cameras')).toBe('allow');
    expect(getProfileOverride(b, 'cameras')).toBeNull();
    expect(canProfileViewCamera(camera, a)).toBe(true);
    expect(canProfileViewCamera(camera, b)).toBe(false);

    // The same exception the other way round: an admin profile that must not see cameras
    const admin = withOverride(make('admin', { id: 'c' }), 'cameras', 'deny');
    expect(getProfileOverride(admin, 'cameras')).toBe('deny');
    expect(isCameraAccessLocked(admin)).toBe(true);
    expect(canProfileViewCamera(camera, admin)).toBe(false);
  });

  it('removing the exception restores what the role gives', () => {
    const denied = withOverride(make('admin'), 'cameras', 'deny');
    const back = withOverride(denied, 'cameras', null);
    expect(getProfileOverride(back, 'cameras')).toBeNull();
    expect(canProfileViewCamera(camera, back)).toBe(true);
  });

  it('handles smart home and system functions and leaves other rights alone', () => {
    const parent = make('parent');
    const noSmart = withOverride(parent, 'smartHome', 'deny');
    expect(getProfileOverride(noSmart, 'smartHome')).toBe('deny');
    expect(noSmart.permissions.canEditShopping).toBe(parent.permissions.canEditShopping);

    const sys = withOverride(parent, 'system', 'allow');
    expect(getProfileOverride(sys, 'system')).toBe('allow');
    expect(sys.permissions.canManageSettings).toBe(true);
    expect(getProfileOverride(withOverride(sys, 'system', null), 'system')).toBeNull();

    const kidSmart = withOverride(make('member'), 'smartHome', 'allow');
    expect(getProfileOverride(kidSmart, 'smartHome')).toBe('allow');
  });
});