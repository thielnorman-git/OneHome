import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  classifyProxyTarget,
  encodeProxyOrigin,
  handleLanProxyRequest,
  isBlockedIpAddress,
  isPrivateIpAddress,
  isPrivateOrLanHostname,
  rewriteCssForProxy,
  rewriteHtmlForProxy,
  rewriteJsForProxy,
} from '../../server/lanProxy.js';

describe('lanProxy — IP / hostname classification & SSRF guardrails', () => {
  it('blocks loopback, unspecified, link-local / cloud metadata, and multicast IPs (incl. IPv4-mapped IPv6)', () => {
    for (const ip of [
      '0.0.0.0',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '224.0.0.1',
      '::',
      '::1',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ]) {
      expect(isBlockedIpAddress(ip), ip).toBe(true);
    }

    for (const ip of ['93.184.216.34', '1.1.1.1', '192.168.1.1', '2606:2800:220:1:248:1893:25c8:1946']) {
      expect(isBlockedIpAddress(ip), ip).toBe(false);
    }
  });

  it('detects RFC1918, CGNAT, and IPv6 ULA private addresses', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.178.1', '100.64.0.1', 'fd12:3456::1', '::ffff:192.168.1.1']) {
      expect(isPrivateIpAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '93.184.216.34']) {
      expect(isPrivateIpAddress(ip), ip).toBe(false);
    }
  });

  it('distinguishes LAN hostnames from public external hostnames', () => {
    for (const host of ['fritz.box', 'homeassistant.local', 'nas.lan', 'router.home.arpa', 'pihole', '192.168.1.10']) {
      expect(isPrivateOrLanHostname(host), host).toBe(true);
    }
    for (const host of ['example.com', 'www.bvg.de', 'sbahn.berlin', '8.8.8.8']) {
      expect(isPrivateOrLanHostname(host), host).toBe(false);
    }
  });

  it('enforces protocol, loopback, LAN allowlist, permission, and external-public policy', () => {
    const allowed = new Set(['http://192.168.1.1', 'http://127.0.0.1:8123']);

    // Unsupported protocols
    expect(classifyProxyTarget('file:///etc/passwd', allowed, { allowExternalPublic: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'unsupported_protocol',
    });
    expect(classifyProxyTarget('ftp://example.com', allowed, { allowExternalPublic: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'unsupported_protocol',
    });

    // Loopback & metadata are unconditionally blocked even if somehow present in allowedOrigins
    expect(classifyProxyTarget('http://127.0.0.1:8123', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'blocked_host',
    });
    expect(classifyProxyTarget('http://localhost:3100', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'blocked_host',
    });
    expect(classifyProxyTarget('http://169.254.169.254', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'blocked_host',
    });

    // Configured LAN requires canAccessLanServices
    expect(classifyProxyTarget('http://192.168.1.1', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: true,
      kind: 'lan',
    });
    expect(classifyProxyTarget('http://192.168.1.1', allowed, { allowExternalPublic: true, canAccessLanServices: false })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'lan_permission_required',
    });

    // Unconfigured LAN stays blocked
    expect(classifyProxyTarget('http://192.168.1.99', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'unconfigured_lan_host',
    });
    expect(classifyProxyTarget('http://nas.local', allowed, { allowExternalPublic: true, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'unconfigured_lan_host',
    });

    // Public external websites require allowExternalPublic
    expect(classifyProxyTarget('https://www.bvg.de', allowed, { allowExternalPublic: true, canAccessLanServices: false })).toEqual({
      allowed: true,
      kind: 'external',
    });
    expect(classifyProxyTarget('https://www.bvg.de', allowed, { allowExternalPublic: false, canAccessLanServices: true })).toEqual({
      allowed: false,
      kind: 'blocked',
      reason: 'external_not_enabled',
    });
  });
});

