import os from 'node:os';
import fs from 'node:fs/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  DeviceCategory,
  DiscoveryMethod,
  IntegrationSettings,
  NetworkDevice,
  ScanProgress,
  ServiceKind,
  SmartHomeEntity,
  WebService,
} from '../shared/types.js';
import { lookupVendor, normalizeMac } from './ouiLookup.js';
import { discoverMdns, discoverSsdp } from './mdnsSsdp.js';

const execAsync = promisify(exec);

export interface DiscoveryOutput {
  devices: NetworkDevice[];
  services: WebService[];
  smartHomeFromLan: SmartHomeEntity[];
  localIp?: string;
  gatewayIp?: string;
  subnet?: string;
  warnings: string[];
}

interface HttpProbeResult {
  reachable: boolean;
  protocol: 'http' | 'https';
  statusCode?: number;
  contentType?: string;
  title?: string;
  serverHeader?: string;
  authHeader?: string;
  bodySnippet?: string;
  responseTimeMs: number;
  websocketCapable?: boolean;
}

export function isNonBrowserEndpoint(probe: HttpProbeResult, port: number, vendor?: string): boolean {
  const status = probe.statusCode ?? 0;
  const ct = (probe.contentType ?? '').toLowerCase();
  const body = (probe.bodySnippet ?? '').toLowerCase();
  const server = (probe.serverHeader ?? '').toLowerCase();
  const v = (vendor ?? '').toLowerCase();

  // Reject SOAP / UPnP / gSOAP / IPP / non-GET RPC endpoints (e.g. "SOAP-ENV:Client HTTP GET method not implemented")
  if (
    body.includes('soap-env:') ||
    body.includes('soap:envelope') ||
    body.includes('http get method not implemented') ||
    body.includes('method not allowed') && !body.includes('<html') ||
    server.includes('gsoap') ||
    ct.includes('soap+xml') ||
    ct.includes('application/ipp') ||
    ct.includes('application/grpc')
  ) {
    return true;
  }

  // HTTP 405 (Method Not Allowed), 501 (Not Implemented), or 400 (Bad Request) are not web dashboards
  if (status === 405 || status === 501 || status === 400) {
    return true;
  }

  // Bosch Smart Home Controller API ports (8443/8444/8446) are mTLS JSON APIs without a browser UI
  if ((port === 8443 || port === 8444 || port === 8446) && (v.includes('bosch') || body.includes('bosch'))) {
    return true;
  }

  // Raw XML/SOAP error or pure JSON 404/403 API without HTML UI (unless it's a known dashboard port)
  if ((ct.includes('text/xml') || ct.includes('application/xml')) && !body.includes('<html')) {
    return true;
  }
  if (status === 404 && !body.includes('<html') && !probe.title) {
    return true;
  }

  return false;
}

const QUICK_SWEEP_PORTS = [80, 443, 22, 8123, 8080, 445];
const HTTP_PORTS = new Set([80, 443, 3000, 3001, 5000, 5001, 5232, 6052, 8006, 8080, 8096, 8123, 8443, 8888, 9000, 9090, 9443, 32400]);
const HTTPS_PORTS = new Set([443, 5001, 8006, 8443, 9443]);

export interface ParsedCidr {
  cidr: string;
  networkInt: number;
  maskInt: number;
  prefixLen: number;
  broadcastInt: number;
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value >>> 0;
}

export function intToIpv4(num: number): string {
  const n = num >>> 0;
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

function prefixToMaskInt(prefixLen: number): number {
  if (prefixLen <= 0) return 0;
  if (prefixLen >= 32) return 0xffffffff;
  return (0xffffffff << (32 - prefixLen)) >>> 0;
}

export function netmaskToPrefix(netmask: string): number | null {
  const maskInt = ipv4ToInt(netmask);
  if (maskInt === null) return null;
  let prefix = 0;
  let seenZero = false;
  for (let bit = 31; bit >= 0; bit--) {
    const isOne = ((maskInt >>> bit) & 1) === 1;
    if (isOne) {
      if (seenZero) return null; // non-contiguous mask
      prefix += 1;
    } else {
      seenZero = true;
    }
  }
  return prefix;
}

export function parseCidr(raw: string | undefined | null): ParsedCidr | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const ipInt = ipv4ToInt(match[1]);
  const prefixLen = Number(match[2]);
  if (ipInt === null || !Number.isInteger(prefixLen) || prefixLen < 8 || prefixLen > 32) {
    return null;
  }
  const maskInt = prefixToMaskInt(prefixLen);
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | (~maskInt >>> 0)) >>> 0;
  return {
    cidr: `${intToIpv4(networkInt)}/${prefixLen}`,
    networkInt,
    maskInt,
    prefixLen,
    broadcastInt,
  };
}

