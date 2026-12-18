import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import type { Duplex } from 'node:stream';
import type { Request, Response } from 'express';
import type { NetworkDevice } from '../shared/types.js';

const STRIPPED_RESPONSE_HEADERS = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'strict-transport-security',
  'transfer-encoding',
]);

const STRIPPED_REWRITTEN_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'etag',
]);

export const LAN_PROXY_COOKIE_NAME = 'onehome_lan_proxy';

export interface LanProxyPolicyOptions {
  /** Allow verified public external HTTP(S) origins (for authenticated embedded browsing). */
  allowExternalPublic?: boolean;
  /** Whether the caller may access configured private LAN services (admin/services right). */
  canAccessLanServices?: boolean;
  /** Optional DNS lookup override (unit testing only). */
  dnsLookup?: (hostname: string) => Promise<string[]>;
  /** Strictly for isolated unit tests against localhost mock servers — never enabled in production. */
  allowLoopbackForTest?: boolean;
}

export interface ProxyTargetClassification {
  allowed: boolean;
  kind: 'lan' | 'external' | 'blocked';
  reason?: string;
}

function stripIpv6Brackets(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\[|\]$/g, '');
}

/** Extracts IPv4 from IPv4-mapped IPv6 addresses (`::ffff:127.0.0.1` or `::ffff:7f00:1`). */
function unwrapIpv4Mapped(ip: string): string {
  const lower = stripIpv6Brackets(ip);
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return lower;
}

/** True for loopback, unspecified, link-local / cloud metadata, and multicast/reserved IPs. */
export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = unwrapIpv4Mapped(rawIp);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // fe80::/10 link-local
    if (/^ff[0-9a-f]{2}:/.test(ip)) return true; // ff00::/8 multicast
    return false;
  }
  return false;
}

/** True for RFC1918 private IPv4, CGNAT 100.64.0.0/10, and IPv6 ULA fc00::/7. */
export function isPrivateIpAddress(rawIp: string): boolean {
  const ip = unwrapIpv4Mapped(rawIp);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
    return false;
  }
  if (net.isIPv6(ip)) {
    return /^f[cd][0-9a-f]{2}:/.test(ip); // fc00::/7 ULA
  }
  return false;
}

export function isBlockedProxyHostname(hostname: string): boolean {
  const h = stripIpv6Brackets(hostname);
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (isBlockedIpAddress(h)) return true;
  return false;
}

export function isPrivateOrLanHostname(hostname: string): boolean {
  const h = stripIpv6Brackets(hostname);
  if (!h) return true;
  if (isPrivateIpAddress(h)) return true;
  if (net.isIP(h)) return false;
  if (h === 'fritz.box') return true;
  if (!h.includes('.') && /^[a-z0-9-]+$/.test(h)) return true;
  return (
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h.endsWith('.home') ||
    h.endsWith('.box') ||
    h.endsWith('.internal') ||
    h.endsWith('.home.arpa')
  );
}

/**
 * Classifies a requested proxy origin against SSRF and authorization guardrails:
 * - Only `http:` / `https:` protocols are ever permitted.
 * - Loopback, unspecified, link-local and cloud metadata hosts are unconditionally blocked.
 * - Private/LAN hosts are only allowed when explicitly listed in `allowedOrigins` AND caller has
 *   LAN-service access (`canAccessLanServices`).
 * - Public external origins are allowed when `allowExternalPublic` is enabled (and post-DNS
 *   resolution verifies the resolved IP is strictly public).
 */
export function classifyProxyTarget(
  origin: string,
  allowedOrigins: Set<string>,
  options: Pick<LanProxyPolicyOptions, 'allowExternalPublic' | 'canAccessLanServices' | 'allowLoopbackForTest'> = {}
): ProxyTargetClassification {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { allowed: false, kind: 'blocked', reason: 'unsupported_protocol' };
    }
    const isTestLoopback =
      Boolean(options.allowLoopbackForTest) &&
      allowedOrigins.has(u.origin) &&
      (u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === '::1');
    if (!isTestLoopback && isBlockedProxyHostname(u.hostname)) {
      return { allowed: false, kind: 'blocked', reason: 'blocked_host' };
    }
    const isLanHost = isPrivateOrLanHostname(u.hostname);
    if (allowedOrigins.has(u.origin)) {
      if (isLanHost) {
        if (options.canAccessLanServices === false) {
          return { allowed: false, kind: 'blocked', reason: 'lan_permission_required' };
        }
        return { allowed: true, kind: 'lan' };
      }
      return { allowed: true, kind: 'external' };
    }
    if (isLanHost) {
      return { allowed: false, kind: 'blocked', reason: 'unconfigured_lan_host' };
    }
    if (options.allowExternalPublic) {
      return { allowed: true, kind: 'external' };
    }
    return { allowed: false, kind: 'blocked', reason: 'external_not_enabled' };
  } catch {
    return { allowed: false, kind: 'blocked', reason: 'invalid_url' };
  }
}

