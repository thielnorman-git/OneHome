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

const STREAM_BOUNDARY = 'onehomeframe';
const IDLE_GRACE_MS = 12_000;
const SNAPSHOT_FRESH_MS = 5_000;
const START_TIMEOUT_MS = 10_000;
const STALE_FRAME_TIMEOUT_MS = 15_000;
const FAILURE_COOLDOWN_MS = 4_000;
const MAX_FRAME_BUFFER_BYTES = 4 * 1024 * 1024;
const CLIENT_BACKPRESSURE_BYTES = 512 * 1024;

type StreamFormat = 'fmp4' | 'mjpeg';
type FrameWaiter = (result: { ok: true; jpeg: Buffer } | { ok: false; error: string }) => void;

interface SharedCameraStream {
  key: string;
  cameraId: string;
  quality: CameraStreamQuality;
  format: StreamFormat;
  streamUrl: string;
  ffmpegBin: string;
  proc: ChildProcess;
  subscribers: Set<Response>;
  waiters: Set<FrameWaiter>;
  // MJPEG cached frame
  lastFrame: Buffer | null;
  // fMP4 cached initialization segment (ftyp+moov) & latest keyframe fragment (moof+mdat)
  ftypBox: Buffer | null;
  moovBox: Buffer | null;
  initSegment: Buffer | null;
  pendingMoof: Buffer | null;
  latestFragment: Buffer | null;
  hasAudio: boolean;
  lastFrameAt: number;
  lastError: string;
  frameBuffer: Buffer;
  startedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  startTimer: ReturnType<typeof setTimeout> | null;
  watchdogTimer: ReturnType<typeof setInterval> | null;
  closed: boolean;
}

const sharedStreams = new Map<string, SharedCameraStream>();
const recentFailures = new Map<string, { at: number; error: string }>();
const pendingCameraTeardowns = new Map<string, Promise<void>>();

function extractMpjpegFrames(
  input: Buffer,
  boundary: string
): { frames: Buffer[]; remainder: Buffer } {
  const marker = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  const frames: Buffer[] = [];
  let buf = input;

  while (buf.length > 0) {
    const startIdx = buf.indexOf(marker);
    if (startIdx === -1) {
      // Retain only a small tail in case the boundary was split across chunks
      const keep = Math.min(buf.length, marker.length);
      buf = keep > 0 && buf.length <= MAX_FRAME_BUFFER_BYTES ? buf.subarray(buf.length - keep) : Buffer.alloc(0);
      break;
    }
    if (startIdx > 0) {
      buf = buf.subarray(startIdx);
    }

    const headerEnd = buf.indexOf(headerSep, marker.length);
    if (headerEnd === -1) {
      if (buf.length > MAX_FRAME_BUFFER_BYTES) buf = Buffer.alloc(0);
      break;
    }

    const headerStr = buf.subarray(marker.length, headerEnd).toString('ascii');
    const clMatch = headerStr.match(/Content-Length:\s*(\d+)/i);
    const bodyStart = headerEnd + headerSep.length;

    if (clMatch) {
      const len = Number(clMatch[1]);
      if (Number.isFinite(len) && len > 0 && len < 10 * 1024 * 1024) {
        if (buf.length < bodyStart + len) {
          break; // wait for rest of JPEG frame
        }
        const jpeg = Buffer.from(buf.subarray(bodyStart, bodyStart + len));
        if (jpeg.length > 200) {
          frames.push(jpeg);
        }
        let nextOffset = bodyStart + len;
        if (buf.length >= nextOffset + 2 && buf[nextOffset] === 13 && buf[nextOffset + 1] === 10) {
          nextOffset += 2;
        }
        buf = buf.subarray(nextOffset);
        continue;
      }
    }

    // Fallback when Content-Length is absent: delimit by next boundary
    const nextIdx = buf.indexOf(marker, bodyStart);
    if (nextIdx === -1) {
      if (buf.length > MAX_FRAME_BUFFER_BYTES) buf = Buffer.alloc(0);
      break;
    }
    let bodyEnd = nextIdx;
    if (bodyEnd >= bodyStart + 2 && buf[bodyEnd - 2] === 13 && buf[bodyEnd - 1] === 10) {
      bodyEnd -= 2;
    }
    const jpeg = Buffer.from(buf.subarray(bodyStart, bodyEnd));
    if (jpeg.length > 200) {
      frames.push(jpeg);
    }
    buf = buf.subarray(nextIdx);
  }

  return { frames, remainder: buf };
}

