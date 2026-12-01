import dgram from 'node:dgram';
import type { SsdpInfo } from '../shared/types.js';

export interface MdnsDiscoveryHit {
  ip: string;
  hostname?: string;
  services: string[];
  txt: Record<string, string>;
}

export interface SsdpDiscoveryHit {
  ip: string;
  info: SsdpInfo;
}

function encodeDnsName(name: string): Buffer {
  const parts = name.split('.').filter(Boolean);
  const buffers: Buffer[] = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'utf8');
    buffers.push(Buffer.from([b.length]), b);
  }
  buffers.push(Buffer.from([0]));
  return Buffer.concat(buffers);
}

function buildMdnsQuery(serviceNames: string[]): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // ID
  header.writeUInt16BE(0, 2); // Standard query
  header.writeUInt16BE(serviceNames.length, 4); // QDCOUNT
  const questions = serviceNames.map((svc) => {
    const qname = encodeDnsName(svc);
    const meta = Buffer.alloc(4);
    meta.writeUInt16BE(12, 0); // PTR
    meta.writeUInt16BE(1, 2); // IN
    return Buffer.concat([qname, meta]);
  });
  return Buffer.concat([header, ...questions]);
}

function readDnsName(buf: Buffer, offset: number): { name: string; nextOffset: number } {
  const labels: string[] = [];
  let pos = offset;
  let jumped = false;
  let finalOffset = offset;
  let guard = 0;

  while (pos < buf.length && guard < 64) {
    guard++;
    const len = buf[pos];
    if (len === 0) {
      if (!jumped) finalOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) break;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (!jumped) finalOffset = pos + 2;
      jumped = true;
      pos = ptr;
      continue;
    }
    pos += 1;
    if (pos + len > buf.length) break;
    labels.push(buf.subarray(pos, pos + len).toString('utf8'));
    pos += len;
    if (!jumped) finalOffset = pos;
  }

  return { name: labels.join('.'), nextOffset: finalOffset };
}

function parseTxtRdata(buf: Buffer, start: number, len: number): Record<string, string> {
  const result: Record<string, string> = {};
  let pos = start;
  const end = Math.min(buf.length, start + len);
  while (pos < end) {
    const strLen = buf[pos++];
    if (strLen === 0 || pos + strLen > end) break;
    const entry = buf.subarray(pos, pos + strLen).toString('utf8');
    pos += strLen;
    const eq = entry.indexOf('=');
    if (eq > 0) {
      result[entry.slice(0, eq)] = entry.slice(eq + 1);
    } else if (entry) {
      result[entry] = 'true';
    }
  }
  return result;
}

const MDNS_QUERIES = [
  '_services._dns-sd._udp.local',
  '_http._tcp.local',
  '_https._tcp.local',
  '_home-assistant._tcp.local',
  '_esphomelib._tcp.local',
  '_hap._tcp.local',
  '_matter._tcp.local',
  '_hue._tcp.local',
  '_shelly._tcp.local',
  '_googlecast._tcp.local',
  '_sonos._tcp.local',
  '_mqtt._tcp.local',
  '_caldav._tcp.local',
  '_smb._tcp.local',
  '_ssh._tcp.local',
  '_ipp._tcp.local',
];

