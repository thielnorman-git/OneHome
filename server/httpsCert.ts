import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface HttpsCertResult {
  key: Buffer;
  cert: Buffer;
  keyPath: string;
  certPath: string;
  generated: boolean;
  sans: string[];
}

// ── Minimal ASN.1 DER encoder for pure-Node X.509 v3 SAN self-signed certs ──

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derWrap(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derWrap(0x31, Buffer.concat(items));
}

function derInteger(buf: Buffer): Buffer {
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0) start++;
  let trimmed = buf.subarray(start);
  if (trimmed[0] & 0x80) trimmed = Buffer.concat([Buffer.from([0x00]), trimmed]);
  return derWrap(0x02, trimmed);
}

function derBitString(buf: Buffer): Buffer {
  return derWrap(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf: Buffer): Buffer {
  return derWrap(0x04, buf);
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const stack: number[] = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      stack.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...stack);
  }
  return derWrap(0x06, Buffer.from(out));
}

function derUtf8(str: string): Buffer {
  return derWrap(0x0c, Buffer.from(str, 'utf8'));
}

function derGeneralizedTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const s =
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derWrap(0x18, Buffer.from(s, 'ascii'));
}

function derName(cn: string): Buffer {
  return derSequence([
    derSet([derSequence([derOid('2.5.4.3'), derUtf8(cn)])]),
    derSet([derSequence([derOid('2.5.4.10'), derUtf8('OneHome Family Hub')])]),
  ]);
}

function collectLocalSans(): { dnsNames: string[]; ipAddresses: string[]; summary: string[] } {
  const dnsSet = new Set<string>(['localhost']);
  const ipSet = new Set<string>(['127.0.0.1']);

  const host = os.hostname().trim();
  if (host) {
    dnsSet.add(host);
    if (!host.includes('.')) dnsSet.add(`${host}.local`);
  }

  const extraHosts = (process.env.HTTPS_EXTRA_SANS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const h of extraHosts) {
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) ipSet.add(h);
    else dnsSet.add(h);
  }

  for (const list of Object.values(os.networkInterfaces())) {
    if (!list) continue;
    for (const entry of list) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ipSet.add(entry.address);
      }
    }
  }

  const dnsNames = Array.from(dnsSet);
  const ipAddresses = Array.from(ipSet);
  return {
    dnsNames,
    ipAddresses,
    summary: [...dnsNames.map((d) => `DNS:${d}`), ...ipAddresses.map((ip) => `IP:${ip}`)],
  };
}

function buildSelfSignedPem(): { keyPem: string; certPem: string; sans: string[] } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f; // ensure positive INTEGER
  if (serial[0] === 0) serial[0] = 1;

  const sha256WithRsaAlg = derSequence([derOid('1.2.840.113549.1.1.11'), derNull()]);
  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60 * 1000);
  const notAfter = new Date(now.getTime() + 825 * 24 * 60 * 60 * 1000); // ~2.25 years

  const { dnsNames, ipAddresses, summary } = collectLocalSans();
  const sanEntries: Buffer[] = [
    ...dnsNames.map((d) => derWrap(0x82, Buffer.from(d, 'ascii'))),
    ...ipAddresses.map((ip) => derWrap(0x87, Buffer.from(ip.split('.').map(Number)))),
  ];

  const basicConstraintsExt = derSequence([
    derOid('2.5.29.19'),
    Buffer.from([0x01, 0x01, 0xff]), // critical = TRUE
    derOctetString(derSequence([])),
  ]);

  const sanExt = derSequence([
    derOid('2.5.29.17'),
    derOctetString(derSequence(sanEntries)),
  ]);

  const extKeyUsageExt = derSequence([
    derOid('2.5.29.37'),
    derOctetString(derSequence([derOid('1.3.6.1.5.5.7.3.1')])), // serverAuth
  ]);

  const extensions = derWrap(0xa3, derSequence([basicConstraintsExt, sanExt, extKeyUsageExt]));
  const versionV3 = derWrap(0xa0, derInteger(Buffer.from([2])));
  const subject = derName('OneHome Local HTTPS');

  const tbsCertificate = derSequence([
    versionV3,
    derInteger(serial),
    sha256WithRsaAlg,
    subject,
    derSequence([derGeneralizedTime(notBefore), derGeneralizedTime(notAfter)]),
    subject,
    publicKey,
    extensions,
  ]);

  const signature = crypto.sign('sha256', tbsCertificate, privateKey);
  const fullCertDer = derSequence([tbsCertificate, sha256WithRsaAlg, derBitString(signature)]);

  const b64 = fullCertDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  return { keyPem: privateKey, certPem, sans: summary };
}

export function isHttpsEnabled(): boolean {
  const raw = (process.env.HTTPS ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function loadOrCreateHttpsCert(dataDir = path.resolve(process.cwd(), 'data')): HttpsCertResult {
  const customCertPath = process.env.HTTPS_CERT_PATH?.trim();
  const customKeyPath = process.env.HTTPS_KEY_PATH?.trim();

  if (customCertPath && customKeyPath) {
    const resolvedCert = path.resolve(customCertPath);
    const resolvedKey = path.resolve(customKeyPath);
    if (!fs.existsSync(resolvedCert) || !fs.existsSync(resolvedKey)) {
      throw new Error(
        `Configured HTTPS_CERT_PATH (${resolvedCert}) or HTTPS_KEY_PATH (${resolvedKey}) does not exist.`
      );
    }
    return {
      cert: fs.readFileSync(resolvedCert),
      key: fs.readFileSync(resolvedKey),
      certPath: resolvedCert,
      keyPath: resolvedKey,
      generated: false,
      sans: [],
    };
  }

  const certsDir = path.join(dataDir, 'certs');
  const certPath = path.join(certsDir, 'cert.pem');
  const keyPath = path.join(certsDir, 'key.pem');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    return {
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath),
      certPath,
      keyPath,
      generated: false,
      sans: [],
    };
  }

  fs.mkdirSync(certsDir, { recursive: true });
  const { keyPem, certPem, sans } = buildSelfSignedPem();
  fs.writeFileSync(keyPath, keyPem, { mode: 0o600 });
  fs.writeFileSync(certPath, certPem, { mode: 0o644 });

  return {
    key: Buffer.from(keyPem, 'utf8'),
    cert: Buffer.from(certPem, 'utf8'),
    certPath,
    keyPath,
    generated: true,
    sans,
  };
}