function flushMjpegHeaders(res: Response): void {
  if (res.headersSent) return;
  res.socket?.setNoDelay(true);
  res.writeHead(200, {
    'Content-Type': `multipart/x-mixed-replace; boundary=${STREAM_BOUNDARY}`,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
}

function flushFmp4Headers(res: Response, initSegment: Buffer): boolean {
  if (res.writableEnded || res.destroyed) return false;
  if (!res.headersSent) {
    res.socket?.setNoDelay(true);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    try {
      res.write(initSegment);
    } catch {
      return false;
    }
  }
  return true;
}

function writeFmp4FragmentToClient(res: Response, initSegment: Buffer, fragment: Buffer): boolean {
  if (!flushFmp4Headers(res, initSegment)) return false;
  if (res.writableEnded || res.destroyed) return false;
  // Drop fragments for slow/stalled clients so they never stall FFmpeg or the camera
  if (res.writableLength > CLIENT_BACKPRESSURE_BYTES * 2) return true;
  try {
    res.write(fragment);
    return true;
  } catch {
    return false;
  }
}

function extractMp4Boxes(input: Buffer): { boxes: Array<{ type: string; data: Buffer }>; remainder: Buffer } {
  const boxes: Array<{ type: string; data: Buffer }> = [];
  let buf = input;

  while (buf.length >= 8) {
    const size = buf.readUInt32BE(0);
    const type = buf.subarray(4, 8).toString('ascii');
    if (size < 8 || size > 16 * 1024 * 1024) {
      // Corrupt/resync guard
      buf = Buffer.alloc(0);
      break;
    }
    if (buf.length < size) {
      break;
    }
    boxes.push({ type, data: Buffer.from(buf.subarray(0, size)) });
    buf = buf.subarray(size);
  }

  return { boxes, remainder: buf };
}

function extractJpegFromFmp4(
  ffmpegBin: string,
  initSegment: Buffer,
  fragment: Buffer
): Promise<{ ok: true; jpeg: Buffer } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegBin,
      ['-hide_banner', '-loglevel', 'error', '-f', 'mp4', '-i', 'pipe:0', '-frames:v', '1', '-f', 'mjpeg', '-q:v', '4', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const chunks: Buffer[] = [];
    let errText = '';
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve({ ok: false, error: 'Snapshot-Konvertierung aus fMP4-Cache abgelaufen.' });
    }, 4000);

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
      const jpeg = Buffer.concat(chunks);
      if (code === 0 && jpeg.length > 200) {
        resolve({ ok: true, jpeg });
      } else {
        resolve({ ok: false, error: errText.trim() || `Snapshot-Extraktion fehlgeschlagen (exit ${code ?? -1}).` });
      }
    });

    try {
      proc.stdin.end(Buffer.concat([initSegment, fragment]));
    } catch {
      // ignore
    }
  });
}

function writeMjpegFrameToClient(res: Response, jpeg: Buffer): boolean {
  if (res.writableEnded || res.destroyed) return false;
  // Drop frames for slow/stalled clients so they never create backpressure on ffmpeg/camera
  if (res.writableLength > CLIENT_BACKPRESSURE_BYTES) return true;
  const header = Buffer.from(
    `--${STREAM_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`
  );
  try {
    res.write(header);
    res.write(jpeg);
    res.write('\r\n');
    return true;
  } catch {
    return false;
  }
}