export async function discoverMdns(timeoutMs = 2200): Promise<Map<string, MdnsDiscoveryHit>> {
  const results = new Map<string, MdnsDiscoveryHit>();

  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        // ignore close errors
      }
      resolve(results);
    };

    const timer = setTimeout(finish, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      if (msg.length < 12) return;
      const qdCount = msg.readUInt16BE(4);
      const anCount = msg.readUInt16BE(6);
      const nsCount = msg.readUInt16BE(8);
      const arCount = msg.readUInt16BE(10);
      let offset = 12;

      for (let i = 0; i < qdCount && offset < msg.length; i++) {
        const q = readDnsName(msg, offset);
        offset = q.nextOffset + 4;
      }

      const hit = results.get(rinfo.address) ?? {
        ip: rinfo.address,
        services: [],
        txt: {},
      };

      const totalRR = anCount + nsCount + arCount;
      for (let i = 0; i < totalRR && offset + 10 <= msg.length; i++) {
        const rrName = readDnsName(msg, offset);
        offset = rrName.nextOffset;
        if (offset + 10 > msg.length) break;
        const type = msg.readUInt16BE(offset);
        const rdLength = msg.readUInt16BE(offset + 8);
        offset += 10;
        if (offset + rdLength > msg.length) break;

        if (type === 12) {
          // PTR
          const target = readDnsName(msg, offset).name;
          if (target && !hit.services.includes(target)) {
            hit.services.push(target);
          }
          if (rrName.name && !hit.services.includes(rrName.name)) {
            hit.services.push(rrName.name);
          }
        } else if (type === 33 && rdLength > 6) {
          // SRV
          const target = readDnsName(msg, offset + 6).name;
          if (target && target.endsWith('.local')) {
            hit.hostname = target.replace(/\.local$/, '');
          }
        } else if (type === 16) {
          // TXT
          Object.assign(hit.txt, parseTxtRdata(msg, offset, rdLength));
        } else if (type === 1 && rdLength === 4) {
          // A record
          if (rrName.name && rrName.name.endsWith('.local') && !hit.hostname) {
            hit.hostname = rrName.name.replace(/\.local$/, '');
          }
        }
        offset += rdLength;
      }

      results.set(rinfo.address, hit);
    });

    socket.bind(0, () => {
      try {
        socket.setMulticastTTL(255);
      } catch {
        // ignore if unsupported
      }
      // Send in two batches to keep UDP packets under MTU
      const batch1 = buildMdnsQuery(MDNS_QUERIES.slice(0, 8));
      const batch2 = buildMdnsQuery(MDNS_QUERIES.slice(8));
      socket.send(batch1, 5353, '224.0.0.251', () => {});
      socket.send(batch2, 5353, '224.0.0.251', () => {});
    });
  });
}

function parseSsdpHeaders(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }
  return headers;
}

function extractXmlTag(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return match?.[1]?.trim();
}

async function fetchSsdpDescription(location: string): Promise<Partial<SsdpInfo>> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(location, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return {};
    const xml = await res.text();
    return {
      friendlyName: extractXmlTag(xml, 'friendlyName'),
      manufacturer: extractXmlTag(xml, 'manufacturer'),
      modelName: extractXmlTag(xml, 'modelName'),
      deviceType: extractXmlTag(xml, 'deviceType'),
    };
  } catch {
    return {};
  }
}

export async function discoverSsdp(timeoutMs = 2000): Promise<Map<string, SsdpDiscoveryHit>> {
  const rawHits = new Map<string, SsdpInfo>();

  await new Promise<void>((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      const headers = parseSsdpHeaders(msg.toString('utf8'));
      const existing = rawHits.get(rinfo.address) ?? {};
      rawHits.set(rinfo.address, {
        ...existing,
        server: headers['server'] ?? existing.server,
        st: headers['st'] ?? existing.st,
        usn: headers['usn'] ?? existing.usn,
        location: headers['location'] ?? existing.location,
      });
    });

    socket.bind(0, () => {
      const queries = ['ssdp:all', 'upnp:rootdevice', 'urn:schemas-upnp-org:device:InternetGatewayDevice:1'];
      for (const st of queries) {
        const packet = Buffer.from(
          `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`,
          'utf8'
        );
        socket.send(packet, 1900, '239.255.255.250', () => {});
      }
    });
  });

  const enriched = new Map<string, SsdpDiscoveryHit>();
  await Promise.all(
    Array.from(rawHits.entries()).map(async ([ip, info]) => {
      const xmlDetails = info.location ? await fetchSsdpDescription(info.location) : {};
      enriched.set(ip, {
        ip,
        info: { ...info, ...xmlDetails },
      });
    })
  );
  return enriched;
}
