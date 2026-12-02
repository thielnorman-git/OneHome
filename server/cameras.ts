import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { Request, Response } from 'express';
import type {
  CameraConfig,
  CameraRecordingItem,
  CameraSettings,
  CameraStreamQuality,
} from '../shared/types.js';

const RECORDINGS_ROOT = path.resolve(process.cwd(), 'data', 'recordings');

interface ActiveRecording {
  proc: ChildProcess;
  startedAt: string;
  cameraId: string;
}

const activeRecordings = new Map<string, ActiveRecording>();
let cachedFfmpegPath: string | null | undefined;

function findWindowsFfmpegCandidates(): string[] {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? '';
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
      const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      try {
        if (fs.existsSync(wingetRoot)) {
          for (const dir of fs.readdirSync(wingetRoot)) {
            if (!dir.toLowerCase().includes('ffmpeg')) continue;
            const pkgDir = path.join(wingetRoot, dir);
            const walk = (d: string, depth: number) => {
              if (depth > 5) return;
              try {
                for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
                  const full = path.join(d, entry.name);
                  if (entry.isFile() && entry.name.toLowerCase() === 'ffmpeg.exe') {
                    candidates.push(full);
                  } else if (entry.isDirectory()) {
                    walk(full, depth + 1);
                  }
                }
              } catch {
                // ignore unreadable dir
              }
            };
            walk(pkgDir, 0);
          }
        }
      } catch {
        // ignore
      }
    }
    candidates.push(
      'C:\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe'
    );
  } else {
    candidates.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg');
  }
  return candidates;
}

export function resolveFfmpegBinary(customPath?: string): string | null {
  const trimmed = customPath?.trim();
  if (trimmed) {
    if (fs.existsSync(trimmed)) return trimmed;
    const probe = spawnSync(trimmed, ['-version'], { stdio: 'ignore', timeout: 2500 });
    if (probe.status === 0) return trimmed;
  }

  // Only cache positive hits so installing ffmpeg works without needing a restart
  if (cachedFfmpegPath) return cachedFfmpegPath;

  const fromPath = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2500 });
  if (fromPath.status === 0) {
    cachedFfmpegPath = 'ffmpeg';
    return cachedFfmpegPath;
  }

  for (const cand of findWindowsFfmpegCandidates()) {
    if (fs.existsSync(cand)) {
      cachedFfmpegPath = cand;
      return cachedFfmpegPath;
    }
  }

  return null;
}

export function isValidRtspUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'rtsp:' || u.protocol === 'rtsps:' || u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function canAccessCamera(
  cameraSettings: CameraSettings | undefined,
  camera: CameraConfig,
  ctx: { isAdmin: boolean; profileId?: string }
): boolean {
  if (!cameraSettings?.enabled) return false;
  if (!camera.enabled) return false;
  if (ctx.isAdmin) return true;
  if (camera.accessMode === 'admin_only') return false;
  if (camera.accessMode === 'all_family') return true;
  if (camera.accessMode === 'selected_profiles') {
    return Boolean(ctx.profileId && camera.allowedProfileIds.includes(ctx.profileId));
  }
  return false;
}

export function pickStreamUrl(camera: CameraConfig, quality: CameraStreamQuality): string {
  if (quality === 'sub' && camera.subStreamUrl?.trim()) {
    return camera.subStreamUrl.trim();
  }
  return camera.mainStreamUrl.trim();
}

export function getCameraRecordingState(cameraId: string): { recording: boolean; startedAt?: string } {
  const active = activeRecordings.get(cameraId);
  return active ? { recording: true, startedAt: active.startedAt } : { recording: false };
}

