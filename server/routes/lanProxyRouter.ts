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

export interface LanProxyAccess {
  authenticated: boolean;
  canAccessLanServices: boolean;
}

interface Deps {
  canUseLanProxy: (req: http.IncomingMessage) => boolean;
  getLanProxyAccess?: (req: http.IncomingMessage) => LanProxyAccess;
}

/**
 * Same-window LAN & embedded web reverse proxy. The router must be mounted after all `/api/*`
 * routes and after `express.static(dist)`, because its Referer and Cookie fallbacks catch any other path.
 */
export function createLanProxyRouter(ctx: AppContext, { canUseLanProxy, getLanProxyAccess }: Deps) {
  const { state } = ctx;
  const router = express.Router();

  const resolveAccess = (req: http.IncomingMessage): LanProxyAccess => {
    if (getLanProxyAccess) return getLanProxyAccess(req);
    const lanOk = canUseLanProxy(req);
    return { authenticated: lanOk, canAccessLanServices: lanOk };
  };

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

  // ── Safe Same-Window LAN & Embedded Web Reverse Proxy (bypasses X-Frame-Options, CSP frame-ancestors, gzip & WS) ─

  router.use('/api/lan-proxy/:encodedOrigin', (req, res) => {
    const access = resolveAccess(req);
    if (!access.authenticated) {
      res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
      return;
    }
    void handleLanProxyRequest(req, res, getAllowedProxyOrigins(), state.snapshot.devices, undefined, undefined, {
      allowExternalPublic: true,
      canAccessLanServices: access.canAccessLanServices,
    });
  });

  // Referer-based fallback (mounted AFTER all /api/* routes so it never intercepts OneHome APIs)
  router.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const refOrigin = extractProxyOriginFromReferer(req.headers.referer);
    if (!refOrigin) return next();
    const access = resolveAccess(req);
    if (!access.authenticated) {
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
      req.originalUrl,
      {
        allowExternalPublic: true,
        canAccessLanServices: access.canAccessLanServices,
      }
    );
  });

  // Cookie-based fallback for chained ES module / XHR / iframe requests that miss OneHome's own dist/ files
  router.use((req, res, next) => {
    if (req.path === '/' || req.path.startsWith('/api/')) return next();
    if (req.headers['sec-fetch-dest'] === 'document') return next();
    const cookieOrigin = extractProxyOriginFromCookie(req.headers.cookie);
    if (!cookieOrigin) return next();
    const access = resolveAccess(req);
    if (!access.authenticated) {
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
      req.originalUrl,
      {
        allowExternalPublic: true,
        canAccessLanServices: access.canAccessLanServices,
      }
    );
  });

  function handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const urlStr = req.url ?? '';
    const access = resolveAccess(req);
    if (
      (urlStr.startsWith('/api/lan-proxy/') ||
        extractProxyOriginFromReferer(req.headers.referer) ||
        extractProxyOriginFromCookie(req.headers.cookie)) &&
      access.authenticated
    ) {
      void handleLanProxyUpgrade(req, socket, head, getAllowedProxyOrigins(), state.snapshot.devices, {
        allowExternalPublic: true,
        canAccessLanServices: access.canAccessLanServices,
      });
      return;
    }
    socket.destroy();
  }

  return { router, handleUpgrade };
}
