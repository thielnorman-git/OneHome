import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTestProfilesFixture,
  createTestSettingsFixture,
  createTestWebUntisCacheFixture,
} from './fixtures.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const port = Number(process.env.ONEHOME_E2E_PORT || 3199);

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-e2e-'));
  const dataDir = path.join(tmpDir, 'data');
  await fs.mkdir(dataDir, { recursive: true });

  await fs.writeFile(
    path.join(dataDir, 'settings.json'),
    JSON.stringify(createTestSettingsFixture({ adminPassword: '' }), null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(dataDir, 'profiles.json'),
    JSON.stringify(createTestProfilesFixture(), null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(dataDir, 'webuntis-cache.json'),
    JSON.stringify(createTestWebUntisCacheFixture(), null, 2),
    'utf8'
  );

  // Copy ONLY the built frontend dist/ into tmpDir (never node_modules)
  const repoDist = path.join(REPO_ROOT, 'dist');
  if (existsSync(path.join(repoDist, 'index.html'))) {
    await fs.cp(repoDist, path.join(tmpDir, 'dist'), { recursive: true });
  }

  // Switch cwd to isolated tmpDir and run server in THIS single PID so Playwright
  // can terminate the webServer cleanly on Windows without orphaned child processes.
  process.chdir(tmpDir);
  process.env.PORT = String(port);
  process.env.HTTPS = 'false';
  process.env.TZ = 'Europe/Berlin';

  // Exit immediately when Playwright closes stdio on Windows teardown
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));

  console.log(`[E2E Server] Booting isolated OneHome on http://127.0.0.1:${port} (cwd: ${tmpDir})`);
  await import('../../server/index.js');
}

main().catch((err) => {
  console.error('[E2E Server] Fatal startup error:', err);
  process.exit(1);
});
