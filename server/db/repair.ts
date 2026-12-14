/**
 * Repairs mojibake in the stored data, in `onehome.db` or in a directory of JSON files. Without
 * `apply` it only reports. With `apply` the backup is written and verified before anything changes.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { writeJsonAtomic } from '../atomicFile.js';
import { normalizeInventoryKey } from '../inventoryStore.js';
import { buildBringItemKey } from '../recipesBring.js';
import { DATABASE_FILE, type Db } from './connection.js';
import { looksBroken, repairMojibake } from './mojibake.js';
import { MIGRATIONS } from './schema.js';

export interface RepairChange {
  where: string;
  before: string;
  after: string;
  /** 0 for a value derived from a repaired one. */
  layers: number;
}

export interface RepairReport {
  changes: RepairChange[];
  /** Still broken after the run: left exactly as it is. */
  unrepaired: string[];
  /** Shopping items that will be sent to Bring! again instead of being matched. */
  bringResets: string[];
  backupDir?: string;
}

/** Never rewritten: a changed password or ID would lock someone out or break a reference. */
const UNTOUCHABLE = /password|secret|token|apikey|credential|clientid|pem$|hash$|^(admin)?pin$|^id$|Ids?$|Uuid$/i;
const isUntouchable = (field: string) => UNTOUCHABLE.test(field) && !/paid$|valid$/i.test(field);

const emptyReport = (): RepairReport => ({ changes: [], unrepaired: [], bringResets: [] });

function repairValue(value: unknown, field: string, where: string, report: RepairReport): unknown {
  if (typeof value === 'string') {
    if (isUntouchable(field)) {
      if (looksBroken(value)) report.unrepaired.push(`${where} (protected field)`);
      return value;
    }
    const { text, layers } = repairMojibake(value);
    if (layers) report.changes.push({ where, before: value, after: text, layers });
    // Derived keys are rebuilt from the repaired name, see below
    else if (looksBroken(value) && field !== 'bringItemKey' && field !== 'normalizedKey') report.unrepaired.push(where);
    return text;
  }
  if (Array.isArray(value)) return value.map((entry, i) => repairValue(entry, field, `${where}[${i}]`, report));
  if (!value || typeof value !== 'object') return value;

  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    // A secret object (e.g. OAuth tokens) stays protected as a whole
    result[key] = repairValue(entry, isUntouchable(field) ? field : key, `${where}.${key}`, report);
  }
  repairDerived(source, result, where, report);
  return result;
}

/**
 * Lower-cased keys cannot be decoded ("Ã" became "ã"), so they are built again. A renamed item that
 * counts as synced with Bring! would be missing there under its new name, which the reconcile reads as
 * "bought": it would delete the item and book it into the pantry. So it is marked as not yet sent.
 */
function repairDerived(
  source: Record<string, unknown>,
  result: Record<string, unknown>,
  where: string,
  report: RepairReport
): void {
  const { name, quantity } = result;
  if (typeof name !== 'string' || looksBroken(name)) return;
  const renamed = name !== source.name;
  const set = (field: string, next: string) => {
    const before = source[field] as string;
    const known = report.changes.findIndex((c) => c.where === `${where}.${field}`);
    if (known >= 0) report.changes.splice(known, 1);
    if (next === before) return;
    result[field] = next;
    report.changes.push({ where: `${where}.${field}`, before, after: next, layers: 0 });
  };

  const itemKey = source.bringItemKey;
  if (typeof itemKey === 'string' && (renamed || quantity !== source.quantity || looksBroken(itemKey))) {
    set('bringItemKey', buildBringItemKey(name, typeof quantity === 'string' ? quantity : undefined));
  }
  const normalized = source.normalizedKey;
  if (typeof normalized === 'string' && (renamed || looksBroken(normalized))) {
    set('normalizedKey', normalizeInventoryKey(name));
  }
  if (renamed && (source.syncedWithBring || source.bringSynced)) {
    result.syncedWithBring = false;
    delete result.bringSynced;
    report.bringResets.push(name);
  }
}