function terminateSharedStream(hub: SharedCameraStream, reason?: string): void {
  if (hub.closed) return;
  hub.closed = true;
  if (hub.idleTimer) clearTimeout(hub.idleTimer);
  if (hub.startTimer) clearTimeout(hub.startTimer);
  if (hub.watchdogTimer) clearInterval(hub.watchdogTimer);
  hub.idleTimer = null;
  hub.startTimer = null;
  hub.watchdogTimer = null;

  if (sharedStreams.get(hub.key) === hub) {
    sharedStreams.delete(hub.key);
  }

  const errMsg = reason || hub.lastError.trim() || 'Kamera-Stream beendet.';
  if (hub.lastFrameAt === 0 && reason) {
    recentFailures.set(hub.streamUrl, { at: Date.now(), error: errMsg });
  }

  for (const waiter of hub.waiters) {
    try {
      waiter({ ok: false, error: errMsg });
    } catch {
      // ignore
    }
  }
  hub.waiters.clear();

  for (const client of hub.subscribers) {
    try {
      if (!client.headersSent) {
        client.status(502).json({ ok: false, error: errMsg });
      } else if (!client.writableEnded) {
        client.end();
      }
    } catch {
      // ignore
    }
  }
  hub.subscribers.clear();

  const proc = hub.proc;
  const teardownDone = new Promise<void>((resolve) => {
    if (proc.exitCode !== null || proc.killed) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve();
    };
    proc.once('exit', done);
    proc.once('close', done);

    // Send 'q' via stdin so FFmpeg gracefully sends RTSP TEARDOWN (critical on Windows
    // where proc.kill('SIGTERM') hard-terminates the process without sending TEARDOWN,
    // which can leave LIVE555 servers stuck with a dangling session).
    try {
      if (proc.stdin?.writable) {
        proc.stdin.write('q\n');
        proc.stdin.end();
      }
    } catch {
      // ignore if stdin already closed
    }

    const killTimer = setTimeout(() => {
      if (proc.exitCode === null && !proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      done();
    }, 1500);
  });

  pendingCameraTeardowns.set(hub.cameraId, teardownDone);
  void teardownDone.finally(() => {
    if (pendingCameraTeardowns.get(hub.cameraId) === teardownDone) {
      pendingCameraTeardowns.delete(hub.cameraId);
    }
  });
}

function scheduleIdleTeardown(hub: SharedCameraStream): void {
  if (hub.closed || hub.subscribers.size > 0 || hub.waiters.size > 0) return;
  if (hub.idleTimer) clearTimeout(hub.idleTimer);
  hub.idleTimer = setTimeout(() => {
    if (hub.subscribers.size === 0 && hub.waiters.size === 0) {
      terminateSharedStream(hub);
    }
  }, IDLE_GRACE_MS);
}

function stopOtherQualitiesForCamera(cameraId: string, keepKey: string): void {
  for (const [k, existing] of sharedStreams.entries()) {
    if (existing.cameraId === cameraId && k !== keepKey) {
      // Enforce strictly 1 RTSP session per camera to protect LIVE555/embedded RTSP servers
      terminateSharedStream(existing);
    }
  }
}

async function waitForPendingTeardown(cameraId: string): Promise<void> {
  const pending = pendingCameraTeardowns.get(cameraId);
  if (!pending) return;
  await Promise.race([pending, new Promise<void>((r) => setTimeout(r, 1200))]);
}

