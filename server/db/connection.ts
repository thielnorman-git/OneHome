/** Opens `onehome.db`, one shared connection per data directory. */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getDataDir } from '../dataDir.js';
import { MIGRATIONS } from './schema.js';

export type Db = Database.Database;

export const DATABASE_FILE = 'onehome.db';

const connections = new Map<string, Db>();

function migrate(db: Db): void {
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version > MIGRATIONS.length) {
    throw new Error(
      `${db.name} has schema version ${version}, this build only knows ${MIGRATIONS.length}. Update OneHome.`
    );
  }
  for (let next = version; next < MIGRATIONS.length; next++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[next]);
      db.pragma(`user_version = ${next + 1}`);
    }).immediate();
  }
}

export function openDatabase(dataDir: string = getDataDir()): Db {
  const file = path.join(path.resolve(dataDir), DATABASE_FILE);
  const existing = connections.get(file);
  if (existing?.open) return existing;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Created up front with owner-only rights; SQLite gives the -wal and -shm files the same mode
  fs.closeSync(fs.openSync(file, 'a', 0o600));
  fs.chmodSync(file, 0o600);

  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('synchronous = FULL');
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }
  connections.set(file, db);
  return db;
}

/** Closes every connection, which also folds the WAL back into the database file. */
export function closeDatabases(): void {
  for (const db of connections.values()) {
    if (db.open) db.close();
  }
  connections.clear();
}
