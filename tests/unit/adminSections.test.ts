import { describe, expect, it } from 'vitest';
import { ADMIN_TABS, ADMIN_TAB_GROUPS, SYSTEM_GROUPS, resolveAdminTarget, type AdminSection } from '../../src/adminSections';

describe('resolveAdminTarget', () => {
  it('has exactly five areas', () => {
    expect(ADMIN_TABS).toEqual(['users', 'integrations', 'network', 'maintenance', 'security']);
  });

  it('maps the former sections to the five areas', () => {
    expect(resolveAdminTarget('dashboard')).toEqual({ tab: 'users' });
    expect(resolveAdminTarget('family')).toEqual({ tab: 'users' });
    expect(resolveAdminTarget('rewards')).toEqual({ tab: 'users' });
    expect(resolveAdminTarget('profiles')).toEqual({ tab: 'users' });
    expect(resolveAdminTarget('settings')).toEqual({ tab: 'integrations' });
    expect(resolveAdminTarget('system')).toEqual({ tab: 'integrations' });
  });

  it('opens the matching card for old and new deep links', () => {
    expect(resolveAdminTarget('cameras')).toEqual({ tab: 'integrations', group: 'cameras' });
    expect(resolveAdminTarget('transit')).toEqual({ tab: 'integrations', group: 'transit' });
    expect(resolveAdminTarget('kiosk')).toEqual({ tab: 'integrations', group: 'kiosk' });
    expect(resolveAdminTarget('devices')).toEqual({ tab: 'network', group: 'devices' });
    expect(resolveAdminTarget('automations')).toEqual({ tab: 'network', group: 'automations' });
    expect(resolveAdminTarget('logs')).toEqual({ tab: 'maintenance', group: 'logs' });
    expect(resolveAdminTarget('security')).toEqual({ tab: 'security', group: 'security' });
  });

  it('keeps the area ids as they are', () => {
    for (const id of ['users', 'integrations', 'network', 'maintenance'] as AdminSection[]) {
      expect(resolveAdminTarget(id)).toEqual({ tab: id });
    }
  });

  it('every card belongs to exactly one area and is reachable', () => {
    expect(new Set(SYSTEM_GROUPS).size).toBe(SYSTEM_GROUPS.length);
    for (const [tab, groups] of Object.entries(ADMIN_TAB_GROUPS)) {
      for (const group of groups) expect(resolveAdminTarget(group).tab).toBe(tab);
    }
  });
});
