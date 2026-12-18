import { describe, expect, it } from 'vitest';
import { filterSnapshotForProfile } from '../../server/profileStore.js';
import type { FamilyProfile, NetworkSnapshot } from '../../shared/types.js';

const stats: NetworkSnapshot['stats'] = {
  totalDevices: 12,
  onlineDevices: 9,
  untrustedDevices: 2,
  smartHomeCount: 7,
  activeLights: 3,
  powerDrawW: 410,
  solarGenW: 220,
  dashboardsCount: 1,
  webServicesCount: 4,
  upcomingEventsCount: 5,
  avgLatencyMs: 8,
};

const snapshot: NetworkSnapshot = {
  mode: 'live',
  scan: {
    running: false,
    phase: 'done',
    percent: 100,
    localIp: '192.168.178.2',
    subnet: '192.168.178.0/24',
    gatewayIp: '192.168.178.1',
    warnings: ['Bosch controller 192.168.178.20 not reachable'],
  },
  devices: [],
  smartHome: [],
  services: [],
  calendarEvents: [],
  calendarSources: [],
  automations: [{ id: 'rule-1', name: 'Flurlicht bei Nacht', enabled: true }] as unknown as NetworkSnapshot['automations'],
  automationLogs: [{ id: 'log-1', message: 'Flurlicht an' }] as unknown as NetworkSnapshot['automationLogs'],
  history: [{ ts: '2026-12-14T10:00:00.000Z', onlineDevices: 9, avgLatencyMs: 8, powerDrawW: 410, solarGenW: 220 }],
  stats,
};

const member = { id: 'profile-member', name: 'Mara', role: 'member', permissions: {} } as unknown as FamilyProfile;

describe('filterSnapshotForProfile: network readings', () => {
  it('gives a guest no readings, network addresses or automations', () => {
    const guest = filterSnapshotForProfile(snapshot, null, false, {});

    expect(Object.keys(guest.stats)).toEqual(Object.keys(stats));
    expect(Object.values(guest.stats).every((value) => value === 0)).toBe(true);
    expect(guest.history).toEqual([]);
    for (const field of ['localIp', 'subnet', 'gatewayIp']) expect(guest.scan).not.toHaveProperty(field);
    expect(guest.scan.warnings).toEqual([]);
    expect(guest.automations).toEqual([]);
    expect(guest.automationLogs).toEqual([]);
    expect(guest.familyCalendarData).toBeUndefined();
    expect(JSON.stringify(guest)).not.toContain('192.168.178.');
    expect(guest.scan).toMatchObject({ running: false, phase: 'done', percent: 100 });
    // The shared server state stays as it was
    expect(snapshot.scan.localIp).toBe('192.168.178.2');
    expect(snapshot.stats.totalDevices).toBe(12);
    expect(snapshot.history).toHaveLength(1);
    expect(snapshot.scan.warnings).toHaveLength(1);
    expect(snapshot.automations).toHaveLength(1);
  });

  it('keeps them for parents and admin sessions; children get no automations', () => {
    const child = filterSnapshotForProfile(snapshot, member, false, {});
    expect(child.stats).toEqual(stats);
    expect(child.automations).toEqual([]);
    expect(child.automationLogs).toEqual([]);

    const parent = { ...member, role: 'parent' } as FamilyProfile;
    for (const filtered of [
      filterSnapshotForProfile(snapshot, parent, false, {}),
      filterSnapshotForProfile(snapshot, null, true, {}),
    ]) {
      expect(filtered.stats).toEqual(stats);
      expect(filtered.history).toEqual(snapshot.history);
      expect(filtered.scan).toEqual(snapshot.scan);
      expect(filtered.automations).toEqual(snapshot.automations);
      expect(filtered.automationLogs).toEqual(snapshot.automationLogs);
    }
  });
});
