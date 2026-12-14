/**
 * One-time import of the JSON files into `onehome.db`, per domain. A row in `imports` marks a domain
 * as done, so an emptied list stays empty and later releases can add domains to an existing database.
 * The files are read strictly: a missing one means defaults, a defective one aborts the start. All
 * JSON files are copied to `json-backup-<timestamp>/` first; the originals are not touched.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FamilyProfile, HubData, RewardsStoreData, TodoList } from '../../shared/types.js';
import { getDataDir } from '../dataDir.js';
import { DEFAULT_HUB_DATA, normalizeHubProfiles } from '../hubStore.js';
import { logEvent } from '../logger.js';
import { cleanProfileRecord } from '../profileStore.js';
import { createDefaultRewardsStore, normalizeRewardsData } from '../rewardsStore.js';
import { openDatabase, type Db } from './connection.js';
import {
  appendHistory,
  writeProfiles,
  writeRewards,
  writeShopping,
  writeSuggestions,
  writeTodoLists,
  type SessionRow,
} from './repo.js';

const MAX_HISTORY = 48;

type JsonRecord = Record<string, unknown>;

interface SourceFile {
  value: unknown;
  sha256: string;
}

/** Writes one domain and returns the number of rows each of its tables must then have. */
interface Plan {
  source: SourceFile | null;
  write: (db: Db) => Record<string, number>;
}

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sha256 = (content: Buffer): string => crypto.createHash('sha256').update(content).digest('hex');

function fail(file: string, reason: string, cause?: unknown): never {
  throw new Error(
    `Cannot import ${file}: ${reason}. Nothing was imported and the file was left unchanged; repair it or restore it from a backup.`,
    { cause }
  );
}

