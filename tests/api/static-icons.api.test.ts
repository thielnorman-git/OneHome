import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

// Serves the built dist/ (copied from public/ by Vite); without a build (npm test, CI) public/ stands in.
describe('Static icons and SPA fallback', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    srv = await startIsolatedServer({ serveDist: true, distFallbackFromPublic: true });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it.each([
    ['/favicon.svg', /^image\/svg\+xml/],
    ['/favicon-32x32.png', /^image\/png/],
    ['/apple-touch-icon.png', /^image\/png/],
    ['/favicon.ico', /^image\/(x-icon|vnd\.microsoft\.icon)/],
  ])('serves %s as an image, not as the SPA fallback', async (path, type) => {
    const res = await request(srv.baseUrl).get(path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(type);
    expect(res.headers['content-type']).not.toMatch(/text\/html/);
  });

  it('answers a missing file with 404 instead of index.html', async () => {
    const res = await request(srv.baseUrl).get('/does-not-exist.png');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).not.toMatch(/text\/html/);
  });

  it('still serves the SPA for route-like paths', async () => {
    const res = await request(srv.baseUrl).get('/some/view');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
  });
});
