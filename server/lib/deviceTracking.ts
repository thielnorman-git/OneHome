/** Merges scan results with known and manual devices. */
import { type NetworkDevice } from '../../shared/types.js';
import { isIpInCidr, parseCidr } from '../discovery.js';
import { saveHubData } from '../hubStore.js';
import { applyTrustedFlags } from './snapshotStats.js';
import { type AppContext } from '../context.js';

export function createDeviceTracking(ctx: AppContext) {
  const { state } = ctx;

  const OFFLINE_PRUNE_THRESHOLD_MS = 14 * 24 * 60 * 60 * 1000;

  async function mergeAndTrackDevices(
    discovered: NetworkDevice[],
    activeSubnetCidr?: string
  ): Promise<NetworkDevice[]> {
    const nowIso = new Date().toISOString();
    const known = { ...(state.hub.knownDevices ?? {}) };
    const manualList = state.hub.manualDevices ?? [];
    const ignoredSet = new Set(state.hub.ignoredDeviceIds ?? []);
    const byIp = new Map<string, NetworkDevice>();
    const activeCidr = parseCidr(activeSubnetCidr);
    let hubDirty = false;

    // Clear legacy deletedDeviceIds so previously deleted active devices are cleanly re-discovered
    const hadLegacyDeleted = (state.hub.deletedDeviceIds?.length ?? 0) > 0;
    if (hadLegacyDeleted) hubDirty = true;

    for (const dev of discovered) {
      if (activeCidr && !isIpInCidr(dev.ip, activeCidr)) {
        continue;
      }
      const macKey = dev.mac?.toUpperCase();
      if (ignoredSet.has(dev.id) || ignoredSet.has(dev.ip) || (macKey && ignoredSet.has(macKey))) {
        continue;
      }
      byIp.set(dev.ip, { ...dev, status: 'online' });
      const prev = known[dev.ip];
      if (!prev || prev.lastSeen !== dev.lastSeen || prev.hostname !== dev.hostname) {
        known[dev.ip] = {
          id: dev.id,
          ip: dev.ip,
          mac: dev.mac,
          hostname: dev.hostname,
          vendor: dev.vendor,
          category: dev.category,
          lastSeen: dev.lastSeen || nowIso,
        };
        hubDirty = true;
      }
    }

    // Merge manual devices (enrich online ones or include offline ones)
    for (const m of manualList) {
      if (activeCidr && !isIpInCidr(m.ip, activeCidr)) {
        continue;
      }
      const existing = byIp.get(m.ip);
      if (existing) {
        existing.hostname = existing.hostname || m.name;
        existing.category = m.category || existing.category;
        if (!existing.mac && m.mac) existing.mac = m.mac;
      } else {
        byIp.set(m.ip, {
          id: m.id,
          ip: m.ip,
          mac: m.mac,
          hostname: m.name,
          category: m.category,
          status: 'offline',
          openPorts: [],
          discoveryMethods: ['arp'],
          mdnsServices: [],
          lastSeen: m.addedAt,
        });
      }
    }

    // Include previously seen devices as offline until offline threshold expires or user cleans them up
    for (const [ip, rec] of Object.entries(known)) {
      if (activeCidr && !isIpInCidr(ip, activeCidr)) {
        // Purge stale scan entries from other/foreign subnets
        delete known[ip];
        hubDirty = true;
        continue;
      }
      const macKey = rec.mac?.toUpperCase();
      if (
        byIp.has(ip) ||
        ignoredSet.has(rec.id) ||
        ignoredSet.has(ip) ||
        (macKey && ignoredSet.has(macKey))
      ) {
        continue;
      }
      const ageMs = Date.now() - new Date(rec.lastSeen).getTime();
      if (Number.isFinite(ageMs) && ageMs > OFFLINE_PRUNE_THRESHOLD_MS) {
        delete known[ip];
        hubDirty = true;
        continue;
      }
      byIp.set(ip, {
        id: rec.id,
        ip: rec.ip,
        mac: rec.mac,
        hostname: rec.hostname,
        vendor: rec.vendor,
        category: rec.category,
        status: 'offline',
        openPorts: [],
        discoveryMethods: ['arp'],
        mdnsServices: [],
        lastSeen: rec.lastSeen,
      });
    }

    if (hubDirty) {
      state.hub = await saveHubData({
        ...state.hub,
        knownDevices: known,
        ...(hadLegacyDeleted ? { deletedDeviceIds: [] } : {}),
      });
    }

    const sorted = Array.from(byIp.values()).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'online' ? -1 : 1;
      return a.ip.localeCompare(b.ip, undefined, { numeric: true });
    });
    // User overrides and trust come last: they win over scanned, manual and remembered raw values
    return applyTrustedFlags(sorted, state.settings);
  }

  return {
    mergeAndTrackDevices,
  };
}