function createReader(dataDir: string) {
  const cache = new Map<string, SourceFile | null>();
  const pathOf = (name: string) => path.join(dataDir, name);

  const read = (name: string): SourceFile | null => {
    let source = cache.get(name);
    if (source === undefined) {
      try {
        const content = fs.readFileSync(pathOf(name));
        source = { value: JSON.parse(content.toString('utf8')), sha256: sha256(content) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') fail(pathOf(name), (err as Error).message, err);
        source = null;
      }
      cache.set(name, source);
    }
    return source;
  };

  /** A list of objects, or an error naming the file and field. */
  const records = <T>(name: string, value: unknown, field: string): T[] => {
    if (!Array.isArray(value) || !value.every(isRecord)) fail(pathOf(name), `${field} is not a list of objects`);
    return value as T[];
  };

  const optionalRecords = <T>(name: string, value: unknown, field: string): T[] | undefined =>
    value === undefined ? undefined : records<T>(name, value, field);

  /** File content that must be an object, or null if the file does not exist. */
  const object = (name: string): JsonRecord | null => {
    const source = read(name);
    if (!source) return null;
    if (!isRecord(source.value)) fail(pathOf(name), 'it does not contain an object');
    return source.value;
  };

  return { read, records, optionalRecords, object, pathOf };
}

type Reader = ReturnType<typeof createReader>;

/** Gives repeated ids a suffix, so that every entry stays addressable. */
function uniqueIds<T>(items: T[], label: string, seen = new Set<string>()): T[] {
  return items.map((item) => {
    const id = (item as { id?: unknown }).id;
    if (typeof id !== 'string' || !id) return item;
    let next = id;
    for (let n = 2; seen.has(next); n++) next = `${id}-${n}`;
    seen.add(next);
    if (next === id) return item;
    const message = `Duplicate ${label} id "${id}" imported as "${next}"`;
    console.warn(`[db] ${message}`);
    logEvent('warn', 'system', message);
    return { ...item, id: next };
  });
}

function planProfiles(reader: Reader): Plan {
  const source = reader.read('profiles.json');
  let list: FamilyProfile[] = [];
  if (source) {
    const value = Array.isArray(source.value) ? source.value : (source.value as JsonRecord | null)?.profiles;
    list = reader.records<FamilyProfile>('profiles.json', value, 'the profile list');
  }
  // Installations older than profiles.json kept the profiles in hub.json
  if (list.length === 0) list = normalizeHubProfiles(reader.object('hub.json')?.familyProfiles);
  const profiles = uniqueIds(list.map(cleanProfileRecord), 'profile');
  return {
    source,
    write: (db) => {
      writeProfiles(db, profiles);
      return { profiles: profiles.length };
    },
  };
}

function planSessions(reader: Reader): Plan {
  const source = reader.read('profile-sessions.json');
  const stored = source
    ? reader.records<Partial<SessionRow>>(
        'profile-sessions.json',
        (source.value as JsonRecord | null)?.sessions,
        'sessions'
      )
    : [];
  return {
    source,
    write: (db) => {
      // Sessions of profiles that no longer exist are dropped
      const insert = db.prepare(
        `INSERT OR IGNORE INTO profile_sessions (token_hash, profile_id, last_seen_at)
         SELECT ?, id, ? FROM profiles WHERE id = ?`
      );
      let count = 0;
      for (const entry of stored) {
        if (typeof entry.hash !== 'string' || typeof entry.profileId !== 'string') continue;
        count += insert.run(entry.hash, Math.trunc(Number(entry.lastSeenAt) || 0), entry.profileId).changes;
      }
      return { profile_sessions: count };
    },
  };
}

function planTodos(reader: Reader): Plan {
  const hub = reader.object('hub.json');
  const stored =
    reader.optionalRecords<TodoList>('hub.json', hub?.todoLists, 'todoLists') ??
    structuredClone(DEFAULT_HUB_DATA.todoLists);
  const itemIds = new Set<string>();
  const lists = uniqueIds(stored, 'task list').map((list) => ({
    ...list,
    items: uniqueIds(
      reader.optionalRecords<TodoList['items'][number]>('hub.json', list.items, `items of list "${list.id}"`) ?? [],
      'task',
      itemIds
    ),
  }));
  return {
    source: reader.read('hub.json'),
    write: (db) => {
      writeTodoLists(db, lists);
      return { todo_lists: lists.length, todo_items: lists.reduce((sum, list) => sum + list.items.length, 0) };
    },
  };
}

function planShopping(reader: Reader): Plan {
  const hub = reader.object('hub.json');
  const shoppingList = uniqueIds(
    reader.optionalRecords<HubData['shoppingList'][number]>('hub.json', hub?.shoppingList, 'shoppingList') ??
      structuredClone(DEFAULT_HUB_DATA.shoppingList),
    'shopping item'
  );
  const storedLog = reader.optionalRecords<NonNullable<HubData['inventory']>[number]>(
    'hub.json',
    hub?.inventory,
    'inventory'
  );
  const inventory = storedLog && uniqueIds(storedLog, 'purchase');
  return {
    source: reader.read('hub.json'),
    write: (db) => {
      writeShopping(db, shoppingList, inventory);
      return { shopping_items: shoppingList.length, purchase_log: inventory?.length ?? 0 };
    },
  };
}

function planRewards(reader: Reader): Plan {
  const stored = reader.object('rewards.json') as Partial<RewardsStoreData> | null;
  let data = createDefaultRewardsStore();
  if (stored) {
    for (const field of ['chests', 'rewards', 'vouchers', 'bonusChests', 'ledger'] as const) {
      reader.optionalRecords('rewards.json', stored[field], field);
    }
    if (stored.accounts !== undefined) {
      if (!isRecord(stored.accounts)) fail(reader.pathOf('rewards.json'), 'accounts is not an object');
      reader.records('rewards.json', Object.values(stored.accounts), 'accounts');
    }
    data = normalizeRewardsData(stored);
  }
  data = {
    ...data,
    chests: uniqueIds(data.chests, 'chest'),
    rewards: uniqueIds(data.rewards, 'reward'),
    vouchers: uniqueIds(data.vouchers, 'voucher'),
    bonusChests: uniqueIds(data.bonusChests, 'bonus chest'),
    ledger: uniqueIds(data.ledger, 'ledger entry'),
  };
  return {
    source: reader.read('rewards.json'),
    write: (db) => {
      writeRewards(db, data);
      return {
        reward_chests: data.chests.length,
        reward_items: data.rewards.length,
        reward_accounts: Object.keys(data.accounts).length,
        reward_vouchers: data.vouchers.length,
        reward_bonus_chests: data.bonusChests.length,
        reward_ledger: data.ledger.length,
      };
    },
  };
}

function planSuggestions(reader: Reader): Plan {
  const name = 'shopping-suggestions.json';
  const stored = reader.object(name);
  const data = {
    suggestions: uniqueIds(reader.optionalRecords<any>(name, stored?.suggestions, 'suggestions') ?? [], 'suggestion'),
    // Missing in files written before children got feedback
    decisions: uniqueIds(reader.optionalRecords<any>(name, stored?.decisions, 'decisions') ?? [], 'decision'),
  };
  return {
    source: reader.read(name),
    write: (db) => {
      writeSuggestions(db, data);
      return { shopping_suggestions: data.suggestions.length, shopping_decisions: data.decisions.length };
    },
  };
}

function planHistory(reader: Reader): Plan {
  const source = reader.read('history.json');
  const points = (source ? reader.records<any>('history.json', source.value, 'the history') : []).slice(-MAX_HISTORY);
  return {
    source,
    write: (db) => {
      appendHistory(db, points, MAX_HISTORY);
      return { telemetry_history: points.length };
    },
  };
}

/** In import order: sessions need the profiles. */
const DOMAINS: Array<{ name: string; file: string; plan: (reader: Reader) => Plan }> = [
  { name: 'profiles', file: 'profiles.json', plan: planProfiles },
  { name: 'profile_sessions', file: 'profile-sessions.json', plan: planSessions },
  { name: 'todos', file: 'hub.json', plan: planTodos },
  { name: 'shopping', file: 'hub.json', plan: planShopping },
  { name: 'rewards', file: 'rewards.json', plan: planRewards },
  { name: 'shopping_suggestions', file: 'shopping-suggestions.json', plan: planSuggestions },
  { name: 'history', file: 'history.json', plan: planHistory },
];

/** Copies every JSON file of the data dir, owner-only, and checks each copy. */
function backupJsonFiles(dataDir: string): string | null {
  const names = fs
    .readdirSync(dataDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name);
  if (names.length === 0) return null;

  const target = path.join(dataDir, `json-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(target, { mode: 0o700 });
  for (const name of names) {
    const original = path.join(dataDir, name);
    const copy = path.join(target, name);
    fs.copyFileSync(original, copy, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(copy, 0o600);
    if (sha256(fs.readFileSync(copy)) !== sha256(fs.readFileSync(original))) {
      throw new Error(`Backup of ${original} does not match the original, nothing was imported.`);
    }
  }
  return target;
}

export function runAutoImport(dataDir: string = getDataDir()): void {
  const db = openDatabase(dataDir);
  const done = new Set(db.prepare('SELECT domain FROM imports').pluck().all());
  const pending = DOMAINS.filter((domain) => !done.has(domain.name));
  if (pending.length === 0) return;

  // Read and check everything before anything is written, the backup included
  const reader = createReader(dataDir);
  const plans = pending.map((domain) => ({ ...domain, ...domain.plan(reader) }));
  const backup = backupJsonFiles(dataDir);

  db.transaction(() => {
    const mark = db.prepare(
      'INSERT INTO imports (domain, source, sha256, row_count, imported_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const plan of plans) {
      let rows = 0;
      for (const [table, expected] of Object.entries(plan.write(db))) {
        const actual = db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
        if (actual !== expected) {
          throw new Error(`Import of ${plan.name} wrote ${actual} rows into ${table}, expected ${expected}.`);
        }
        rows += actual;
      }
      mark.run(plan.name, plan.source ? plan.file : null, plan.source?.sha256 ?? null, rows, new Date().toISOString());
    }
  }).immediate();

  const message = `Imported ${plans.map((p) => p.name).join(', ')} into onehome.db${
    backup ? `; JSON backup in ${path.basename(backup)}` : ''
  }`;
  console.log(`[db] ${message}`);
  logEvent('info', 'system', message);
}
