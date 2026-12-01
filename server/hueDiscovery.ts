import type { DiscoveredHueBridge, NetworkDevice } from '../shared/types.js';
import { discoverMdns, discoverSsdp } from './mdnsSsdp.js';

interface HueBridgeConfigResponse {
  name?: string;
  bridgeid?: string;
  modelid?: string;
  swversion?: string;
  apiversion?: string;
}

interface MeetHueDiscoveryEntry {
  id?: string;
  internalipaddress?: string;
  port?: number;
}

export async function probeHueBridgeConfig(
  ip: string,
  source: DiscoveredHueBridge['source'] = 'lan',
  timeoutMs = 1200
): Promise<DiscoveredHueBridge | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`http://${ip}/api/0/config`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const cfg = (await res.json()) as HueBridgeConfigResponse;
    if (!cfg || (!cfg.bridgeid && !cfg.modelid && !cfg.apiversion)) return null;
    return {
      id: cfg.bridgeid || ip,
      ip,
      name: cfg.name || `Philips Hue (${ip})`,
      modelId: cfg.modelid,
      apiVersion: cfg.apiversion,
      swVersion: cfg.swversion,
      source,
    };
  } catch {
    return null;
  }
}

export async function discoverHueBridges(
  knownDevices: NetworkDevice[] = [],
  existingBridgeIp?: string
): Promise<DiscoveredHueBridge[]> {
  const candidates = new Map<string, DiscoveredHueBridge['source']>();

  if (existingBridgeIp && /^\d{1,3}(\.\d{1,3}){3}$/.test(existingBridgeIp.trim())) {
    candidates.set(existingBridgeIp.trim(), 'lan');
  }

  for (const dev of knownDevices) {
    const hay = `${dev.vendor ?? ''} ${dev.hostname ?? ''} ${dev.mdnsServices.join(' ')} ${dev.ssdpInfo?.manufacturer ?? ''} ${dev.ssdpInfo?.friendlyName ?? ''} ${dev.ssdpInfo?.modelName ?? ''}`.toLowerCase();
    if (hay.includes('hue') || hay.includes('signify') || hay.includes('philips')) {
      candidates.set(dev.ip, dev.mdnsServices.some((s) => s.includes('_hue')) ? 'mdns' : 'lan');
    }
  }

  // Run fast mDNS, SSDP, and official meetHue cloud N-UPnP discovery in parallel
  const [mdnsRes, ssdpRes, meetHueRes] = await Promise.all([
    discoverMdns(1400).catch(() => new Map()),
    discoverSsdp(1400).catch(() => new Map()),
    (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1600);
        const r = await fetch('https://discovery.meethue.com/', { signal: controller.signal });
        clearTimeout(timer);
        if (!r.ok) return [] as MeetHueDiscoveryEntry[];
        const data = (await r.json()) as MeetHueDiscoveryEntry[];
        return Array.isArray(data) ? data : [];
      } catch {
        return [] as MeetHueDiscoveryEntry[];
      }
    })(),
  ]);

  for (const [ip, hit] of mdnsRes.entries()) {
    const svcs = hit.services.join(' ').toLowerCase();
    if (svcs.includes('_hue') || (hit.hostname ?? '').toLowerCase().includes('hue')) {
      candidates.set(ip, 'mdns');
    }
  }

  for (const [ip, hit] of ssdpRes.entries()) {
    const hay = `${hit.info.manufacturer ?? ''} ${hit.info.friendlyName ?? ''} ${hit.info.modelName ?? ''} ${hit.info.server ?? ''}`.toLowerCase();
    if (hay.includes('hue') || hay.includes('signify') || hay.includes('ipbridge')) {
      if (!candidates.has(ip)) candidates.set(ip, 'ssdp');
    }
  }

  for (const entry of meetHueRes) {
    if (entry.internalipaddress && !candidates.has(entry.internalipaddress)) {
      candidates.set(entry.internalipaddress, 'meethue');
    }
  }

  // Verify each candidate via HTTP /api/0/config
  const verified: DiscoveredHueBridge[] = [];
  await Promise.all(
    Array.from(candidates.entries()).map(async ([ip, source]) => {
      const probed = await probeHueBridgeConfig(ip, source);
      if (probed) {
        verified.push(probed);
      } else if (source === 'mdns' || source === 'ssdp' || source === 'meethue') {
        const mh = meetHueRes.find((m) => m.internalipaddress === ip);
        verified.push({
          id: mh?.id || ip,
          ip,
          name: `Philips Hue Bridge (${ip})`,
          source,
        });
      }
    })
  );

  return verified.sort((a, b) => a.ip.localeCompare(b.ip));
}

export interface HuePairAttemptResult {
  status: 'paired' | 'link_button_not_pressed' | 'error';
  apiKey?: string;
  message: string;
}

export async function attemptHuePairing(bridgeIp: string): Promise<HuePairAttemptResult> {
  const cleanIp = bridgeIp.trim();
  if (!cleanIp) {
    return { status: 'error', message: 'Bridge IP is required.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`http://${cleanIp}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devicetype: 'network_pulse#hub' }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { status: 'error', message: `Hue Bridge returned HTTP ${res.status}` };
    }

    const payload = (await res.json()) as Array<{
      success?: { username?: string };
      error?: { type?: number; description?: string };
    }>;

    const first = Array.isArray(payload) ? payload[0] : undefined;
    if (first?.success?.username) {
      return {
        status: 'paired',
        apiKey: first.success.username,
        message: 'Philips Hue Bridge paired successfully!',
      };
    }

    if (first?.error?.type === 101) {
      return {
        status: 'link_button_not_pressed',
        message: 'Waiting for you to press the physical Link button on the Hue Bridge...',
      };
    }

    return {
      status: 'error',
      message: first?.error?.description || 'Unexpected response from Hue Bridge',
    };
  } catch (err) {
    return {
      status: 'error',
      message: `Could not reach Hue Bridge at ${cleanIp}: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}
