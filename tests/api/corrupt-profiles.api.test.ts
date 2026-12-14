import { describe, it, expect } from 'vitest';
import { startIsolatedServer } from '../helpers/testServer.js';

describe('Server start with a defective profiles.json', () => {
  it('exits with an error naming the file instead of serving default profiles', async () => {
    const start = startIsolatedServer({ fixtures: { profiles: { version: 2, profiles: null } } });
    // Should the server come up after all, do not leave it running
    start.then((srv) => srv.stop()).catch(() => {});

    await expect(start).rejects.toThrow(/exited early[\s\S]*profiles\.json/);
  });
});