export function isIpInCidr(ip: string, cidr: string | ParsedCidr | undefined | null): boolean {
  if (!cidr) return false;
  const parsed = typeof cidr === 'string' ? parseCidr(cidr) : cidr;
  if (!parsed) return false;
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return false;
  return ((ipInt & parsed.maskInt) >>> 0) === parsed.networkInt;
}

function enumerateSweepIps(parsed: ParsedCidr, localIp?: string): string[] {
  // For /24 or smaller subnets, sweep every usable host IP in the CIDR.
  if (parsed.prefixLen >= 24) {
    if (parsed.prefixLen === 32) return [intToIpv4(parsed.networkInt)];
    if (parsed.prefixLen === 31) {
      return [intToIpv4(parsed.networkInt), intToIpv4(parsed.broadcastInt)];
    }
    const ips: string[] = [];
    for (let addr = parsed.networkInt + 1; addr < parsed.broadcastInt; addr++) {
      ips.push(intToIpv4(addr));
    }
    return ips;
  }
  // For larger subnets (e.g. /16, /22), sweep the /24 block around localIp (if inside CIDR)
  // so ICMP/TCP sweeps stay fast while ARP/mDNS/SSDP still accept all hosts in the full CIDR.
  const anchorInt = localIp && isIpInCidr(localIp, parsed) ? ipv4ToInt(localIp) : parsed.networkInt;
  const base24 = ((anchorInt ?? parsed.networkInt) & 0xffffff00) >>> 0;
  const ips: string[] = [];
  for (let host = 1; host <= 254; host++) {
    const addr = (base24 | host) >>> 0;
    if (addr > parsed.networkInt && addr < parsed.broadcastInt) {
      ips.push(intToIpv4(addr));
    }
  }
  return ips;
}

export function isPrivateIpv4(ip: string): boolean {
  if (ip.startsWith('169.254.') || ip.startsWith('127.')) return false;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

const VIRTUAL_INTERFACE_PATTERNS = [
  /^lo\d*$/i,
  /^docker/i,
  /^br-/i,
  /^veth/i,
  /^virbr/i,
  /^tun\d*/i,
  /^tap\d*/i,
  /^wg\d*/i,
  /^utun\d*/i,
  /^tailscale/i,
  /^zt[a-z0-9]*/i,
  /^cni\d*/i,
  /^flannel/i,
  /^podman/i,
  /^cilium/i,
  /^cali/i,
  /^kube/i,
  /vethernet/i,
  /\bwsl\b/i,
  /vmware/i,
  /vmnet/i,
  /vbox/i,
  /virtual/i,
  /hyper-v/i,
  /loopback/i,
  /wireguard/i,
  /zerotier/i,
  /nordlynx/i,
  /mullvad/i,
  /hamachi/i,
];

function isVirtualOrTunnelInterface(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return VIRTUAL_INTERFACE_PATTERNS.some((pattern) => pattern.test(lower));
}

function isPreferredPhysicalInterface(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return (
    /^(eth|en|enp|eno|ens|wlan|wlp|wlo)\d*/i.test(lower) ||
    lower.includes('wi-fi') ||
    lower.includes('wifi') ||
    lower.includes('ethernet') ||
    lower.includes('lan')
  );
}

export function detectLocalNetwork(gatewayIp?: string): {
  localIp?: string;
  subnetPrefix?: string;
  subnetCidr?: string;
  parsedCidr?: ParsedCidr;
  interfaceName?: string;
} {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{
    ip: string;
    name: string;
    parsedCidr: ParsedCidr;
    score: number;
  }> = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list || isVirtualOrTunnelInterface(name)) continue;
    for (const entry of list) {
      if (entry.family !== 'IPv4' || entry.internal || !isPrivateIpv4(entry.address)) {
        continue;
      }
      const parsedFromEntry =
        parseCidr(entry.cidr) ??
        (() => {
          const prefixLen = entry.netmask ? netmaskToPrefix(entry.netmask) : null;
          return parseCidr(`${entry.address}/${prefixLen ?? 24}`);
        })();
      if (!parsedFromEntry) continue;

      let score = 0;
      if (gatewayIp && isIpInCidr(gatewayIp, parsedFromEntry)) {
        score += 1000;
      }
      if (isPreferredPhysicalInterface(name)) {
        score += 200;
      }
      if (entry.address.startsWith('192.168.')) {
        score += 50;
      } else if (entry.address.startsWith('10.')) {
        score += 30;
      }
      candidates.push({
        ip: entry.address,
        name,
        parsedCidr: parsedFromEntry,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates[0];
  if (!chosen) return {};
  const parts = chosen.ip.split('.');
  const subnetPrefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
  return {
    localIp: chosen.ip,
    subnetPrefix,
    subnetCidr: chosen.parsedCidr.cidr,
    parsedCidr: chosen.parsedCidr,
    interfaceName: chosen.name,
  };
}

async function readArpTable(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const addEntry = (ip: string, rawMac: string) => {
    const mac = normalizeMac(rawMac);
    if (
      mac &&
      mac !== '00:00:00:00:00:00' &&
      mac !== 'FF:FF:FF:FF:FF:FF' &&
      !ip.startsWith('224.') &&
      !ip.startsWith('239.') &&
      !ip.endsWith('.255')
    ) {
      map.set(ip, mac);
    }
  };

  // 1. Linux / Raspberry Pi: /proc/net/arp (always available, no net-tools required)
  if (process.platform === 'linux') {
    try {
      const content = await fs.readFile('/proc/net/arp', 'utf8');
      for (const line of content.split(/\r?\n/).slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length >= 4 && cols[2] !== '0x0') {
          addEntry(cols[0], cols[3]);
        }
      }
    } catch {
      // ignore if not readable
    }

    // 2. Linux iproute2: `ip neigh show`
    try {
      const { stdout } = await execAsync('ip neigh show', { timeout: 3000 });
      for (const line of stdout.split(/\r?\n/)) {
        if (/\b(FAILED|INCOMPLETE)\b/i.test(line)) continue;
        const m = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+dev\s+\S+\s+lladdr\s+([0-9a-fA-F:]{17})/);
        if (m) addEntry(m[1], m[2]);
      }
    } catch {
      // ignore
    }
  }

  // 3. Cross-platform fallback (Windows & macOS & Linux with net-tools): `arp -a`
  try {
    const { stdout } = await execAsync('arp -a', { timeout: 3000 });
    for (const line of stdout.split(/\r?\n/)) {
      // Matches both Windows ("192.168.178.1  aa-bb-cc-dd-ee-ff") and Unix ("(192.168.178.1) at aa:bb:cc:dd:ee:ff")
      const match = line.match(/(\d{1,3}(?:\.\d{1,3}){3})\)?\s+(?:at\s+)?([0-9a-fA-F:-]{17})/);
      if (match) addEntry(match[1], match[2]);
    }
  } catch {
    // ignore ARP read failure
  }
  return map;
}

