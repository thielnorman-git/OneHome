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
      mealPlan: [{ day: 'Montag', breakfast: '', lunch: 'Suppe', dinner: '', ingredients: ['Lauch'] }],
      mealCalendar: { '2026-12-14': { breakfast: '', lunch: '', dinner: 'Pesto', ingredients: ['Basilikum'] } },
      savedRecipes: [
        { id: 'rec-shared', title: 'Alter Stand im Hub', ingredients: [], instructions: '' },
        { id: 'rec-hub', title: 'Nur im Hub', ingredients: ['2 Eier'], instructions: 'Braten' },
      ],
      mediaPresets: [{ id: 'm', title: 'Radio' }],
      manualDevices: [{ id: 'man-1', ip: '192.168.1.99' }],
      knownDevices: { 'AA:BB:CC:DD:EE:FF': { id: 'dev-1', ip: '192.168.1.50', mac: 'AA:BB:CC:DD:EE:FF' } },
      deletedDeviceIds: [],
      ignoredDeviceIds: ['192.168.1.200', 'dev-9'],
      futureField: { kept: true },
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
    'settings.json': {
      schemaVersion: 1,
      dashboardPrefs: { language: 'de', adminPasswordHash: 'scrypt$v1$cc$dd' },
      hue: { enabled: true, bridgeIp: '192.168.1.100', apiKey: 'HUE-SECRET' },
      bring: { enabled: true, refreshToken: 'BRING-REFRESH' },
      calendars: [{ id: 'wu', type: 'webuntis', enabled: true, username: 'u', password: 'UNTIS-SECRET' }],
      // A field no release knows must survive
      demoMode: false,
    },
    'recipes.json': {
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      recipes: [
        { id: 'rec-shared', title: 'Aus der Datei', ingredients: ['500 g Mehl', 'Salz'], instructions: 'Kneten' },
        { id: 'rec-file', title: 'Nur in der Datei', ingredients: [], instructions: '' },
      ],
    },
    'inventory.json': {
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [{ id: 'pantry-1', name: 'Mehl', quantity: 2, unit: 'kg', trackingMode: 'quantity' }],
    },
    'productCatalog.json': {
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      entries: [{ id: 'cat-1', name: 'Mehl', defaultUnit: 'kg' }],
    },
    'webuntis-cache.json': {
      wu: {
        events: [{ id: 'wu-old', sourceId: 'wu', title: 'Mathe', start: '2026-12-01T08:00:00.000Z' }],
        extras: { sourceId: 'wu', syncedAt: '2026-12-01T12:00:00.000Z', homeworks: [] },
      },
      'wu-removed': { events: [{ id: 'x', title: 'Alt', start: '2025-11-01T08:00:00.000Z' }] },
    },
    'transit-cache.json': { updatedAt: '2026-12-01T00:00:00.000Z', alerts: [{ id: 'a' }], departures: [] },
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
    expect(await count('imports')).toBe(14);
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

  it.each(Object.keys(FIXTURES).filter((name) => name !== 'transit-cache.json'))(
    'aborts on a defective %s, imports nothing and names the file',
    async (broken) => {
      await writeFixtures();
      await fs.writeFile(path.join(dir, broken), '{ "broken', 'utf8');

      await expect(importAll()).rejects.toThrow(broken);

      expect(await count('imports')).toBe(0);
      expect(await count('profiles')).toBe(0);
      expect(await count('settings')).toBe(0);
      expect(await count('recipes')).toBe(0);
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
    expect(files.sort()).toEqual(Object.keys(FIXTURES).sort());
    const read = async (name: string) => JSON.parse(await fs.readFile(path.join(outDir, name), 'utf8'));

    const exportedHub = await read('hub.json');
    expect(exportedHub.shoppingList.map((i: { name: string }) => i.name)).toEqual(['Milch', 'Brot', 'Neu']);
    expect(exportedHub.todoLists).toEqual((JSON.parse(originals['hub.json']) as any).todoLists);
    const sourceHub = FIXTURES['hub.json'] as any;
    for (const field of ['mealPlan', 'mealCalendar', 'mediaPresets', 'manualDevices', 'knownDevices']) {
      expect(exportedHub[field], field).toEqual(sourceHub[field]);
    }
    expect(exportedHub.deletedDeviceIds).toEqual([]);
    expect(exportedHub.ignoredDeviceIds).toEqual(sourceHub.ignoredDeviceIds);
    expect(exportedHub.futureField).toEqual({ kept: true });
    expect(exportedHub.savedRecipes.map((r: { id: string }) => r.id)).toEqual(['rec-shared', 'rec-file', 'rec-hub']);
    // The export carries every secret: it is the way back, not an API response
    expect(await read('settings.json')).toEqual(FIXTURES['settings.json']);
    expect(await read('webuntis-cache.json')).toEqual(FIXTURES['webuntis-cache.json']);
    expect(await read('transit-cache.json')).toEqual(FIXTURES['transit-cache.json']);
    expect((await read('recipes.json')).recipes).toEqual(exportedHub.savedRecipes);
    expect((await read('inventory.json')).items[0]).toMatchObject({ id: 'pantry-1', name: 'Mehl', quantity: 2 });
    expect((await read('productCatalog.json')).entries[0]).toMatchObject({ id: 'cat-1', name: 'Mehl' });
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
        if (['rewards.json', 'recipes.json', 'inventory.json', 'productCatalog.json'].includes(name)) {
          delete a.updatedAt, delete b.updatedAt;
        }
        expect(b).toEqual(a);
      }
    } finally {
      (await import('../../server/db/connection.js')).closeDatabases();
      await fs.rm(second, { recursive: true, force: true });
    }
  });

  it('keeps umlauts and emoji byte for byte through import, database and export', async () => {
    const text = 'Heißes Öl, edelsüßes Paprikapulver – 180 °C „al dente“ 🧒';
    await writeFixtures({
      'hub.json': { shoppingList: [{ id: 'shop-ü', name: text }], mealCalendar: { '2026-12-14': { dinner: text } } },
      'recipes.json': { recipes: [{ id: 'rec-ü', title: text, ingredients: [text], instructions: text }] },
      'settings.json': { weather: { locationName: text } },
    });
    await importAll();

    const db = await open();
    expect(db.prepare('SELECT title FROM recipes').pluck().get()).toBe(text);
    expect(db.prepare('SELECT raw FROM recipe_ingredients').pluck().get()).toBe(text);

    const { exportToJson } = await import('../../server/db/exporter.js');
    const { outDir } = exportToJson(dir);
    for (const name of ['hub.json', 'recipes.json', 'settings.json']) {
      const bytes = await fs.readFile(path.join(outDir, name));
      // The UTF-8 bytes of the source, not a re-encoded or escaped form
      expect(bytes.includes(Buffer.from(text, 'utf8')), name).toBe(true);
    }
  });

  it('merges both recipe lists into one book, the file winning for the same recipe', async () => {
    await writeFixtures();
    await importAll();
    const { loadRecipesStore, saveRecipesStore } = await import('../../server/recipesStore.js');
    const { loadHubData } = await import('../../server/hubStore.js');

    const book = await loadRecipesStore();
    expect(book.map((r) => [r.id, r.title])).toEqual([
      ['rec-shared', 'Aus der Datei'],
      ['rec-file', 'Nur in der Datei'],
      ['rec-hub', 'Nur im Hub'],
    ]);
    expect((await loadHubData()).savedRecipes).toEqual(book);
    const db = await open();
    const ingredients = () =>
      db.prepare('SELECT recipe_id, raw, name, unit FROM recipe_ingredients ORDER BY recipe_id, position').all();
    expect(ingredients()).toContainEqual({ recipe_id: 'rec-shared', raw: '500 g Mehl', name: 'Mehl', unit: 'g' });
    expect(ingredients()).toHaveLength(3);

    await saveRecipesStore(book.filter((r) => r.id !== 'rec-shared'));
    expect(ingredients()).toEqual([expect.objectContaining({ recipe_id: 'rec-hub' })]);
  });

  it('keeps pantry, catalog, devices and caches across a restart', async () => {
    await writeFixtures();
    await importAll();
    const inventory = await import('../../server/inventoryStore.js');
    await inventory.saveInventoryStore([...(await inventory.loadInventoryStore()), { id: 'pantry-2', name: 'Salz' } as any]);
    (await import('../../server/db/connection.js')).closeDatabases();

    expect((await inventory.loadInventoryStore()).map((i) => i.id)).toEqual(['pantry-1', 'pantry-2']);
    expect((await inventory.loadProductCatalogStore()).map((e) => e.name)).toEqual(['Mehl']);
    const hub = await (await import('../../server/hubStore.js')).loadHubData();
    expect(hub.ignoredDeviceIds).toEqual(['192.168.1.200', 'dev-9']);
    expect(Object.keys(hub.knownDevices!)).toEqual(['AA:BB:CC:DD:EE:FF']);
    const { loadTransitCache, saveTransitCache } = await import('../../server/transitSocial.js');
    const transit = await loadTransitCache();
    expect(transit.alerts).toEqual([{ id: 'a' }]);
    await saveTransitCache({ ...transit, alerts: [] });
    expect((await loadTransitCache()).alerts).toEqual([]);
    expect(await count('cache_transit')).toBe(1);
  });

  it('keeps secrets in the database and redacts them for clients as before', async () => {
    await writeFixtures();
    await importAll();
    const { loadSettings, saveSettings, preserveExistingSecrets } = await import('../../server/configStore.js');
    const { sanitizeSettingsForClient } = await import('../../server/lib/settingsSanitize.js');
    const stored = await loadSettings();
    expect(stored.hue.apiKey).toBe('HUE-SECRET');
    expect((stored as any).demoMode).toBe(false);

    const redacted = sanitizeSettingsForClient(stored, false);
    expect(JSON.stringify(redacted)).not.toMatch(/HUE-SECRET|BRING-REFRESH|UNTIS-SECRET|scrypt/);
    // Saving what a client got back must not wipe anything
    await saveSettings(preserveExistingSecrets(stored, redacted));
    const after = await loadSettings();
    expect(after.hue.apiKey).toBe('HUE-SECRET');
    expect(after.bring?.refreshToken).toBe('BRING-REFRESH');
    expect(after.calendars[0].password).toBe('UNTIS-SECRET');
    expect(after.dashboardPrefs.adminPasswordHash).toBe('scrypt$v1$cc$dd');
  });

  it('never answers a database without settings with anything but the defaults, and writes no JSON file', async () => {
    await importAll();
    const { loadSettings, saveSettings, DEFAULT_SETTINGS } = await import('../../server/configStore.js');
    const settings = await loadSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
    await saveSettings({ ...settings, customSubnet: '10.0.0.0/24' });
    expect((await loadSettings()).customSubnet).toBe('10.0.0.0/24');
    expect((await fs.readdir(dir)).filter((name) => name.endsWith('.json'))).toEqual([]);
  });

  it('skips a defective transit cache, which the next sync rebuilds', async () => {
    await writeFixtures();
    await fs.writeFile(path.join(dir, 'transit-cache.json'), '{ "broken', 'utf8');
    await importAll();
    expect(await count('cache_transit')).toBe(0);
    expect(await count('recipes')).toBe(3);
  });

  it('adds the second-release domains to a database of the first one without importing the others again', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { MIGRATIONS } = await import('../../server/db/schema.js');
    const { writeTodoLists } = await import('../../server/db/repo.js');
    const old = new Database(path.join(dir, 'onehome.db'));
    old.exec(MIGRATIONS[0]);
    old.pragma('user_version = 1');
    for (const domain of ['profiles', 'profile_sessions', 'todos', 'shopping', 'rewards', 'shopping_suggestions', 'history']) {
      old.prepare('INSERT INTO imports VALUES (?, NULL, NULL, 0, ?)').run(domain, '2026-12-14');
    }
    writeTodoLists(old, [{ id: 'kept', name: 'Aus der Datenbank', color: '#000', items: [] }]);
    old.close();
    await writeFixtures();

    await importAll();

    const db = await open();
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(await count('imports')).toBe(14);
    expect(db.prepare('SELECT id FROM todo_lists').pluck().all()).toEqual(['kept']);
    expect(await count('recipes')).toBe(3);
    expect(await count('settings')).toBeGreaterThan(0);
  });

  describe('WebUntis history', () => {
    afterEach(() => vi.unstubAllGlobals());

    const source = { id: 'wu', name: 'Schule', type: 'webuntis', enabled: true, url: 'https://untis.invalid', school: 's' };
    const eventIds = async () => {
      const { loadCachedWebUntisData } = await import('../../server/webuntis.js');
      return (await loadCachedWebUntisData([source as any])).events.map((e) => e.id);
    };

    it('reads the history from the data dir and keeps it when a sync fails', async () => {
      await writeFixtures();
      await importAll();
      // The working directory of the test has its own `data/`; only the configured data dir counts
      expect(await eventIds()).toEqual(['wu-old']);

      vi.stubGlobal('fetch', async () => {
        throw new Error('offline');
      });
      const { fetchWebUntisSource } = await import('../../server/webuntis.js');
      const result = await fetchWebUntisSource({ ...source, username: 'u', password: 'p' } as any);
      expect(result.error).toBeTruthy();
      expect(result.events.map((e) => e.id)).toEqual(['wu-old']);
      expect(await eventIds()).toEqual(['wu-old']);
    });

    it('adds the lessons of a sync without dropping past days or other sources', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
      try {
        await writeFixtures();
        await importAll();
        vi.stubGlobal('fetch', async (_url: string, init?: { body?: string }) => {
          const method = init?.body ? JSON.parse(init.body).method : undefined;
          const results: Record<string, unknown> = {
            authenticate: { sessionId: 's', personType: 5, personId: 1 },
            getTimetable: [{ id: 7, date: 20261215, startTime: 800, endTime: 845 }],
          };
          return method && method in results
            ? new Response(JSON.stringify({ result: results[method] }))
            : new Response('', { status: 404 });
        });

        const { fetchWebUntisSource } = await import('../../server/webuntis.js');
        const result = await fetchWebUntisSource({ ...source, username: 'u', password: 'p' } as any);

        expect(result.error).toBeUndefined();
        const stored = await eventIds();
        expect(stored).toHaveLength(2);
        expect(stored[0]).toBe('wu-old');
        const db = await open();
        const perSource = db.prepare('SELECT count(*) FROM cache_webuntis_events WHERE source_id = ?').pluck();
        expect(perSource.get('wu-removed')).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
