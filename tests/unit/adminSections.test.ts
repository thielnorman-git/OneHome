import { describe, expect, it } from 'vitest';
import { SYSTEM_GROUPS, resolveAdminTarget, type AdminSection } from '../../src/adminSections';

describe('resolveAdminTarget', () => {
  it('maps the former sections to the two main areas', () => {
    expect(resolveAdminTarget('dashboard')).toEqual({ tab: 'profiles' });
    expect(resolveAdminTarget('family')).toEqual({ tab: 'profiles' });
    expect(resolveAdminTarget('rewards')).toEqual({ tab: 'profiles' });
    expect(resolveAdminTarget('settings')).toEqual({ tab: 'system' });
  });

  it('opens the matching card for former system sections', () => {
    for (const id of ['cameras', 'devices', 'services', 'automations', 'logs'] as AdminSection[]) {
      expect(resolveAdminTarget(id)).toEqual({ tab: 'system', group: id });
    }
  });

  it('opens the card of a settings group directly', () => {
    for (const id of ['smarthome', 'calendars', 'media', 'transit', 'kiosk'] as AdminSection[]) {
      expect(resolveAdminTarget(id)).toEqual({ tab: 'system', group: id });
    }
  });

  it('keeps the new area ids as they are', () => {
    expect(resolveAdminTarget('profiles')).toEqual({ tab: 'profiles' });
    expect(resolveAdminTarget('system')).toEqual({ tab: 'system' });
  });

  it('every system card is reachable', () => {
    for (const group of SYSTEM_GROUPS) {
      if (group === 'system') continue; // "system" is the area itself, its maintenance card opens by tapping
      expect(resolveAdminTarget(group).tab).toBe('system');
    }
  });
});
