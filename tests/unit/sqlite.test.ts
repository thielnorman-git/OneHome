import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Import into `onehome.db`, the stores on top of it and the way back. Production `data/` is NEVER touched. */
describe('SQLite persistence (isolated ONEHOME_DATA_DIR)', () => {
  let prevDataDirEnv: string | undefined;
  let dir: string;

  beforeEach(async () => {
    prevDataDirEnv = process.env.ONEHOME_DATA_DIR;
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-sqlite-'));
    process.env.ONEHOME_DATA_DIR = dir;
    vi.resetModules();
  });

  afterEach(async () => {
    if (prevDataDirEnv === undefined) delete process.env.ONEHOME_DATA_DIR;
    else process.env.ONEHOME_DATA_DIR = prevDataDirEnv;
    (await import('../../server/db/connection.js')).closeDatabases();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

  // `extra` stands for fields this release does not know: they must survive
  const task = {
    id: 'task-1',
    title: 'Müll',
    done: false,
    assignedUserIds: ['p-kid', 'p-admin'],
    completionsByUser: { 'p-kid': { status: 'approved', completedAt: '2026-12-01T10:00:00.000Z' } },
    reviews: { 'p-kid': { status: 'approved', at: '2026-12-01T11:00:00.000Z', byName: 'Admin' } },
    createdAt: '2026-11-30T08:00:00.000Z',
    extra: { kept: true },
  };

  const FIXTURES: Record<string, unknown> = {
    'profiles.json': {
      version: 2,
      updatedAt: '2026-12-01T00:00:00.000Z',
      profiles: [
        { id: 'p-admin', name: 'Admin', role: 'admin' },
        { id: 'p-kid', name: 'Kind', role: 'member', pinHash: 'scrypt$v1$aa$bb' },
      ],
    },
    'profile-sessions.json': {
      version: 1,
      sessions: [
        { hash: hash('kid-token'), profileId: 'p-kid', lastSeenAt: Date.now() },
        { hash: hash('orphan'), profileId: 'p-gone', lastSeenAt: Date.now() },
      ],
    },
    'hub.json': {
      mealPlan: [],
      mealCalendar: {},
      savedRecipes: [],
      mediaPresets: [{ id: 'm', title: 'Radio' }],
      manualDevices: [{ id: 'man-1', ip: '192.168.1.99' }],
      shoppingList: [
        { id: 'shop-1', name: 'Milch', checked: false },
        { id: 'shop-1', name: 'Brot', checked: true },
      ],
      inventory: [{ id: 'buy-1', name: 'Butter', purchasedAt: '2026-12-01T00:00:00.000Z' }],
      todoLists: [{ id: 'list', name: 'Familie', color: '#000', items: [task] }],
    },
    'rewards.json': {
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      chests: [{ id: 'chest-1', tier: 'wood', cost: 10, active: true }],
      rewards: [{ id: 'reward-1', title: 'Eis', rarity: 'common', active: true }],
      streakRule: { enabled: true, requiredDays: 3, bonusChestId: 'chest-1', onlyDailyTasks: true },
      accounts: { 'p-kid': { profileId: 'p-kid', points: 42, completedDaysHistory: ['2026-12-01', '2026-12-02'] } },
      vouchers: [{ id: 'v-1', profileId: 'p-kid', rewardId: 'reward-1', redeemed: false }],
      bonusChests: [],
      ledger: [{ id: 'l-1', profileId: 'p-kid', delta: 5, createdAt: '2026-12-01T00:00:00.000Z' }],
    },
    'shopping-suggestions.json': {
      suggestions: [{ id: 's-1', name: 'Kakao', profileId: 'p-kid', createdAt: '2026-12-01T00:00:00.000Z' }],
      decisions: [],
    },
    'history.json': [{ ts: '2026-12-01T00:00:00.000Z', online: 3 }],
    'settings.json': { dashboardPrefs: { language: 'de' } },
  };

  const writeFixtures = async (files: Record<string, unknown> = FIXTURES) => {
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(dir, name), JSON.stringify(content, null, 2), 'utf8');
    }
  };

  const readFiles = async (names: string[]) =>
    Object.fromEntries(await Promise.all(names.map(async (n) => [n, await fs.readFile(path.join(dir, n), 'utf8')])));

  const open = async () => (await import('../../server/db/connection.js')).openDatabase();
  const importAll = async () => (await import('../../server/db/autoImport.js')).runAutoImport();
  const count = async (table: string) =>
    (await open()).prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;

  it('imports every domain, backs the JSON files up and leaves the originals untouched', async () => {
    await writeFixtures();
    const originals = await readFiles(Object.keys(FIXTURES));

    await importAll();

    expect(await readFiles(Object.keys(FIXTURES))).toEqual(originals);
    const backup = (await fs.readdir(dir)).find((name) => name.startsWith('json-backup-'))!;
    for (const name of Object.keys(FIXTURES)) {
      expect(await fs.readFile(path.join(dir, backup, name), 'utf8')).toBe(originals[name]);
    }

    const db = await open();
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(await count('imports')).toBe(7);
    // The orphan session is dropped
    expect(await count('profile_sessions')).toBe(1);
    // Relational columns and child tables come from the stored objects
    expect(db.prepare('SELECT role, pin_hash FROM profiles WHERE id = ?').get('p-kid')).toEqual({
      role: 'member',
      pin_hash: 'scrypt$v1$aa$bb',
    });
    expect(db.prepare('SELECT profile_id FROM todo_assignees ORDER BY position').pluck().all()).toEqual(['p-kid', 'p-admin']);
    expect(db.prepare('SELECT status FROM todo_completions').pluck().all()).toEqual(['approved']);
    expect(db.prepare('SELECT by_name FROM todo_reviews').pluck().all()).toEqual(['Admin']);
    expect(await count('reward_streak_days')).toBe(2);

    const { loadHubData } = await import('../../server/hubStore.js');
    const hub = await loadHubData();
    expect(hub.todoLists).toEqual((FIXTURES['hub.json'] as any).todoLists);
    expect(hub.inventory).toEqual((FIXTURES['hub.json'] as any).inventory);
    // A repeated id gets a suffix, nothing is lost
    expect(hub.shoppingList.map((i) => [i.id, i.name])).toEqual([
      ['shop-1', 'Milch'],
      ['shop-1-2', 'Brot'],
    ]);
  });

  it('gives an empty data dir the defaults and creates no backup', async () => {
    await importAll();

    const { loadHubData } = await import('../../server/hubStore.js');
    const { loadProfilesStore } = await import('../../server/profileStore.js');
    expect((await loadHubData()).todoLists.map((l) => l.id)).toEqual(['todo-home', 'todo-family']);
    expect((await loadProfilesStore()).length).toBeGreaterThan(0);
    expect((await fs.readdir(dir)).filter((name) => name.startsWith('json-backup-'))).toEqual([]);
  });

  it('imports only once: a second start ignores the files and keeps an emptied list empty', async () => {
    await writeFixtures();
    await importAll();
    const { loadHubData, saveHubData } = await import('../../server/hubStore.js');
    const hub = await loadHubData();
    await saveHubData({ ...hub, shoppingList: [], todoLists: [], inventory: [] });

    (await import('../../server/db/connection.js')).closeDatabases();
    await writeFixtures(); // as if the old files were still newer
    await importAll();

    const after = await loadHubData();
    expect(after.shoppingList).toEqual([]);
    expect(after.todoLists).toEqual([]);
    expect(after.inventory).toEqual([]);
    expect(await count('todo_assignees')).toBe(0);
    expect((await fs.readdir(dir)).filter((name) => name.startsWith('json-backup-'))).toHaveLength(1);
  });

  it.each(Object.keys(FIXTURES).filter((name) => name !== 'settings.json'))(
    'aborts on a defective %s, imports nothing and names the file',
    async (broken) => {
      await writeFixtures();
      await fs.writeFile(path.join(dir, broken), '{ "broken', 'utf8');

      await expect(importAll()).rejects.toThrow(broken);

      expect(await count('imports')).toBe(0);
      expect(await count('profiles')).toBe(0);
      expect(await fs.readFile(path.join(dir, broken), 'utf8')).toBe('{ "broken');
      expect((await fs.readdir(dir)).filter((name) => name.startsWith('json-backup-'))).toEqual([]);
    }
  );

  it('keeps the sessions when profiles are saved, and ends them with their profile', async () => {
    await writeFixtures();
    await importAll();
    const { createProfileSessionStore } = await import('../../server/profileSessions.js');
    const { loadProfilesStore, saveProfilesStore } = await import('../../server/profileStore.js');
    const sessions = createProfileSessionStore(path.join(dir, 'profile-sessions.json'));
    expect(sessions.resolve('kid-token')).toBe('p-kid');

    const [admin, kid] = await loadProfilesStore();
    await saveProfilesStore([{ ...kid, name: 'Neuer Name' }, admin]);
    expect(sessions.resolve('kid-token')).toBe('p-kid');
    expect((await loadProfilesStore()).map((p) => p.id)).toEqual(['p-kid', 'p-admin']);

    await saveProfilesStore([admin]);
    expect(sessions.resolve('kid-token')).toBeUndefined();
  });

  it('keeps the last 48 history points', async () => {
    await importAll();
    const { appendHistoryPoint, loadHistory } = await import('../../server/historyStore.js');
    let history = await loadHistory();
    for (let i = 0; i < 50; i++) history = await appendHistoryPoint(history, { ts: String(i) } as any);

    expect((await loadHistory()).map((p) => p.ts)).toEqual(history.map((p) => p.ts));
    expect(await count('telemetry_history')).toBe(48);
  });

  it('exports the database back to the JSON formats without touching the originals', async () => {
    await writeFixtures();
    await importAll();
    const originals = await readFiles(Object.keys(FIXTURES));
    const { loadHubData, saveHubData } = await import('../../server/hubStore.js');
    const hub = await loadHubData();
    await saveHubData({ ...hub, shoppingList: [...hub.shoppingList, { id: 'shop-new', name: 'Neu' } as any] });
    const afterSave = await readFiles(Object.keys(FIXTURES));

    const { exportToJson } = await import('../../server/db/exporter.js');
    const { outDir, files } = exportToJson(dir);

    expect(await readFiles(Object.keys(FIXTURES))).toEqual(afterSave);
    expect(files.sort()).toEqual(Object.keys(FIXTURES).filter((n) => n !== 'settings.json').sort());
    const read = async (name: string) => JSON.parse(await fs.readFile(path.join(outDir, name), 'utf8'));

    const exportedHub = await read('hub.json');
    expect(exportedHub.shoppingList.map((i: { name: string }) => i.name)).toEqual(['Milch', 'Brot', 'Neu']);
    expect(exportedHub.todoLists).toEqual((JSON.parse(originals['hub.json']) as any).todoLists);
    expect(exportedHub.manualDevices).toEqual((FIXTURES['hub.json'] as any).manualDevices);
    expect((await read('profile-sessions.json')).sessions).toEqual([
      (FIXTURES['profile-sessions.json'] as any).sessions[0],
    ]);
    expect((await read('rewards.json')).accounts).toEqual((FIXTURES['rewards.json'] as any).accounts);
    expect(await read('history.json')).toEqual(FIXTURES['history.json']);

    // A release without SQLite reads exactly these; so does a fresh import
    const second = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-sqlite-back-'));
    try {
      await fs.cp(outDir, second, { recursive: true });
      const { runAutoImport } = await import('../../server/db/autoImport.js');
      runAutoImport(second);
      const again = exportToJson(second);
      for (const name of files.filter((n) => n !== 'profiles.json')) {
        const a = await read(name);
        const b = JSON.parse(await fs.readFile(path.join(again.outDir, name), 'utf8'));
        if (name === 'rewards.json') delete a.updatedAt, delete b.updatedAt;
        expect(b).toEqual(a);
      }
    } finally {
      (await import('../../server/db/connection.js')).closeDatabases();
      await fs.rm(second, { recursive: true, force: true });
    }
  });
});