export function isAllowedProxyOrigin(
  origin: string,
  allowedOrigins: Set<string>,
  options?: Pick<LanProxyPolicyOptions, 'allowExternalPublic' | 'canAccessLanServices' | 'allowLoopbackForTest'>
): boolean {
  return classifyProxyTarget(origin, allowedOrigins, options).allowed;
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

/**
 * Resolve `.local` / `fritz.box` / mDNS hostnames reliably even on Windows hosts
 * where Node DNS lookup does not resolve mDNS by falling back to discovered LAN devices.
 */
async function resolveLanHostIp(
  hostname: string,
  port: number,
  devices: NetworkDevice[] = []
): Promise<string> {
  if (net.isIP(hostname)) return hostname;
  try {
    const looked = await dns.lookup(hostname, { family: 4 });
    if (looked?.address) return looked.address;
  } catch {
    // Fallback to discovered LAN devices
  }

  const lower = hostname.toLowerCase();
  const base = lower.replace(/\.(local|lan|home|box|internal)$/, '');

  // 1. Exact/partial hostname match in discovered LAN devices
  const byHost = devices.find((d) => {
    const dh = (d.hostname ?? '').toLowerCase();
    return dh === lower || dh === base || dh.startsWith(`${base}.`);
  });
  if (byHost) return byHost.ip;

  // 2. fritz.box -> LAN gateway or AVM vendor
  if (lower === 'fritz.box') {
    const gw = devices.find((d) => d.isGateway || (d.vendor ?? '').toLowerCase().includes('avm'));
    if (gw) return gw.ip;
  }

  // 3. homeassistant.local -> device with _home-assistant mDNS or open port 8123
  if (base === 'homeassistant' || port === 8123) {
    const ha = devices.find(
      (d) =>
        d.openPorts.includes(8123) ||
        d.mdnsServices.some((s) => s.toLowerCase().includes('home-assistant'))
    );
    if (ha) return ha.ip;
  }

  return hostname;
}

/**
 * Resolves the target IP and enforces post-DNS SSRF checks:
 * - For external targets, EVERY resolved IP must be strictly public (blocks DNS-rebinding to localhost or RFC1918).
 * - For configured LAN targets, loopback / link-local / cloud metadata IPs remain blocked.
 */
async function resolveValidatedConnectHost(
  hostname: string,
  port: number,
  kind: 'lan' | 'external',
  devices: NetworkDevice[],
  options: LanProxyPolicyOptions
): Promise<{ ok: true; connectHost: string } | { ok: false; error: string }> {
  const cleanHost = stripIpv6Brackets(hostname);
  if (kind === 'lan') {
    const resolved = await resolveLanHostIp(cleanHost, port, devices);
    if (!options.allowLoopbackForTest && net.isIP(resolved) && isBlockedIpAddress(resolved)) {
      return { ok: false, error: 'Resolved LAN host points to a blocked loopback or link-local address.' };
    }
    return { ok: true, connectHost: resolved };
  }

  // External target: verify resolved IP(s) are strictly public (no SSRF via DNS rebinding)
  if (net.isIP(cleanHost)) {
    if (!options.allowLoopbackForTest && (isBlockedIpAddress(cleanHost) || isPrivateIpAddress(cleanHost))) {
      return { ok: false, error: 'External proxy target resolves to a non-public IP address.' };
    }
    return { ok: true, connectHost: cleanHost };
  }

  let addresses: string[] = [];
  try {
    if (options.dnsLookup) {
      addresses = await options.dnsLookup(cleanHost);
    } else {
      const results = await dns.lookup(cleanHost, { all: true });
      addresses = results.map((r) => r.address);
    }
  } catch {
    return { ok: false, error: `DNS lookup failed for "${cleanHost}".` };
  }

  if (addresses.length === 0) {
    return { ok: false, error: `DNS lookup returned no addresses for "${cleanHost}".` };
  }

  if (!options.allowLoopbackForTest) {
    for (const ip of addresses) {
      if (isBlockedIpAddress(ip) || isPrivateIpAddress(ip)) {
        return { ok: false, error: 'External hostname resolves to a blocked private or local IP address.' };
      }
    }
  }

  const ipv4 = addresses.find((a) => net.isIPv4(a));
  return { ok: true, connectHost: ipv4 ?? addresses[0] };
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
  .card{max-width:560px;width:100%;background:#0f172a;border:1px solid #334155;border-radius:20px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.5)}
  h1{margin:0 0 8px;font-size:18px;color:#fff}
  p{margin:0 0 12px;font-size:13px;line-height:1.5;color:#cbd5e1}
  code{display:block;background:#020617;border:1px solid #1e293b;border-radius:10px;padding:10px;font-size:11px;color:#38bdf8;word-break:break-all;margin-bottom:14px;white-space:pre-wrap}
  a{display:inline-flex;align-items:center;min-height:44px;background:#06b6d4;color:#020617;font-weight:700;font-size:13px;text-decoration:none;padding:0 16px;border-radius:10px}
</style>
</head>
<body>
  <div class="card">
    <h1>${esc(title)}</h1>
    <p>${esc(messageDe)}</p>
    <code>${esc(targetUrl)}${detail ? `\n${esc(detail)}` : ''}</code>
    <a href="${esc(targetUrl)}" target="_blank" rel="noopener noreferrer">Direkt im neuen Tab öffnen</a>
  </div>
</body>
</html>`;
}

/**
 * Injected as the very first script inside proxied HTML pages so SPAs and external sites
 * route root-relative fetch/XHR/WebSocket/DOM asset URLs and link clicks through `/api/lan-proxy/<id>/`
 * and notify the parent EmbeddedWebViewer toolbar about URL & title updates.
 */
function buildProxyClientShim(proxyPrefix: string, origin: string): string {
  const safePrefix = JSON.stringify(proxyPrefix);
  const safeOrigin = JSON.stringify(origin);
  return `<script data-onehome-proxy-shim="1">(function(){
var P=${safePrefix},O=${safeOrigin};
function b64u(s){
  try{
    var bytes=new TextEncoder().encode(s),bin='';
    for(var i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
  }catch(e){return '';}
}
function rw(u){
  if(typeof u!=='string'||!u)return u;
  if(u.indexOf(P)===0||u.indexOf('/api/lan-proxy/')===0)return u;
  if(u.indexOf('data:')===0||u.indexOf('blob:')===0||u.indexOf('javascript:')===0||u.indexOf('mailto:')===0||u.indexOf('tel:')===0||u.indexOf('#')===0)return u;
  if(u.indexOf(O+'/')===0)return P+u.slice(O.length);
  if(u===O)return P+'/';
  if(u.charAt(0)==='/'&&u.charAt(1)!=='/')return P+u;
  return u;
}
function rwNav(u){
  if(typeof u!=='string'||!u)return u;
  if(u.indexOf('/api/lan-proxy/')===0)return u;
  if(u.indexOf('data:')===0||u.indexOf('blob:')===0||u.indexOf('javascript:')===0||u.indexOf('mailto:')===0||u.indexOf('tel:')===0||u.indexOf('#')===0)return u;
  try{
    var resolved=new URL(u,O+currentPath());
    if(resolved.protocol!=='http:'&&resolved.protocol!=='https:')return u;
    var enc=b64u(resolved.origin);
    if(!enc)return u;
    return '/api/lan-proxy/'+enc+(resolved.pathname||'/')+resolved.search+resolved.hash;
  }catch(e){return rw(u);}
}
function currentPath(){
  var p=location.pathname||'';
  if(p.indexOf(P)===0){
    var rest=p.slice(P.length);
    return rest&&rest.charAt(0)==='/'?rest:'/'+rest;
  }
  return p||'/';
}
function notifyParent(){
  try{
    if(window.parent&&window.parent!==window){
      window.parent.postMessage({
        type:'oh-embedded-nav',
        url:O+currentPath()+location.search+location.hash,
        title:document.title||''
      },location.origin);
    }
  }catch(e){}
}
function rwWs(u){
  if(typeof u!=='string')return u;
  try{
    var parsed=new URL(u,location.href);
    var pWs=(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host;
    if(parsed.pathname.indexOf('/api/lan-proxy/')===0)return pWs+parsed.pathname+parsed.search;
    if(parsed.origin===location.origin||(parsed.protocol.replace('ws','http')+'//'+parsed.host)===O){
      return pWs+P+(parsed.pathname.charAt(0)==='/'?parsed.pathname:'/'+parsed.pathname)+parsed.search;
    }
  }catch(e){}
  return u;
}
var origFetch=window.fetch;
if(origFetch){
  window.fetch=function(input,init){
    if(typeof input==='string')return origFetch.call(this,rw(input),init);
    if(input&&typeof input.url==='string'){
      var nu=rw(input.url);
      if(nu!==input.url)return origFetch.call(this,new Request(nu,input),init);
    }
    return origFetch.call(this,input,init);
  };
}
var origOpen=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(m,u){
  var args=Array.prototype.slice.call(arguments);
  if(typeof u==='string')args[1]=rw(u);
  return origOpen.apply(this,args);
};
var origSetAttr=Element.prototype.setAttribute;
Element.prototype.setAttribute=function(n,v){
  var ln=String(n||'').toLowerCase();
  if((ln==='src'||ln==='href'||ln==='action')&&typeof v==='string')v=rw(v);
  return origSetAttr.call(this,n,v);
};
function patchProp(Ctor,prop){
  try{
    var d=Object.getOwnPropertyDescriptor(Ctor.prototype,prop);
    if(!d||!d.set)return;
    Object.defineProperty(Ctor.prototype,prop,{
      configurable:true,enumerable:d.enumerable,
      get:function(){return d.get.call(this);},
      set:function(v){return d.set.call(this,typeof v==='string'?rw(v):v);}
    });
  }catch(e){}
}
patchProp(HTMLScriptElement,'src');
patchProp(HTMLImageElement,'src');
patchProp(HTMLLinkElement,'href');
patchProp(HTMLIFrameElement,'src');
patchProp(HTMLFormElement,'action');
var OrigWS=window.WebSocket;
if(OrigWS){
  window.WebSocket=function(u,prot){return prot!==undefined?new OrigWS(rwWs(u),prot):new OrigWS(rwWs(u));};
  window.WebSocket.prototype=OrigWS.prototype;
  window.WebSocket.CONNECTING=OrigWS.CONNECTING;
  window.WebSocket.OPEN=OrigWS.OPEN;
  window.WebSocket.CLOSING=OrigWS.CLOSING;
  window.WebSocket.CLOSED=OrigWS.CLOSED;
}
var OrigES=window.EventSource;
if(OrigES){
  window.EventSource=function(u,cfg){return new OrigES(rw(u),cfg);};
  window.EventSource.prototype=OrigES.prototype;
}
['pushState','replaceState'].forEach(function(fn){
  var orig=history[fn];
  if(!orig)return;
  history[fn]=function(st,t,u){
    if(typeof u==='string')u=rw(u);
    var res=orig.call(this,st,t,u);
    notifyParent();
    return res;
  };
});
document.addEventListener('click',function(ev){
  if(ev.defaultPrevented||ev.button!==0||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey)return;
  var el=ev.target;
  while(el&&el.tagName!=='A')el=el.parentElement;
  if(!el)return;
  var rawHref=el.getAttribute('href');
  if(!rawHref||rawHref.charAt(0)==='#')return;
  if(rawHref.indexOf('http://')===0||rawHref.indexOf('https://')===0||rawHref.indexOf('//')===0){
    var targetHref=rwNav(rawHref);
    if(targetHref&&targetHref.indexOf('/api/lan-proxy/')===0){
      ev.preventDefault();
      location.assign(targetHref);
    }
  }
},true);
window.addEventListener('DOMContentLoaded',notifyParent);
window.addEventListener('load',notifyParent);
window.addEventListener('hashchange',notifyParent);
window.addEventListener('popstate',notifyParent);
})();</script>`;
}

export function extractProxyOriginFromCookie(cookieHeader?: string): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${LAN_PROXY_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function extractProxyOriginFromReferer(refererHeader?: string): string | null {
  if (!refererHeader) return null;
  const match = refererHeader.match(/\/api\/lan-proxy\/([^/?#]+)/);
  return match?.[1] ?? null;
}

function decompressBuffer(buf: Buffer, encoding: string): Buffer {
  const enc = encoding.trim().toLowerCase();
  if (!enc || enc === 'identity') return buf;
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
    if (enc === 'deflate') return zlib.inflateSync(buf);
    if (enc === 'br') return zlib.brotliDecompressSync(buf);
  } catch {
    // Upstream sent uncompressed bytes despite header or malformed stream -> return raw buffer
  }
  return buf;
}

export function rewriteJsForProxy(js: string, proxyPrefix: string, origin: string): string {
  const safeOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = js;
  // Static ES module imports/exports with root-relative paths: from "/..." or import "/..."
  out = out.replace(
    /(\b(?:from|import)\s*)(["'])\/(?!\/|api\/lan-proxy\/)/g,
    `$1$2${proxyPrefix}/`
  );
  // Dynamic import("/...")
  out = out.replace(
    /(\bimport\s*\(\s*)(["'])\/(?!\/|api\/lan-proxy\/)/g,
    `$1$2${proxyPrefix}/`
  );
  // Explicit self-origin references
  out = out.replace(new RegExp(`${safeOrigin}/`, 'gi'), `${proxyPrefix}/`);
  return out;
}

export function rewriteCssForProxy(css: string, proxyPrefix: string, origin: string): string {
  const safeOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = css;
  // url("/path") / url('/path') / url(/path)
  out = out.replace(
    /url\(\s*(["']?)\/(?!\/|api\/lan-proxy\/)/gi,
    `url($1${proxyPrefix}/`
  );
  // @import "/path"
  out = out.replace(
    /@import\s+(["'])\/(?!\/|api\/lan-proxy\/)/gi,
    `@import $1${proxyPrefix}/`
  );
  out = out.replace(new RegExp(`${safeOrigin}/`, 'gi'), `${proxyPrefix}/`);
  return out;
}

/** Icons and manifest of the target page: they describe that site and must not reach the OneHome tab. */
function stripForeignIconLinks(html: string): string {
  // Quoted values may contain ">" (inline SVG icons)
  return html.replace(/<link\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (tag) => {
    const rel = /\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const tokens = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? '').toLowerCase().split(/\s+/);
    return tokens.some((t) => t === 'icon' || t === 'manifest' || t === 'mask-icon' || t.startsWith('apple-touch-icon'))
      ? ''
      : tag;
  });
}

export function rewriteHtmlForProxy(html: string, proxyPrefix: string, origin: string): string {
  const safeOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = html;

  // 0. Strip meta CSP / X-Frame-Options tags that block embedding inside OneHome
  out = out.replace(
    /<meta[^>]+http-equiv\s*=\s*["']?\s*(?:content-security-policy|x-frame-options)\s*["']?[^>]*>/gi,
    ''
  );

  out = stripForeignIconLinks(out);

  // 0b. Strip SRI integrity attributes so rewritten scripts/stylesheets execute cleanly
  out = out.replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');

  // 1. Rewrite root-relative attributes: href="/foo", src="/bar", action="/baz", data-src="/qux", poster="/img"
  out = out.replace(
    /\b(href|src|action|data-src|poster)=(["'])\/(?!\/|api\/lan-proxy\/)/gi,
    `$1=$2${proxyPrefix}/`
  );

  // 1b. Keep link/form navigation inside the embedded iframe instead of escaping to top/new tab
  out = out.replace(
    /(<(?:a|form)\b[^>]*?\btarget=)(["'])(?:_top|_parent|_blank)\2/gi,
    '$1$2_self$2'
  );

  // 2. Rewrite meta http-equiv="refresh" URL=/...
  out = out.replace(
    /(content=["'][^"']*?url=)\/(?!\/|api\/lan-proxy\/)/gi,
    `$1${proxyPrefix}/`
  );

  // 3. Rewrite absolute self-origin URLs
  out = out.replace(new RegExp(`${safeOrigin}/`, 'gi'), `${proxyPrefix}/`);

  // 4. Inject <base> + JS runtime shim as the very first tags inside <head>
  const headInject = `<base href="${proxyPrefix}/">${buildProxyClientShim(proxyPrefix, origin)}`;
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}${headInject}`);
  } else {
    out = `${headInject}${out}`;
  }
  return out;
}

export async function handleLanProxyRequest(
  req: Request,
  res: Response,
  allowedOrigins: Set<string>,
  devices: NetworkDevice[] = [],
  overrideEncodedOrigin?: string,
  overridePath?: string,
  policyOptions: LanProxyPolicyOptions = {}
): Promise<void> {
  const rawParam = overrideEncodedOrigin ?? req.params.encodedOrigin;
  const encodedOrigin = Array.isArray(rawParam) ? rawParam[0] ?? '' : String(rawParam ?? '');
  const origin = decodeProxyOrigin(encodedOrigin);
  const targetClass = origin
    ? classifyProxyTarget(origin, allowedOrigins, policyOptions)
    : ({ allowed: false, kind: 'blocked', reason: 'invalid_origin' } as const);

  if (!origin || !targetClass.allowed || targetClass.kind === 'blocked') {
    res.status(403).json({
      ok: false,
      error: 'Proxy target is not an allowed local LAN service or public HTTP(S) website.',
    });
    return;
  }

  const proxyPrefix = `/api/lan-proxy/${encodedOrigin}`;
  const reqSubPath =
    overridePath ?? (req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`);
  const targetUrl = new URL(reqSubPath, origin);
  const targetPort = targetUrl.port
    ? Number(targetUrl.port)
    : targetUrl.protocol === 'https:'
      ? 443
      : 80;

  const resolved = await resolveValidatedConnectHost(
    targetUrl.hostname,
    targetPort,
    targetClass.kind,
    devices,
    policyOptions
  );
  if (!resolved.ok) {
    res.status(403).json({ ok: false, error: resolved.error });
    return;
  }

  const connectHost = resolved.connectHost;
  const client = targetUrl.protocol === 'https:' ? https : http;

  const forwardHeaders: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (
      !v ||
      lk === 'host' ||
      lk === 'connection' ||
      lk === 'accept-encoding' ||
      lk === 'content-length' ||
      lk === 'sec-fetch-site' ||
      lk === 'sec-fetch-mode' ||
      lk === 'sec-fetch-dest'
    ) {
      continue;
    }
    if (lk === 'cookie' && typeof v === 'string') {
      const cleaned = v
        .split(';')
        .map((part) => part.trim())
        .filter(
          (part) =>
            part &&
            !part.startsWith(`${LAN_PROXY_COOKIE_NAME}=`) &&
            !part.startsWith('oh_active_profile=') &&
            !part.startsWith('oh_profile_session=') &&
            !part.startsWith('oh_admin_session=')
        )
        .join('; ');
      if (cleaned) forwardHeaders['cookie'] = cleaned;
      continue;
    }
    forwardHeaders[lk] = v;
  }
  forwardHeaders['host'] = targetUrl.host;
  forwardHeaders['origin'] = origin;
  forwardHeaders['referer'] = `${origin}/`;
  forwardHeaders['accept-encoding'] = 'identity';

  let bodyBuffer: Buffer | null = null;
  let shouldPipeRawBody = false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (Buffer.isBuffer(req.body)) {
      bodyBuffer = req.body;
    } else if (typeof req.body === 'string') {
      bodyBuffer = Buffer.from(req.body, 'utf8');
    } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      const ct = String(req.headers['content-type'] ?? '');
      if (ct.includes('application/x-www-form-urlencoded')) {
        bodyBuffer = Buffer.from(
          new URLSearchParams(req.body as Record<string, string>).toString(),
          'utf8'
        );
      } else {
        bodyBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
      }
    } else if (!req.readableEnded) {
      shouldPipeRawBody = true;
      if (req.headers['content-length']) {
        forwardHeaders['content-length'] = req.headers['content-length'];
      }
    }
    if (bodyBuffer) {
      forwardHeaders['content-length'] = String(bodyBuffer.length);
    }
  }

  const upstreamReq = client.request(
    {
      hostname: connectHost,
      port: targetPort,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers: forwardHeaders,
      servername: net.isIP(targetUrl.hostname) ? undefined : targetUrl.hostname,
      // Strict TLS verification for public external HTTPS; self-signed certs allowed only for configured LAN devices
      rejectUnauthorized: targetClass.kind === 'external',
      timeout: 12000,
    },
    (upstreamRes) => {
      const status = upstreamRes.statusCode ?? 200;
      const contentType = String(upstreamRes.headers['content-type'] ?? '').toLowerCase();
      const upstreamEncoding = String(upstreamRes.headers['content-encoding'] ?? '').toLowerCase();

      // Guard against redirects to blocked SSRF targets (localhost, metadata, non-HTTP, unconfigured LAN)
      const rawLocation = upstreamRes.headers['location'];
      if (typeof rawLocation === 'string' && status >= 300 && status < 400) {
        try {
          const locUrl = new URL(rawLocation, targetUrl);
          if (locUrl.origin !== origin) {
            const locClass = classifyProxyTarget(locUrl.origin, allowedOrigins, policyOptions);
            if (!locClass.allowed) {
              upstreamRes.resume();
              res
                .status(403)
                .setHeader('content-type', 'text/html; charset=utf-8')
                .send(
                  renderDiagnosticHtml(
                    'Weiterleitung aus Sicherheitsgründen blockiert',
                    'Die Zielseite versucht eine Weiterleitung auf ein nicht freigegebenes internes oder unsicheres Ziel.',
                    targetUrl.toString(),
                    `Blocked redirect target: ${locUrl.origin}`
                  )
                );
              return;
            }
          }
        } catch {
          // Non-URL location header ignored below
        }
      }

      const isHtml =
        contentType.includes('text/html') || contentType.includes('application/xhtml+xml');
      const isCss = contentType.includes('text/css');
      const isJs =
        contentType.includes('javascript') || contentType.includes('application/ecmascript');
      const isSoapOrXml =
        contentType.includes('xml') ||
        (req.method === 'GET' && (status === 405 || status === 501));
      const needsRewrite = isHtml || isCss || isJs || isSoapOrXml;

      const setCookies: string[] = [];

      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        const lk = k.toLowerCase();
        if (!v || STRIPPED_RESPONSE_HEADERS.has(lk)) continue;
        if (needsRewrite && STRIPPED_REWRITTEN_HEADERS.has(lk)) continue;
        if (lk === 'location' && typeof v === 'string') {
          try {
            const locUrl = new URL(v, targetUrl);
            if (locUrl.origin === origin) {
              res.setHeader('location', `${proxyPrefix}${locUrl.pathname}${locUrl.search}${locUrl.hash}`);
            } else if (isAllowedProxyOrigin(locUrl.origin, allowedOrigins, policyOptions)) {
              const nextEnc = encodeProxyOrigin(locUrl.origin);
              res.setHeader('location', `/api/lan-proxy/${nextEnc}${locUrl.pathname}${locUrl.search}${locUrl.hash}`);
            }
          } catch {
            // Omit malformed redirect locations
          }
          continue;
        }
        if (lk === 'set-cookie') {
          const cookies = (Array.isArray(v) ? v : [v]).map((c) =>
            c
              .replace(/;\s*Domain=[^;]+/gi, '')
              .replace(/;\s*Secure/gi, '')
              .replace(/;\s*SameSite=[^;]+/gi, '; SameSite=Lax')
              .replace(/;\s*Path=[^;]+/gi, '; Path=/')
          );
          setCookies.push(...cookies);
          continue;
        }
        res.setHeader(k, v);
      }

      if (isHtml) {
        setCookies.push(`${LAN_PROXY_COOKIE_NAME}=${encodeURIComponent(encodedOrigin)}; Path=/; SameSite=Lax`);
      }
      if (setCookies.length > 0) {
        res.setHeader('set-cookie', setCookies);
      }

      if (needsRewrite) {
        const chunks: Buffer[] = [];
        upstreamRes.on('data', (c: Buffer) => chunks.push(c));
        upstreamRes.on('end', () => {
          const rawBuf = Buffer.concat(chunks);
          const decodedBuf = decompressBuffer(rawBuf, upstreamEncoding);
          const text = decodedBuf.toString('utf8');
          const acceptsHtml = String(req.headers.accept ?? '').includes('text/html');
          if (
            !isCss &&
            !isJs &&
            (text.includes('SOAP-ENV:') ||
              text.includes('HTTP GET method not implemented') ||
              (req.method === 'GET' && acceptsHtml && (status === 405 || status === 501)))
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
          if (isCss) {
            const rewritten = rewriteCssForProxy(text, proxyPrefix, origin);
            res.status(status).setHeader('content-type', 'text/css; charset=utf-8').send(rewritten);
            return;
          }
          if (isJs) {
            const rewritten = rewriteJsForProxy(text, proxyPrefix, origin);
            res
              .status(status)
              .setHeader('content-type', contentType || 'application/javascript; charset=utf-8')
              .send(rewritten);
            return;
          }
          res.status(status).send(decodedBuf);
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
            'Zeitüberschreitung beim Laden der Webseite',
            'Die Zielseite hat innerhalb von 12 Sekunden nicht geantwortet. Du kannst es erneut versuchen oder die Seite direkt im Browser öffnen.',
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
            'Webseite nicht über Proxy erreichbar',
            'Die Verbindung zur Zielseite konnte nicht hergestellt werden (z. B. Hostname nicht auflösbar, Zertifikatsfehler oder Dienst nicht erreichbar). Öffne die Seite bei Bedarf direkt im Browser.',
            targetUrl.toString(),
            `${err.message}${connectHost !== targetUrl.hostname ? ` (aufgelöst: ${connectHost})` : ''}`
          )
        );
    }
  });

  if (bodyBuffer) {
    upstreamReq.end(bodyBuffer);
  } else if (shouldPipeRawBody) {
    req.pipe(upstreamReq);
  } else {
    upstreamReq.end();
  }
}

/**
 * WebSocket Upgrade Tunnel for `/api/lan-proxy/:encodedOrigin/...`
 * (and cookie/referer-matched SPA WebSockets like Home Assistant `/api/websocket`).
 */
export async function handleLanProxyUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  allowedOrigins: Set<string>,
  devices: NetworkDevice[] = [],
  policyOptions: LanProxyPolicyOptions = {}
): Promise<void> {
  const urlStr = req.url ?? '';
  let encodedOrigin: string | null = null;
  let restPath = urlStr || '/';

  const match = urlStr.match(/^\/api\/lan-proxy\/([^/?#]+)(\/[^#]*)?$/);
  if (match) {
    encodedOrigin = match[1];
    restPath = match[2] || '/';
  } else {
    encodedOrigin =
      extractProxyOriginFromReferer(req.headers.referer) ??
      extractProxyOriginFromCookie(req.headers.cookie);
  }

  if (!encodedOrigin) {
    socket.destroy();
    return;
  }

  const origin = decodeProxyOrigin(encodedOrigin);
  const targetClass = origin
    ? classifyProxyTarget(origin, allowedOrigins, policyOptions)
    : ({ allowed: false, kind: 'blocked' } as const);

  if (!origin || !targetClass.allowed || targetClass.kind === 'blocked') {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }

  const targetUrl = new URL(restPath, origin);
  const targetPort = targetUrl.port
    ? Number(targetUrl.port)
    : targetUrl.protocol === 'https:'
      ? 443
      : 80;
  const resolved = await resolveValidatedConnectHost(
    targetUrl.hostname,
    targetPort,
    targetClass.kind,
    devices,
    policyOptions
  );
  if (!resolved.ok) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  const connectHost = resolved.connectHost;

  const isHttps = targetUrl.protocol === 'https:';
  const upstream: Duplex = isHttps
    ? tls.connect({
        host: connectHost,
        port: targetPort,
        servername: net.isIP(targetUrl.hostname) ? undefined : targetUrl.hostname,
        rejectUnauthorized: targetClass.kind === 'external',
      })
    : net.connect(targetPort, connectHost);

  upstream.on(isHttps ? 'secureConnect' : 'connect', () => {
    const headerLines = [`GET ${targetUrl.pathname}${targetUrl.search} HTTP/1.1`];
    for (const [k, v] of Object.entries(req.headers)) {
      if (!v) continue;
      const lk = k.toLowerCase();
      if (lk === 'host') {
        headerLines.push(`Host: ${targetUrl.host}`);
      } else if (lk === 'origin') {
        headerLines.push(`Origin: ${origin}`);
      } else if (lk === 'cookie' && typeof v === 'string') {
        const cleaned = v
          .split(';')
          .map((part) => part.trim())
          .filter(
            (part) =>
              part &&
              !part.startsWith(`${LAN_PROXY_COOKIE_NAME}=`) &&
              !part.startsWith('oh_active_profile=') &&
              !part.startsWith('oh_profile_session=') &&
              !part.startsWith('oh_admin_session=')
          )
          .join('; ');
        if (cleaned) headerLines.push(`Cookie: ${cleaned}`);
      } else if (Array.isArray(v)) {
        for (const item of v) headerLines.push(`${k}: ${item}`);
      } else {
        headerLines.push(`${k}: ${v}`);
      }
    }
    if (!req.headers.host) headerLines.push(`Host: ${targetUrl.host}`);
    headerLines.push('\r\n');
    upstream.write(headerLines.join('\r\n'));
    if (head && head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
}
