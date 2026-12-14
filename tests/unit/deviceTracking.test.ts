import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AppContext } from '../../server/context.js';
import type { NetworkDevice } from '../../shared/types.js';

/** Rebuilding the device list keeps what the user saved. Production `data/` is NEVER touched. */
describe('mergeAndTrackDevices keeps user overrides (isolated ONEHOME_DATA_DIR)', () => {
  let prevDataDirEnv: string | undefined;
  let tmpDataDir: string;

  beforeEach(async () => {
    prevDataDirEnv = process.env.ONEHOME_DATA_DIR;
    tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-devices-'));
    process.env.ONEHOME_DATA_DIR = tmpDataDir;
    vi.resetModules();
  });

  afterEach(async () => {
    if (prevDataDirEnv === undefined) delete process.env.ONEHOME_DATA_DIR;
    else process.env.ONEHOME_DATA_DIR = prevDataDirEnv;
    (await import('../../server/db/connection.js')).closeDatabases();
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  });

  const scanned = (ip: string, over: Partial<NetworkDevice> = {}): NetworkDevice => ({
    id: `dev-${ip}`,
    ip,
    hostname: 'raw-host',
    category: 'computer',
    status: 'online',
    openPorts: [],
    discoveryMethods: ['arp'],
    mdnsServices: [],
    lastSeen: new Date().toISOString(),
    ...over,
  });

  it('applies overrides and trust to online, manual offline and remembered devices', async () => {
    const { createDeviceTracking } = await import('../../server/lib/deviceTracking.js');
    const state = {
      settings: {
        trustedMacs: ['AA:BB:CC:00:00:01'],
        deviceOverrides: {
          '192.0.2.10': { category: 'media', customName: 'Fernseher' },
          '192.0.2.20': { category: 'printer', customName: 'Drucker' },
          'AA:BB:CC:00:00:01': { category: 'server_nas', customName: 'NAS' },
        },
      },
      hub: {
        manualDevices: [
          { id: 'manual-192.0.2.10', name: 'TV', ip: '192.0.2.10', category: 'unknown', addedAt: new Date().toISOString() },
          { id: 'manual-192.0.2.20', name: 'Druckaer', ip: '192.0.2.20', category: 'unknown', addedAt: new Date().toISOString() },
        ],
        knownDevices: {
          '192.0.2.30': {
            id: 'dev-192.0.2.30',
            ip: '192.0.2.30',
            mac: 'aa:bb:cc:00:00:01',
            hostname: 'diskstation',
            category: 'unknown',
            lastSeen: new Date().toISOString(),
          },
        },
      },
    };
    const { mergeAndTrackDevices } = createDeviceTracking({ state } as unknown as AppContext);

    const first = await mergeAndTrackDevices([scanned('192.0.2.10')], '192.0.2.0/24');
    // A second rebuild from the same raw values must give the same result
    const second = await mergeAndTrackDevices([scanned('192.0.2.10')], '192.0.2.0/24');

    for (const devices of [first, second]) {
      const byIp = new Map(devices.map((d) => [d.ip, d]));
      expect(byIp.get('192.0.2.10')).toMatchObject({ status: 'online', hostname: 'Fernseher', category: 'media' });
      expect(byIp.get('192.0.2.20')).toMatchObject({ status: 'offline', hostname: 'Drucker', category: 'printer' });
      expect(byIp.get('192.0.2.30')).toMatchObject({
        status: 'offline',
        hostname: 'NAS',
        category: 'server_nas',
        trusted: true,
      });
    }
    // Remembered devices keep the raw values, so removing an override brings them back
    expect((state.hub.knownDevices as Record<string, { hostname?: string }>)['192.0.2.10'].hostname).toBe('raw-host');
  });
});
