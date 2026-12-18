import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** Local stand-in for the Fully Kiosk Browser remote admin API (port 2323). Never the real display. */
export interface MockFullyKiosk {
  port: number;
  /** Every request as `cmd` plus its parameters (password excluded), newest last. */
  calls: Array<Record<string, string>>;
  state: { screenOn: boolean; brightness: number; battery: number };
  /** `ok` (default), `hang` (never answers), `html` (non-JSON answer), `error-json` (status Error). */
  mode: 'ok' | 'hang' | 'html' | 'error-json';
  stop: () => Promise<void>;
}

export async function startMockFullyKiosk(password: string): Promise<MockFullyKiosk> {
  const mock: MockFullyKiosk = {
    port: 0,
    calls: [],
    state: { screenOn: true, brightness: 120, battery: 87 },
    mode: 'ok',
    stop: async () => {},
  };
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (mock.mode === 'hang') return; // the client must give up by itself
    if (url.searchParams.get('password') !== password) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>Wrong password</html>');
      return;
    }
    const params: Record<string, string> = {};
    url.searchParams.forEach((v, k) => {
      if (k !== 'password' && k !== 'type') params[k] = v;
    });
    mock.calls.push(params);
    if (mock.mode === 'html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>nothing here</html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (mock.mode === 'error-json') {
      res.end(JSON.stringify({ status: 'Error', statustext: 'Unknown command' }));
      return;
    }
    switch (params.cmd) {
      case 'deviceInfo':
        res.end(
          JSON.stringify({
            screenOn: mock.state.screenOn,
            screenBrightness: mock.state.brightness,
            batteryLevel: mock.state.battery,
          })
        );
        return;
      case 'screenOn':
        mock.state.screenOn = true;
        break;
      case 'screenOff':
        mock.state.screenOn = false;
        break;
      case 'setStringSetting':
        if (params.key === 'screenBrightness') mock.state.brightness = Number(params.value);
        break;
    }
    res.end(JSON.stringify({ status: 'OK', statustext: 'done' }));
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.port = (server.address() as AddressInfo).port;
  mock.stop = () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return mock;
}
