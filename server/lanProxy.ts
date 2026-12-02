import http from 'node:http';
import https from 'node:https';
import type { Request, Response } from 'express';

const STRIPPED_RESPONSE_HEADERS = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'strict-transport-security',
  'transfer-encoding',
  'content-encoding',
  'content-length',
]);

function isPrivateLanHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.test(h)) {
    const second = Number(h.split('.')[1]);
    return second >= 16 && second <= 31;
  }
  if (
    h === 'fritz.box' ||
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h.endsWith('.home') ||
    h.endsWith('.box') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  return false;
}

export function isAllowedProxyOrigin(origin: string, allowedOrigins: Set<string>): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (allowedOrigins.has(u.origin)) return true;
    return isPrivateLanHostname(u.hostname);
  } catch {
    return false;
  }
}

export function encodeProxyOrigin(origin: string): string {
  return Buffer.from(origin, 'utf8').toString('base64url');
}

export function decodeProxyOrigin(encoded: string): string | null {
  try {
    const raw = Buffer.from(encoded, 'base64url').toString('utf8');
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

function renderDiagnosticHtml(title: string, messageDe: string, targetUrl: string, detail?: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<!doctype html>
<html lang="de">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090d16;color:#e2e8f0;font-family:Inter,system-ui,sans-serif;padding:24px}
  .card{max-width:540px;width:100%;background:#0f172a;border:1px solid #334155;border-radius:20px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.5)}
  h1{margin:0 0 8px;font-size:18px;color:#fff}
  p{margin:0 0 12px;font-size:13px;line-height:1.5;color:#cbd5e1}
  code{display:block;background:#020617;border:1px solid #1e293b;border-radius:10px;padding:10px;font-size:11px;color:#38bdf8;word-break:break-all;margin-bottom:14px}
  a{display:inline-block;background:#06b6d4;color:#020617;font-weight:700;font-size:12px;text-decoration:none;padding:9px 16px;border-radius:10px}
</style>
</head>
<body>
  <div class="card">
    <h1>${esc(title)}</h1>
    <p>${esc(messageDe)}</p>
    <code>${esc(targetUrl)}${detail ? `\n${esc(detail)}` : ''}</code>
    <a href="${esc(targetUrl)}" target="_blank" rel="noreferrer">Direkt im neuen Tab öffnen</a>
  </div>
</body>
</html>`;
}

function rewriteHtmlForProxy(html: string, proxyPrefix: string, origin: string): string {
  const safeOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = html;

  // 1. Rewrite root-relative attributes (excluding already-proxied paths): href="/foo", src="/bar", action="/baz"
  out = out.replace(
    /\b(href|src|action)=(["'])\/(?!\/|api\/lan-proxy\/)/gi,
    `$1=$2${proxyPrefix}/`
  );

  // 2. Rewrite absolute self-origin URLs
  out = out.replace(new RegExp(`${safeOrigin}/`, 'gi'), `${proxyPrefix}/`);

  // 3. Inject <base> AFTER rewriting so <base> itself is never double-prefixed
  const baseTag = `<base href="${proxyPrefix}/">`;
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`);
  } else {
    out = `${baseTag}${out}`;
  }
  return out;
}

export function handleLanProxyRequest(
  req: Request,
  res: Response,
  allowedOrigins: Set<string>
): void {
  const rawParam = req.params.encodedOrigin;
  const encodedOrigin = Array.isArray(rawParam) ? rawParam[0] ?? '' : String(rawParam ?? '');
  const origin = decodeProxyOrigin(encodedOrigin);
  if (!origin || !isAllowedProxyOrigin(origin, allowedOrigins)) {
    res.status(403).json({
      ok: false,
      error: 'Proxy target is not an allowed local LAN address or configured service.',
    });
    return;
  }

  const proxyPrefix = `/api/lan-proxy/${encodedOrigin}`;
  const reqSubPath = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`;
  const targetUrl = new URL(reqSubPath, origin);
  const client = targetUrl.protocol === 'https:' ? https : http;

  const forwardHeaders: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (!v || lk === 'host' || lk === 'connection' || lk === 'accept-encoding' || lk === 'content-length') {
      continue;
    }
    forwardHeaders[lk] = v;
  }
  forwardHeaders['host'] = targetUrl.host;
  forwardHeaders['origin'] = origin;
  forwardHeaders['referer'] = `${origin}/`;
  forwardHeaders['accept-encoding'] = 'identity';

  // Rebuild body buffer if express.json() already parsed it, otherwise stream raw body
  let bodyBuffer: Buffer | null = null;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (Buffer.isBuffer(req.body)) {
      bodyBuffer = req.body;
    } else if (typeof req.body === 'string') {
      bodyBuffer = Buffer.from(req.body, 'utf8');
    } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      const ct = String(req.headers['content-type'] ?? '');
      if (ct.includes('application/x-www-form-urlencoded')) {
        bodyBuffer = Buffer.from(new URLSearchParams(req.body as Record<string, string>).toString(), 'utf8');
      } else {
        bodyBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
      }
    }
    if (bodyBuffer) {
      forwardHeaders['content-length'] = String(bodyBuffer.length);
    }
  }

  const upstreamReq = client.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port ? Number(targetUrl.port) : targetUrl.protocol === 'https:' ? 443 : 80,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers: forwardHeaders,
      rejectUnauthorized: false,
      timeout: 12000,
    },
    (upstreamRes) => {
      const status = upstreamRes.statusCode ?? 200;
      const contentType = String(upstreamRes.headers['content-type'] ?? '').toLowerCase();

      // Copy safe response headers & rewrite Location + Set-Cookie
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        const lk = k.toLowerCase();
        if (!v || STRIPPED_RESPONSE_HEADERS.has(lk)) continue;
        if (lk === 'location' && typeof v === 'string') {
          try {
            const locUrl = new URL(v, targetUrl);
            if (locUrl.origin === origin) {
              res.setHeader('location', `${proxyPrefix}${locUrl.pathname}${locUrl.search}`);
            } else if (isAllowedProxyOrigin(locUrl.origin, allowedOrigins)) {
              const nextEnc = encodeProxyOrigin(locUrl.origin);
              res.setHeader('location', `/api/lan-proxy/${nextEnc}${locUrl.pathname}${locUrl.search}`);
            } else {
              res.setHeader('location', v);
            }
          } catch {
            res.setHeader('location', v);
          }
          continue;
        }
        if (lk === 'set-cookie') {
          const cookies = (Array.isArray(v) ? v : [v]).map((c) =>
            c
              .replace(/;\s*Domain=[^;]+/gi, '')
              .replace(/;\s*Secure/gi, '')
              .replace(/;\s*SameSite=[^;]+/gi, '; SameSite=Lax')
              .replace(/;\s*Path=[^;]+/gi, `; Path=${proxyPrefix}`)
          );
          res.setHeader('set-cookie', cookies);
          continue;
        }
        res.setHeader(k, v);
      }

      const isHtml = contentType.includes('text/html');
      const isSoapOrXml = contentType.includes('xml') || status === 405 || status === 501;

      if (isHtml || isSoapOrXml) {
        const chunks: Buffer[] = [];
        upstreamRes.on('data', (c: Buffer) => chunks.push(c));
        upstreamRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (
            text.includes('SOAP-ENV:') ||
            text.includes('HTTP GET method not implemented') ||
            status === 405 ||
            status === 501
          ) {
            res
              .status(200)
              .setHeader('content-type', 'text/html; charset=utf-8')
              .send(
                renderDiagnosticHtml(
                  'Kein Browser-Dashboard auf diesem Port',
                  'Dieser Dienst antwortet mit einem Maschinen-/SOAP-Protokoll (kein HTML-Webinterface). Führe einen neuen LAN-Scan aus, um solche API-Ports automatisch auszublenden, oder öffne die Web-UI direkt.',
                  targetUrl.toString(),
                  `HTTP ${status} · ${text.slice(0, 140)}`
                )
              );
            return;
          }
          if (isHtml) {
            const rewritten = rewriteHtmlForProxy(text, proxyPrefix, origin);
            res.status(status).setHeader('content-type', 'text/html; charset=utf-8').send(rewritten);
            return;
          }
          res.status(status).send(text);
        });
        return;
      }

      res.status(status);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy();
    if (!res.headersSent) {
      res
        .status(504)
        .setHeader('content-type', 'text/html; charset=utf-8')
        .send(
          renderDiagnosticHtml(
            'Zeitüberschreitung beim Laden des LAN-Dashboards',
            'Das Zielgerät hat innerhalb von 12 Sekunden nicht geantwortet. Prüfe, ob das Gerät online ist und der Port korrekt ist.',
            targetUrl.toString()
          )
        );
    }
  });

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      res
        .status(502)
        .setHeader('content-type', 'text/html; charset=utf-8')
        .send(
          renderDiagnosticHtml(
            'LAN-Dashboard nicht erreichbar',
            'Die Verbindung zum Gerät im Heimnetz konnte nicht hergestellt werden (z. B. falscher Port, geschlossenes TLS-Interface oder Client-Zertifikat erforderlich).',
            targetUrl.toString(),
            err.message
          )
        );
    }
  });

  if (bodyBuffer) {
    upstreamReq.end(bodyBuffer);
  } else {
    upstreamReq.end();
  }
}
