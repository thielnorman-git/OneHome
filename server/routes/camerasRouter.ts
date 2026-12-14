import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { FamilyProfile } from '../../shared/types.js';
import { hasSelectedCamera, resolveEffectiveProfileModules } from '../../shared/profilePermissions.js';
import {
  canAccessCamera,
  captureCameraSnapshot,
  clearMotionSnapshots,
  getCameraMotionState,
  getCameraRecordingState,
  getCameraStreamStats,
  isAllowedFfmpegPath,
  listCameraRecordings,
  listMotionSnapshots,
  normalizeMotionConfig,
  resolveFfmpegBinary,
  resolveMotionSnapshotFilePath,
  resolveRecordingFilePath,
  startCameraRecording,
  stopCameraRecording,
  streamCameraFmp4,
  streamCameraMjpeg,
  syncMotionDetectors,
  testCameraConnection,
} from '../cameras.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { logEvent } from '../logger.js';
import { extractRequestSession } from '../profileStore.js';

interface Deps {
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  extractCameraAuthCtx: (
    req: express.Request
  ) => { isAdmin: boolean; profileId?: string; profile?: FamilyProfile | null };
}

/** RTSP cameras: list, live streams, snapshots, recordings and motion detection. */
export function createCamerasRouter(appCtx: AppContext, { requireAdminProfile, extractCameraAuthCtx }: Deps) {
  const { state, sessionAuth } = appCtx;
  const router = express.Router();

  // ── Admin-Controlled RTSP Cameras (Live MJPEG, Snapshot & Lossless Recording) ─

  router.get('/api/cameras', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin, {
      cameraSelected: hasSelectedCamera(state.settings.cameras, session.profile),
    });
    if (!eff.visible.cameras) {
      res.status(403).json({ ok: false, error: 'Forbidden: no camera access.' });
      return;
    }
    const camSettings = state.settings.cameras;
    const ffmpegBin = resolveFfmpegBinary(camSettings?.ffmpegPath);
    const allCams = camSettings?.cameras ?? [];
    const accessible = allCams.filter((c) => canAccessCamera(camSettings, c, ctx));

    const runtimeList = await Promise.all(
      accessible.map(async (c) => {
        const recState = getCameraRecordingState(c.id);
        const streamStats = getCameraStreamStats(c.id);
        const motionState = getCameraMotionState(c.id);
        const [recs, motionSnaps] = await Promise.all([
          listCameraRecordings(c.id),
          listMotionSnapshots(c.id),
        ]);
        return {
          config: ctx.isAdmin
            ? c
            : {
                ...c,
                // Hide raw unauthenticated RTSP URLs from non-admin clients
                mainStreamUrl: '',
                subStreamUrl: '',
              },
          recording: recState.recording,
          recordingStartedAt: recState.startedAt,
          recordingsCount: recs.length,
          sharedStreamActive: streamStats.sharedStreamActive,
          activeViewers: streamStats.activeViewers,
          activeQuality: streamStats.activeQuality,
          lastFrameAgeMs: streamStats.lastFrameAgeMs,
          hasAudio: streamStats.hasAudio,
          streamFormat: streamStats.streamFormat,
          motionActive: motionState.motionActive,
          motionCount: motionSnaps.length,
          lastMotionAt: motionState.lastMotionAt ?? motionSnaps[0]?.createdAt,
          lastMotionScorePct: motionState.lastMotionScorePct ?? motionSnaps[0]?.scorePct,
        };
      })
    );

    res.json({
      ok: true,
      enabled: Boolean(camSettings?.enabled),
      ffmpegAvailable: Boolean(ffmpegBin),
      ffmpegPath: ctx.isAdmin ? ffmpegBin ?? '' : '',
      cameras: runtimeList,
    });
  });

  router.get('/api/cameras/:id/live.mp4', (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
      return;
    }
    const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
    streamCameraFmp4(camera, quality, req, res, camSettings?.ffmpegPath);
  });

  router.get('/api/cameras/:id/stream', (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
      return;
    }
    const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
    streamCameraMjpeg(camera, quality, req, res, camSettings?.ffmpegPath);
  });

  router.get('/api/cameras/:id/snapshot', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
      return;
    }
    const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
    const result = await captureCameraSnapshot(camera, quality, camSettings?.ffmpegPath);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.download === '1') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      res.setHeader('Content-Disposition', `attachment; filename="${camera.id}-${stamp}.jpg"`);
    }
    res.send(result.jpeg);
  });

  router.post('/api/cameras/:id/recording/start', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !ctx.isAdmin || !camSettings?.enabled || !camera.enabled || !camera.allowRecording) {
      res.status(403).json({ ok: false, error: 'Aufnahme ist nur im Admin-Modus für freigegebene Kameras erlaubt.' });
      return;
    }
    const result = await startCameraRecording(camera, camSettings.ffmpegPath);
    if (!result.ok) {
      res.status(500).json(result);
      return;
    }
    logEvent('info', 'cameras', `Started lossless segment recording for "${camera.name}"`);
    res.json(result);
  });

  router.post('/api/cameras/:id/recording/stop', (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    if (!ctx.isAdmin) {
      res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
      return;
    }
    const result = stopCameraRecording(req.params.id);
    logEvent('info', 'cameras', `Stopped recording for camera ${req.params.id}`);
    res.json(result);
  });

  router.get('/api/cameras/:id/recordings', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
      return;
    }
    const recordings = await listCameraRecordings(camera.id);
    res.json({ ok: true, recordings });
  });

  router.get('/api/cameras/:id/recordings/:file', (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
      return;
    }
    const fullPath = resolveRecordingFilePath(camera.id, req.params.file);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ ok: false, error: 'Aufnahme nicht gefunden.' });
      return;
    }
    res.sendFile(fullPath);
  });

  router.delete('/api/cameras/:id/recordings/:file', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    if (!ctx.isAdmin) {
      res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
      return;
    }
    const fullPath = resolveRecordingFilePath(req.params.id, req.params.file);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ ok: false, error: 'Aufnahme nicht gefunden.' });
      return;
    }
    await fs.promises.unlink(fullPath);
    res.json({ ok: true });
  });

  router.post('/api/cameras/:id/motion/toggle', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    if (!ctx.isAdmin) {
      res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
      return;
    }
    const camSettings = state.settings.cameras;
    if (!camSettings) {
      res.status(404).json({ ok: false, error: 'Keine Kameras konfiguriert.' });
      return;
    }
    const camera = camSettings.cameras.find((c) => c.id === req.params.id);
    if (!camera) {
      res.status(404).json({ ok: false, error: 'Kamera nicht gefunden.' });
      return;
    }
    const nextEnabled =
      typeof (req.body as { enabled?: unknown })?.enabled === 'boolean'
        ? Boolean((req.body as { enabled?: boolean }).enabled)
        : !Boolean(camera.motionDetection?.enabled);

    const nextMotion = normalizeMotionConfig({
      ...camera.motionDetection,
      enabled: nextEnabled,
    });

    state.settings = await saveSettings({
      ...state.settings,
      cameras: {
        ...camSettings,
        cameras: camSettings.cameras.map((c) =>
          c.id === camera.id ? { ...c, motionDetection: nextMotion } : c
        ),
      },
    });

    syncMotionDetectors(state.settings.cameras);
    logEvent(
      'info',
      'cameras',
      `Motion detection ${nextEnabled ? 'enabled' : 'disabled'} for "${camera.name}"`
    );
    res.json({ ok: true, enabled: nextEnabled, motionDetection: nextMotion });
  });

  router.get('/api/cameras/:id/motion/snapshots', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
      return;
    }
    const snapshots = await listMotionSnapshots(camera.id);
    res.json({ ok: true, snapshots });
  });

  router.get('/api/cameras/:id/motion/snapshots/:file', (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    const camSettings = state.settings.cameras;
    const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
    if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
      res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
      return;
    }
    const fullPath = resolveMotionSnapshotFilePath(camera.id, req.params.file);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ ok: false, error: 'Screenshot nicht gefunden.' });
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(fullPath)}"`);
    }
    res.sendFile(fullPath);
  });

  router.delete('/api/cameras/:id/motion/snapshots/:file', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    if (!ctx.isAdmin) {
      res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
      return;
    }
    const fullPath = resolveMotionSnapshotFilePath(req.params.id, req.params.file);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ ok: false, error: 'Screenshot nicht gefunden.' });
      return;
    }
    await fs.promises.unlink(fullPath);
    res.json({ ok: true });
  });

  router.delete('/api/cameras/:id/motion/snapshots', async (req, res) => {
    const ctx = extractCameraAuthCtx(req);
    if (!ctx.isAdmin) {
      res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
      return;
    }
    const deleted = await clearMotionSnapshots(req.params.id);
    res.json({ ok: true, deleted });
  });

  router.post('/api/cameras/test', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const { url, ffmpegPath } = (req.body ?? {}) as { url?: string; ffmpegPath?: string };
    if (typeof ffmpegPath === 'string' && ffmpegPath.trim() && !isAllowedFfmpegPath(ffmpegPath)) {
      res.status(400).json({ ok: false, error: 'Invalid ffmpegPath: only ffmpeg binaries are permitted.' });
      return;
    }
    const result = await testCameraConnection(
      String(url ?? ''),
      ffmpegPath ?? state.settings.cameras?.ffmpegPath
    );
    res.json(result);
  });

  return router;
}
