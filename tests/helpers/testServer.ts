import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export interface IsolatedServerOptions {
  port?: number;
  serveDist?: boolean;
  /**
   * With serveDist but without a built dist/: serve public/ plus a stub index.html instead.
   * For tests of static files that must also pass before 
pm run build (
pm test, CI).
   */
  distFallbackFromPublic?: boolean;
  /** Extra environment variables for the server subprocess (e.g. `ONEHOME_BRING_API_BASE` for a local mock). */
  env?: Record<string, string>;
  fixtures?: {
    settings?: Record<string, unknown>;
    profiles?: Record<string, unknown>;
    hub?: Record<string, unknown>;
    webuntisCache?: Record<string, unknown>;
    /** Further files of the data dir by name, written before the start. */
    files?: Record<string, unknown>;
  };
}

export interface IsolatedServer {
  port: number;
  baseUrl: string;
  tmpDir: string;
  dataDir: string;
  process: ChildProcess;
  getLogs: () => string;
  stop: () => Promise<void>;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Could not allocate free TCP port'));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl: string, child: ChildProcess, getLogs: () => string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Isolated OneHome server exited early (code ${child.exitCode}). Logs:\n${getLogs()}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health. Logs:\n${getLogs()}`);
}

export async function startIsolatedServer(options: IsolatedServerOptions = {}): Promise<IsolatedServer> {
  const port = options.port ?? (await allocateFreePort());
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-test-'));
  const dataDir = path.join(tmpDir, 'data');
  await fs.mkdir(dataDir, { recursive: true });

  if (options.fixtures?.settings) {
    await fs.writeFile(
      path.join(dataDir, 'settings.json'),
      JSON.stringify(options.fixtures.settings, null, 2),
      'utf8'
    );
  }
  if (options.fixtures?.profiles) {
    await fs.writeFile(
      path.join(dataDir, 'profiles.json'),
      JSON.stringify(options.fixtures.profiles, null, 2),
      'utf8'
    );
  }
  if (options.fixtures?.hub) {
    await fs.writeFile(
      path.join(dataDir, 'hub.json'),
      JSON.stringify(options.fixtures.hub, null, 2),
      'utf8'
    );
  }
  if (options.fixtures?.webuntisCache) {
    await fs.writeFile(
      path.join(dataDir, 'webuntis-cache.json'),
      JSON.stringify(options.fixtures.webuntisCache, null, 2),
      'utf8'
    );
  }

  for (const [name, content] of Object.entries(options.fixtures?.files ?? {})) {
    await fs.writeFile(path.join(dataDir, name), JSON.stringify(content, null, 2), 'utf8');
  }

  if (options.serveDist) {
    const repoDist = path.join(REPO_ROOT, 'dist');
    const targetDist = path.join(tmpDir, 'dist');
    if (existsSync(path.join(repoDist, 'index.html'))) {
      try {
        await fs.symlink(
          repoDist,
          targetDist,
          process.platform === 'win32' ? 'junction' : 'dir'
        );
      } catch {
        await fs.cp(repoDist, targetDist, { recursive: true });
      }
    } else if (options.distFallbackFromPublic) {
      await fs.cp(path.join(REPO_ROOT, 'public'), targetDist, { recursive: true });
      await fs.writeFile(path.join(targetDist, 'index.html'), '<!doctype html><title>OneHome</title>', 'utf8');
    }
  }

  const tsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverEntry = path.join(REPO_ROOT, 'server', 'index.ts');

  let logs = '';
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: tmpDir,
    env: {
      ...process.env,
      // No LAN sweep on startup: it delays file writes (flaky logins) and probes the real network
      ONEHOME_DISABLE_STARTUP_SCAN: '1',
      ONEHOME_DISABLE_LAN_SCAN: '1',
      ...options.env,
      PORT: String(port),
      HTTPS: 'false',
      TZ: 'Europe/Berlin',
      // Always pin the data dir to the isolated temp dir so a globally exported
      // ONEHOME_DATA_DIR (e.g. pointing at production data) can never leak into tests.
      ONEHOME_DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr?.on('data', (chunk) => {
    logs += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl, child, () => logs);
  } catch (err) {
    child.kill('SIGTERM');
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  const stop = async () => {
    if (child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 4_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
    // Retry cleanup briefly on Windows in case handles are still releasing
    for (let i = 0; i < 5; i++) {
      try {
        await fs.rm(tmpDir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  };

  return {
    port,
    baseUrl,
    tmpDir,
    dataDir,
    process: child,
    getLogs: () => logs,
    stop,
  };
}

/**
 * Unlocks a fresh admin session and returns its `Cookie` header value. Admin rights exist only with
 * this cookie — selecting an admin profile (header, cookie or query) grants nothing.
 */
export async function loginAsAdmin(srv: IsolatedServer, password: string): Promise<string> {
  const res = await fetch(`${srv.baseUrl}/api/admin/auth/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const cookie = res.headers.getSetCookie().find((c) => /^oh_admin_session=[^;]/.test(c));
  if (!res.ok || !cookie) throw new Error(`Admin unlock failed: HTTP ${res.status}`);
  return cookie.split(';')[0];
}

/**
 * Signs a fresh device in to a profile and returns its `Cookie` header value. A profile only has
 * rights with this cookie; naming it in a header or query grants nothing. PIN profiles need `pin`.
 */
export async function loginAsProfile(srv: IsolatedServer, profileId: string, pin?: string): Promise<string> {
  const res = await fetch(`${srv.baseUrl}/api/session/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId, pin }),
  });
  const cookie = res.headers.getSetCookie().find((c) => /^oh_profile_session=[^;]/.test(c));
  if (!res.ok || !cookie) throw new Error(`Profile login failed: HTTP ${res.status}`);
  return cookie.split(';')[0];
}
