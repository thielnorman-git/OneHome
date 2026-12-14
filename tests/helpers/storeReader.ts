import path from 'node:path';
import Database from 'better-sqlite3';
import { DATABASE_FILE } from '../../server/db/connection.js';
import { buildLegacyFiles } from '../../server/db/exporter.js';

/**
 * What a test server has stored in `onehome.db`, in the shape of the former JSON file. Throws if there
 * is no such data, so that "unchanged" assertions cannot pass on two empty reads.
 */
export function readStored<T = any>(dataDir: string, file: string): T {
  const db = new Database(path.join(dataDir, DATABASE_FILE), { readonly: true, fileMustExist: true });
  try {
    const content = buildLegacyFiles(db, dataDir)[file];
    if (content === undefined || content === null) throw new Error(`Nothing stored for ${file}`);
    return content as T;
  } finally {
    db.close();
  }
}
