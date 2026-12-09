import express from 'express';
import type {
  FamilyProfile,
  IntegrationSettings,
  NetworkSnapshot,
  SmartHomeActionRequest,
} from '../../shared/types.js';
import { extractRequestSession, filterSnapshotForProfile } from '../profileStore.js';
import { activateHueScene } from '../integrations.js';
import { attemptHuePairing, discoverHueBridges } from '../hueDiscovery.js';
import { attemptBoschPairing, discoverBoschControllers } from '../boschSmartHome.js';

export interface SmartHomeRouterDeps {
  getSettings: () => IntegrationSettings;
  saveSettings: (next: IntegrationSettings) => Promise<IntegrationSettings>;
  getSnapshot: () => NetworkSnapshot;
  getProfiles: () => FamilyProfile[];
  getActiveAdminSessionToken: () => string | null;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  requireSmartHomeAccess: (req: express.Request, res: express.Response) => boolean;
  performEntityActionOnSnapshot: (
    entityId: string,
    req: SmartHomeActionRequest
  ) => Promise<{ ok: boolean; newState?: string; error?: string }>;
  scheduleHueLiveRefresh: (delayMs?: number) => void;
  refreshHueLightsLive: () => Promise<boolean>;
  syncHueLiveMonitor: () => void;
  performFullRefresh: (force?: boolean) => Promise<void>;
  runAutomationPass: (forceRuleId?: string) => Promise<void>;
}

export function createSmartHomeRouter(deps: SmartHomeRouterDeps): express.Router {
  const router = express.Router();

  router.post('/api/smarthome/:id/toggle', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const result = await deps.performEntityActionOnSnapshot(req.params.id, { action: 'toggle' });
    if (!result.ok) {
      res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
      return;
    }
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    res.json({
      ok: true,
      newState: result.newState,
      snapshot: filterSnapshotForProfile(deps.getSnapshot(), session.profile, session.isAdmin),
    });
  });

  router.post('/api/smarthome/:id/action', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const body = req.body as SmartHomeActionRequest;
    const result = await deps.performEntityActionOnSnapshot(req.params.id, body);
    if (!result.ok) {
      res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
      return;
    }
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    res.json({
      ok: true,
      newState: result.newState,
      snapshot: filterSnapshotForProfile(deps.getSnapshot(), session.profile, session.isAdmin),
    });
  });

  router.post('/api/smarthome/room/:room/lights', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const room = decodeURIComponent(req.params.room);
    const { state, brightness } = req.body as { state?: 'on' | 'off'; brightness?: number };
    const targets = deps
      .getSnapshot()
      .smartHome.filter(
        (e) => e.controllable && e.domain === 'light' && (room === 'ALL' || e.room === room)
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
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    res.json({
      ok: true,
      count: targets.length,
      snapshot: filterSnapshotForProfile(deps.getSnapshot(), session.profile, session.isAdmin),
    });
  });

  router.post('/api/automations/:id/run', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    await deps.runAutomationPass(req.params.id);
    res.json({ ok: true, snapshot: deps.getSnapshot() });
  });

  router.get('/api/hue/discover', async (_req, res) => {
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
      res.json({
        status: 'paired',
        bridgeIp: targetIp,
        apiKey: result.apiKey,
        message: result.message,
        settings: next,
      });
      return;
    }
    res.json(result);
  });

  router.post('/api/hue/scenes/:id/activate', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const { groupId } = (req.body ?? {}) as { groupId?: string };
    const result = await activateHueScene(req.params.id, groupId, deps.getSettings());
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    deps.scheduleHueLiveRefresh(250);
    res.json({ ok: true, snapshot: deps.getSnapshot() });
  });

  router.post('/api/hue/refresh', async (req, res) => {
    if (!deps.requireSmartHomeAccess(req, res)) return;
    const updated = await deps.refreshHueLightsLive();
    res.json({ ok: true, updated, snapshot: deps.getSnapshot() });
  });

  router.get('/api/bosch/discover', async (req, res) => {
    const queryIp = typeof req.query.ip === 'string' ? req.query.ip.trim() : '';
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

    const result = await attemptBoschPairing({
      controllerIp: body.controllerIp ?? currentSettings.boschSmartHome.controllerIp,
      systemPassword: body.systemPassword ?? currentSettings.boschSmartHome.systemPassword,
      clientId: body.clientId ?? currentSettings.boschSmartHome.clientId,
      clientName: body.clientName ?? currentSettings.boschSmartHome.clientName,
      clientCertPem: body.clientCertPem ?? currentSettings.boschSmartHome.clientCertPem,
      clientKeyPem: body.clientKeyPem ?? currentSettings.boschSmartHome.clientKeyPem,
      forceNewCert: body.forceNewCert,
    });

    if (result.status === 'paired' && result.clientCertPem && result.clientKeyPem) {
      const next = await deps.saveSettings({
        ...currentSettings,
        boschSmartHome: {
          ...currentSettings.boschSmartHome,
          enabled: true,
          controllerIp: (body.controllerIp ?? currentSettings.boschSmartHome.controllerIp).trim(),
          systemPassword: body.systemPassword ?? currentSettings.boschSmartHome.systemPassword,
          clientId: body.clientId ?? currentSettings.boschSmartHome.clientId,
          clientName: body.clientName ?? currentSettings.boschSmartHome.clientName,
          clientCertPem: result.clientCertPem,
          clientKeyPem: result.clientKeyPem,
          paired: true,
        },
      });
      void deps.performFullRefresh(true);
      res.json({ ...result, settings: next });
      return;
    }

    res.json(result);
  });

  return router;
}
