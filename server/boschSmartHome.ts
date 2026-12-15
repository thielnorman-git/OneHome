import crypto from 'node:crypto';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import type {
  DiscoveredBoschController,
  IntegrationSettings,
  NetworkDevice,
  SmartHomeActionRequest,
  SmartHomeDomain,
  SmartHomeEntity,
} from '../shared/types.js';
import { discoverMdns, discoverSsdp } from './mdnsSsdp.js';
import { logEvent } from './logger.js';
import { readableDeviceName } from '../shared/deviceName.js';

// ── Minimal ASN.1 DER helpers for pure-Node self-signed X.509 v3 client certs ──

function derLength(len: number): Buffer {
  if (len < 128) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derNode(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(...items: Buffer[]): Buffer {
  return derNode(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derNode(0x31, Buffer.concat(items));
}

function derInt(val: number | Buffer): Buffer {
  let buf = typeof val === 'number' ? Buffer.from([val]) : val;
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derNode(0x02, buf);
}

function derOid(bytes: number[]): Buffer {
  return derNode(0x06, Buffer.from(bytes));
}

function derOctetString(buf: Buffer): Buffer {
  return derNode(0x04, buf);
}

function derBitString(buf: Buffer, unusedBits = 0): Buffer {
  return derNode(0x03, Buffer.concat([Buffer.from([unusedBits]), buf]));
}

function derUtcTime(date: Date): Buffer {
  const yy = String(date.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return derNode(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

/**
 * Generate a clean self-signed RSA-2048 X.509 certificate + PKCS#8 private key
 * matching `openssl req -x509 -newkey rsa:2048 -sha256` without critical CA:FALSE
 * restrictions that cause Java/JSSE servers (Bosch SHC) to reject self-signed certs
 * with TLS Alert 42 (bad_certificate).
 */
export function generateBoschClientCertificate(commonName = 'OneHome'): {
  certPem: string;
  keyPem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  // OID sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = derSequence(
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    derNode(0x05, Buffer.alloc(0))
  );
  // Subject & Issuer: CN=<commonName>, O=OneHome, C=DE
  const name = derSequence(
    derSet(derSequence(derOid([0x55, 0x04, 0x06]), derNode(0x13, Buffer.from('DE', 'ascii')))),
    derSet(derSequence(derOid([0x55, 0x04, 0x0a]), derNode(0x0c, Buffer.from('OneHome', 'utf8')))),
    derSet(derSequence(derOid([0x55, 0x04, 0x03]), derNode(0x0c, Buffer.from(commonName, 'utf8'))))
  );
  const now = new Date(Date.now() - 24 * 60 * 60 * 1000); // 1 day back to tolerate clock skew
  const later = new Date(now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000);
  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 0x01;

  const tbsCertificate = derSequence(
    derNode(0xa0, derInt(2)), // v3
    derInt(serial),
    sigAlg,
    name,
    derSequence(derUtcTime(now), derUtcTime(later)),
    name,
    publicKey
  );

  const signer = crypto.createSign('SHA256');
  signer.update(tbsCertificate);
  const signature = signer.sign(privateKey);

  const certDer = derSequence(tbsCertificate, sigAlg, derBitString(signature));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? certDer.toString('base64');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  return { certPem, keyPem: privateKey };
}

// ── HTTPS Transport for Bosch SHC (tolerates SHC self-signed controller cert) ─

interface BoschHttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  certPem?: string;
  keyPem?: string;
  timeoutMs?: number;
}

function boschHttpsRequest<T>(
  ip: string,
  port: number,
  reqPath: string,
  opts: BoschHttpOptions = {}
): Promise<{ ok: boolean; status: number; data?: T; rawText?: string }> {
  return new Promise((resolve, reject) => {
    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'api-version': '3.2',
      ...opts.headers,
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(payload));
    }

    const req = https.request(
      {
        hostname: ip,
        port,
        path: reqPath,
        method: opts.method ?? 'GET',
        headers,
        rejectUnauthorized: false,
        cert: opts.certPem || undefined,
        key: opts.keyPem || undefined,
        minVersion: 'TLSv1.2',
        checkServerIdentity: () => undefined,
        agent: false, // disable TLS session caching so re-pairing sees fresh handshakes
        timeout: opts.timeoutMs ?? 4000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf8');
          let data: T | undefined;
          try {
            if (rawText.trim()) data = JSON.parse(rawText) as T;
          } catch {
            // non-JSON response
          }
          const status = res.statusCode ?? 0;
          resolve({ ok: status >= 200 && status < 300, status, data, rawText });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Bosch SHC request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function isTlsCertAlert(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('alert number 42') ||
    msg.includes('alert number 46') ||
    msg.includes('bad certificate') ||
    msg.includes('certificate unknown') ||
    msg.includes('eproto')
  );
}

// ── Auto-Discovery ─────────────────────────────────────────────────────────────

interface BoschPublicInfo {
  macAddress?: string;
  softwareUpdateState?: { swInstalledVersion?: string };
  hardwareVersion?: string;
  apiVersions?: string[];
}

export async function probeBoschController(
  ip: string,
  source: DiscoveredBoschController['source'] = 'lan',
  timeoutMs = 1500
): Promise<DiscoveredBoschController | null> {
  try {
    const res = await boschHttpsRequest<BoschPublicInfo>(ip, 8446, '/smarthome/public/information', {
      timeoutMs,
    });
    if (!res.ok || !res.data || (!res.data.macAddress && !res.data.apiVersions)) {
      return null;
    }
    return {
      id: res.data.macAddress || ip,
      ip,
      name: `Bosch Smart Home Controller (${ip})`,
      mac: res.data.macAddress,
      softwareVersion: res.data.softwareUpdateState?.swInstalledVersion,
      source,
    };
  } catch {
    return null;
  }
}

function tcpPortOpen(ip: string, port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: ip, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function getLocalIpv4Prefixes(): string[] {
  const prefixes = new Set<string>();
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const addr of entries ?? []) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        const parts = addr.address.split('.');
        if (parts.length === 4) prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
      }
    }
  }
  return Array.from(prefixes);
}

export async function discoverBoschControllers(
  knownDevices: NetworkDevice[] = [],
  existingIp?: string
): Promise<DiscoveredBoschController[]> {
  const candidates = new Map<string, DiscoveredBoschController['source']>();
  if (existingIp && /^\d{1,3}(\.\d{1,3}){3}$/.test(existingIp.trim())) {
    candidates.set(existingIp.trim(), 'lan');
  }

  for (const dev of knownDevices) {
    const hay = `${dev.vendor ?? ''} ${dev.hostname ?? ''} ${dev.mdnsServices.join(' ')} ${dev.ssdpInfo?.manufacturer ?? ''} ${dev.ssdpInfo?.friendlyName ?? ''}`.toLowerCase();
    const hasShcPort = dev.openPorts.includes(8443) || dev.openPorts.includes(8444) || dev.openPorts.includes(8446);
    if (hay.includes('bosch') || hay.includes('shc') || hasShcPort) {
      candidates.set(dev.ip, 'lan');
    }
  }

  const [mdnsRes, ssdpRes] = await Promise.all([
    discoverMdns(1200).catch(() => new Map()),
    discoverSsdp(1200).catch(() => new Map()),
  ]);

  for (const [ip, hit] of mdnsRes.entries()) {
    const text = `${hit.hostname ?? ''} ${hit.services.join(' ')}`.toLowerCase();
    if (text.includes('bosch') || text.includes('shc')) {
      candidates.set(ip, 'mdns');
    }
  }
  for (const [ip, hit] of ssdpRes.entries()) {
    const text = `${hit.info.manufacturer ?? ''} ${hit.info.friendlyName ?? ''} ${hit.info.modelName ?? ''}`.toLowerCase();
    if (text.includes('bosch') || text.includes('smart home controller')) {
      candidates.set(ip, 'ssdp');
    }
  }

  const found = new Map<string, DiscoveredBoschController>();
  await Promise.all(
    Array.from(candidates.entries()).map(async ([ip, src]) => {
      const ctrl = await probeBoschController(ip, src, 2000);
      if (ctrl) found.set(ctrl.ip, ctrl);
    })
  );

  // If not found yet via known devices/mDNS/SSDP, sweep local /24 subnet(s) for TCP port 8446
  if (found.size === 0) {
    const prefixes = getLocalIpv4Prefixes();
    for (const prefix of prefixes.slice(0, 2)) {
      const ips = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
      const openIps: string[] = [];
      for (let i = 0; i < ips.length; i += 48) {
        const batch = ips.slice(i, i + 48);
        const hits = await Promise.all(
          batch.map(async (ip) => ((await tcpPortOpen(ip, 8446, 280)) ? ip : null))
        );
        for (const h of hits) if (h) openIps.push(h);
      }
      await Promise.all(
        openIps.map(async (ip) => {
          const ctrl = await probeBoschController(ip, 'lan', 2000);
          if (ctrl) found.set(ctrl.ip, ctrl);
        })
      );
      if (found.size > 0) break;
    }
  }

  return Array.from(found.values());
}

// ── Client Pairing / Certificate Registration ──────────────────────────────────

export async function attemptBoschPairing(params: {
  controllerIp: string;
  systemPassword: string;
  clientId?: string;
  clientName?: string;
  clientCertPem?: string;
  clientKeyPem?: string;
  forceNewCert?: boolean;
}): Promise<{
  status: 'paired' | 'pairing_button_not_pressed' | 'error';
  controllerIp?: string;
  clientCertPem?: string;
  clientKeyPem?: string;
  message: string;
}> {
  const ip = params.controllerIp.trim();
  const sysPw = params.systemPassword;
  const cleanId = (params.clientId || 'network-pulse').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const clientId = cleanId.startsWith('oss_') ? cleanId : `oss_${cleanId}`;
  const clientName = (params.clientName || 'OneHome').trim();

  if (!ip) {
    return { status: 'error', message: 'Controller IP address is required.' };
  }
  if (!sysPw) {
    return { status: 'error', message: 'Bosch System Password is required for pairing.' };
  }

  const canReuseCert =
    !params.forceNewCert &&
    params.clientCertPem?.includes('BEGIN CERTIFICATE') &&
    params.clientKeyPem?.includes('BEGIN');

  const pair = canReuseCert
    ? { certPem: params.clientCertPem!, keyPem: params.clientKeyPem! }
    : generateBoschClientCertificate(clientName);

  // Format certificate body cleanly with 64-char lines and \r line separators as expected by SHC
  const rawBody = pair.certPem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
  const wrappedBody = rawBody.match(/.{1,64}/g)?.join('\r') ?? rawBody;
  const formattedCert = `-----BEGIN CERTIFICATE-----\r${wrappedBody}\r-----END CERTIFICATE-----`;

  const postBody = {
    '@type': 'client',
    id: clientId,
    name: clientName,
    primaryRole: 'ROLE_RESTRICTED_CLIENT',
    certificate: formattedCert,
  };
  const postHeaders = {
    Systempassword: Buffer.from(sysPw, 'utf8').toString('base64'),
  };

  try {
    // Try port 8443 with our generated client cert/key in TLSv1.2 handshake first;
    // if SHC rejects the cert at TLS layer, fall back once to plain TLSv1.2 without client cert on 8443.
    let res: { ok: boolean; status: number; data?: { errorCode?: string; message?: string }; rawText?: string };
    try {
      res = await boschHttpsRequest<{ errorCode?: string; message?: string }>(
        ip,
        8443,
        '/smarthome/clients',
        {
          method: 'POST',
          headers: postHeaders,
          body: postBody,
          certPem: pair.certPem,
          keyPem: pair.keyPem,
          timeoutMs: 4500,
        }
      );
    } catch (firstErr) {
      if (!isTlsCertAlert(firstErr)) throw firstErr;
      res = await boschHttpsRequest<{ errorCode?: string; message?: string }>(
        ip,
        8443,
        '/smarthome/clients',
        {
          method: 'POST',
          headers: postHeaders,
          body: postBody,
          timeoutMs: 4500,
        }
      );
    }

    if (res.ok) {
      return {
        status: 'paired',
        controllerIp: ip,
        clientCertPem: pair.certPem,
        clientKeyPem: pair.keyPem,
        message: `Paired successfully with Bosch Smart Home Controller at ${ip}.`,
      };
    }

    if (res.status === 401) {
      return { status: 'error', message: 'Bosch SHC rejected the System Password (HTTP 401 Unauthorized).' };
    }

    if (res.status === 403 || res.status === 503 || res.rawText?.toLowerCase().includes('pairing')) {
      return {
        status: 'pairing_button_not_pressed',
        controllerIp: ip,
        clientCertPem: pair.certPem,
        clientKeyPem: pair.keyPem,
        message: `Controller responded HTTP ${res.status} — press and hold the pairing button on the front of the Bosch Smart Home Controller (~3s) until the LED flashes.`,
      };
    }

    return {
      status: 'error',
      message: res.data?.message || `Bosch SHC pairing returned HTTP ${res.status}: ${res.rawText?.slice(0, 140) || ''}`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'network error';
    if (isTlsCertAlert(err)) {
      const pub = await probeBoschController(ip);
      if (pub) {
        return {
          status: 'pairing_button_not_pressed',
          controllerIp: ip,
          clientCertPem: pair.certPem,
          clientKeyPem: pair.keyPem,
          message: `Waiting for pairing mode on ${ip} (${rawMsg}). Hold the front button on the Bosch Controller for ~3s until the LED flashes.`,
        };
      }
    }

    return {
      status: 'error',
      message: `Cannot reach Bosch Smart Home Controller at ${ip}:8443 (${rawMsg})`,
    };
  }
}

// ── Connection Test ────────────────────────────────────────────────────────────

export async function testBoschConnection(cfg: {
  controllerIp: string;
  clientCertPem?: string;
  clientKeyPem?: string;
}): Promise<{ ok: boolean; message: string }> {
  const ip = cfg.controllerIp.trim();
  if (!ip) {
    return { ok: false, message: 'Bosch Controller IP is required.' };
  }
  if (!cfg.clientCertPem || !cfg.clientKeyPem) {
    const pub = await probeBoschController(ip);
    return pub
      ? {
          ok: false,
          message: `Controller detected (${pub.softwareVersion ?? 'SHC'}), but client certificate is not paired yet. Run Pair Controller first.`,
        }
      : { ok: false, message: `Could not reach Bosch Controller at ${ip}:8446.` };
  }

  try {
    const res = await boschHttpsRequest<unknown[]>(ip, 8444, '/smarthome/devices', {
      certPem: cfg.clientCertPem,
      keyPem: cfg.clientKeyPem,
      timeoutMs: 3500,
    });
    if (!res.ok) {
      return {
        ok: false,
        message: `Bosch SHC returned HTTP ${res.status}. Try Re-Pairing while holding the controller button.`,
      };
    }
    const count = Array.isArray(res.data) ? res.data.length : 0;
    return { ok: true, message: `Connected to Bosch Smart Home Controller (${count} devices)` };
  } catch (err) {
    if (isTlsCertAlert(err)) {
      return {
        ok: false,
        message:
          'Bosch SHC rejected the client certificate (TLS Alert 42/46). Click "Re-Pair Controller" and hold the front button on your SHC until the LED flashes.',
      };
    }
    return { ok: false, message: err instanceof Error ? err.message : 'Connection failed' };
  }
}

// ── Live Device Sync & Control ─────────────────────────────────────────────────

interface BoschRoom {
  id: string;
  name: string;
}

interface BoschDevice {
  id: string;
  name: string;
  roomId?: string;
  deviceModel?: string;
  manufacturer?: string;
  status?: string;
  deviceServiceIds?: string[];
}

interface BoschService {
  id: string;
  deviceId: string;
  state?: Record<string, unknown>;
}

export async function fetchBoschEntities(settings: IntegrationSettings): Promise<{
  entities: SmartHomeEntity[];
  warning?: string;
}> {
  const cfg = settings.boschSmartHome;
  if (!cfg.enabled || !cfg.controllerIp) {
    return { entities: [] };
  }
  if (!cfg.clientCertPem || !cfg.clientKeyPem) {
    return {
      entities: [],
      warning: 'Bosch Smart Home enabled but not paired yet — open Settings → Bosch Smart Home → Pair Controller.',
    };
  }

  const ip = cfg.controllerIp.trim();
  const opts: BoschHttpOptions = {
    certPem: cfg.clientCertPem,
    keyPem: cfg.clientKeyPem,
    timeoutMs: 3500,
  };

  try {
    const [roomsRes, devicesRes, servicesRes] = await Promise.all([
      boschHttpsRequest<BoschRoom[]>(ip, 8444, '/smarthome/rooms', opts),
      boschHttpsRequest<BoschDevice[]>(ip, 8444, '/smarthome/devices', opts),
      boschHttpsRequest<BoschService[]>(ip, 8444, '/smarthome/services', opts),
    ]);

    if (!devicesRes.ok || !Array.isArray(devicesRes.data)) {
      return { entities: [], warning: `Bosch Smart Home returned HTTP ${devicesRes.status}` };
    }

    const roomMap = new Map<string, string>();
    if (Array.isArray(roomsRes.data)) {
      for (const r of roomsRes.data) roomMap.set(r.id, r.name);
    }

    const servicesByDevice = new Map<string, BoschService[]>();
    if (Array.isArray(servicesRes.data)) {
      for (const svc of servicesRes.data) {
        const list = servicesByDevice.get(svc.deviceId) ?? [];
        list.push(svc);
        servicesByDevice.set(svc.deviceId, list);
      }
    }

    const now = new Date().toISOString();
    const entities: SmartHomeEntity[] = [];

    for (const dev of devicesRes.data) {
      const svcs = servicesByDevice.get(dev.id) ?? [];
      const room = (dev.roomId && roomMap.get(dev.roomId)) || 'Bosch Smart Home';
      const offsetSvc = svcs.find((s) => s.id === 'TemperatureOffset');
      const valveSvc = svcs.find((s) => s.id === 'ValveTappet');
      const tempSvc = svcs.find((s) => s.id === 'TemperatureLevel');
      const battSvc = svcs.find((s) => s.id === 'BatteryLevel');
      const commSvc = svcs.find((s) => s.id === 'CommunicationQuality');
      const powerSvc = svcs.find((s) => s.id === 'PowerMeter');
      const humSvc = svcs.find((s) => s.id === 'HumidityLevel');
      const childLockSvc = svcs.find((s) => s.id === 'ChildLock');
      const luxSvc = svcs.find((s) => s.id === 'IlluminanceLevel' || s.id === 'Illuminance');

      // Extract device-level health, battery, and energy attributes
      const devAttrs: Record<string, string | number | boolean | null> = { batteryKey: `bosch:${dev.id}` };
      if (dev.status === 'UNAVAILABLE' || dev.status === 'UNDEFINED') {
        devAttrs.reachable = false;
      } else {
        devAttrs.reachable = true;
      }
      if (commSvc?.state && typeof commSvc.state.quality === 'string') {
        devAttrs.communicationQuality = commSvc.state.quality;
        // UNKNOWN means "not measured yet"; a weak link does not outweigh a device reported as AVAILABLE
        if (commSvc.state.quality === 'BAD' && dev.status !== 'AVAILABLE') {
          devAttrs.reachable = false;
        }
      }
      if (battSvc?.state) {
        const bs = battSvc.state as Record<string, unknown>;
        if (typeof bs.percentage === 'number') devAttrs.batteryLevel = Math.round(bs.percentage);
        else if (typeof bs.batteryLevel === 'number') devAttrs.batteryLevel = Math.round(bs.batteryLevel);
        else if (typeof bs.level === 'number') devAttrs.batteryLevel = Math.round(bs.level);
        const faults = (bs.faults as { entries?: Array<{ type?: string }> } | undefined)?.entries ?? [];
        const hasCrit = faults.some((f) => String(f.type ?? '').includes('CRITICAL'));
        const hasLow = faults.some((f) => String(f.type ?? '').includes('LOW_BATTERY'));
        if (hasCrit) {
          devAttrs.lowBattery = true;
          if (devAttrs.batteryLevel === undefined) devAttrs.batteryLevel = 5;
        } else if (hasLow) {
          devAttrs.lowBattery = true;
          if (devAttrs.batteryLevel === undefined) devAttrs.batteryLevel = 15;
        } else if (devAttrs.batteryLevel === undefined && bs['@type'] === 'batteryLevelState') {
          devAttrs.batteryLevel = 100;
        }
      }
      if (powerSvc?.state) {
        if (typeof powerSvc.state.powerConsumption === 'number') {
          devAttrs.powerW = Number(powerSvc.state.powerConsumption.toFixed(1));
          devAttrs.powerWatts = devAttrs.powerW;
        }
        if (typeof powerSvc.state.energyConsumption === 'number') {
          devAttrs.energyKwh = Number((powerSvc.state.energyConsumption / 1000).toFixed(2));
        }
      }

      for (const svc of svcs) {
        const st = svc.state ?? {};
        let domain: SmartHomeDomain | null = null;
        let stateStr = 'unknown';
        let unit: string | undefined;
        let numericValue: number | undefined;
        let controllable = false;
        const extraAttrs: Record<string, string | number | boolean | null> = {};

        if (svc.id === 'PowerSwitch' || svc.id === 'BinarySwitch') {
          domain = dev.deviceModel?.includes('LIGHT') ? 'light' : 'switch';
          stateStr = st.switchState === 'ON' ? 'on' : 'off';
          controllable = true;
        } else if (svc.id === 'MultiLevelSwitch') {
          domain = 'light';
          const level = typeof st.level === 'number' ? st.level : 0;
          stateStr = level > 0 ? 'on' : 'off';
          numericValue = level;
          unit = '%';
          controllable = true;
        } else if (svc.id === 'RoomClimateControl' || svc.id === 'HeatingThermostat') {
          domain = 'climate';
          const setpoint = typeof st.setpointTemperature === 'number' ? st.setpointTemperature : 20;
          const opMode = typeof st.operationMode === 'string' ? st.operationMode : 'AUTOMATIC';
          stateStr = opMode === 'OFF' ? 'off' : 'heat';
          numericValue = setpoint;
          unit = '°C';
          controllable = true;
          extraAttrs.operationMode = opMode;
          extraAttrs.boostMode = Boolean(st.boostMode);
          extraAttrs.activeSchedule =
            typeof st.activeSchedule === 'string'
              ? st.activeSchedule
              : opMode === 'AUTOMATIC'
                ? 'DEFAULT'
                : 'MANUAL';
          if (typeof offsetSvc?.state?.offset === 'number') {
            extraAttrs.temperatureOffset = Number(offsetSvc.state.offset.toFixed(1));
            extraAttrs.hasCalibration = true;
          } else {
            extraAttrs.temperatureOffset = 0;
            extraAttrs.hasCalibration = Boolean(offsetSvc) || svc.id === 'HeatingThermostat';
          }
          if (typeof valveSvc?.state?.position === 'number') {
            extraAttrs.valve = `${Math.round(valveSvc.state.position)}%`;
            extraAttrs.valvePosition = Math.round(valveSvc.state.position);
          }
          if (typeof tempSvc?.state?.temperature === 'number') {
            extraAttrs.currentTemperature = Number(tempSvc.state.temperature.toFixed(1));
            extraAttrs.currentTemp = `${Number(tempSvc.state.temperature).toFixed(1)}°C`;
            extraAttrs.temperature = extraAttrs.currentTemperature;
          }
          extraAttrs.targetTemperature = setpoint;
          extraAttrs.mode = st.boostMode ? 'BOOST' : opMode === 'OFF' ? 'OFF' : opMode === 'MANUAL' ? 'MANUAL' : 'AUTOMATIC';
          // The controller reports an active window-open (ventilation) detection on the climate service
          extraAttrs.windowOpen = Boolean(st.ventilationMode ?? st.windowOpen);
          if (typeof humSvc?.state?.humidity === 'number') extraAttrs.humidity = Math.round(humSvc.state.humidity);
          if (typeof st.childLock === 'string' || typeof childLockSvc?.state?.childLock === 'string') {
            extraAttrs.childLock = (childLockSvc?.state?.childLock ?? st.childLock) === 'ON';
          }
        } else if (svc.id === 'ShutterControl') {
          domain = 'cover';
          const level = typeof st.level === 'number' ? Math.round(st.level * 100) : 0;
          stateStr = level > 0 ? 'open' : 'closed';
          numericValue = level;
          unit = '%';
          controllable = true;
          extraAttrs.shutterLevel = level;
        } else if (svc.id === 'TemperatureLevel' && typeof st.temperature === 'number') {
          domain = 'sensor';
          numericValue = Number(st.temperature.toFixed(1));
          stateStr = String(numericValue);
          unit = '°C';
        } else if (svc.id === 'HumidityLevel' && typeof st.humidity === 'number') {
          domain = 'sensor';
          numericValue = Math.round(st.humidity);
          stateStr = String(numericValue);
          unit = '%';
        } else if (svc.id === 'PowerMeter') {
          domain = 'energy';
          const pW = typeof st.powerConsumption === 'number' ? Number(st.powerConsumption.toFixed(1)) : 0;
          numericValue = pW;
          stateStr = String(pW);
          unit = 'W';
          if (typeof st.energyConsumption === 'number') {
            extraAttrs.energyKwh = Number((st.energyConsumption / 1000).toFixed(2));
          }
        } else if (svc.id === 'EnergyConsumption' && typeof st.energyConsumption === 'number') {
          domain = 'energy';
          numericValue = Number((st.energyConsumption / 1000).toFixed(2));
          stateStr = String(numericValue);
          unit = 'kWh';
        } else if (svc.id === 'ShutterContact') {
          domain = 'binary_sensor';
          stateStr = st.value === 'OPEN' ? 'open' : 'closed';
          extraAttrs.contact = st.value === 'OPEN' ? 'OPEN' : 'CLOSED';
          extraAttrs.windowOpen = st.value === 'OPEN';
        } else if (svc.id === 'LatestMotion') {
          domain = 'binary_sensor';
          const at = typeof st.latestMotionDetected === 'string' ? Date.parse(st.latestMotionDetected) : NaN;
          const recent = Number.isFinite(at) && Date.now() - at < 5 * 60 * 1000;
          stateStr = recent ? 'motion' : 'clear';
          extraAttrs.motion = recent;
          if (Number.isFinite(at)) extraAttrs.lastMotion = new Date(at).toISOString();
          if (typeof luxSvc?.state?.illuminance === 'number') extraAttrs.lux = Math.round(luxSvc.state.illuminance);
        } else if (svc.id === 'WaterLeakageSensor') {
          domain = 'binary_sensor';
          stateStr = st.state === 'LEAKAGE_DETECTED' ? 'leak' : 'dry';
        } else if (svc.id === 'SmokeDetectionSystem' || svc.id === 'Alarm') {
          domain = 'binary_sensor';
          stateStr = st.value === 'ALARM' ? 'alarm' : 'ok';
          extraAttrs.alarmState = typeof st.value === 'string' ? st.value : 'IDLE_OFF';
        } else if (svc.id === 'AirQualityLevel' && typeof st.temperature === 'number') {
          domain = 'sensor';
          numericValue = Number(st.temperature.toFixed(1));
          stateStr = String(numericValue);
          unit = '°C';
        }

        if (!domain) continue;

        entities.push({
          id: `bosch-${dev.id}-${svc.id}`,
          entityId: `${dev.id}::${svc.id}`,
          name:
            svcs.length > 1 && !controllable
              ? `${readableDeviceName(dev.name, room)} (${svc.id.replace(/Level$/, '')})`
              : readableDeviceName(dev.name, room),
          source: 'bosch',
          domain,
          room,
          state: devAttrs.reachable === false ? 'unavailable' : stateStr,
          unit,
          numericValue,
          attributes: {
            model: dev.deviceModel ?? null,
            service: svc.id,
            status: dev.status ?? 'AVAILABLE',
            ...devAttrs,
            ...extraAttrs,
          },
          deviceIp: ip,
          controllable,
          lastUpdated: now,
        });
      }
    }

    logEvent('info', 'bosch', `Synced ${entities.length} entities from Bosch SHC (${ip})`);
    return { entities };
  } catch (err) {
    if (isTlsCertAlert(err)) {
      return {
        entities: [],
        warning:
          'Bosch Smart Home rejected client certificate (TLS Alert 42/46). Re-pair your controller in Settings.',
      };
    }
    return {
      entities: [],
      warning: `Bosch Smart Home unreachable: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function executeBoschAction(
  entity: SmartHomeEntity,
  req: SmartHomeActionRequest,
  settings: IntegrationSettings
): Promise<{ ok: boolean; newState?: string; newNumericValue?: number; error?: string }> {
  const cfg = settings.boschSmartHome;
  if (!cfg.controllerIp || !cfg.clientCertPem || !cfg.clientKeyPem || !entity.entityId) {
    return { ok: false, error: 'Bosch Smart Home controller certificate is not configured.' };
  }

  const [deviceId, serviceId] = entity.entityId.split('::');
  if (!deviceId || !serviceId) {
    return { ok: false, error: 'Invalid Bosch entity identifier.' };
  }

  const isTurnOn = req.action === 'turn_on' || (req.action === 'toggle' && entity.state !== 'on');
  let targetServiceId = serviceId;
  let body: Record<string, unknown> = {};
  let nextState = entity.state;
  let nextNum = req.value;

  if (serviceId === 'PowerSwitch' || serviceId === 'BinarySwitch') {
    body = { '@type': `${serviceId}State`, switchState: isTurnOn ? 'ON' : 'OFF' };
    nextState = isTurnOn ? 'on' : 'off';
  } else if (serviceId === 'MultiLevelSwitch') {
    const level = typeof req.value === 'number' ? req.value : isTurnOn ? 100 : 0;
    body = { '@type': 'MultiLevelSwitchState', level };
    nextState = level > 0 ? 'on' : 'off';
    nextNum = level;
  } else if (serviceId === 'RoomClimateControl' || serviceId === 'HeatingThermostat') {
    const typeName = serviceId === 'RoomClimateControl' ? 'climateControlState' : 'heatingThermostatState';
    if (req.action === 'set_calibration' && typeof req.offset === 'number') {
      targetServiceId = 'TemperatureOffset';
      const clamped = Math.max(-5, Math.min(5, Math.round(req.offset * 2) / 2));
      body = { '@type': 'temperatureOffsetState', offset: clamped };
    } else if (req.action === 'set_mode' && req.mode) {
      body = { '@type': typeName, operationMode: req.mode };
      nextState = 'heat';
    } else if (req.action === 'set_schedule' && req.schedule) {
      if (req.schedule === 'BOOST') {
        body = { '@type': typeName, boostMode: true };
      } else {
        body = { '@type': typeName, operationMode: 'AUTOMATIC', boostMode: false };
      }
      nextState = 'heat';
    } else if (req.action === 'toggle' || req.action === 'turn_off' || req.action === 'turn_on') {
      const turnHeatOn = req.action === 'turn_on' || (req.action === 'toggle' && entity.state === 'off');
      body = { '@type': typeName, operationMode: turnHeatOn ? 'AUTOMATIC' : 'OFF' };
      nextState = turnHeatOn ? 'heat' : 'off';
    } else {
      const setpoint = Math.max(5, Math.min(30, typeof req.value === 'number' ? req.value : entity.numericValue ?? 21));
      body = { '@type': typeName, setpointTemperature: setpoint };
      nextState = 'heat';
      nextNum = setpoint;
    }
  } else if (serviceId === 'ShutterControl') {
    const pct = typeof req.value === 'number' ? req.value : entity.state === 'open' ? 0 : 100;
    body = { '@type': 'ShutterControlState', targetLevel: Math.max(0, Math.min(1, pct / 100)) };
    nextState = pct > 0 ? 'open' : 'closed';
    nextNum = pct;
  } else {
    return { ok: false, error: `Unsupported Bosch service control: ${serviceId}` };
  }

  try {
    const res = await boschHttpsRequest(
      cfg.controllerIp.trim(),
      8444,
      `/smarthome/devices/${encodeURIComponent(deviceId)}/services/${encodeURIComponent(targetServiceId)}/state`,
      {
        method: 'PUT',
        body,
        certPem: cfg.clientCertPem,
        keyPem: cfg.clientKeyPem,
        timeoutMs: 3500,
      }
    );
    if (!res.ok) {
      logEvent('error', 'bosch', `Action ${req.action} on ${entity.name} returned HTTP ${res.status}`, res.rawText);
      return { ok: false, error: `Bosch SHC returned HTTP ${res.status}` };
    }
    logEvent('info', 'bosch', `Action ${req.action} succeeded on ${entity.name}`);
    return { ok: true, newState: nextState, newNumericValue: nextNum };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bosch SHC action failed';
    logEvent('error', 'bosch', `Action ${req.action} failed on ${entity.name}`, msg);
    return { ok: false, error: msg };
  }
}
