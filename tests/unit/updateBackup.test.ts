import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

/**
 * `scripts/update-rpi.sh --backup` with stubbed docker, git, systemctl, curl and npm: `onehome.db` must
 * only be copied while OneHome is stopped. Needs bash (on Windows: WSL); skipped without it.
 */
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/update-rpi.sh');
const hasBash = spawnSync('bash', ['-c', 'command -v tar'], { timeout: 60_000 }).status === 0;

const STUBS: Record<string, string> = {
  git: 'case "$1" in rev-parse) echo abc1234 ;; esac',
  // `DOCKER=none` stands for a host without Docker, `TAR=fail` for a backup that breaks
  docker: `[ "$DOCKER" = none ] && exit 1
echo "docker $*" >> "$CALLS"
case "$*" in
  "volume ls"*) echo onehome_onehome_data ;;
  "run "*) [ "$TAR" = fail ] && exit 1 ;;
esac
exit 0`,
  systemctl: `echo "systemctl $*" >> "$CALLS"
[ "$1" = list-unit-files ] && [ "$SERVICE" = yes ] && echo "onehome.service enabled"
exit 0`,
  sudo: 'exec "$@"',
  npm: 'echo "npm $*" >> "$CALLS"',
  // Answers once OneHome "runs": always, or only after it was (re)started
  curl: `[ "$RUNNING" = yes ] || grep -qE "compose .* up|systemctl restart" "$CALLS" || exit 7
echo '{"ok":true,"commit":"abc1234"}'`,
};

describe.skipIf(!hasBash)('update-rpi.sh --backup', () => {
  let dir: string;
  let dataDir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-backup-'));
    dataDir = path.join(dir, 'repo', 'data');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'repo', 'scripts'));
    await fs.mkdir(path.join(dir, 'bin'));
    await fs.writeFile(path.join(dir, 'repo', 'scripts', 'update-rpi.sh'), (await fs.readFile(SCRIPT, 'utf8')).replace(/\r\n/g, '\n'));
    for (const [name, body] of Object.entries(STUBS)) {
      await fs.writeFile(path.join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    }
  });

  afterEach(async () => {
    // WSL releases the working directory a moment after the script has ended
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });

  const run = async (env: Record<string, string>) => {
    const assignments = Object.entries(env).map(([k, v]) => `${k}=${v}`).join(' ');
    const result = spawnSync(
      'bash',
      ['-c', `: > calls.log; PATH="$PWD/bin:$PATH" CALLS="$PWD/calls.log" ${assignments} bash repo/scripts/update-rpi.sh --backup`],
      { cwd: dir, encoding: 'utf8', timeout: 60_000 }
    );
    const calls = (await fs.readFile(path.join(dir, 'calls.log'), 'utf8')).split('\n').filter(Boolean);
    const backups = await fs.readdir(path.join(dir, 'repo', 'backups')).catch(() => []);
    return { status: result.status, output: `${result.stdout}${result.stderr}`, calls, backups };
  };
  const indexOf = (calls: string[], part: RegExp) => calls.findIndex((call) => part.test(call));

  it('Docker: builds first, then copies the volume with the container stopped', async () => {
    const { status, output, calls } = await run({ DOCKER: 'yes' });

    expect(status, output).toBe(0);
    const order = [/compose .* build/, /compose .* stop onehome/, /^docker run .*tar czf/, /compose .* up -d/].map((p) =>
      indexOf(calls, p)
    );
    expect(order.every((i) => i >= 0), calls.join('\n')).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(calls[order[2]]).toContain('onehome_onehome_data:/data:ro');
  });

  it('Docker: a failed backup starts the old container again and does not update', async () => {
    const { status, calls } = await run({ DOCKER: 'yes', TAR: 'fail' });

    expect(status).toBe(1);
    expect(indexOf(calls, /compose .* start onehome/)).toBeGreaterThan(indexOf(calls, /compose .* stop onehome/));
    expect(indexOf(calls, /compose .* up /)).toBe(-1);
  });

  it('Node: stops the service, and the archive restores a database whose WAL was not folded back', async () => {
    // The files as a killed process leaves them: the rows are still in the -wal file
    const live = path.join(dir, 'live.db');
    const db = new Database(live);
    db.pragma('journal_mode = WAL');
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('nur im WAL')");
    await fs.copyFile(live, path.join(dataDir, 'onehome.db'));
    await fs.copyFile(`${live}-wal`, path.join(dataDir, 'onehome.db-wal'));
    db.close();

    const { status, output, calls, backups } = await run({ DOCKER: 'none', SERVICE: 'yes' });

    expect(status, output).toBe(0);
    expect(indexOf(calls, /systemctl stop onehome/)).toBeGreaterThanOrEqual(0);
    expect(indexOf(calls, /systemctl start onehome/)).toBeGreaterThan(indexOf(calls, /systemctl stop onehome/));
    expect(backups).toHaveLength(1);

    await fs.mkdir(path.join(dir, 'restored'));
    const untar = spawnSync('bash', ['-c', `tar xzf repo/backups/${backups[0]} -C restored`], { cwd: dir });
    expect(untar.status).toBe(0);
    const restored = new Database(path.join(dir, 'restored', 'onehome.db'));
    expect(restored.prepare('SELECT v FROM t').pluck().all()).toEqual(['nur im WAL']);
    restored.close();
  });

  it('Node without a service: refuses while OneHome still runs', async () => {
    const { status, output, calls, backups } = await run({ DOCKER: 'none', RUNNING: 'yes' });

    expect(status).toBe(1);
    expect(output).toContain('läuft noch');
    expect(backups).toEqual([]);
    expect(indexOf(calls, /^npm /)).toBe(-1);
  });
});