async function getOrStartSharedStream(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  format: StreamFormat,
  ffmpegBin: string
): Promise<SharedCameraStream> {
  const streamUrl = pickStreamUrl(camera, quality);
  const key = `${camera.id}:${quality}:${format}`;
  const existing = sharedStreams.get(key);
  if (existing && !existing.closed && existing.streamUrl === streamUrl) {
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    return existing;
  }
  if (existing && !existing.closed) {
    terminateSharedStream(existing);
  }

  // Strictly close any other quality/format stream on the same camera & wait for graceful RTSP TEARDOWN
  // before opening a new RTSP session (prevents LIVE555 session exhaustion/hangs).
  stopOtherQualitiesForCamera(camera.id, key);
  await waitForPendingTeardown(camera.id);

  // Re-check after awaiting teardown in case a concurrent caller already started this exact stream
  const raced = sharedStreams.get(key);
  if (raced && !raced.closed && raced.streamUrl === streamUrl) {
    if (raced.idleTimer) {
      clearTimeout(raced.idleTimer);
      raced.idleTimer = null;
    }
    return raced;
  }

  const ffmpegArgs =
    format === 'fmp4'
      ? [
          '-hide_banner',
          '-loglevel',
          'error',
          '-fflags',
          'nobuffer+genpts',
          '-flags',
          'low_delay',
          '-rtsp_transport',
          'tcp',
          '-timeout',
          '5000000',
          '-i',
          streamUrl,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-ar',
          '44100',
          '-ac',
          '1',
          '-movflags',
          'frag_keyframe+empty_moov+default_base_moof',
          '-f',
          'mp4',
          'pipe:1',
        ]
      : [
          '-hide_banner',
          '-loglevel',
          'error',
          '-fflags',
          'nobuffer',
          '-flags',
          'low_delay',
          '-rtsp_transport',
          'tcp',
          '-timeout',
          '5000000',
          '-i',
          streamUrl,
          '-an',
          '-f',
          'mpjpeg',
          '-boundary_tag',
          STREAM_BOUNDARY,
          '-q:v',
          quality === 'main' ? '5' : '6',
          '-r',
          quality === 'main' ? '10' : '8',
          'pipe:1',
        ];

  const proc = spawn(ffmpegBin, ffmpegArgs, { stdio: ['pipe', 'pipe', 'pipe'] });

  const hub: SharedCameraStream = {
    key,
    cameraId: camera.id,
    quality,
    format,
    streamUrl,
    ffmpegBin,
    proc,
    subscribers: new Set(),
    waiters: new Set(),
    lastFrame: null,
    ftypBox: null,
    moovBox: null,
    initSegment: null,
    pendingMoof: null,
    latestFragment: null,
    hasAudio: false,
    lastFrameAt: 0,
    lastError: '',
    frameBuffer: Buffer.alloc(0),
    startedAt: Date.now(),
    idleTimer: null,
    startTimer: null,
    watchdogTimer: null,
    closed: false,
  };

  sharedStreams.set(key, hub);

  hub.startTimer = setTimeout(() => {
    if (hub.lastFrameAt === 0 && !hub.closed) {
      terminateSharedStream(hub, 'Kamera liefert keine Frames (Zeitüberschreitung 10s).');
    }
  }, START_TIMEOUT_MS);

  hub.watchdogTimer = setInterval(() => {
    if (hub.closed) return;
    if (hub.lastFrameAt > 0 && Date.now() - hub.lastFrameAt > STALE_FRAME_TIMEOUT_MS) {
      terminateSharedStream(hub, 'Kamera-Verbindung unterbrochen (keine neuen Frames seit 15s).');
    }
  }, 5000);

  proc.stderr.on('data', (c: Buffer) => {
    hub.lastError = (hub.lastError + c.toString('utf8')).slice(-800);
  });

  proc.stdout.on('data', (chunk: Buffer) => {
    if (hub.closed) return;
    hub.frameBuffer = hub.frameBuffer.length > 0 ? Buffer.concat([hub.frameBuffer, chunk]) : chunk;

    if (hub.format === 'fmp4') {
      const { boxes, remainder } = extractMp4Boxes(hub.frameBuffer);
      hub.frameBuffer = remainder;
      if (boxes.length === 0) return;

      for (const box of boxes) {
        if (box.type === 'ftyp') {
          hub.ftypBox = box.data;
          if (hub.moovBox) hub.initSegment = Buffer.concat([hub.ftypBox, hub.moovBox]);
        } else if (box.type === 'moov') {
          hub.moovBox = box.data;
          hub.hasAudio = box.data.includes(Buffer.from('soun'));
          if (hub.ftypBox) hub.initSegment = Buffer.concat([hub.ftypBox, hub.moovBox]);
        } else if (box.type === 'moof') {
          hub.pendingMoof = box.data;
        } else if (box.type === 'mdat' && hub.pendingMoof && hub.initSegment) {
          const fragment = Buffer.concat([hub.pendingMoof, box.data]);
          hub.pendingMoof = null;
          hub.latestFragment = fragment;
          hub.lastFrameAt = Date.now();

          if (hub.startTimer) {
            clearTimeout(hub.startTimer);
            hub.startTimer = null;
          }
          recentFailures.delete(hub.streamUrl);

          if (hub.waiters.size > 0) {
            const snapshotWaiters = Array.from(hub.waiters);
            hub.waiters.clear();
            const initSeg = hub.initSegment;
            void extractJpegFromFmp4(hub.ffmpegBin, initSeg, fragment).then((snapRes) => {
              if (snapRes.ok) {
                hub.lastFrame = snapRes.jpeg;
              }
              for (const waiter of snapshotWaiters) {
                try {
                  waiter(snapRes);
                } catch {
                  // ignore
                }
              }
            });
          }

          for (const client of Array.from(hub.subscribers)) {
            const ok = writeFmp4FragmentToClient(client, hub.initSegment, fragment);
            if (!ok) {
              hub.subscribers.delete(client);
            }
          }
        }
      }

      if (hub.lastFrameAt > 0 && hub.subscribers.size === 0 && hub.waiters.size === 0 && !hub.idleTimer) {
        scheduleIdleTeardown(hub);
      }
      return;
    }

    // MJPEG mode
    const { frames, remainder } = extractMpjpegFrames(hub.frameBuffer, STREAM_BOUNDARY);
    hub.frameBuffer = remainder;

    if (frames.length === 0) return;

    if (hub.startTimer) {
      clearTimeout(hub.startTimer);
      hub.startTimer = null;
    }
    recentFailures.delete(hub.streamUrl);

    for (const jpeg of frames) {
      hub.lastFrame = jpeg;
      hub.lastFrameAt = Date.now();

      if (hub.waiters.size > 0) {
        const snapshotWaiters = Array.from(hub.waiters);
        hub.waiters.clear();
        for (const waiter of snapshotWaiters) {
          try {
            waiter({ ok: true, jpeg });
          } catch {
            // ignore
          }
        }
      }

      for (const client of Array.from(hub.subscribers)) {
        flushMjpegHeaders(client);
        const ok = writeMjpegFrameToClient(client, jpeg);
        if (!ok) {
          hub.subscribers.delete(client);
        }
      }
    }

    if (hub.subscribers.size === 0 && hub.waiters.size === 0 && !hub.idleTimer) {
      scheduleIdleTeardown(hub);
    }
  });

  proc.on('error', (err) => {
    terminateSharedStream(hub, err.message);
  });

  proc.on('close', (code) => {
    if (!hub.closed) {
      const detail = hub.lastError.trim() || `Kamera-Stream beendet (ffmpeg exit ${code ?? -1}).`;
      terminateSharedStream(hub, detail);
    }
  });

  return hub;
}