export async function listCameraRecordings(cameraId: string): Promise<CameraRecordingItem[]> {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(RECORDINGS_ROOT, safeId);
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const items: CameraRecordingItem[] = [];
    for (const ent of entries) {
      if (!ent.isFile() || !/\.(mp4|mkv|ts)$/i.test(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const stat = await fsp.stat(full);
      items.push({
        fileName: ent.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        url: `/api/cameras/${encodeURIComponent(cameraId)}/recordings/${encodeURIComponent(ent.name)}`,
      });
    }
    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return items;
  } catch {
    return [];
  }
}

export function resolveRecordingFilePath(cameraId: string, fileName: string): string | null {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const baseName = path.basename(fileName);
  if (baseName !== fileName || !/^[a-zA-Z0-9._-]+\.(mp4|mkv|ts)$/i.test(baseName)) {
    return null;
  }
  const full = path.resolve(RECORDINGS_ROOT, safeId, baseName);
  if (!full.startsWith(path.resolve(RECORDINGS_ROOT, safeId))) return null;
  return full;
}

export async function startCameraRecording(
  camera: CameraConfig,
  customFfmpegPath?: string
): Promise<{ ok: boolean; error?: string; startedAt?: string }> {
  const existing = activeRecordings.get(camera.id);
  if (existing) {
    return { ok: true, startedAt: existing.startedAt };
  }
  const ffmpegBin = resolveFfmpegBinary(customFfmpegPath);
  if (!ffmpegBin) {
    return {
      ok: false,
      error: 'ffmpeg wurde auf dem Server nicht gefunden. Installiere ffmpeg (z. B. winget install Gyan.FFmpeg) oder trage den Pfad in den Kamera-Einstellungen ein.',
    };
  }
  const streamUrl = camera.mainStreamUrl.trim();
  if (!isValidRtspUrl(streamUrl)) {
    return { ok: false, error: 'Ungültige Hauptstream-URL.' };
  }

  const safeId = camera.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outDir = path.join(RECORDINGS_ROOT, safeId);
  await fsp.mkdir(outDir, { recursive: true });
  const segmentSec = Math.max(30, Math.min(3600, Number(camera.segmentSeconds) || 600));
  const outPattern = path.join(outDir, 'kamera_%Y-%m-%d_%H-%M-%S.mp4');

  const proc = spawn(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-rtsp_transport',
      'tcp',
      '-i',
      streamUrl,
      '-c',
      'copy',
      '-f',
      'segment',
      '-segment_time',
      String(segmentSec),
      '-reset_timestamps',
      '1',
      '-strftime',
      '1',
      outPattern,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );

  const startedAt = new Date().toISOString();
  activeRecordings.set(camera.id, { proc, startedAt, cameraId: camera.id });

  proc.on('exit', () => {
    const cur = activeRecordings.get(camera.id);
    if (cur?.proc === proc) activeRecordings.delete(camera.id);
  });
  proc.on('error', () => {
    const cur = activeRecordings.get(camera.id);
    if (cur?.proc === proc) activeRecordings.delete(camera.id);
  });

  return { ok: true, startedAt };
}

export function stopCameraRecording(cameraId: string): { ok: boolean; stopped: boolean } {
  const active = activeRecordings.get(cameraId);
  if (!active) return { ok: true, stopped: false };
  activeRecordings.delete(cameraId);
  try {
    // Send 'q' so ffmpeg finalizes the current MP4 moov atom cleanly
    active.proc.stdin?.write('q\n');
  } catch {
    // fallback to kill
  }
  setTimeout(() => {
    if (!active.proc.killed) {
      try {
        active.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }, 1500);
  return { ok: true, stopped: true };
}

export async function captureCameraSnapshot(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  customFfmpegPath?: string
): Promise<{ ok: true; jpeg: Buffer } | { ok: false; error: string }> {
  const ffmpegBin = resolveFfmpegBinary(customFfmpegPath);
  if (!ffmpegBin) {
    return {
      ok: false,
      error: 'ffmpeg ist nicht installiert (z. B. winget install Gyan.FFmpeg).',
    };
  }
  const streamUrl = pickStreamUrl(camera, quality);
  if (!isValidRtspUrl(streamUrl)) {
    return { ok: false, error: 'Ungültige RTSP-URL.' };
  }

  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-fflags',
        'nobuffer',
        '-flags',
        'low_delay',
        '-rtsp_transport',
        'tcp',
        '-i',
        streamUrl,
        '-an',
        '-frames:v',
        '1',
        '-f',
        'mjpeg',
        '-q:v',
        '4',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const chunks: Buffer[] = [];
    let errText = '';
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve({ ok: false, error: 'Zeitüberschreitung beim Abrufen des Kamerabilds (10s).' });
    }, 10000);

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.stderr.on('data', (c: Buffer) => {
      errText += c.toString('utf8');
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      if (code === 0 && buf.length > 200) {
        resolve({ ok: true, jpeg: buf });
      } else {
        resolve({
          ok: false,
          error: errText.trim() || `Kein Kamerabild erhalten (ffmpeg exit ${code ?? -1}).`,
        });
      }
    });
  });
}

