import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Isolated unit regression tests for persistence fixes and the ONEHOME_DATA_DIR seam.
 * Production `data/` is NEVER touched.
 */
describe('Store persistence regressions (isolated ONEHOME_DATA_DIR)', () => {
  let prevDataDirEnv: string | undefined;
  let tmpDataDir: string;

  beforeEach(async () => {
    prevDataDirEnv = process.env.ONEHOME_DATA_DIR;
    tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-store-'));
    process.env.ONEHOME_DATA_DIR = tmpDataDir;
    vi.resetModules();
  });

  afterEach(async () => {
    if (prevDataDirEnv === undefined) {
      delete process.env.ONEHOME_DATA_DIR;
    } else {
      process.env.ONEHOME_DATA_DIR = prevDataDirEnv;
    }
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  });

  it('ONEHOME_DATA_DIR seam redirects store persistence away from repo data/', async () => {
    const { getDataDir } = await import('../../server/dataDir.js');
    expect(getDataDir()).toBe(path.resolve(tmpDataDir));
  });

  it('cleanProfileRecord preserves avatarImageUrl and backgroundImageUrl across save/load', async () => {
    const { saveProfilesStore, loadProfilesStore } = await import('../../server/profileStore.js');
    await saveProfilesStore([
      {
        id: 'p-admin',
        name: 'Admin',
        role: 'admin',
        avatarImageUrl: '/api/profile-avatars/avatar-p-admin.png',
        backgroundImageUrl: '/api/profile-backgrounds/bg-p-admin.jpg',
      } as any,
    ]);

    const loaded = await loadProfilesStore();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].avatarImageUrl).toBe('/api/profile-avatars/avatar-p-admin.png');
    expect(loaded[0].backgroundImageUrl).toBe('/api/profile-backgrounds/bg-p-admin.jpg');
  });

  it('loadHubData preserves knownDevices, manualDevices, deletedDeviceIds, ignoredDeviceIds', async () => {
    const { saveHubData, loadHubData } = await import('../../server/hubStore.js');
    const hubWithDevices = {
      mealPlan: [],
      mealCalendar: {},
      savedRecipes: [],
      shoppingList: [],
      todoLists: [],
      mediaPresets: [],
      familyProfiles: [],
      knownDevices: {
        'dev-1': { id: 'dev-1', ip: '192.168.1.50', name: 'NAS' },
      },
      manualDevices: [{ id: 'man-1', ip: '192.168.1.99', name: 'Printer' }],
      deletedDeviceIds: ['old-dev-1'],
      ignoredDeviceIds: ['192.168.1.200'],
    } as any;

    await saveHubData(hubWithDevices);
    const reloaded = await loadHubData();
    expect(reloaded.manualDevices).toHaveLength(1);
    expect(reloaded.knownDevices).toHaveProperty('dev-1');
    expect(reloaded.deletedDeviceIds).toEqual(['old-dev-1']);
    expect(reloaded.ignoredDeviceIds).toEqual(['192.168.1.200']);
  });

  it('loadRewardsStore backs up corrupt rewards.json instead of silently overwriting it', async () => {
    const corruptContent = '{ this is not valid json !!!';
    const rewardsPath = path.join(tmpDataDir, 'rewards.json');
    await fs.writeFile(rewardsPath, corruptContent, 'utf8');

    const { loadRewardsStore } = await import('../../server/rewardsStore.js');
    const loaded = await loadRewardsStore();
    expect(loaded.version).toBe(1);

    // Original corrupt file must NOT be silently overwritten, and a .corrupt.* backup must exist
    const afterRaw = await fs.readFile(rewardsPath, 'utf8');
    expect(afterRaw).toBe(corruptContent);
    const files = await fs.readdir(tmpDataDir);
    expect(files.some((f) => f.startsWith('rewards.json.corrupt.'))).toBe(true);
  });

  it('hashProfilePin uses salted scrypt and verifyProfilePin stays backward-compatible with legacy SHA-256', async () => {
    const crypto = await import('node:crypto');
    const { hashProfilePin, verifyProfilePin, isLegacyProfilePinHash } = await import(
      '../../server/hubStore.js'
    );

    const h1 = hashProfilePin('1234');
    const h2 = hashProfilePin('1234');
    expect(h1.startsWith('scrypt$v1$')).toBe(true);
    expect(h1).not.toBe(h2); // unique random salt per hash
    expect(isLegacyProfilePinHash(h1)).toBe(false);
    expect(verifyProfilePin('1234', h1)).toBe(true);
    expect(verifyProfilePin('9999', h1)).toBe(false);

    const legacySha256 = crypto
      .createHash('sha256')
      .update('onehome-profile-pin-v1:4321')
      .digest('hex');
    expect(isLegacyProfilePinHash(legacySha256)).toBe(true);
    expect(verifyProfilePin('4321', legacySha256)).toBe(true);
    expect(verifyProfilePin('0000', legacySha256)).toBe(false);
  });

  it('writeJsonAtomic serializes concurrent writes cleanly without corrupting JSON or leaving temp files', async () => {
    const { writeJsonAtomic } = await import('../../server/atomicFile.js');
    const target = path.join(tmpDataDir, 'concurrent.json');

    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        writeJsonAtomic(target, { seq: i, payload: 'x'.repeat(256) })
      )
    );

    const parsed = JSON.parse(await fs.readFile(target, 'utf8'));
    expect(parsed.seq).toBe(11);
    const files = await fs.readdir(tmpDataDir);
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('saveHubData keeps profiles.json as Single Source of Truth (omits familyProfiles from hub.json on disk)', async () => {
    const { saveHubData } = await import('../../server/hubStore.js');
    await saveHubData({
      mealPlan: [],
      mealCalendar: {},
      savedRecipes: [],
      shoppingList: [],
      todoLists: [],
      mediaPresets: [],
      familyProfiles: [{ id: 'p-1', name: 'Admin', role: 'admin' } as any],
    });

    const rawHubDisk = JSON.parse(await fs.readFile(path.join(tmpDataDir, 'hub.json'), 'utf8'));
    expect(rawHubDisk.familyProfiles).toBeUndefined();
  });
});
