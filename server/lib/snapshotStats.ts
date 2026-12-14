/** Pure derivations for the live network snapshot. */
import type { IntegrationSettings } from '../../shared/types.js';
import { type NetworkDevice, type NetworkSnapshot, type WebService } from '../../shared/types.js';

export function computeStats(data: Omit<NetworkSnapshot, 'stats'>): NetworkSnapshot['stats'] {
  const onlineDevices = data.devices.filter((d) => d.status === 'online').length;
  const untrustedDevices = data.devices.filter((d) => d.mac && !d.trusted).length;
  const activeLights = data.smartHome.filter((e) => e.domain === 'light' && e.state === 'on').length;
  const powerDrawW = Math.round(
    data.smartHome
      .filter((e) => e.unit === 'W' && e.domain !== 'energy' && typeof e.numericValue === 'number')
      .reduce((acc, e) => acc + (e.numericValue ?? 0), 0)
  );
  const solarGenW = Math.round(
    data.smartHome
      .filter((e) => e.domain === 'energy' && e.unit === 'W' && typeof e.numericValue === 'number')
      .reduce((acc, e) => acc + (e.numericValue ?? 0), 0)
  );
  const dashboardsCount = data.services.filter((s) =>
    ['dashboard', 'monitoring', 'router', 'storage'].includes(s.kind)
  ).length;
  const latencies = data.devices.map((d) => d.latencyMs).filter((v): v is number => typeof v === 'number');
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
    : 0;
  const now = Date.now();
  const upcomingEventsCount = data.calendarEvents.filter((e) => new Date(e.end).getTime() >= now).length;

  return {
    totalDevices: data.devices.length,
    onlineDevices,
    untrustedDevices,
    smartHomeCount: data.smartHome.length,
    activeLights,
    powerDrawW,
    solarGenW,
    dashboardsCount,
    webServicesCount: data.services.length,
    upcomingEventsCount,
    avgLatencyMs,
  };
}

export function getDeviceOverrideKey(d: Pick<NetworkDevice, 'mac' | 'ip'>): string {
  return d.mac ? d.mac.toUpperCase() : d.ip;
}

export function applyTrustedFlags(devices: NetworkDevice[], settings: IntegrationSettings): NetworkDevice[] {
  const trustedSet = new Set(settings.trustedMacs.map((m) => m.toUpperCase()));
  const overrides = settings.deviceOverrides ?? {};
  return devices.map((d) => {
    const ov = overrides[getDeviceOverrideKey(d)] ?? overrides[d.ip];
    return {
      ...d,
      category: ov?.category ?? d.category,
      hostname: ov?.customName?.trim() ? ov.customName.trim() : d.hostname,
      trusted: d.isLocalHost || d.isGateway || (d.mac ? trustedSet.has(d.mac.toUpperCase()) : true),
    };
  });
}

export function deduplicateServicesByIp(
  services: WebService[],
  customUrls: Set<string> = new Set()
): WebService[] {
  const byIp = new Map<string, WebService[]>();
  for (const s of services) {
    const key = (s.ip || s.url).trim();
    const list = byIp.get(key) ?? [];
    list.push(s);
    byIp.set(key, list);
  }

  const result: WebService[] = [];
  for (const group of byIp.values()) {
    const hasPort80 = group.some((s) => s.port === 80);
    const port443 = group.find((s) => s.port === 443 && s.protocol === 'https') ?? group.find((s) => s.port === 443);

    if (hasPort80 && port443) {
      // Both 80 and 443 exist on this IP: keep only 443 HTTPS (plus any explicitly user-pinned non-80 custom URL)
      result.push(port443);
      for (const s of group) {
        if (s.url !== port443.url && s.port !== 80 && customUrls.has(s.url)) {
          result.push(s);
        }
      }
      continue;
    }

    // Even without port 80, drop plain-HTTP duplicates when HTTPS counterpart exists on same IP (e.g. 8080 vs 443/8443, 5000 vs 5001)
    const httpsPorts = new Set(group.filter((s) => s.protocol === 'https').map((s) => s.port));
    const filtered = group.filter((s) => {
      if (customUrls.has(s.url)) return true;
      if (s.port === 80 && httpsPorts.has(443)) return false;
      if (s.port === 5000 && httpsPorts.has(5001)) return false;
      if (s.port === 9000 && httpsPorts.has(9443)) return false;
      if (s.port === 8080 && (httpsPorts.has(443) || httpsPorts.has(8443))) return false;
      return true;
    });
    result.push(...filtered);
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export function mergeServices(
  lanServices: WebService[],
  configured: WebService[],
  settings: IntegrationSettings
): WebService[] {
  const byUrl = new Map<string, WebService>();
  for (const s of lanServices) byUrl.set(s.url, s);
  for (const s of configured) {
    if (!byUrl.has(s.url)) byUrl.set(s.url, s);
  }
  const customUrls = new Set(settings.customServices.map((c) => c.url));
  return deduplicateServicesByIp(Array.from(byUrl.values()), customUrls);
}
