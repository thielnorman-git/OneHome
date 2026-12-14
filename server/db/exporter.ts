/**
 * The way back: writes the content of `onehome.db` in the JSON file formats that releases before
 * SQLite read. It only reads the database and never overwrites an existing file.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATABASE_FILE, type Db } from './connection.js';
import {
  getValue,
  readHistory,
  readProfiles,
  readRewards,
  readSessionRows,
  readShopping,
  readSuggestions,
  readTodoLists,
} from './repo.js';

/** File name -> content, for every imported domain. `hub.json` keeps what still lives in the file. */
export function buildLegacyFiles(db: Db, dataDir: string): Record<string, unknown> {
  const imported = new Set(db.prepare('SELECT domain FROM imports').pluck().all() as string[]);
  const files: Record<string, unknown> = {};

  if (imported.has('profiles')) {
    files['profiles.json'] = {
      version: 2,
      updatedAt: getValue<string>(db, 'profiles.updatedAt'),
      profiles: readProfiles(db),
    };
  }
  if (imported.has('profile_sessions')) {
    files['profile-sessions.json'] = { version: 1, sessions: readSessionRows(db) };
  }
  if (imported.has('todos') && imported.has('shopping')) {
    const hubFile = path.join(dataDir, 'hub.json');
    const rest = fs.existsSync(hubFile) ? JSON.parse(fs.readFileSync(hubFile, 'utf8')) : {};
    const { inventory: _stale, ...kept } = rest;
    files['hub.json'] = { ...kept, todoLists: readTodoLists(db), ...readShopping(db) };
  }
  if (imported.has('rewards')) files['rewards.json'] = readRewards(db);
  if (imported.has('shopping_suggestions')) files['shopping-suggestions.json'] = readSuggestions(db);
  if (imported.has('history')) files['history.json'] = readHistory(db, 48);
  return files;
}

/** Exports into `outDir` (default: a new `json-export-<timestamp>/` in the data dir) and returns it. */
export function exportToJson(dataDir: string, outDir?: string): { outDir: string; files: string[] } {
  const db = new Database(path.join(dataDir, DATABASE_FILE), { fileMustExist: true, readonly: true });
  try {
    // One read transaction, so that a running server cannot change half of the export
    const files = db.transaction(() => buildLegacyFiles(db, dataDir))();
    if (Object.keys(files).length === 0) throw new Error('onehome.db contains no imported data.');

    const target = path.resolve(
      outDir ?? path.join(dataDir, `json-export-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    );
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(target, name), JSON.stringify(content, null, 2), { flag: 'wx', mode: 0o600 });
    }
    return { outDir: target, files: Object.keys(files) };
  } finally {
    db.close();
  }
}