describe('lanProxy — HTML / CSS / JS rewriting', () => {
  const origin = 'https://example.org';
  const prefix = `/api/lan-proxy/${encodeProxyOrigin(origin)}`;

  it('strips meta CSP/XFO and SRI integrity, keeps navigation inside iframe, rewrites relative URLs, and injects shim', () => {
    const html = [
      '<!doctype html><html><head>',
      '<meta http-equiv="Content-Security-Policy" content="frame-ancestors \'none\'">',
      '<meta http-equiv="X-Frame-Options" content="DENY">',
      '<meta http-equiv="refresh" content="5;url=/next">',
      '<link rel="stylesheet" href="/assets/app.css" integrity="sha384-abc123">',
      '<script src="https://example.org/app.js" integrity=\'sha256-xyz\'></script>',
      '</head><body>',
      '<a href="/info" target="_blank">Info</a>',
      '<form action="/submit" target="_top"><img src="/logo.png" data-src="/lazy.png"></form>',
      '</body></html>',
    ].join('');

    const rewritten = rewriteHtmlForProxy(html, prefix, origin);
    expect(rewritten).not.toMatch(/http-equiv="Content-Security-Policy"/i);
    expect(rewritten).not.toMatch(/http-equiv="X-Frame-Options"/i);
    expect(rewritten).not.toMatch(/integrity=/i);
    expect(rewritten).toContain(`<base href="${prefix}/">`);
    expect(rewritten).toContain('oh-embedded-nav');
    expect(rewritten).toContain(`href="${prefix}/assets/app.css"`);
    expect(rewritten).toContain(`src="${prefix}/app.js"`);
    expect(rewritten).toContain(`content="5;url=${prefix}/next"`);
    expect(rewritten).toContain(`href="${prefix}/info" target="_self"`);
    expect(rewritten).toContain(`action="${prefix}/submit" target="_self"`);
    expect(rewritten).toContain(`src="${prefix}/logo.png"`);
    expect(rewritten).toContain(`data-src="${prefix}/lazy.png"`);
  });

  it('removes the icons and manifest of the target page but keeps its other links and images', () => {
    const html = [
      '<html><head>',
      '<link rel="icon" href="/favicon.ico">',
      "<link rel='shortcut icon' href='https://example.org/f.png'>",
      '<link href="/touch.png" rel="apple-touch-icon-precomposed">',
      '<LINK REL=ICON HREF=/f.svg>',
      '<link rel="icon" href="data:image/svg+xml,<svg xmlns=\'x\'></svg>">',
      '<link rel="mask-icon" href="/mask.svg"><link rel="manifest" href="/app.webmanifest">',
      '<link rel="stylesheet" href="/icon.css"><link rel="preload" as="image" href="/icon.png">',
      '</head><body><img src="/favicon.ico"></body></html>',
    ].join('');
    const rewritten = rewriteHtmlForProxy(html, prefix, origin);
    expect(rewritten).not.toMatch(/rel=["']?[^"'>]*(icon|manifest)/i);
    expect(rewritten).not.toContain('svg>');
    expect(rewritten).toContain(`<link rel="stylesheet" href="${prefix}/icon.css">`);
    expect(rewritten).toContain(`href="${prefix}/icon.png"`);
    expect(rewritten).toContain(`<img src="${prefix}/favicon.ico">`);
  });

  it('rewrites root-relative and self-origin URLs in CSS and JS', () => {
    const css = `@import "/base.css"; body { background: url("/bg.png"); } .x { background: url(https://example.org/a.svg); }`;
    const rewrittenCss = rewriteCssForProxy(css, prefix, origin);
    expect(rewrittenCss).toContain(`@import "${prefix}/base.css"`);
    expect(rewrittenCss).toContain(`url("${prefix}/bg.png")`);
    expect(rewrittenCss).toContain(`url(${prefix}/a.svg)`);

    const js = `import x from "/mod.js"; const y = import('/lazy.js'); const api = "https://example.org/data.json";`;
    const rewrittenJs = rewriteJsForProxy(js, prefix, origin);
    expect(rewrittenJs).toContain(`from "${prefix}/mod.js"`);
    expect(rewrittenJs).toContain(`import('${prefix}/lazy.js')`);
    expect(rewrittenJs).toContain(`"${prefix}/data.json"`);
  });
});

describe('lanProxy — end-to-end request handling, headers, cookies & SSRF redirect guards', () => {
  let upstreamServer: http.Server;
  let upstreamOrigin: string;
  let lastUpstreamCookieHeader = '';

  beforeAll(async () => {
    upstreamServer = http.createServer((req, res) => {
      lastUpstreamCookieHeader = String(req.headers.cookie ?? '');
      if (req.url === '/blocked-headers') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Frame-Options': 'DENY',
          'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
          'Cross-Origin-Opener-Policy': 'same-origin',
        });
        res.end('<html><head><title>Embedded OK</title></head><body><a href="/sub" target="_top">Sub</a></body></html>');
        return;
      }
      if (req.url === '/redirect-same-origin') {
        res.writeHead(302, { Location: '/blocked-headers' });
        res.end();
        return;
      }
      if (req.url === '/redirect-cross-origin') {
        res.writeHead(302, { Location: 'https://other.example.org/landing?x=1' });
        res.end();
        return;
      }
      if (req.url === '/redirect-ssrf-metadata') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      upstreamServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = upstreamServer.address() as AddressInfo;
    upstreamOrigin = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
  });

  function createProxyApp(policyOverrides: Parameters<typeof handleLanProxyRequest>[6]) {
    const app = express();
    app.use('/api/lan-proxy/:encodedOrigin', (req, res) => {
      void handleLanProxyRequest(req, res, new Set([upstreamOrigin]), [], undefined, undefined, policyOverrides);
    });
    return app;
  }

  it('strips framing headers, rewrites HTML, and never forwards OneHome session cookies upstream', async () => {
    const app = createProxyApp({
      allowExternalPublic: true,
      canAccessLanServices: true,
      allowLoopbackForTest: true,
    });
    const encoded = encodeProxyOrigin(upstreamOrigin);
    const res = await request(app)
      .get(`/api/lan-proxy/${encoded}/blocked-headers`)
      .set(
        'Cookie',
        'oh_profile_session=secret-profile; oh_admin_session=secret-admin; oh_active_profile=p1; onehome_lan_proxy=abc; upstream_session=keepme'
      );

    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.headers['cross-origin-opener-policy']).toBeUndefined();
    expect(res.text).toContain(`<base href="/api/lan-proxy/${encoded}/">`);
    expect(res.text).toContain(`href="/api/lan-proxy/${encoded}/sub" target="_self"`);
    expect(lastUpstreamCookieHeader).toBe('upstream_session=keepme');
  });

  it('rewrites allowed same-origin and cross-origin 302 redirects into proxy paths', async () => {
    const app = createProxyApp({
      allowExternalPublic: true,
      canAccessLanServices: true,
      allowLoopbackForTest: true,
    });
    const encoded = encodeProxyOrigin(upstreamOrigin);

    const sameRes = await request(app).get(`/api/lan-proxy/${encoded}/redirect-same-origin`);
    expect(sameRes.status).toBe(302);
    expect(sameRes.headers.location).toBe(`/api/lan-proxy/${encoded}/blocked-headers`);

    const crossRes = await request(app).get(`/api/lan-proxy/${encoded}/redirect-cross-origin`);
    expect(crossRes.status).toBe(302);
    expect(crossRes.headers.location).toBe(
      `/api/lan-proxy/${encodeProxyOrigin('https://other.example.org')}/landing?x=1`
    );
  });

  it('blocks 302 redirects pointing to cloud metadata / internal SSRF targets with 403', async () => {
    const app = createProxyApp({
      allowExternalPublic: true,
      canAccessLanServices: true,
      allowLoopbackForTest: true,
    });
    const encoded = encodeProxyOrigin(upstreamOrigin);

    const res = await request(app).get(`/api/lan-proxy/${encoded}/redirect-ssrf-metadata`);
    expect(res.status).toBe(403);
    expect(res.headers.location).toBeUndefined();
    expect(res.text).toContain('Weiterleitung aus Sicherheitsgründen blockiert');
  });

  it('blocks DNS-rebinding when an external hostname resolves to loopback or RFC1918', async () => {
    const encoded = encodeProxyOrigin('https://rebind.example.test');

    const loopbackApp = createProxyApp({
      allowExternalPublic: true,
      canAccessLanServices: true,
      dnsLookup: async () => ['127.0.0.1'],
    });
    const res1 = await request(loopbackApp).get(`/api/lan-proxy/${encoded}/`);
    expect(res1.status).toBe(403);

    const rfc1918App = createProxyApp({
      allowExternalPublic: true,
      canAccessLanServices: true,
      dnsLookup: async () => ['192.168.1.50'],
    });
    const res2 = await request(rfc1918App).get(`/api/lan-proxy/${encoded}/`);
    expect(res2.status).toBe(403);
  });
});
