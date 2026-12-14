import type http from 'node:http';
import type { Duplex } from 'node:stream';
import express from 'express';
import type { AppContext } from '../context.js';
import { isHomeAssistantConfigured } from '../integrations.js';
import {
  extractProxyOriginFromCookie,
  extractProxyOriginFromReferer,
  handleLanProxyRequest,
  handleLanProxyUpgrade,
} from '../lanProxy.js';

interface Deps {
  canUseLanProxy: (req: http.IncomingMessage) => boolean;
}

/**
 * Same-window LAN reverse proxy. The router must be mounted after all `/api/*` routes and after
 * `express.static(dist)`, because its Referer and Cookie fallbacks catch any other path.
 */
export function createLanProxyRouter(ctx: AppContext, { canUseLanProxy }: Deps) {
  const { state } = ctx;
  const router = express.Router();

  function getAllowedProxyOrigins(): Set<string> {
    const allowed = new Set<string>();
    const rawUrls: string[] = [
      ...state.snapshot.services.map((s) => s.url),
      ...state.settings.customServices.map((s) => s.url),
    ];
    if (isHomeAssistantConfigured(state.settings)) {
      rawUrls.push(state.settings.homeAssistant.url.trim());
    }
    if (state.settings.fritzBox?.url) rawUrls.push(state.settings.fritzBox.url);
    for (const raw of rawUrls) {
      try {
        allowed.add(new URL(raw).origin);
      } catch {
        // ignore invalid url
      }
    }
    return allowed;
  }

  // ── Safe Same-Window LAN Reverse Proxy (bypasses X-Frame-Options, gzip, WS & LAN self-signed certs) ─

  router.use('/api/lan-proxy/:encodedOrigin', (req, res) => {
    if (!canUseLanProxy(req)) {
      res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
      return;
    }
    void handleLanProxyRequest(req, res, getAllowedProxyOrigins(), state.snapshot.devices);
  });

  // Referer-based fallback (mounted AFTER all /api/* routes so it never intercepts OneHome APIs)
  router.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const refOrigin = extractProxyOriginFromReferer(req.headers.referer);
    if (!refOrigin) return next();
    if (!canUseLanProxy(req)) {
      res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
      return;
    }
    if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
      res.redirect(307, `/api/lan-proxy/${refOrigin}${req.originalUrl}`);
      return;
    }
    void handleLanProxyRequest(
      req,
      res,
      getAllowedProxyOrigins(),
      state.snapshot.devices,
      refOrigin,
      req.originalUrl
    );
  });

  // Cookie-based fallback for chained ES module / XHR / iframe requests that miss OneHome's own dist/ files
  router.use((req, res, next) => {
    if (req.path === '/' || req.path.startsWith('/api/')) return next();
    if (req.headers['sec-fetch-dest'] === 'document') return next();
    const cookieOrigin = extractProxyOriginFromCookie(req.headers.cookie);
    if (!cookieOrigin) return next();
    if (!canUseLanProxy(req)) {
      res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
      return;
    }
    if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
      res.redirect(307, `/api/lan-proxy/${cookieOrigin}${req.originalUrl}`);
      return;
    }
    void handleLanProxyRequest(
      req,
      res,
      getAllowedProxyOrigins(),
      state.snapshot.devices,
      cookieOrigin,
      req.originalUrl
    );
  });

  function handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const urlStr = req.url ?? '';
    if (
      (urlStr.startsWith('/api/lan-proxy/') ||
        extractProxyOriginFromReferer(req.headers.referer) ||
        extractProxyOriginFromCookie(req.headers.cookie)) &&
      canUseLanProxy(req)
    ) {
      void handleLanProxyUpgrade(req, socket, head, getAllowedProxyOrigins(), state.snapshot.devices);
      return;
    }
    socket.destroy();
  }

  return { router, handleUpgrade };
}
