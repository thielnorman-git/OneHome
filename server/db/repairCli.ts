/**
 * `npm run db:repair [-- --apply] [--data-dir <dir>] [--json-dir <dir>]`: repairs UTF-8 text that was
 * read as Windows-1252, in `onehome.db` (default) or in the JSON files of `--json-dir`.
 *
 * Without `--apply` nothing is written. OneHome must be stopped for `--apply`; in Docker:
 *
 *   docker compose stop onehome
 *   docker compose run --rm onehome node dist-server/server/db/repairCli.js --apply
 *   docker compose start onehome
 *
 * The backup is written to `repair-backup-<timestamp>/` next to the repaired data.
 */
import { getDataDir } from '../dataDir.js';
import { repairDatabase, repairJsonDir } from './repair.js';

const USAGE = 'Usage: npm run db:repair -- [--apply] [--data-dir <dir> | --json-dir <dir>]';

function parseArgs(args: string[]) {
  const options: { apply: boolean; dataDir?: string; jsonDir?: string } = { apply: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--apply') options.apply = true;
    else if ((arg === '--data-dir' || arg === '--json-dir') && args[i + 1] && !args[i + 1].startsWith('--')) {
      options[arg === '--data-dir' ? 'dataDir' : 'jsonDir'] = args[++i];
    } else throw new Error(`Unknown or incomplete argument "${arg}". ${USAGE}`);
  }
  if (options.dataDir && options.jsonDir) throw new Error(`Use either --data-dir or --json-dir. ${USAGE}`);
  return options;
}

const short = (text: string) => JSON.stringify(text.length > 60 ? `${text.slice(0, 57)}...` : text);

try {
  const { apply, dataDir, jsonDir } = parseArgs(process.argv.slice(2));
  const report = jsonDir ? await repairJsonDir(jsonDir, apply) : await repairDatabase(dataDir ?? getDataDir(), apply);

  for (const change of report.changes) {
    const how = change.layers ? `${change.layers} layer(s)` : 'rebuilt';
    console.log(`${change.where} (${how}): ${short(change.before)} -> ${short(change.after)}`);
  }
  if (report.bringResets.length) {
    console.log(`\nSynced with Bring!, will be sent again under the repaired name (${report.bringResets.length}):`);
    console.log(`  ${report.bringResets.join(' | ')}`);
    console.log('  The broken entry may still be on the Bring! list and has to be removed there.');
  }
  if (report.unrepaired.length) {
    console.log(`\nLooks broken but cannot be repaired safely, left unchanged (${report.unrepaired.length}):`);
    for (const where of report.unrepaired) console.log(`  ${where}`);
  }

  const count = report.changes.length;
  if (count === 0) console.log('\nNothing to repair, nothing was written.');
  else if (apply) console.log(`\nRepaired ${count} value(s). Backup: ${report.backupDir}`);
  else console.log(`\nDry run: ${count} value(s) would change, nothing was written. Add --apply to repair.`);
} catch (err) {
  console.error(`Repair failed: ${(err as Error).message}`);
  process.exitCode = 1;
}