export function streamCameraMjpeg(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  req: Request,
  res: Response,
  customFfmpegPath?: string
): void {
  const ffmpegBin = resolveFfmpegBinary(customFfmpegPath);
  if (!ffmpegBin) {
    res.status(503).json({
      ok: false,
      error: 'ffmpeg ist nicht installiert. Installiere ffmpeg (winget install Gyan.FFmpeg) für Live-Streaming im Browser.',
    });
    return;
  }
  const streamUrl = pickStreamUrl(camera, quality);
  if (!isValidRtspUrl(streamUrl)) {
    res.status(400).json({ ok: false, error: 'Ungültige Stream-URL.' });
    return;
  }

  const boundary = 'onehomeframe';
  const proc = spawn(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-rtsp_transport',
      'tcp',
      '-i',
      streamUrl,
      '-an',
      '-f',
      'mpjpeg',
      '-boundary_tag',
      boundary,
      '-q:v',
      quality === 'main' ? '5' : '6',
      '-r',
      quality === 'main' ? '12' : '10',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let headersFlushed = false;
  let errText = '';

  const startTimeout = setTimeout(() => {
    if (!headersFlushed) {
      cleanup();
      if (!res.headersSent) {
        res.status(504).json({ ok: false, error: 'Kamera liefert keine Frames (Zeitüberschreitung 10s).' });
      }
    }
  }, 10000);

  proc.stderr.on('data', (c: Buffer) => {
    errText += c.toString('utf8');
  });

  proc.stdout.on('data', (chunk: Buffer) => {
    if (!headersFlushed) {
      headersFlushed = true;
      clearTimeout(startTimeout);
      res.socket?.setNoDelay(true);
      res.writeHead(200, {
        'Content-Type': `multipart/x-mixed-replace; boundary=${boundary}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
    }
    if (!res.writableEnded) {
      res.write(chunk);
    }
  });

  const cleanup = () => {
    clearTimeout(startTimeout);
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 800);
  };

  req.on('close', cleanup);
  proc.on('close', (code) => {
    clearTimeout(startTimeout);
    if (!headersFlushed && !res.headersSent) {
      res.status(502).json({
        ok: false,
        error: errText.trim() || `Kamera-Stream beendet (ffmpeg exit ${code ?? -1}).`,
      });
      return;
    }
    if (!res.writableEnded) res.end();
  });
  proc.on('error', (err) => {
    clearTimeout(startTimeout);
    if (!headersFlushed && !res.headersSent) {
      res.status(502).json({ ok: false, error: err.message });
      return;
    }
    if (!res.writableEnded) res.end();
  });
}

export async function testCameraConnection(
  url: string,
  customFfmpegPath?: string
): Promise<{ ok: boolean; tcpReachable: boolean; ffmpegAvailable: boolean; message: string }> {
  const ffmpegBin = resolveFfmpegBinary(customFfmpegPath);
  if (!isValidRtspUrl(url)) {
    return {
      ok: false,
      tcpReachable: false,
      ffmpegAvailable: Boolean(ffmpegBin),
      message: 'Ungültige Stream-URL (erwartet rtsp://...)',
    };
  }
  const u = new URL(url.trim());
  const port = u.port ? Number(u.port) : u.protocol === 'rtsps:' ? 322 : 554;

  const tcpReachable = await new Promise<boolean>((resolve) => {
    const sock = net.connect({ host: u.hostname, port, timeout: 3000 });
    sock.on('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve(false);
    });
    sock.on('error', () => {
      sock.destroy();
      resolve(false);
    });
  });

  if (!tcpReachable) {
    return {
      ok: false,
      tcpReachable: false,
      ffmpegAvailable: Boolean(ffmpegBin),
      message: `RTSP-Server ${u.hostname}:${port} im LAN nicht erreichbar.`,
    };
  }

  if (!ffmpegBin) {
    return {
      ok: true,
      tcpReachable: true,
      ffmpegAvailable: false,
      message: `Kamera ${u.hostname}:${port} ist erreichbar! Hinweis: Für Live-Ansicht & Aufnahme im Browser bitte ffmpeg installieren (winget install Gyan.FFmpeg).`,
    };
  }

  return {
    ok: true,
    tcpReachable: true,
    ffmpegAvailable: true,
    message: `Kamera ${u.hostname}:${port} erreichbar & ffmpeg bereit (${ffmpegBin}).`,
  };
}