async function pingHost(ip: string): Promise<{ alive: boolean; latencyMs?: number }> {
  const start = performance.now();
  const cmd =
    process.platform === 'win32'
      ? `ping -n 1 -w 350 ${ip}`
      : `ping -c 1 -W 1 ${ip}`;
  try {
    await execAsync(cmd, { timeout: 1400 });
    return { alive: true, latencyMs: Math.max(1, Math.round(performance.now() - start)) };
  } catch {
    return { alive: false };
  }
}

async function detectGatewayIp(): Promise<string | undefined> {
  try {
    const cmd = process.platform === 'win32'
      ? 'powershell -NoProfile -Command "(Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).NextHop"'
      : 'ip route show default';
    const { stdout } = await execAsync(cmd, { timeout: 2500 });
    const match = stdout.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
    return match?.[1];
  } catch {
    return undefined;
  }
}

function checkTcpPort(ip: string, port: number, timeoutMs = 420): Promise<{ open: boolean; latencyMs: number }> {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = new net.Socket();
    let settled = false;
    const done = (open: boolean) => {
      if (settled) return;
      settled = true;
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      socket.destroy();
      resolve({ open, latencyMs });
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done(true));
    socket.on('timeout', () => done(false));
    socket.on('error', () => done(false));
    socket.connect(port, ip);
  });
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function run() {
    while (index < items.length) {
      const current = index++;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => run());
  await Promise.all(workers);
  return results;
}

