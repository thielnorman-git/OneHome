import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  createKioskMediaItem,
  deleteKioskMediaItem,
  listKioskMedia,
  reorderKioskMedia,
  resolveSafeKioskMediaPath,
  updateKioskMediaItem,
} from '../lib/kioskMedia.js';
import { logEvent } from '../logger.js';

interface Deps {
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  broadcastKioskMediaChanged: () => void;
}

/** Kiosk screensaver background image library: list, serve, upload, rename, frame toggle, reorder, delete. */
export function createKioskMediaRouter({ requireAdminProfile, broadcastKioskMediaChanged }: Deps): express.Router {
  const router = express.Router();

  // Readable without admin session so the screensaver kiosk works in family/guest view
  router.get('/api/kiosk/media', (req, res) => {
    const activeOnly = req.query.activeOnly === '1' || req.query.activeOnly === 'true';
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, items: listKioskMedia({ activeOnly }) });
  });

  router.get('/api/kiosk/media/files/:filename', async (req, res) => {
    const filename = String(req.params.filename ?? '');
    const fullPath = resolveSafeKioskMediaPath(filename);
    if (!fullPath) {
      res.status(400).json({ ok: false, error: 'Invalid filename.' });
      return;
    }
    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
      const ext = path.extname(filename).toLowerCase();
      const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(fullPath);
    } catch {
      res.status(404).json({ ok: false, error: 'Kiosk image not found.' });
    }
  });

  const uploadJsonParser = express.json({ limit: '20mb' });
  const parseUploadBody: express.RequestHandler = (req, res, next) => {
    uploadJsonParser(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      const status = typeof (err as { status?: unknown }).status === 'number' ? (err as { status: number }).status : 400;
      const type = typeof (err as { type?: unknown }).type === 'string' ? (err as { type: string }).type : '';
      if (status === 413 || type === 'entity.too.large') {
        res.status(413).json({ ok: false, error: 'Bild ist zu groß (maximal 10 MB).' });
        return;
      }
      res.status(400).json({ ok: false, error: 'Ungültige Upload-Daten.' });
    });
  };

  router.post('/api/kiosk/media', parseUploadBody, async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { dataUrl?: unknown; name?: unknown; frameEnabled?: unknown };
    const result = await createKioskMediaItem({
      dataUrl: body.dataUrl,
      name: body.name,
      frameEnabled: typeof body.frameEnabled === 'boolean' ? body.frameEnabled : true,
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    logEvent('info', 'kiosk', `Uploaded kiosk image "${result.item.name}" (${result.item.filename})`);
    broadcastKioskMediaChanged();
    res.status(201).json(result);
  });

  // Registered before /:id so "reorder" is never treated as an item id
  router.put('/api/kiosk/media/reorder', (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { orderedIds?: unknown };
    const result = reorderKioskMedia(body.orderedIds);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    broadcastKioskMediaChanged();
    res.json(result);
  });

  router.patch('/api/kiosk/media/:id', (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { name?: unknown; frameEnabled?: unknown };
    const result = updateKioskMediaItem(String(req.params.id ?? ''), body);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    logEvent(
      'info',
      'kiosk',
      `Updated kiosk image "${result.item.name}" (frame=${result.item.frameEnabled ? 'on' : 'off'})`
    );
    broadcastKioskMediaChanged();
    res.json(result);
  });

  router.delete('/api/kiosk/media/:id', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const result = await deleteKioskMediaItem(String(req.params.id ?? ''));
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    logEvent('info', 'kiosk', `Deleted kiosk image ${req.params.id}`);
    broadcastKioskMediaChanged();
    res.json(result);
  });

  return router;
}
