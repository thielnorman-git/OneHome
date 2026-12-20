import { isIPv4 } from 'node:net';
import { isPrivateIpv4 } from '../discovery.js';
import express from 'express';
import type {
  FamilyProfile,
  IntegrationSettings,
  NetworkSnapshot,
  SmartHomeActionRequest,
} from '../../shared/types.js';
import { extractRequestSession, filterSnapshotForProfile, type SessionAuth } from '../profileStore.js';
import { activateHueScene } from '../integrations.js';
import { resolveRooms, sameRoom } from '../../shared/roomName.js';
import { filterSmartHomeForProfile, isSmartHomeRoomRestricted } from '../../shared/smartHomeRooms.js';
import { isSeedScene } from '../lib/seedSmartHome.js';
import { attemptHuePairing, discoverHueBridges } from '../hueDiscovery.js';
import { attemptBoschPairing, discoverBoschControllers } from '../boschSmartHome.js';
import { isRedactedOrEmptySecret } from '../configStore.js';
import type { HueResyncResult } from '../lib/hueLiveMonitor.js';
import { sanitizeSettingsForClient } from '../lib/settingsSanitize.js';

export interface SmartHomeRouterDeps {
  getSettings: () => IntegrationSettings;
  saveSettings: (next: IntegrationSettings) => Promise<IntegrationSettings>;
  getSnapshot: () => NetworkSnapshot;
  getProfiles: () => FamilyProfile[];
  sessionAuth: SessionAuth;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  requireSmartHomeAccess: (req: express.Request, res: express.Response) => boolean;
  performEntityActionOnSnapshot: (
    entityId: string,
    req: SmartHomeActionRequest
  ) => Promise<{ ok: boolean; newState?: string; error?: string }>;
  dimHueScene: (
    sceneId: string,
    percent: number
  ) => Promise<{ ok: boolean; count?: number; status?: number; error?: string }>;
  setBatteryReplaced: (entityId: string, replaced: boolean) => { ok: boolean; status?: number; error?: string };
  scheduleHueLiveRefresh: (delayMs?: number) => void;
  refreshHueLightsLive: () => Promise<boolean>;
  /** Full read of lamps and scenes from the bridge; `busy` while another run is going. */
  resyncHue: (reason: string) => Promise<HueResyncResult>;
  syncHueLiveMonitor: () => void;
  performFullRefresh: (force?: boolean) => Promise<void>;
  runAutomationPass: (forceRuleId?: string) => Promise<void>;
}