const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function createBackupDir(parent: string): string {
  const dir = path.join(parent, `repair-backup-${timestamp()}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

// ── onehome.db ──────────────────────────────────────────────────────────────

interface RowUpdate {
  table: string;
  column: string;
  rowid: number;
  json: string;
}

/** Every table holding documents. Child tables and generated columns follow from them by themselves. */
function documentTables(db: Db): Array<{ table: string; column: string; key: string }> {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all() as string[];
  return tables.flatMap((table) => {
    const info = db.pragma(`table_xinfo(${table})`) as Array<{ name: string; pk: number; hidden: number }>;
    const column = info.find((c) => c.hidden === 0 && (c.name === 'data' || (table === 'kv' && c.name === 'value')))?.name;
    const key = info.find((c) => c.pk === 1)?.name ?? 'rowid';
    return column ? [{ table, column, key }] : [];
  });
}

function planDatabase(db: Db, report: RepairReport): RowUpdate[] {
  const updates: RowUpdate[] = [];
  for (const { table, column, key } of documentTables(db)) {
    const rows = db.prepare(`SELECT rowid AS rowid, ${key} AS id, ${column} AS json FROM ${table}`).all() as Array<{
      rowid: number;
      id: string | number;
      json: string;
    }>;
    for (const row of rows) {
      const before = report.changes.length;
      // In `settings` and `kv` the row key is the name of the field
      const field = table === 'settings' || table === 'kv' ? String(row.id) : '';
      const repaired = repairValue(JSON.parse(row.json), field, `${table}[${row.id}]`, report);
      if (report.changes.length > before) {
        updates.push({ table, column, rowid: row.rowid, json: JSON.stringify(repaired) });
      }
    }
  }
  return updates;
}

async function backupDatabase(db: Db, dataDir: string): Promise<string> {
  const dir = createBackupDir(dataDir);
  const target = path.join(dir, DATABASE_FILE);
  // The backup API includes what is still in the WAL, unlike a copy of the file
  await db.backup(target);
  fs.chmodSync(target, 0o600);

  const copy = new Database(target);
  try {
    const check = copy.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new Error(`Backup ${target} is damaged (${String(check)}), nothing was changed`);
    for (const { table } of documentTables(db)) {
      const count = `SELECT COUNT(*) FROM ${table}`;
      if (copy.prepare(count).pluck().get() !== db.prepare(count).pluck().get()) {
        throw new Error(`Backup ${target} is incomplete (${table}), nothing was changed`);
      }
    }
  } finally {
    copy.close();
  }
  return dir;
}

export async function repairDatabase(dataDir: string, apply: boolean): Promise<RepairReport> {
  const file = path.join(path.resolve(dataDir), DATABASE_FILE);
  if (!fs.existsSync(file)) throw new Error(`${file} does not exist. For JSON files use --json-dir.`);

  const report = emptyReport();
  const db = new Database(file, { readonly: !apply, fileMustExist: true });
  try {
    // A running server holds the old texts in memory and would write them back: require it to be stopped
    if (apply) db.pragma('locking_mode = EXCLUSIVE');
    db.pragma('busy_timeout = 2000');
    try {
      if (apply) db.exec('BEGIN EXCLUSIVE; COMMIT');
    } catch (err) {
      if (!String((err as { code?: string }).code).startsWith('SQLITE_BUSY')) throw err;
      throw new Error(`${file} is in use. Stop OneHome, then run the repair again.`);
    }
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version > MIGRATIONS.length) throw new Error(`${file} is newer than this build. Update OneHome.`);

    const updates = planDatabase(db, report);
    if (!apply || updates.length === 0) return report;

    db.pragma('foreign_keys = ON');
    db.pragma('synchronous = FULL');
    report.backupDir = await backupDatabase(db, path.dirname(file));
    db.transaction(() => {
      for (const { table, column, rowid, json } of updates) {
        db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`).run(json, rowid);
      }
    }).immediate();
    return report;
  } finally {
    db.close();
  }
}

// ── JSON files ──────────────────────────────────────────────────────────────

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export async function repairJsonDir(jsonDir: string, apply: boolean): Promise<RepairReport> {
  const dir = path.resolve(jsonDir);
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
  if (names.length === 0) throw new Error(`No JSON files in ${dir}`);

  const report = emptyReport();
  const changed: Array<{ name: string; content: unknown; compact: boolean }> = [];
  // Everything is read before anything is written, so a defective file stops the run up front
  for (const name of names.sort()) {
    const raw = fs.readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, '');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`${path.join(dir, name)} is not valid JSON, nothing was changed: ${(err as Error).message}`);
    }
    const before = report.changes.length;
    const content = repairValue(parsed, '', name, report);
    if (report.changes.length > before) changed.push({ name, content, compact: !raw.trim().includes('\n') });
  }
  if (!apply || changed.length === 0) return report;

  report.backupDir = createBackupDir(dir);
  for (const { name } of changed) {
    const original = path.join(dir, name);
    const copy = path.join(report.backupDir, name);
    fs.copyFileSync(original, copy, fs.constants.COPYFILE_EXCL);
    if (sha256(copy) !== sha256(original)) throw new Error(`Backup of ${name} differs, nothing was changed`);
  }
  for (const { name, content, compact } of changed) {
    const file = path.join(dir, name);
    await writeJsonAtomic(file, content, { compact, mode: fs.statSync(file).mode & 0o777 });
  }
  return report;
}
