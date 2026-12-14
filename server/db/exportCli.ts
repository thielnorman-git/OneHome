/**
 * `npm run db:export [-- <target dir>]`: exports `onehome.db` back to JSON, the way back to a release
 * without SQLite. In the container:
 *
 *   docker compose exec onehome node dist-server/server/db/exportCli.js
 *
 * Rollback: stop OneHome, copy the exported files over those in the data dir, move `onehome.db`,
 * `onehome.db-wal` and `onehome.db-shm` away (otherwise a later update would ignore what the old
 * release wrote in the meantime), then start the old release.
 */
import { getDataDir } from '../dataDir.js';
import { exportToJson } from './exporter.js';

try {
  const result = exportToJson(getDataDir(), process.argv[2]);
  console.log(`Exported ${result.files.join(', ')} to ${result.outDir}`);
  console.log('The files contain PIN hashes, passwords, tokens and other private data. Rollback steps: server/db/exportCli.ts');
} catch (err) {
  console.error(`Export failed: ${(err as Error).message}`);
  process.exitCode = 1;
}