export function getCameraStreamStats(cameraId: string): {
  sharedStreamActive: boolean;
  activeViewers: number;
  activeQuality?: CameraStreamQuality;
  lastFrameAgeMs?: number;
  hasAudio?: boolean;
  streamFormat?: StreamFormat;
} {
  let activeViewers = 0;
  let sharedStreamActive = false;
  let activeQuality: CameraStreamQuality | undefined;
  let streamFormat: StreamFormat | undefined;
  let hasAudio: boolean | undefined;
  let freshestAt = 0;

  for (const hub of sharedStreams.values()) {
    if (hub.cameraId !== cameraId || hub.closed) continue;
    // Only report the shared stream as active once at least one real frame/fragment has arrived
    if (hub.lastFrameAt === 0) continue;
    sharedStreamActive = true;
    activeViewers += hub.subscribers.size;
    if (hub.subscribers.size > 0 || !activeQuality) {
      activeQuality = hub.quality;
      streamFormat = hub.format;
      hasAudio = hub.hasAudio;
    }
    if (hub.lastFrameAt > freshestAt) {
      freshestAt = hub.lastFrameAt;
    }
  }

  return {
    sharedStreamActive,
    activeViewers,
    activeQuality,
    lastFrameAgeMs: freshestAt > 0 ? Math.max(0, Date.now() - freshestAt) : undefined,
    hasAudio,
    streamFormat,
  };
}