export function createSmartHomeRouter(deps: SmartHomeRouterDeps): express.Router {
  const router = express.Router();

  const roomConfig = () => ({
    aliases: deps.getSettings().dashboardPrefs?.roomNameAliases,
    roomless: deps.getSettings().roomlessDeviceRooms,
  });

  /** For members: the devices and scenes of their rooms. null = no room limit. */
  const roomScope = (req: express.Request) => {
    const session = extractRequestSession(req, deps.getProfiles(), deps.sessionAuth);
    if (!isSmartHomeRoomRestricted(session.profile, session.isAdmin)) return null;
    const snapshot = deps.getSnapshot();
    return filterSmartHomeForProfile(
      snapshot.smartHome,
      snapshot.hueScenes ?? [],
      roomConfig(),
      session.profile,
      session.isAdmin
    );
  };

  /** Answers 404 / 403 itself when a member addresses a device outside their rooms. */
  const allowsEntity = (req: express.Request, res: express.Response, entityId: string): boolean => {
    const scope = roomScope(req);
    if (!scope) return true;
    const known = deps.getSnapshot().smartHome.find((e) => e.id === entityId || e.entityId === entityId);
    if (!known) {
      res.status(404).json({ ok: false, error: 'Entity not found' });
      return false;
    }
    if (!scope.entities.includes(known)) {
      res.status(403).json({ ok: false, error: 'Dieser Raum ist für dein Profil nicht freigegeben.' });
      return false;
    }
    return true;
  };

  /** The snapshot as this client may see it; never send the unfiltered one to a profile. */
  const sessionSnapshot = (req: express.Request) => {
    const session = extractRequestSession(req, deps.getProfiles(), deps.sessionAuth);
    return filterSnapshotForProfile(deps.getSnapshot(), session.profile, session.isAdmin, roomConfig());
  };

  router.post('/api/smarthome/:id/toggle', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    if (!allowsEntity(req, res, req.params.id)) return;
    const result = await deps.performEntityActionOnSnapshot(req.params.id, { action: 'toggle' });
    if (!result.ok) {
      res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
      return;
    }
    res.json({
      ok: true,
      newState: result.newState,
      snapshot: sessionSnapshot(req),
    });
  });

  router.post('/api/smarthome/:id/action', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    if (!allowsEntity(req, res, req.params.id)) return;
    const body = req.body as SmartHomeActionRequest;
    const result = await deps.performEntityActionOnSnapshot(req.params.id, body);
    if (!result.ok) {
      res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
      return;
    }
    res.json({
      ok: true,
      newState: result.newState,
      snapshot: sessionSnapshot(req),
    });
  });

  const batteryRoute = (replaced: boolean) => (req: express.Request<{ id: string }>, res: express.Response) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    if (!allowsEntity(req, res, req.params.id)) return;
    const result = deps.setBatteryReplaced(req.params.id, replaced);
    if (!result.ok) {
      res.status(result.status ?? 400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, snapshot: sessionSnapshot(req) });
  };
  router.post('/api/smarthome/:id/battery-replaced', batteryRoute(true));
  router.delete('/api/smarthome/:id/battery-replaced', batteryRoute(false));

  router.post('/api/smarthome/room/:room/lights', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const room = decodeURIComponent(req.params.room);
    const { state, brightness } = req.body as { state?: 'on' | 'off'; brightness?: number };
    // Rooms as the view shows them: admin aliases, Hue/Bosch spellings merged, roomless devices placed
    const snapshot = deps.getSnapshot();
    const placed = resolveRooms(snapshot.smartHome, snapshot.hueScenes ?? [], roomConfig()).entities;
    const scope = roomScope(req);
    const allowedIds = scope ? new Set(scope.entities.map((e) => e.id)) : null;
    const inRoom = placed.filter((e) => room === 'ALL' || sameRoom(e.room, room));
    if (allowedIds && room !== 'ALL' && !inRoom.some((e) => allowedIds.has(e.id))) {
      res.status(403).json({ ok: false, error: 'Dieser Raum ist für dein Profil nicht freigegeben.' });
      return;
    }
    const targets = inRoom.filter(
      (e) => e.controllable && e.domain === 'light' && (!allowedIds || allowedIds.has(e.id))
    );
    for (const t of targets) {
      if (typeof brightness === 'number') {
        const clamped = Math.max(0, Math.min(100, Math.round(brightness)));
        await deps.performEntityActionOnSnapshot(
          t.id,
          clamped === 0 ? { action: 'turn_off' } : { action: 'set_brightness', value: clamped }
        );
      } else {
        const action = state === 'on' ? 'turn_on' : 'turn_off';
        await deps.performEntityActionOnSnapshot(t.id, { action });
      }
    }
    if (targets.some((t) => t.source === 'hue')) {
      deps.scheduleHueLiveRefresh(250);
    }
    res.json({
      ok: true,
      count: targets.length,
      snapshot: sessionSnapshot(req),
    });
  });

  router.post('/api/automations/:id/run', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    await deps.runAutomationPass(req.params.id);
    res.json({ ok: true, snapshot: deps.getSnapshot() });
  });

  // Discovery names addresses in the home network and probes them, like pairing: admin only
  router.get('/api/hue/discover', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const bridges = await discoverHueBridges(
      deps.getSnapshot().devices,
      deps.getSettings().hue.bridgeIp
    );
    res.json({ bridges });
  });

  router.post('/api/hue/pair', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const { bridgeIp } = req.body as { bridgeIp?: string };
    const currentSettings = deps.getSettings();
    const targetIp = (bridgeIp || currentSettings.hue.bridgeIp || '').trim();
    if (!targetIp) {
      res.status(400).json({ status: 'error', message: 'No Hue Bridge IP provided or discovered.' });
      return;
    }

    const result = await attemptHuePairing(targetIp);
    if (result.status === 'paired' && result.apiKey) {
      const next = await deps.saveSettings({
        ...currentSettings,
        hue: {
          enabled: true,
          bridgeIp: targetIp,
          apiKey: result.apiKey,
        },
      });
      deps.syncHueLiveMonitor();
      void deps.performFullRefresh(true);
      // The key is stored on the server; the client only learns that pairing worked
      res.json({
        status: 'paired',
        bridgeIp: targetIp,
        message: result.message,
        settings: sanitizeSettingsForClient(next, true),
      });
      return;
    }
    const { apiKey: _apiKey, ...rest } = result;
    res.json(rest);
  });

  // Reads lamps, rooms and scenes from the bridge again (what the EventStream does on every reconnect). Admin session
  // only; a second call while one is running is answered 409 instead of starting another.
  router.post('/api/integrations/hue/resync', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const result = await deps.resyncHue('manual');
    if (result.ok) {
      res.json({ ok: true, entities: result.entities, scenes: result.scenes, snapshot: sessionSnapshot(req) });
      return;
    }
    if (result.busy) {
      res.status(409).json({ ok: false, code: 'resync_running', error: 'Ein Abgleich mit der Hue Bridge läuft bereits.' });
      return;
    }
    res.status(502).json({ ok: false, error: result.error ?? 'Der Abgleich mit der Hue Bridge ist fehlgeschlagen.' });
  });

  router.post('/api/hue/scenes/:id/activate', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    let { groupId } = (req.body ?? {}) as { groupId?: string };
    const scope = roomScope(req);
    if (scope) {
      const scene = scope.scenes.find((s) => s.id === req.params.id);
      if (!scene) {
        res.status(403).json({ ok: false, error: 'Diese Szene ist für dein Profil nicht freigegeben.' });
        return;
      }
      // A foreign group in the request must not be addressed with an allowed scene
      groupId = scene.groupId;
    }
    const result = isSeedScene(req.params.id)
      ? { ok: true }
      : await activateHueScene(req.params.id, groupId, deps.getSettings());
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    deps.scheduleHueLiveRefresh(250);
    res.json({ ok: true, snapshot: sessionSnapshot(req) });
  });

  router.post('/api/hue/scenes/:id/brightness', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const { brightness } = (req.body ?? {}) as { brightness?: unknown };
    if (typeof brightness !== 'number' || !Number.isFinite(brightness) || brightness < 1 || brightness > 100) {
      res.status(400).json({ ok: false, error: 'brightness must be a number from 1 to 100' });
      return;
    }
    const scope = roomScope(req);
    if (scope && !scope.scenes.some((s) => s.id === req.params.id)) {
      res.status(403).json({ ok: false, error: 'Diese Szene ist für dein Profil nicht freigegeben.' });
      return;
    }
    const result = await deps.dimHueScene(req.params.id, Math.round(brightness));
    if (!result.ok) {
      res.status(result.status ?? 400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, count: result.count, snapshot: sessionSnapshot(req) });
  });

  router.post('/api/hue/refresh', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const updated = await deps.refreshHueLightsLive();
    res.json({ ok: true, updated, snapshot: sessionSnapshot(req) });
  });

  router.get('/api/bosch/discover', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const raw = req.query.ip ?? '';
    const queryIp = typeof raw === 'string' ? raw.trim() : null;
    // The address is contacted by the server, so only hosts of a private network are accepted
    if (queryIp === null || (queryIp && !(isIPv4(queryIp) && isPrivateIpv4(queryIp)))) {
      res.status(400).json({ ok: false, error: 'ip must be a private IPv4 address (10.x, 172.16-31.x or 192.168.x).' });
      return;
    }
    const controllers = await discoverBoschControllers(
      deps.getSnapshot().devices,
      queryIp || deps.getSettings().boschSmartHome.controllerIp
    );
    res.json({ controllers });
  });

  router.post('/api/bosch/pair', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const currentSettings = deps.getSettings();
    const body = req.body as {
      controllerIp?: string;
      systemPassword?: string;
      clientId?: string;
      clientName?: string;
      clientCertPem?: string;
      clientKeyPem?: string;
      forceNewCert?: boolean;
    };

    // The form only holds redacted secrets: empty fields fall back to the stored ones
    const stored = currentSettings.boschSmartHome;
    const systemPassword = isRedactedOrEmptySecret(body.systemPassword) ? stored.systemPassword : body.systemPassword!;
    const clientCertPem = isRedactedOrEmptySecret(body.clientCertPem) ? stored.clientCertPem : body.clientCertPem;
    const clientKeyPem = isRedactedOrEmptySecret(body.clientKeyPem) ? stored.clientKeyPem : body.clientKeyPem;
    const result = await attemptBoschPairing({
      controllerIp: body.controllerIp ?? stored.controllerIp,
      systemPassword,
      clientId: body.clientId ?? stored.clientId,
      clientName: body.clientName ?? stored.clientName,
      clientCertPem,
      clientKeyPem,
      forceNewCert: body.forceNewCert,
    });

    if (result.status === 'paired' && result.clientCertPem && result.clientKeyPem) {
      const next = await deps.saveSettings({
        ...currentSettings,
        boschSmartHome: {
          ...currentSettings.boschSmartHome,
          enabled: true,
          controllerIp: (body.controllerIp ?? currentSettings.boschSmartHome.controllerIp).trim(),
          systemPassword,
          clientId: body.clientId ?? currentSettings.boschSmartHome.clientId,
          clientName: body.clientName ?? currentSettings.boschSmartHome.clientName,
          clientCertPem: result.clientCertPem,
          clientKeyPem: result.clientKeyPem,
          paired: true,
        },
      });
      void deps.performFullRefresh(true);
      // The private key of a paired client stays on the server
      res.json({ ...result, clientKeyPem: undefined, settings: sanitizeSettingsForClient(next, true) });
      return;
    }

    // While waiting for the button, a freshly generated key goes back so the polls reuse it;
    // the stored key is never echoed (the next poll falls back to it on its own)
    res.json(
      result.clientKeyPem && result.clientKeyPem === stored.clientKeyPem ? { ...result, clientKeyPem: undefined } : result
    );
  });

  return router;
}
