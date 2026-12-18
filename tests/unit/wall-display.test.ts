import { describe, it, expect } from 'vitest';
import type { FamilyProfile } from '../../shared/types.js';
import {
  canControlWallDisplay,
  isFullyKioskUserAgent,
  normalizeWallDisplay,
  parseBrightness,
  shouldShowWallDisplayControl,
} from '../../shared/wallDisplay.js';
import { isValidWallDisplayHost } from '../../server/lib/fullyKiosk.js';

const profile = (role: FamilyProfile['role']) => ({ role }) as FamilyProfile;

describe('wall display helpers', () => {
  it('who may control: admin session, admin and parent profile; not child or guest', () => {
    expect(canControlWallDisplay(null, true)).toBe(true);
    expect(canControlWallDisplay(profile('parent'), false)).toBe(true);
    expect(canControlWallDisplay(profile('admin'), false)).toBe(true);
    expect(canControlWallDisplay(profile('member'), false)).toBe(false);
    expect(canControlWallDisplay(null, false)).toBe(false);
  });

  it('parses brightness only as an integer 0..255', () => {
    expect(parseBrightness(0)).toBe(0);
    expect(parseBrightness(255)).toBe(255);
    expect(parseBrightness('128')).toBe(128);
    for (const bad of [-1, 256, 1.5, '1e2', '', 'abc', null, undefined, NaN, [1], '256', '-5']) {
      expect(parseBrightness(bad)).toBeNull();
    }
  });

  it('visibility: wall_only needs kiosk mode or the Fully user agent, remote_all shows everywhere; always needs right and enabled', () => {
    const base = { allowed: true, enabled: true, kioskMode: false, userAgent: 'Mozilla/5.0 (iPhone)' };
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'wall_only' })).toBe(false);
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'wall_only', kioskMode: true })).toBe(true);
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'wall_only', userAgent: 'Mozilla/5.0 (Linux; Android 13) FullyKioskBrowser/1.57' })).toBe(true);
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'remote_all' })).toBe(true);
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'remote_all', allowed: false })).toBe(false);
    expect(shouldShowWallDisplayControl({ ...base, visibility: 'remote_all', enabled: false })).toBe(false);
  });

  it('recognises the Fully Kiosk user agent only', () => {
    expect(isFullyKioskUserAgent('Mozilla/5.0 (Linux; Android 12) AppleWebKit FullyKioskBrowser/1.55')).toBe(true);
    expect(isFullyKioskUserAgent('Mozilla/5.0 (iPad; CPU OS 17) Safari/604.1')).toBe(false);
    expect(isFullyKioskUserAgent(undefined)).toBe(false);
  });

  it('normalises stored values and falls back to safe defaults', () => {
    expect(normalizeWallDisplay(undefined)).toEqual({ enabled: false, host: '', port: 2323, password: '', visibility: 'wall_only' });
    expect(normalizeWallDisplay({ enabled: 'yes', port: 70000, visibility: 'x', host: ' 10.0.0.2 ' })).toMatchObject({
      enabled: false,
      port: 2323,
      visibility: 'wall_only',
      host: '10.0.0.2',
    });
  });

  it('host validation: LAN IPs and host names only, no URLs, no public or metadata addresses', () => {
    for (const ok of ['192.168.1.50', '10.0.0.5', '172.16.0.9', 'wall-display', 'wand.fritz.box']) expect(isValidWallDisplayHost(ok)).toBe(true);
    for (const bad of ['', 'http://192.168.1.5', '192.168.1.5/x', 'a@b', '8.8.8.8', '169.254.169.254', '172.32.0.1', '127.0.0.1', '1.2.3', 'bad host']) {
      expect(isValidWallDisplayHost(bad)).toBe(false);
    }
  });
});