export function shutdownAllCameraStreams(): void {
  for (const hub of Array.from(sharedStreams.values())) {
    terminateSharedStream(hub);
  }
  for (const cameraId of Array.from(activeRecordings.keys())) {
    stopCameraRecording(cameraId);
  }
}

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
      '-timeout',
      '5000000',
      '-i',
      streamUrl,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-ar',
      '44100',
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

  const now = Date.now();
  // Prefer any already-active stream of this camera (exact quality first) to avoid opening a 2nd RTSP session
  const candidateHubs = [
    sharedStreams.get(`${camera.id}:${quality}:fmp4`),
    sharedStreams.get(`${camera.id}:${quality}:mjpeg`),
    ...Array.from(sharedStreams.values()).filter((h) => h.cameraId === camera.id),
  ];

  for (const hub of candidateHubs) {
    if (!hub || hub.closed) continue;
    if (hub.format === 'mjpeg' && hub.lastFrame && now - hub.lastFrameAt < SNAPSHOT_FRESH_MS) {
      return { ok: true, jpeg: hub.lastFrame };
    }
    if (
      hub.format === 'fmp4' &&
      hub.initSegment &&
      hub.latestFragment &&
      now - hub.lastFrameAt < SNAPSHOT_FRESH_MS
    ) {
      const snap = await extractJpegFromFmp4(ffmpegBin, hub.initSegment, hub.latestFragment);
      if (snap.ok) {
        hub.lastFrame = snap.jpeg;
        return snap;
      }
    }
  }

  // Brief cooldown after a failed connection attempt to avoid hammering a frozen/offline camera
  const prevFail = recentFailures.get(streamUrl);
  if (prevFail && now - prevFail.at < FAILURE_COOLDOWN_MS) {
    return { ok: false, error: prevFail.error };
  }

  // Start the shared fMP4 stream so switching to Live immediately reuses the warm RTSP connection
  const hub = await getOrStartSharedStream(camera, quality, 'fmp4', ffmpegBin);
  if (hub.initSegment && hub.latestFragment && Date.now() - hub.lastFrameAt < SNAPSHOT_FRESH_MS) {
    scheduleIdleTeardown(hub);
    return extractJpegFromFmp4(ffmpegBin, hub.initSegment, hub.latestFragment);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true; jpeg: Buffer } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      hub.waiters.delete(waiter);
      scheduleIdleTeardown(hub);
      resolve(res);
    };
    const waiter: FrameWaiter = (res) => finish(res);
    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Zeitüberschreitung beim Abrufen des Kamerabilds (10s).' });
    }, START_TIMEOUT_MS);

    hub.waiters.add(waiter);
  });
}

