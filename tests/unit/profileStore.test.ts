import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * A defective `profiles.json` must never be replaced by other profiles: it is the only copy of the
 * family's roles, permissions and PIN hashes. Production `data/` is NEVER touched.
 */
describe('profiles.json import (isolated ONEHOME_DATA_DIR)', () => {
  let prevDataDirEnv: string | undefined;
  let tmpDataDir: string;

  beforeEach(async () => {
    prevDataDirEnv = process.env.ONEHOME_DATA_DIR;
    tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-profiles-'));
    process.env.ONEHOME_DATA_DIR = tmpDataDir;
    vi.resetModules();
  });

  afterEach(async () => {
    if (prevDataDirEnv === undefined) delete process.env.ONEHOME_DATA_DIR;
    else process.env.ONEHOME_DATA_DIR = prevDataDirEnv;
    (await import('../../server/db/connection.js')).closeDatabases();
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  });

  const profilesPath = () => path.join(tmpDataDir, 'profiles.json');
  const legacyProfile = { id: 'p-legacy', name: 'Legacy', role: 'admin' };

  const importAndLoad = async () => {
    const { runAutoImport } = await import('../../server/db/autoImport.js');
    runAutoImport();
    const { loadProfilesStore } = await import('../../server/profileStore.js');
    return loadProfilesStore();
  };

  it.each([
    ['truncated JSON', '{ "version": 2, "profiles": [ { "id": "p-pap'],
    ['an empty file', ''],
    ['no profile list', '{ "version": 2, "profiles": null }'],
    ['a plain string', '"profiles"'],
    ['JSON null', 'null'],
    ['a broken entry', '{ "version": 2, "profiles": [ null ] }'],
  ])('refuses %s and leaves the file untouched', async (_label, content) => {
    await fs.writeFile(profilesPath(), content, 'utf8');

    await expect(importAndLoad()).rejects.toThrow(/profiles\.json/);
    expect(await fs.readFile(profilesPath(), 'utf8')).toBe(content);
  });

  it('refuses a file that exists but cannot be read', async () => {
    await fs.mkdir(profilesPath()); // reading a directory fails with something other than ENOENT

    await expect(importAndLoad()).rejects.toThrow(/profiles\.json/);
  });

  it('still migrates the profiles from hub.json when profiles.json does not exist', async () => {
    await fs.writeFile(path.join(tmpDataDir, 'hub.json'), JSON.stringify({ familyProfiles: [legacyProfile] }), 'utf8');

    expect((await importAndLoad()).map((p) => p.id)).toEqual(['p-legacy']);
  });

  it('aborts the start-up before anything in the data dir is rewritten', async () => {
    const corrupt = '{ "version": 2, "profiles": [';
    // A recurring task that is due for its reset makes a successful start-up save the hub
    const hub = JSON.stringify({
      familyProfiles: [legacyProfile],
      todoLists: [
        {
          id: 'todo-home',
          name: 'Haushalt',
          color: '#06b6d4',
          items: [
            {
              id: 'task-daily',
              title: 'Daily',
              done: true,
              recurrence: 'daily',
              lastResetDate: '2020-01-01',
              createdAt: '2020-01-01T00:00:00.000Z',
            },
          ],
        },
      ],
    });
    await fs.writeFile(profilesPath(), corrupt, 'utf8');
    await fs.writeFile(path.join(tmpDataDir, 'hub.json'), hub, 'utf8');
    const { loadAppState } = await import('../../server/lib/appState.js');

    await expect(loadAppState()).rejects.toThrow(/profiles\.json/);
    expect(await fs.readFile(profilesPath(), 'utf8')).toBe(corrupt);
    expect(await fs.readFile(path.join(tmpDataDir, 'hub.json'), 'utf8')).toBe(hub);
    // Only the (empty) database has been created; no backup, nothing else
    expect((await fs.readdir(tmpDataDir)).filter((name) => !name.startsWith('onehome.db')).sort()).toEqual([
      'hub.json',
      'profiles.json',
    ]);
  });
});
