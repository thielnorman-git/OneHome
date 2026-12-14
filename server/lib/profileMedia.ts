/** Storage of profile avatar and background photos. */
import path from 'node:path';
import { getDataDir } from '../dataDir.js';
import fs from 'node:fs';

export const PROFILE_BG_DIR = path.join(getDataDir(), 'profile-backgrounds');

export const MAX_PROFILE_BG_BYTES = 3 * 1024 * 1024; // 3 MB

export function safeProfileBgKey(profileId: string): string {
  return `bg-${profileId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

export async function removeProfileBackgroundFiles(profileId: string): Promise<void> {
  const prefix = safeProfileBgKey(profileId);
  for (const ext of ['jpg', 'png', 'webp']) {
    const filePath = path.join(PROFILE_BG_DIR, `${prefix}.${ext}`);
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // ignore missing file
    }
  }
}

export function detectImageExtension(mime: string, buf: Buffer): { ext: 'jpg' | 'png' | 'webp'; contentType: string } | null {
  if (
    (mime === 'image/jpeg' || mime === 'image/jpg') &&
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    mime === 'image/png' &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (
    mime === 'image/webp' &&
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

export const PROFILE_AVATAR_DIR = path.join(getDataDir(), 'profile-avatars');

export function safeProfileAvatarKey(profileId: string): string {
  return `avatar-${profileId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

export async function removeProfileAvatarFiles(profileId: string): Promise<void> {
  const prefix = safeProfileAvatarKey(profileId);
  for (const ext of ['jpg', 'png', 'webp']) {
    const filePath = path.join(PROFILE_AVATAR_DIR, `${prefix}.${ext}`);
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // ignore missing file
    }
  }
}