function attachClientToSharedStream(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  format: StreamFormat,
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

  const key = `${camera.id}:${quality}:${format}`;
  const prevFail = recentFailures.get(streamUrl);
  if (prevFail && Date.now() - prevFail.at < FAILURE_COOLDOWN_MS && !sharedStreams.has(key)) {
    res.status(502).json({ ok: false, error: prevFail.error });
    return;
  }

  let aborted = false;
  const markAborted = () => {
    aborted = true;
  };
  req.once('close', markAborted);

  void getOrStartSharedStream(camera, quality, format, ffmpegBin)
    .then((hub) => {
      req.removeListener('close', markAborted);
      if (aborted || req.destroyed || res.writableEnded) {
        scheduleIdleTeardown(hub);
        return;
      }

      hub.subscribers.add(res);

      // Immediately deliver the latest cached RAM frame/fragment to newly attached viewers (instant start!)
      if (hub.format === 'fmp4') {
        if (hub.initSegment && hub.latestFragment && Date.now() - hub.lastFrameAt < STALE_FRAME_TIMEOUT_MS) {
          writeFmp4FragmentToClient(res, hub.initSegment, hub.latestFragment);
        }
      } else if (hub.lastFrame && Date.now() - hub.lastFrameAt < STALE_FRAME_TIMEOUT_MS) {
        flushMjpegHeaders(res);
        writeMjpegFrameToClient(res, hub.lastFrame);
      }

      const onClientClose = () => {
        hub.subscribers.delete(res);
        scheduleIdleTeardown(hub);
      };

      req.on('close', onClientClose);
      res.on('close', onClientClose);
    })
    .catch((err) => {
      req.removeListener('close', markAborted);
      if (!res.headersSent) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Kamera-Stream konnte nicht gestartet werden.',
        });
      }
    });
}

export function streamCameraFmp4(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  req: Request,
  res: Response,
  customFfmpegPath?: string
): void {
  attachClientToSharedStream(camera, quality, 'fmp4', req, res, customFfmpegPath);
}

export function streamCameraMjpeg(
  camera: CameraConfig,
  quality: CameraStreamQuality,
  req: Request,
  res: Response,
  customFfmpegPath?: string
): void {
  attachClientToSharedStream(camera, quality, 'mjpeg', req, res, customFfmpegPath);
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

  const probe = await new Promise<{ tcpReachable: boolean; rtspResponded: boolean; statusLine?: string }>((resolve) => {
    let tcpConnected = false;
    let settled = false;
    const finish = (res: { tcpReachable: boolean; rtspResponded: boolean; statusLine?: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const sock = net.connect({ host: u.hostname, port, timeout: 3500 });
    sock.on('connect', () => {
      tcpConnected = true;
      if (u.protocol === 'rtsp:') {
        sock.write(`OPTIONS ${u.toString()} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: OneHome\r\n\r\n`);
      } else {
        sock.end();
        finish({ tcpReachable: true, rtspResponded: true });
      }
    });
    sock.on('data', (chunk: Buffer) => {
      const firstLine = chunk.toString('utf8').split(/\r?\n/)[0]?.trim() || '';
      sock.end();
      finish({ tcpReachable: true, rtspResponded: firstLine.startsWith('RTSP/'), statusLine: firstLine });
    });
    sock.on('timeout', () => {
      sock.destroy();
      finish({ tcpReachable: tcpConnected, rtspResponded: false });
    });
    sock.on('error', () => {
      sock.destroy();
      finish({ tcpReachable: tcpConnected, rtspResponded: false });
    });
  });

  if (!probe.tcpReachable) {
    return {
      ok: false,
      tcpReachable: false,
      ffmpegAvailable: Boolean(ffmpegBin),
      message: `RTSP-Server ${u.hostname}:${port} im LAN nicht erreichbar.`,
    };
  }

  if (u.protocol === 'rtsp:' && !probe.rtspResponded) {
    return {
      ok: false,
      tcpReachable: true,
      ffmpegAvailable: Boolean(ffmpegBin),
      message: `Port ${u.hostname}:${port} ist offen, aber der RTSP-Dienst antwortet nicht (Timeout – ggf. Kamera neu starten).`,
    };
  }

  if (!ffmpegBin) {
    return {
      ok: true,
      tcpReachable: true,
      ffmpegAvailable: false,
      message: `Kamera ${u.hostname}:${port} antwortet (${probe.statusLine || 'OK'})! Hinweis: Für Live-Ansicht & Aufnahme im Browser bitte ffmpeg installieren (winget install Gyan.FFmpeg).`,
    };
  }

  return {
    ok: true,
    tcpReachable: true,
    ffmpegAvailable: true,
    message: `Kamera ${u.hostname}:${port} bereit (${probe.statusLine || 'OK'}) & ffmpeg aktiv.`,
  };
}