function probeHttpEndpoint(ip: string, port: number, preferHttps: boolean, timeoutMs = 1500): Promise<HttpProbeResult> {
  const protocol: 'http' | 'https' = preferHttps ? 'https' : 'http';
  const client = preferHttps ? https : http;
  const start = performance.now();

  return new Promise((resolve) => {
    const req = client.request(
      {
        host: ip,
        port,
        path: '/',
        method: 'GET',
        timeout: timeoutMs,
        rejectUnauthorized: false,
        headers: {
          'User-Agent': 'OneHome/2.0',
          Accept: 'text/html,application/json,*/*',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          if (total < 24576) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          const titleMatch = body.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
          const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
          const serverHeader = typeof res.headers['server'] === 'string' ? res.headers['server'] : undefined;
          const contentType = typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : undefined;
          const authHeader = typeof res.headers['www-authenticate'] === 'string' ? res.headers['www-authenticate'] : undefined;
          const upgrade = typeof res.headers['upgrade'] === 'string' ? res.headers['upgrade'] : '';
          const websocketCapable =
            upgrade.toLowerCase().includes('websocket') ||
            body.includes('/api/websocket') ||
            body.includes('socket.io') ||
            port === 8123 ||
            port === 8080;

          resolve({
            reachable: true,
            protocol,
            statusCode: res.statusCode,
            contentType,
            title,
            serverHeader,
            authHeader,
            bodySnippet: body.slice(0, 2000),
            responseTimeMs: Math.max(1, Math.round(performance.now() - start)),
            websocketCapable,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, protocol, responseTimeMs: timeoutMs });
    });

    req.on('error', () => {
      resolve({ reachable: false, protocol, responseTimeMs: timeoutMs });
    });

    req.end();
  });
}

async function fetchJsonFast<T>(url: string, timeoutMs = 1100): Promise<T | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function classifyHttpApp(
  port: number,
  probe: HttpProbeResult,
  hostname?: string,
  vendor?: string
): { name: string; kind: ServiceKind; appSignature?: string; tags: string[] } {
  const hay = `${probe.title ?? ''} ${probe.serverHeader ?? ''} ${probe.authHeader ?? ''} ${probe.bodySnippet ?? ''} ${hostname ?? ''} ${vendor ?? ''}`.toLowerCase();

  if (port === 8123 || hay.includes('home assistant')) {
    return { name: 'Home Assistant', kind: 'dashboard', appSignature: 'Home Assistant', tags: ['smarthome', 'dashboard', 'websocket'] };
  }
  if (hay.includes('fritz!box') || hay.includes('avm')) {
    return { name: probe.title || 'FRITZ!Box', kind: 'router', appSignature: 'FRITZ!Box OS', tags: ['router', 'mesh', 'network'] };
  }
  if (port === 8443 && (hay.includes('unifi') || hay.includes('ubiquiti'))) {
    return { name: 'UniFi Network', kind: 'dashboard', appSignature: 'Ubiquiti UniFi', tags: ['network', 'dashboard', 'wifi'] };
  }
  if (port === 8006 || hay.includes('proxmox')) {
    return { name: 'Proxmox VE', kind: 'dashboard', appSignature: 'Proxmox VE', tags: ['hypervisor', 'homelab', 'dashboard'] };
  }
  if (hay.includes('grafana')) {
    return { name: 'Grafana', kind: 'monitoring', appSignature: 'Grafana', tags: ['metrics', 'dashboard'] };
  }
  if (hay.includes('pi-hole') || hay.includes('pihole')) {
    return { name: 'Pi-hole DNS', kind: 'network', appSignature: 'Pi-hole', tags: ['dns', 'adblock', 'dashboard'] };
  }
  if (hay.includes('adguard')) {
    return { name: 'AdGuard Home', kind: 'network', appSignature: 'AdGuard Home', tags: ['dns', 'adblock', 'dashboard'] };
  }
  if (port === 9000 || port === 9443 || hay.includes('portainer')) {
    return { name: 'Portainer', kind: 'dashboard', appSignature: 'Portainer', tags: ['docker', 'containers', 'dashboard'] };
  }
  if (port === 8096 || hay.includes('jellyfin')) {
    return { name: 'Jellyfin', kind: 'media', appSignature: 'Jellyfin', tags: ['media', 'streaming'] };
  }
  if (port === 32400 || hay.includes('plex')) {
    return { name: 'Plex Media Server', kind: 'media', appSignature: 'Plex', tags: ['media', 'streaming'] };
  }
  if (port === 5000 || port === 5001 || hay.includes('synology') || hay.includes('diskstation')) {
    return { name: 'Synology DSM', kind: 'storage', appSignature: 'Synology DSM', tags: ['nas', 'storage', 'dashboard'] };
  }
  if (hay.includes('truenas')) {
    return { name: 'TrueNAS', kind: 'storage', appSignature: 'TrueNAS', tags: ['nas', 'zfs', 'dashboard'] };
  }
  if (hay.includes('zigbee2mqtt')) {
    return { name: 'Zigbee2MQTT', kind: 'smarthome', appSignature: 'Zigbee2MQTT', tags: ['zigbee', 'mqtt', 'dashboard'] };
  }
  if (port === 6052 || hay.includes('esphome')) {
    return { name: 'ESPHome', kind: 'smarthome', appSignature: 'ESPHome', tags: ['esp', 'smarthome'] };
  }
  if (hay.includes('shelly')) {
    return { name: probe.title || 'Shelly Device UI', kind: 'smarthome', appSignature: 'Shelly', tags: ['smarthome', 'relay'] };
  }
  if (hay.includes('tasmota')) {
    return { name: probe.title || 'Tasmota Web UI', kind: 'smarthome', appSignature: 'Tasmota', tags: ['smarthome', 'mqtt'] };
  }
  if (hay.includes('nextcloud')) {
    return { name: 'Nextcloud', kind: 'calendar', appSignature: 'Nextcloud', tags: ['caldav', 'files', 'dashboard'] };
  }
  if (port === 5232 || hay.includes('radicale') || hay.includes('baikal')) {
    return { name: 'CalDAV Server', kind: 'calendar', appSignature: 'Radicale/CalDAV', tags: ['caldav', 'calendar'] };
  }
  if (hay.includes('uptime kuma')) {
    return { name: 'Uptime Kuma', kind: 'monitoring', appSignature: 'Uptime Kuma', tags: ['monitoring', 'dashboard'] };
  }
  if (port === 9090 || hay.includes('prometheus') || hay.includes('cockpit')) {
    return { name: probe.title || 'Monitoring / Cockpit', kind: 'monitoring', appSignature: probe.title || 'Prometheus/Cockpit', tags: ['monitoring', 'dashboard'] };
  }
  if (hay.includes('octoprint') || hay.includes('mainsail') || hay.includes('fluidd')) {
    return { name: probe.title || '3D Printer UI', kind: 'dashboard', appSignature: '3D Print Dashboard', tags: ['printer', 'dashboard'] };
  }

  const label = probe.title || hostname || `Web Service :${port}`;
  const isDash = port === 3000 || port === 8080 || port === 8443 || port === 8888;
  return {
    name: label,
    kind: isDash ? 'dashboard' : 'webservice',
    appSignature: probe.serverHeader,
    tags: probe.websocketCapable ? ['http', 'websocket'] : ['http'],
  };
}

function inferCategory(params: {
  ip: string;
  gatewayIp?: string;
  vendorCategory?: DeviceCategory;
  hostname?: string;
  mdnsServices: string[];
  openPorts: number[];
  ssdpServer?: string;
  ssdpFriendly?: string;
}): DeviceCategory {
  if (params.ip === params.gatewayIp) return 'router';
  if (params.vendorCategory) return params.vendorCategory;

  const text = `${params.hostname ?? ''} ${params.mdnsServices.join(' ')} ${params.ssdpServer ?? ''} ${params.ssdpFriendly ?? ''}`.toLowerCase();
  if (text.includes('fritz') || text.includes('gateway') || text.includes('router')) return 'router';
  if (text.includes('unifi') || text.includes('repeater') || text.includes('ap-')) return 'switch_ap';
  if (
    text.includes('home-assistant') ||
    text.includes('esphome') ||
    text.includes('_hap.') ||
    text.includes('_matter.') ||
    text.includes('_hue.') ||
    text.includes('shelly') ||
    text.includes('tasmota') ||
    params.openPorts.includes(8123) ||
    params.openPorts.includes(1883)
  ) {
    return 'smarthome';
  }
  if (text.includes('googlecast') || text.includes('sonos') || text.includes('plex') || text.includes('jellyfin') || text.includes('tv')) {
    return 'media';
  }
  if (text.includes('ipp') || text.includes('printer') || params.openPorts.includes(631)) return 'printer';
  if (
    params.openPorts.includes(8006) ||
    params.openPorts.includes(5000) ||
    params.openPorts.includes(5001) ||
    params.openPorts.includes(22) ||
    text.includes('nas') ||
    text.includes('proxmox') ||
    text.includes('synology') ||
    text.includes('server')
  ) {
    return 'server_nas';
  }
  if (params.openPorts.includes(445)) return 'computer';
  return 'unknown';
}

export async function runLanDiscovery(
  settings: IntegrationSettings,
  onProgress: (partial: Partial<ScanProgress>) => void
): Promise<DiscoveryOutput> {
  // Test-only: saving settings starts a refresh, which would sweep the real network from an isolated
  // instance and stall the requests that follow
  if (process.env.ONEHOME_DISABLE_LAN_SCAN === '1') {
    return { devices: [], services: [], smartHomeFromLan: [], warnings: [] };
  }

  const warnings: string[] = [];
  const gatewayIp = await detectGatewayIp();
  const netInfo = detectLocalNetwork(gatewayIp);

  const customParsed = parseCidr(settings.customSubnet);
  const targetCidr = customParsed ?? netInfo.parsedCidr;
  const subnetCidr = targetCidr?.cidr;

  onProgress({
    phase: 'Querying mDNS, SSDP, and ARP table',
    percent: 15,
    localIp: netInfo.localIp,
    gatewayIp,
    subnet: subnetCidr,
  });

  const [arpInitial, mdnsMap, ssdpMap] = await Promise.all([
    readArpTable(),
    discoverMdns(2000),
    discoverSsdp(1800),
  ]);

  // Quick subnet sweep on common ports so silent hosts respond and populate ARP
  const activeHosts = new Map<string, { latencyMs?: number; openPorts: Set<number>; methods: Set<DiscoveryMethod> }>();

  const ensureHost = (ip: string, method: DiscoveryMethod) => {
    if (targetCidr && !isIpInCidr(ip, targetCidr)) {
      return undefined;
    }
    let entry = activeHosts.get(ip);
    if (!entry) {
      entry = { openPorts: new Set<number>(), methods: new Set<DiscoveryMethod>() };
      activeHosts.set(ip, entry);
    }
    entry.methods.add(method);
    return entry;
  };

  for (const ip of arpInitial.keys()) ensureHost(ip, 'arp');
  for (const ip of mdnsMap.keys()) ensureHost(ip, 'mdns');
  for (const ip of ssdpMap.keys()) ensureHost(ip, 'ssdp');
  if (netInfo.localIp) ensureHost(netInfo.localIp, 'arp');
  if (gatewayIp) ensureHost(gatewayIp, 'arp');

  if (targetCidr) {
    onProgress({ phase: `Sweeping ${targetCidr.cidr} via ICMP ping & TCP probes`, percent: 35 });
    const subnetIps = enumerateSweepIps(targetCidr, netInfo.localIp);

    // Fast ICMP ping sweep wakes silent mobile/IoT hosts and populates kernel ARP cache
    await mapWithConcurrency(subnetIps, 48, async (ip) => {
      const ping = await pingHost(ip);
      if (ping.alive) {
        const h = ensureHost(ip, 'arp');
        if (h && ping.latencyMs !== undefined) {
          h.latencyMs = h.latencyMs ? Math.min(h.latencyMs, ping.latencyMs) : ping.latencyMs;
        }
      }
    });

    const sweepPairs: Array<{ ip: string; port: number }> = [];
    for (const ip of subnetIps) {
      for (const port of [80, 443, 8123]) {
        sweepPairs.push({ ip, port });
      }
    }
    await mapWithConcurrency(sweepPairs, 64, async ({ ip, port }) => {
      const res = await checkTcpPort(ip, port, 240);
      if (res.open) {
        const h = ensureHost(ip, 'portscan');
        if (h) {
          h.openPorts.add(port);
          h.latencyMs = h.latencyMs ? Math.min(h.latencyMs, res.latencyMs) : res.latencyMs;
        }
      }
    });
  } else {
    warnings.push('Could not auto-detect a physical private IPv4 LAN subnet; scanned ARP/mDNS/SSDP only.');
  }

  // Re-read ARP after sweep
  const arpFinal = await readArpTable();
  for (const ip of arpFinal.keys()) ensureHost(ip, 'arp');

  onProgress({
    phase: `Scanning ${activeHosts.size} hosts for services & smart home endpoints`,
    percent: 60,
  });

  const targetPorts = settings.scanPorts.length ? settings.scanPorts : [80, 443, 8123, 8080, 22];
  const hostIps = Array.from(activeHosts.keys());
  const portJobs: Array<{ ip: string; port: number }> = [];
  for (const ip of hostIps) {
    const host = activeHosts.get(ip)!;
    for (const port of targetPorts) {
      if (!host.openPorts.has(port)) portJobs.push({ ip, port });
    }
  }

  await mapWithConcurrency(portJobs, 48, async ({ ip, port }) => {
    const r = await checkTcpPort(ip, port, 340);
    if (r.open) {
      const host = activeHosts.get(ip)!;
      host.openPorts.add(port);
      host.methods.add('portscan');
      host.latencyMs = host.latencyMs ? Math.min(host.latencyMs, r.latencyMs) : r.latencyMs;
    }
  });

  onProgress({ phase: 'Fingerprinting HTTP/WebSocket dashboards & smart home devices', percent: 80 });

  const now = new Date().toISOString();
  const devices: NetworkDevice[] = [];
  const services: WebService[] = [];
  const smartHomeFromLan: SmartHomeEntity[] = [];

  await mapWithConcurrency(hostIps, 16, async (ip) => {
    const host = activeHosts.get(ip)!;
    const mac = arpFinal.get(ip) ?? arpInitial.get(ip);
    const oui = lookupVendor(mac);
    const mdns = mdnsMap.get(ip);
    const ssdp = ssdpMap.get(ip);
    const openPorts = Array.from(host.openPorts).sort((a, b) => a - b);

    let hostname = mdns?.hostname || ssdp?.info.friendlyName;
    if (!hostname) {
      try {
        const ptr = await Promise.race([
          dns.reverse(ip),
          new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 350)),
        ]);
        if (ptr[0]) hostname = ptr[0];
      } catch {
        // ignore reverse DNS failures
      }
    }

    const mdnsServices = mdns?.services ?? [];
    const category = inferCategory({
      ip,
      gatewayIp,
      vendorCategory: oui?.category,
      hostname,
      mdnsServices,
      openPorts,
      ssdpServer: ssdp?.info.server,
      ssdpFriendly: ssdp?.info.friendlyName,
    });

    devices.push({
      id: `dev-${ip}`,
      ip,
      mac,
      hostname,
      vendor: oui?.vendor || ssdp?.info.manufacturer,
      category,
      status: 'online',
      latencyMs: host.latencyMs,
      openPorts,
      discoveryMethods: Array.from(host.methods),
      mdnsServices,
      ssdpInfo: ssdp?.info,
      isGateway: ip === gatewayIp,
      isLocalHost: ip === netInfo.localIp,
      lastSeen: now,
    });

    // Probe open HTTP/HTTPS ports for Web Services & Dashboards
    const webPorts = openPorts.filter((p) => HTTP_PORTS.has(p));
    for (const port of webPorts) {
      let probe = await probeHttpEndpoint(ip, port, HTTPS_PORTS.has(port), 1200);
      if (!probe.reachable && HTTPS_PORTS.has(port)) {
        probe = await probeHttpEndpoint(ip, port, false, 1000);
      }
      if (!probe.reachable && !HTTPS_PORTS.has(port) && port === 8080) {
        // leave http
      }
      if (!probe.reachable) continue;
      // Skip SOAP/UPnP/API-only machine endpoints (e.g. "SOAP-ENV:Client HTTP GET method not implemented")
      if (isNonBrowserEndpoint(probe, port, oui?.vendor)) continue;

      const classified = classifyHttpApp(port, probe, hostname, oui?.vendor);
      const url = `${probe.protocol}://${ip}${port === 80 || port === 443 ? '' : `:${port}`}`;
      services.push({
        id: `svc-${ip}-${port}`,
        name: classified.name,
        url,
        ip,
        port,
        protocol: probe.protocol,
        kind: classified.kind,
        appSignature: classified.appSignature,
        status: probe.statusCode === 401 || probe.statusCode === 403 ? 'auth_required' : 'up',
        httpStatus: probe.statusCode,
        responseTimeMs: probe.responseTimeMs,
        title: probe.title,
        websocketCapable: probe.websocketCapable,
        tags: classified.tags,
        lastChecked: now,
      });

      // Auto-probe Shelly or Tasmota smart home endpoints if HTTP on port 80
      if (port === 80) {
        const bodyLower = (probe.bodySnippet ?? '').toLowerCase();
        if (bodyLower.includes('shelly') || oui?.vendor?.toLowerCase().includes('shelly') || mdnsServices.some((s) => s.includes('shelly'))) {
          const shellyInfo = await fetchJsonFast<{ type?: string; name?: string; mac?: string }>(`http://${ip}/shelly`, 900);
          if (shellyInfo) {
            const gen2 = await fetchJsonFast<{ switch0?: { output?: boolean; apower?: number }; 'switch:0'?: { output?: boolean; apower?: number } }>(
              `http://${ip}/rpc/Shelly.GetStatus`,
              900
            );
            const sw = gen2?.['switch:0'] ?? gen2?.switch0;
            smartHomeFromLan.push({
              id: `shelly-${ip}`,
              name: shellyInfo.name || hostname || `Shelly (${ip})`,
              source: 'shelly',
              domain: 'switch',
              room: 'LAN Discovered',
              state: sw ? (sw.output ? 'on' : 'off') : 'online',
              numericValue: sw?.apower,
              unit: sw?.apower !== undefined ? 'W' : undefined,
              attributes: {
                model: shellyInfo.type ?? 'Shelly',
                ip,
                powerW: sw?.apower ?? null,
              },
              deviceIp: ip,
              controllable: true,
              lastUpdated: now,
            });
          }
        } else if (bodyLower.includes('tasmota')) {
          const tasmota = await fetchJsonFast<{ Status?: { DeviceName?: string; Power?: number }; StatusSNS?: { ENERGY?: { Power?: number } } }>(
            `http://${ip}/cm?cmnd=Status%200`,
            900
          );
          if (tasmota) {
            const pwr = tasmota.Status?.Power;
            smartHomeFromLan.push({
              id: `tasmota-${ip}`,
              name: tasmota.Status?.DeviceName || hostname || `Tasmota (${ip})`,
              source: 'tasmota',
              domain: 'switch',
              room: 'LAN Discovered',
              state: pwr === 1 ? 'on' : pwr === 0 ? 'off' : 'online',
              numericValue: tasmota.StatusSNS?.ENERGY?.Power,
              unit: tasmota.StatusSNS?.ENERGY?.Power !== undefined ? 'W' : undefined,
              attributes: { ip },
              deviceIp: ip,
              controllable: true,
              lastUpdated: now,
            });
          }
        }
      }
    }

    // Add passive smart home controllers/hubs & entities discovered via mDNS/ports/vendor if not already added
    const lowerHostVendor = `${hostname ?? ''} ${oui?.vendor ?? ''}`.toLowerCase();
    const isBoschController =
      openPorts.includes(8444) ||
      openPorts.includes(8446) ||
      lowerHostVendor.includes('bosch smart home') ||
      (lowerHostVendor.includes('bosch') && (lowerHostVendor.includes('shc') || lowerHostVendor.includes('controller')));
    const isHueBridge =
      mdnsServices.some((s) => s.includes('_hue')) ||
      (lowerHostVendor.includes('philips hue') || lowerHostVendor.includes('signify'));
    const isHomeAssistant =
      mdnsServices.some((s) => s.includes('_home-assistant')) ||
      openPorts.includes(8123) ||
      lowerHostVendor.includes('homeassistant');
    const isMatterOrHapHub = mdnsServices.some(
      (s) => s.includes('_matter.') || s.includes('_matterc.') || s.includes('_hap.')
    );
    const isZigbeeOrHomematicHub =
      lowerHostVendor.includes('homematic') ||
      lowerHostVendor.includes('ccu3') ||
      lowerHostVendor.includes('zigbee') ||
      lowerHostVendor.includes('deconz') ||
      lowerHostVendor.includes('conbee') ||
      lowerHostVendor.includes('aqara') ||
      lowerHostVendor.includes('tado') ||
      lowerHostVendor.includes('tradfri') ||
      lowerHostVendor.includes('dirigera');
    const isSmartMdns = mdnsServices.some((s) =>
      ['_esphomelib.', '_hap.', '_matter.', '_hue.', '_home-assistant.'].some((p) => s.includes(p))
    );

    if (
      (isBoschController || isHueBridge || isHomeAssistant || isMatterOrHapHub || isZigbeeOrHomematicHub || isSmartMdns) &&
      !smartHomeFromLan.some((e) => e.deviceIp === ip)
    ) {
      const source = isBoschController
        ? 'bosch'
        : isHomeAssistant
          ? 'home_assistant'
          : isHueBridge
            ? 'hue'
            : mdnsServices.some((s) => s.includes('_esphome'))
              ? 'esphome'
              : isMatterOrHapHub
                ? 'matter'
                : lowerHostVendor.includes('zigbee')
                  ? 'zigbee2mqtt'
                  : 'mdns';
      const isHub =
        isBoschController ||
        isHomeAssistant ||
        isHueBridge ||
        isMatterOrHapHub ||
        isZigbeeOrHomematicHub;
      const defaultName = isBoschController
        ? hostname || `Bosch Smart Home Controller (${ip})`
        : isHueBridge
          ? hostname || `Philips Hue Bridge (${ip})`
          : isHomeAssistant
            ? hostname || `Home Assistant (${ip})`
            : hostname || oui?.vendor || `Smart Controller (${ip})`;
      smartHomeFromLan.push({
        id: `hub-lan-${source}-${ip}`,
        name: defaultName,
        source,
        domain: isHub ? 'hub' : 'switch',
        room: 'Bridges & Hubs',
        state: 'online',
        attributes: {
          ip,
          vendor: oui?.vendor ?? '',
          services: mdnsServices.slice(0, 3).join(', '),
          ...mdns?.txt,
        },
        deviceIp: ip,
        controllable: false,
        lastUpdated: now,
      });
    }
  });

  // Sort devices cleanly by IP octet
  devices.sort((a, b) => {
    const pa = a.ip.split('.').map(Number);
    const pb = b.ip.split('.').map(Number);
    for (let i = 0; i < 4; i++) {
      if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
    }
    return 0;
  });

  services.sort((a, b) => a.name.localeCompare(b.name));

  return {
    devices,
    services,
    smartHomeFromLan,
    localIp: netInfo.localIp,
    gatewayIp,
    subnet: subnetCidr,
    warnings,
  };
}
