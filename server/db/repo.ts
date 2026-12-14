/**
 * Reads and writes whole collections. Saving is one transaction of upserts plus targeted deletes of
 * what is gone; unchanged rows are not rewritten (SD card), and nothing is ever wiped first, so a
 * profile save does not cascade into the running sessions.
 */
import type {
  FamilyProfile,
  InventoryItem,
  RewardsStoreData,
  ShoppingItem,
  ShoppingSuggestion,
  ShoppingSuggestionDecision,
  TelemetryPoint,
  TodoList,
} from '../../shared/types.js';
import type { Db } from './connection.js';

interface Row {
  key: string;
  position: number;
  value: unknown;
  /** Columns that are not generated from `data`. */
  extra?: Record<string, string>;
}

const idOf = (value: unknown): string | undefined => {
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id ? id : undefined;
};

/**
 * One row per element, in order. The row key is the element id; a repeated or missing id gets a key of
 * its own so that no element is lost. The stored object itself is not changed.
 */
function toRows(values: unknown[], keyOf = idOf, used = new Set<string>()): Row[] {
  return values.map((value, position) => {
    const base = keyOf(value) ?? `row-${position}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}~${n}`;
    used.add(key);
    return { key, position, value };
  });
}

function upsert(db: Db, table: string, keyColumn: string, rows: Row[]): void {
  if (rows.length === 0) return;
  const extra = Object.keys(rows[0].extra ?? {});
  const columns = [keyColumn, 'position', 'data', ...extra];
  const updated = columns.slice(1);
  const statement = db.prepare(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
     ON CONFLICT(${keyColumn}) DO UPDATE SET ${updated.map((c) => `${c} = excluded.${c}`).join(', ')}
     WHERE ${updated.map((c) => `${c} IS NOT excluded.${c}`).join(' OR ')}`
  );
  for (const row of rows) {
    statement.run(row.key, row.position, JSON.stringify(row.value) ?? 'null', ...extra.map((c) => row.extra![c]));
  }
}

function deleteMissing(db: Db, table: string, keyColumn: string, rows: Row[]): void {
  const keep = new Set(rows.map((r) => r.key));
  const remove = db.prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`);
  for (const key of db.prepare(`SELECT ${keyColumn} FROM ${table}`).pluck().all() as string[]) {
    if (!keep.has(key)) remove.run(key);
  }
}

function replace(db: Db, table: string, values: unknown[], keyColumn = 'id', keyOf = idOf): void {
  const rows = toRows(values, keyOf);
  deleteMissing(db, table, keyColumn, rows);
  upsert(db, table, keyColumn, rows);
}

function documents<T>(db: Db, table: string): T[] {
  return (db.prepare(`SELECT data FROM ${table} ORDER BY position`).pluck().all() as string[]).map(
    (data) => JSON.parse(data) as T
  );
}

export function getValue<T>(db: Db, key: string): T | undefined {
  const raw = db.prepare('SELECT value FROM kv WHERE key = ?').pluck().get(key) as string | undefined;
  return raw === undefined ? undefined : (JSON.parse(raw) as T);
}

