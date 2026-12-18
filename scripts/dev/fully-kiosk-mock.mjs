// Local stand-in for the Fully Kiosk Browser remote admin API, for test instances (never the real display).
// Usage: node scripts/dev/fully-kiosk-mock.mjs [port=2323] [password=fully-test]
// The test instance needs ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK=1 to accept host 127.0.0.1.
import http from 'node:http';

const port = Number(process.argv[2] ?? 2323);
const password = process.argv[3] ?? 'fully-test';
const state = { screenOn: true, screenBrightness: 120, batteryLevel: 87 };

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const cmd = url.searchParams.get('cmd');
    if (url.searchParams.get('password') !== password) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>Wrong password</html>');
      console.log(`[mock] ${cmd} -> wrong password`);
      return;
    }
    if (cmd === 'screenOn') state.screenOn = true;
    if (cmd === 'screenOff') state.screenOn = false;
    if (cmd === 'setStringSetting' && url.searchParams.get('key') === 'screenBrightness') {
      state.screenBrightness = Number(url.searchParams.get('value'));
    }
    console.log(`[mock] ${cmd} ${JSON.stringify(Object.fromEntries([...url.searchParams].filter(([k]) => k !== 'password')))}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(cmd === 'deviceInfo' ? state : { status: 'OK', statustext: 'done' }));
  })
  .listen(port, '127.0.0.1', () => console.log(`[mock] Fully Kiosk on 127.0.0.1:${port}, password "${password}"`));
