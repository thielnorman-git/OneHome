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
  scan: { running: false, phase: 'done', percent: 100, localIp: '192.168.178.2', warnings: [] },
  devices: [],
  smartHome: [],
  services: [],
  calendarEvents: [],
  calendarSources: [],
  automations: [],
  automationLogs: [],
  history: [{ ts: '2026-12-14T10:00:00.000Z', onlineDevices: 9, avgLatencyMs: 8, powerDrawW: 410, solarGenW: 220 }],
  stats,
};

const member = { id: 'profile-member', name: 'Mara', role: 'member', permissions: {} } as unknown as FamilyProfile;

describe('filterSnapshotForProfile: network readings', () => {
  it('gives a guest no stats, no history and no server address', () => {
    const guest = filterSnapshotForProfile(snapshot, null, false);

    expect(Object.keys(guest.stats)).toEqual(Object.keys(stats));
    expect(Object.values(guest.stats).every((value) => value === 0)).toBe(true);
    expect(guest.history).toEqual([]);
    expect(guest.scan).not.toHaveProperty('localIp');
    expect(guest.scan).toMatchObject({ running: false, phase: 'done', percent: 100 });
    // The shared server state stays as it was
    expect(snapshot.scan.localIp).toBe('192.168.178.2');
    expect(snapshot.stats.totalDevices).toBe(12);
    expect(snapshot.history).toHaveLength(1);
  });

  it('keeps them for signed-in profiles and admin sessions', () => {
    for (const filtered of [
      filterSnapshotForProfile(snapshot, member, false),
      filterSnapshotForProfile(snapshot, null, true),
    ]) {
      expect(filtered.stats).toEqual(stats);
      expect(filtered.history).toEqual(snapshot.history);
      expect(filtered.scan.localIp).toBe('192.168.178.2');
    }
  });
});