export function setValue(db: Db, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO kv (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value`
  ).run(key, JSON.stringify(value));
}

// ── Profiles ────────────────────────────────────────────────────────────────

export const readProfiles = (db: Db): FamilyProfile[] => documents<FamilyProfile>(db, 'profiles');

export function writeProfiles(db: Db, profiles: FamilyProfile[]): void {
  db.transaction(() => {
    replace(db, 'profiles', profiles);
    setValue(db, 'profiles.updatedAt', new Date().toISOString());
  })();
}

// ── Task lists ──────────────────────────────────────────────────────────────

export function readTodoLists(db: Db): TodoList[] {
  const rows = db.prepare('SELECT list_id, data FROM todo_items ORDER BY position').all() as Array<{
    list_id: string;
    data: string;
  }>;
  const items = new Map<string, TodoList['items']>();
  for (const row of rows) {
    const list = items.get(row.list_id) ?? [];
    list.push(JSON.parse(row.data));
    items.set(row.list_id, list);
  }
  return (
    db.prepare('SELECT id, data FROM todo_lists ORDER BY position').all() as Array<{ id: string; data: string }>
  ).map((row) => ({ ...(JSON.parse(row.data) as TodoList), items: items.get(row.id) ?? [] }));
}

export function writeTodoLists(db: Db, lists: TodoList[]): void {
  db.transaction(() => {
    const listRows = toRows(lists);
    const usedItemKeys = new Set<string>();
    const itemRows = lists.flatMap((list, index) =>
      toRows(list.items ?? [], idOf, usedItemKeys).map((row) => ({ ...row, extra: { list_id: listRows[index].key } }))
    );
    // `items: []` keeps the key where it was in the list object; the items live in their own table
    upsert(db, 'todo_lists', 'id', listRows.map((r) => ({ ...r, value: { ...(r.value as TodoList), items: [] } })));
    // Items move to their (possibly new) list before old lists are deleted with whatever is still in them
    deleteMissing(db, 'todo_items', 'id', itemRows);
    upsert(db, 'todo_items', 'id', itemRows);
    deleteMissing(db, 'todo_lists', 'id', listRows);
  })();
}

// ── Shopping list and purchase log (`hub.inventory`) ────────────────────────

export function readShopping(db: Db): { shoppingList: ShoppingItem[]; inventory?: InventoryItem[] } {
  return {
    shoppingList: documents<ShoppingItem>(db, 'shopping_items'),
    // The hub field is optional; `[]` and "not there" are told apart so clients see what was stored
    ...(getValue<boolean>(db, 'hub.hasInventory') ? { inventory: documents<InventoryItem>(db, 'purchase_log') } : {}),
  };
}

export function writeShopping(db: Db, shoppingList: ShoppingItem[], inventory: InventoryItem[] | undefined): void {
  db.transaction(() => {
    replace(db, 'shopping_items', shoppingList);
    replace(db, 'purchase_log', inventory ?? []);
    setValue(db, 'hub.hasInventory', Array.isArray(inventory));
  })();
}

// ── Rewards ─────────────────────────────────────────────────────────────────

/** The stored rewards, or null if none were ever written. */
export function readRewards(db: Db): RewardsStoreData | null {
  const updatedAt = getValue<string>(db, 'rewards.updatedAt');
  if (updatedAt === undefined) return null;
  const accounts = db.prepare('SELECT profile_id, data FROM reward_accounts ORDER BY position').all() as Array<{
    profile_id: string;
    data: string;
  }>;
  return {
    version: 1,
    updatedAt,
    chests: documents(db, 'reward_chests'),
    rewards: documents(db, 'reward_items'),
    streakRule: getValue(db, 'rewards.streakRule')!,
    accounts: Object.fromEntries(accounts.map((row) => [row.profile_id, JSON.parse(row.data)])),
    vouchers: documents(db, 'reward_vouchers'),
    bonusChests: documents(db, 'reward_bonus_chests'),
    ledger: documents(db, 'reward_ledger'),
  };
}

export function writeRewards(db: Db, store: RewardsStoreData): void {
  db.transaction(() => {
    replace(db, 'reward_chests', store.chests ?? []);
    replace(db, 'reward_items', store.rewards ?? []);
    const accounts = Object.entries(store.accounts ?? {}).map(([key, value], position) => ({ key, position, value }));
    deleteMissing(db, 'reward_accounts', 'profile_id', accounts);
    upsert(db, 'reward_accounts', 'profile_id', accounts);
    replace(db, 'reward_vouchers', store.vouchers ?? []);
    replace(db, 'reward_bonus_chests', store.bonusChests ?? []);
    replace(db, 'reward_ledger', store.ledger ?? []);
    setValue(db, 'rewards.streakRule', store.streakRule);
    setValue(db, 'rewards.updatedAt', store.updatedAt);
  })();
}

// ── Shopping suggestions of children ────────────────────────────────────────

export function readSuggestions(db: Db): {
  suggestions: ShoppingSuggestion[];
  decisions: ShoppingSuggestionDecision[];
} {
  return {
    suggestions: documents(db, 'shopping_suggestions'),
    decisions: documents(db, 'shopping_decisions'),
  };
}

export function writeSuggestions(
  db: Db,
  data: { suggestions: ShoppingSuggestion[]; decisions: ShoppingSuggestionDecision[] }
): void {
  db.transaction(() => {
    replace(db, 'shopping_suggestions', data.suggestions);
    replace(db, 'shopping_decisions', data.decisions);
  })();
}

// ── Telemetry history ───────────────────────────────────────────────────────

export function readHistory(db: Db, max: number): TelemetryPoint[] {
  const rows = db.prepare('SELECT data FROM telemetry_history ORDER BY seq DESC LIMIT ?').pluck().all(max) as string[];
  return rows.reverse().map((data) => JSON.parse(data) as TelemetryPoint);
}

export function appendHistory(db: Db, points: TelemetryPoint[], max: number): void {
  db.transaction(() => {
    const insert = db.prepare('INSERT INTO telemetry_history (data) VALUES (?)');
    for (const point of points) insert.run(JSON.stringify(point));
    db.prepare(
      'DELETE FROM telemetry_history WHERE seq NOT IN (SELECT seq FROM telemetry_history ORDER BY seq DESC LIMIT ?)'
    ).run(max);
  })();
}

// ── Profile sessions (rows only; rules live in `profileSessions.ts`) ────────

export interface SessionRow {
  hash: string;
  profileId: string;
  lastSeenAt: number;
}

export function readSessionRows(db: Db): SessionRow[] {
  return db
    .prepare(
      'SELECT token_hash AS hash, profile_id AS profileId, last_seen_at AS lastSeenAt FROM profile_sessions ORDER BY rowid'
    )
    .all() as SessionRow[];
}
