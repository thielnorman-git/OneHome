import express from 'express';
import type { DeviceCategory, NetworkDevice } from '../../shared/types.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { isIpInCidr, parseCidr } from '../discovery.js';
import { saveHubData } from '../hubStore.js';
import { applyTrustedFlags, computeStats, getDeviceOverrideKey } from '../lib/snapshotStats.js';
import { logEvent } from '../logger.js';
import { sendWakeOnLan } from '../wol.js';

interface Deps {
  broadcastSnapshot: () => void;
  mergeAndTrackDevices: (discovered: NetworkDevice[], activeSubnetCidr?: string) => Promise<NetworkDevice[]>;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

/** Actions on single network devices: Wake-on-LAN, trust, overrides, manual entries and ignoring. */
export function createDevicesRouter(ctx: AppContext, deps: Deps) {
  const { state } = ctx;
  const { broadcastSnapshot, mergeAndTrackDevices, requireAdminProfile } = deps;
  const router = express.Router();

  router.post('/api/devices/:id/wol', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const device = state.snapshot.devices.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({ ok: false, error: 'Device not found' });
      return;
    }
    if (!device.mac) {
      res.status(400).json({ ok: false, error: 'Device has no known MAC address' });
      return;
    }
    try {
      await sendWakeOnLan(device.mac, device.ip);
      res.json({ ok: true, mac: device.mac });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'WoL failed' });
    }
  });

  router.post('/api/devices/:id/trust', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const device = state.snapshot.devices.find((d) => d.id === req.params.id);
    if (!device || !device.mac) {
      res.status(404).json({ ok: false, error: 'Device or MAC not found' });
      return;
    }
    const macUpper = device.mac.toUpperCase();
    const exists = state.settings.trustedMacs.some((m) => m.toUpperCase() === macUpper);
    const trustedMacs = exists
      ? state.settings.trustedMacs.filter((m) => m.toUpperCase() !== macUpper)
      : [...state.settings.trustedMacs, macUpper];

    state.settings = await saveSettings({ ...state.settings, trustedMacs });
    const updatedDevices = applyTrustedFlags(state.snapshot.devices, state.settings);
    const nextBase = { ...state.snapshot, devices: updatedDevices };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    res.json({ ok: true, trusted: !exists, snapshot: state.snapshot });
  });

  const VALID_DEVICE_CATEGORIES = new Set<DeviceCategory>([
    'router',
    'switch_ap',
    'server_nas',
    'smarthome',
    'computer',
    'mobile',
    'media',
    'printer',
    'iot',
    'system',
    'unknown',
  ]);

  router.patch('/api/devices/:id', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const device = state.snapshot.devices.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({ ok: false, error: 'Device not found' });
      return;
    }
    const { category, customName, reset } = (req.body ?? {}) as {
      category?: DeviceCategory;
      customName?: string;
      reset?: boolean;
    };
    if (category !== undefined && !VALID_DEVICE_CATEGORIES.has(category)) {
      res.status(400).json({ ok: false, error: 'Invalid device category' });
      return;
    }

    const key = getDeviceOverrideKey(device);
    const nextOverrides = { ...(state.settings.deviceOverrides ?? {}) };
    if (reset) {
      delete nextOverrides[key];
      delete nextOverrides[device.ip];
    } else {
      // A device that gained a MAC after it was edited still has its override under the IP
      const prev = nextOverrides[key] ?? nextOverrides[device.ip] ?? {};
      nextOverrides[key] = {
        category: category ?? prev.category ?? device.category,
        customName:
          customName !== undefined
            ? customName.trim() || undefined
            : prev.customName,
      };
    }

    state.settings = await saveSettings({ ...state.settings, deviceOverrides: nextOverrides });
    const updatedDevices = applyTrustedFlags(state.snapshot.devices, state.settings);
    const nextBase = { ...state.snapshot, devices: updatedDevices };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    logEvent('info', 'devices', `Updated device "${device.hostname || device.ip}" (${category ?? 'unchanged'})`);
    res.json({
      ok: true,
      device: updatedDevices.find((d) => d.id === device.id),
      snapshot: state.snapshot,
    });
  });

  router.post('/api/devices/manual', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as {
      name?: string;
      ip?: string;
      mac?: string;
      category?: NetworkDevice['category'];
    };
    const name = body.name?.trim();
    const ip = body.ip?.trim();
    if (!name || !ip || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
      res.status(400).json({ ok: false, error: 'Name und gültige IPv4-Adresse erforderlich.' });
      return;
    }
    // Devices outside the scanned subnet are filtered out of the list, so they are refused up front
    const subnet = parseCidr(state.snapshot.scan.subnet) ?? parseCidr(state.settings.customSubnet);
    if (subnet && !isIpInCidr(ip, subnet)) {
      res.status(400).json({
        ok: false,
        error: `Die IP ${ip} liegt außerhalb des gescannten Subnetzes ${subnet.cidr}.`,
      });
      return;
    }
    const id = `manual-${ip}`;
    const mac = body.mac?.trim() ? body.mac.trim().toUpperCase() : undefined;
    const category = body.category || 'unknown';
    const entry = { id, name, ip, mac, category, addedAt: new Date().toISOString() };

    // What is typed in now replaces an earlier rename or category of this address
    const knownMac = state.snapshot.devices.find((d) => d.ip === ip)?.mac?.toUpperCase();
    const staleKeys = [ip, mac, knownMac].filter(
      (k): k is string => Boolean(k && state.settings.deviceOverrides?.[k])
    );
    if (staleKeys.length > 0) {
      const nextOverrides = { ...state.settings.deviceOverrides };
      for (const k of staleKeys) delete nextOverrides[k];
      state.settings = await saveSettings({ ...state.settings, deviceOverrides: nextOverrides });
    }

    const nextManual = [
      ...(state.hub.manualDevices ?? []).filter((d) => d.ip !== ip && d.id !== id),
      entry,
    ];
    const nextIgnored = (state.hub.ignoredDeviceIds ?? []).filter(
      (x) => x !== id && x !== ip && x !== `dev-${ip}` && (!mac || x !== mac)
    );
    state.hub = await saveHubData({
      ...state.hub,
      manualDevices: nextManual,
      deletedDeviceIds: [],
      ignoredDeviceIds: nextIgnored,
    });

    const merged = await mergeAndTrackDevices(
      state.snapshot.devices.filter((d) => d.status === 'online'),
      state.snapshot.scan.subnet
    );
    state.snapshot = { ...state.snapshot, devices: merged, stats: computeStats({ ...state.snapshot, devices: merged }) };
    broadcastSnapshot();
    res.json({ ok: true, device: entry, devices: merged });
  });

  router.delete('/api/devices/:id', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const targetId = decodeURIComponent(req.params.id);
    const existing = state.snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
    const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
    const macKey = existing?.mac?.toUpperCase();

    // Normal delete removes the device completely (and clears any stale delete/ignore entry)
    // so the next LAN scan will re-discover it cleanly if it is still active on the network.
    const nextManual = (state.hub.manualDevices ?? []).filter(
      (d) => d.id !== targetId && d.ip !== ipKey
    );
    const nextKnown = { ...(state.hub.knownDevices ?? {}) };
    delete nextKnown[ipKey];
    const stripKeys = new Set([targetId, ipKey, `dev-${ipKey}`, `manual-${ipKey}`, ...(macKey ? [macKey] : [])]);
    const nextDeleted = (state.hub.deletedDeviceIds ?? []).filter((x) => !stripKeys.has(x));
    const nextIgnored = (state.hub.ignoredDeviceIds ?? []).filter((x) => !stripKeys.has(x));

    state.hub = await saveHubData({
      ...state.hub,
      manualDevices: nextManual,
      knownDevices: nextKnown,
      deletedDeviceIds: nextDeleted,
      ignoredDeviceIds: nextIgnored,
    });

    const nextDevices = state.snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
    state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
    broadcastSnapshot();
    res.json({ ok: true, devices: nextDevices });
  });

  router.get('/api/devices/ignored', (_req, res) => {
    res.json({ ok: true, ignored: state.hub.ignoredDeviceIds ?? [] });
  });

  router.post('/api/devices/:id/ignore', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const targetId = decodeURIComponent(req.params.id);
    const existing = state.snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
    const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
    const nextIgnored = Array.from(new Set([...(state.hub.ignoredDeviceIds ?? []), ipKey]));
    const nextKnown = { ...(state.hub.knownDevices ?? {}) };
    delete nextKnown[ipKey];

    state.hub = await saveHubData({
      ...state.hub,
      knownDevices: nextKnown,
      ignoredDeviceIds: nextIgnored,
    });

    const nextDevices = state.snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
    state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
    broadcastSnapshot();
    res.json({ ok: true, ignored: nextIgnored, devices: nextDevices });
  });

  router.post('/api/devices/unignore', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { id?: string };
    const nextIgnored = body.id
      ? (state.hub.ignoredDeviceIds ?? []).filter((x) => x !== body.id)
      : [];
    state.hub = await saveHubData({
      ...state.hub,
      ignoredDeviceIds: nextIgnored,
    });
    res.json({ ok: true, ignored: nextIgnored });
  });

  router.post('/api/devices/cleanup', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const offlineDevices = state.snapshot.devices.filter((d) => d.status === 'offline');
    const offlineIds = new Set(offlineDevices.map((d) => d.id));
    const offlineIps = new Set(offlineDevices.map((d) => d.ip));

    const nextKnown = { ...(state.hub.knownDevices ?? {}) };
    for (const ip of offlineIps) delete nextKnown[ip];
    const nextManual = (state.hub.manualDevices ?? []).filter((d) => !offlineIps.has(d.ip));

    state.hub = await saveHubData({
      ...state.hub,
      manualDevices: nextManual,
      knownDevices: nextKnown,
    });

    const nextDevices = state.snapshot.devices.filter((d) => !offlineIds.has(d.id));
    state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
    broadcastSnapshot();
    res.json({ ok: true, removedCount: offlineDevices.length, devices: nextDevices });
  });

  return router;
}
