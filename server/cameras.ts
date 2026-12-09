import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { Request, Response } from 'express';
import type {
  CameraConfig,
  CameraMotionConfig,
  CameraMotionSnapshotItem,
  CameraRecordingItem,
  CameraSettings,
  CameraStreamQuality,
  FamilyProfile,
} from '../shared/types.js';

import { getDataDir } from './dataDir.js';

function getRecordingsRoot(): string {
  return path.join(getDataDir(), 'recordings');
}

function getMotionRoot(): string {
  return path.join(getDataDir(), 'motion');
}

const DEFAULT_RECORDING_MAX_AGE_DAYS = 7;
const DEFAULT_RECORDING_MAX_FILES_PER_CAMERA = 100;
const DEFAULT_RECORDING_MAX_TOTAL_MB = 2048;
const ACTIVE_RECORDING_PROTECT_MS = 120_000;
const MOTION_W = 64;
const MOTION_H = 36;
const MOTION_PIXELS = MOTION_W * MOTION_H;
const MOTION_RECONNECT_MS = 15_000;

export const DEFAULT_MOTION_CONFIG: CameraMotionConfig = {
  enabled: false,
  sensitivity: 60,
  cooldownSec: 15,
  checkIntervalSec: 2,
  maxSnapshots: 50,
};

interface MotionDetectorState {
  camera: CameraConfig;
  config: CameraMotionConfig;
  ffmpegPath?: string;
  timer: ReturnType<typeof setInterval> | null;
  busy: boolean;
  prevGray: Buffer | null;
  lastAnalyzedAt: number;
  lastTriggerAt: number;
  lastMotionAt?: string;
  lastMotionScorePct?: number;
  lastReconnectAttemptAt: number;
}

type MotionEventCallback = (event: {
  cameraId: string;
  cameraName: string;
  fileName: string;
  scorePct: number;
}) => void;

const activeMotionDetectors = new Map<string, MotionDetectorState>();
let motionEventCallback: MotionEventCallback | null = null;

interface ActiveRecording {
  proc: ChildProcess;
  startedAt: string;
  cameraId: string;
  retentionTimer?: ReturnType<typeof setInterval>;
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
  // Keep the single shared fMP4 stream alive while Motion Detection is enabled for this camera
  if (hub.format === 'fmp4' && activeMotionDetectors.has(hub.cameraId)) return;
  if (hub.idleTimer) clearTimeout(hub.idleTimer);
  hub.idleTimer = setTimeout(() => {
    if (hub.format === 'fmp4' && activeMotionDetectors.has(hub.cameraId)) return;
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
  for (const state of Array.from(activeMotionDetectors.values())) {
    if (state.timer) clearInterval(state.timer);
  }
  activeMotionDetectors.clear();
  for (const hub of Array.from(sharedStreams.values())) {
    terminateSharedStream(hub);
  }
  for (const cameraId of Array.from(activeRecordings.keys())) {
    stopCameraRecording(cameraId);
  }
}

export function normalizeMotionConfig(raw?: Partial<CameraMotionConfig>): CameraMotionConfig {
  return {
    enabled: Boolean(raw?.enabled),
    sensitivity: Math.max(10, Math.min(100, Number(raw?.sensitivity ?? DEFAULT_MOTION_CONFIG.sensitivity) || 60)),
    cooldownSec: Math.max(3, Math.min(300, Number(raw?.cooldownSec ?? DEFAULT_MOTION_CONFIG.cooldownSec) || 15)),
    checkIntervalSec: Math.max(1, Math.min(30, Number(raw?.checkIntervalSec ?? DEFAULT_MOTION_CONFIG.checkIntervalSec) || 2)),
    maxSnapshots: Math.max(5, Math.min(500, Number(raw?.maxSnapshots ?? DEFAULT_MOTION_CONFIG.maxSnapshots) || 50)),
  };
}

function extractGrayFrameFromFmp4(
  ffmpegBin: string,
  initSegment: Buffer,
  fragment: Buffer
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp4',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-vf',
        `scale=${MOTION_W}:${MOTION_H},format=gray`,
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(null);
    }, 3000);

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks);
      if (code === 0 && raw.length >= MOTION_PIXELS) {
        resolve(raw.subarray(0, MOTION_PIXELS));
      } else {
        resolve(null);
      }
    });

    try {
      proc.stdin.end(Buffer.concat([initSegment, fragment]));
    } catch {
      // ignore
    }
  });
}

function computeMotionMetrics(
  prev: Buffer,
  curr: Buffer,
  sensitivity: number
): { scorePct: number; triggered: boolean } {
  const s = Math.max(10, Math.min(100, sensitivity));
  const pixelDelta = Math.round(38 - (s / 100) * 24); // 14 (high sens) .. 36 (low sens)
  const minChangedPct = Math.max(0.8, 6.2 - (s / 100) * 5.2); // 1.0% .. 5.7%
  const len = Math.min(prev.length, curr.length, MOTION_PIXELS);
  let changed = 0;
  for (let i = 0; i < len; i++) {
    if (Math.abs(curr[i] - prev[i]) >= pixelDelta) {
      changed++;
    }
  }
  const scorePct = Number(((changed / Math.max(1, len)) * 100).toFixed(1));
  return { scorePct, triggered: scorePct >= minChangedPct };
}

function formatMotionTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

async function saveMotionSnapshot(
  cameraId: string,
  jpeg: Buffer,
  scorePct: number,
  maxSnapshots: number
): Promise<string> {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(getMotionRoot(), safeId);
  await fsp.mkdir(dir, { recursive: true });
  const stamp = formatMotionTimestamp(new Date());
  const scoreTag = String(Math.round(scorePct)).padStart(2, '0');
  const fileName = `motion_${stamp}_${scoreTag}pct.jpg`;
  await fsp.writeFile(path.join(dir, fileName), jpeg);

  // Enforce retention cap so disk/Docker volume never fills up
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const files: Array<{ name: string; mtimeMs: number }> = [];
    for (const ent of entries) {
      if (!ent.isFile() || !/\.jpe?g$/i.test(ent.name)) continue;
      const st = await fsp.stat(path.join(dir, ent.name));
      files.push({ name: ent.name, mtimeMs: st.mtimeMs });
    }
    if (files.length > maxSnapshots) {
      files.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of files.slice(maxSnapshots)) {
        await fsp.unlink(path.join(dir, old.name)).catch(() => {});
      }
    }
  } catch {
    // ignore cleanup error
  }
  return fileName;
}

export async function listMotionSnapshots(cameraId: string): Promise<CameraMotionSnapshotItem[]> {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(getMotionRoot(), safeId);
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const items: CameraMotionSnapshotItem[] = [];
    for (const ent of entries) {
      if (!ent.isFile() || !/\.jpe?g$/i.test(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const stat = await fsp.stat(full);
      const scoreMatch = ent.name.match(/_(\d+)pct\.jpe?g$/i);
      items.push({
        fileName: ent.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        scorePct: scoreMatch ? Number(scoreMatch[1]) : undefined,
        url: `/api/cameras/${encodeURIComponent(cameraId)}/motion/snapshots/${encodeURIComponent(ent.name)}`,
      });
    }
    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return items;
  } catch {
    return [];
  }
}

export function resolveMotionSnapshotFilePath(cameraId: string, fileName: string): string | null {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const baseName = path.basename(fileName);
  if (baseName !== fileName || !/^[a-zA-Z0-9._-]+\.jpe?g$/i.test(baseName)) {
    return null;
  }
  const full = path.resolve(getMotionRoot(), safeId, baseName);
  if (!full.startsWith(path.resolve(getMotionRoot(), safeId))) return null;
  return full;
}

export async function clearMotionSnapshots(cameraId: string): Promise<number> {
  const safeId = cameraId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(getMotionRoot(), safeId);
  let deleted = 0;
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !/\.jpe?g$/i.test(ent.name)) continue;
      await fsp.unlink(path.join(dir, ent.name)).catch(() => {});
      deleted++;
    }
  } catch {
    // ignore
  }
  return deleted;
}

export function getCameraMotionState(cameraId: string): {
  motionActive: boolean;
  lastMotionAt?: string;
  lastMotionScorePct?: number;
} {
  const st = activeMotionDetectors.get(cameraId);
  return {
    motionActive: Boolean(st),
    lastMotionAt: st?.lastMotionAt,
    lastMotionScorePct: st?.lastMotionScorePct,
  };
}

async function runMotionDetectorTick(state: MotionDetectorState): Promise<void> {
  if (state.busy || !activeMotionDetectors.has(state.camera.id)) return;
  const ffmpegBin = resolveFfmpegBinary(state.ffmpegPath);
  if (!ffmpegBin) return;

  state.busy = true;
  try {
    // Reuse ANY active fMP4 shared stream for this camera first (0 extra RTSP connections!)
    let hub: SharedCameraStream | undefined;
    for (const h of sharedStreams.values()) {
      if (h.cameraId === state.camera.id && !h.closed && h.format === 'fmp4') {
        hub = h;
        break;
      }
    }

    if (!hub) {
      const now = Date.now();
      if (now - state.lastReconnectAttemptAt < MOTION_RECONNECT_MS) return;
      state.lastReconnectAttemptAt = now;
      const quality: CameraStreamQuality = state.camera.subStreamUrl?.trim() ? 'sub' : 'main';
      hub = await getOrStartSharedStream(state.camera, quality, 'fmp4', ffmpegBin);
    }

    if (!hub || hub.closed || !hub.initSegment || !hub.latestFragment) return;
    if (hub.lastFrameAt <= state.lastAnalyzedAt) return;
    state.lastAnalyzedAt = hub.lastFrameAt;

    const initSeg = hub.initSegment;
    const frag = hub.latestFragment;
    const gray = await extractGrayFrameFromFmp4(ffmpegBin, initSeg, frag);
    if (!gray) return;

    if (!state.prevGray) {
      state.prevGray = gray;
      return;
    }

    const { scorePct, triggered } = computeMotionMetrics(state.prevGray, gray, state.config.sensitivity);
    state.prevGray = gray;

    const now = Date.now();
    if (triggered && now - state.lastTriggerAt >= state.config.cooldownSec * 1000) {
      const snap = await extractJpegFromFmp4(ffmpegBin, initSeg, frag);
      if (snap.ok) {
        const fileName = await saveMotionSnapshot(
          state.camera.id,
          snap.jpeg,
          scorePct,
          state.config.maxSnapshots
        );
        state.lastTriggerAt = now;
        state.lastMotionAt = new Date().toISOString();
        state.lastMotionScorePct = scorePct;
        motionEventCallback?.({
          cameraId: state.camera.id,
          cameraName: state.camera.name,
          fileName,
          scorePct,
        });
      }
    }
  } catch {
    // keep detector resilient across transient camera blips
  } finally {
    state.busy = false;
  }
}

export function syncMotionDetectors(
  cameraSettings: CameraSettings | undefined,
  onMotion?: MotionEventCallback
): void {
  if (onMotion) motionEventCallback = onMotion;

  const desired = new Map<string, { camera: CameraConfig; config: CameraMotionConfig }>();
  if (cameraSettings?.enabled) {
    for (const cam of cameraSettings.cameras ?? []) {
      const cfg = normalizeMotionConfig(cam.motionDetection);
      if (cam.enabled && cfg.enabled && isValidRtspUrl(cam.mainStreamUrl)) {
        desired.set(cam.id, { camera: cam, config: cfg });
      }
    }
  }

  // Stop detectors that were disabled or removed
  for (const [camId, existing] of Array.from(activeMotionDetectors.entries())) {
    if (!desired.has(camId)) {
      if (existing.timer) clearInterval(existing.timer);
      activeMotionDetectors.delete(camId);
      // Allow any idle shared stream for this camera to tear down cleanly
      for (const hub of sharedStreams.values()) {
        if (hub.cameraId === camId) scheduleIdleTeardown(hub);
      }
    }
  }

  // Start or update desired detectors
  for (const [camId, { camera, config }] of desired.entries()) {
    const existing = activeMotionDetectors.get(camId);
    const intervalMs = config.checkIntervalSec * 1000;
    if (existing) {
      const intervalChanged = existing.config.checkIntervalSec !== config.checkIntervalSec;
      existing.camera = camera;
      existing.config = config;
      existing.ffmpegPath = cameraSettings?.ffmpegPath;
      if (intervalChanged) {
        if (existing.timer) clearInterval(existing.timer);
        existing.timer = setInterval(() => {
          void runMotionDetectorTick(existing);
        }, intervalMs);
      }
      continue;
    }

    const state: MotionDetectorState = {
      camera,
      config,
      ffmpegPath: cameraSettings?.ffmpegPath,
      timer: null,
      busy: false,
      prevGray: null,
      lastAnalyzedAt: 0,
      lastTriggerAt: 0,
      lastReconnectAttemptAt: 0,
    };
    activeMotionDetectors.set(camId, state);
    state.timer = setInterval(() => {
      void runMotionDetectorTick(state);
    }, intervalMs);
    void runMotionDetectorTick(state);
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

export function isAllowedFfmpegPath(customPath: string): boolean {
  const trimmed = customPath.trim();
  if (!trimmed) return true;
  if (trimmed.includes('\0') || trimmed.includes('..')) return false;
  const base = path.basename(trimmed).toLowerCase();
  return base === 'ffmpeg' || base === 'ffmpeg.exe';
}

export function resolveFfmpegBinary(customPath?: string): string | null {
  const trimmed = customPath?.trim();
  if (trimmed && isAllowedFfmpegPath(trimmed)) {
    if (fs.existsSync(trimmed)) return trimmed;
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
  ctx: { isAdmin: boolean; profileId?: string; profile?: FamilyProfile | null }
): boolean {
  if (!cameraSettings?.enabled) return false;
  if (!camera.enabled) return false;
  if (ctx.isAdmin) return true;

  // Strict Default-Deny: without an authenticated profile with explicit camera permission, deny all cameras
  if (!ctx.profileId || !ctx.profile) return false;
  const hasProfileCameraPerm =
    Boolean(ctx.profile.permissions.canAccessAdmin) ||
    ctx.profile.permissions.canViewCameras === true;
  if (!hasProfileCameraPerm) return false;

  // Per-profile allowedCameraIds allowlist (if configured on profile)
  const profileCamAllowlist = ctx.profile.permissions.allowedCameraIds;
  if (
    !ctx.profile.permissions.canAccessAdmin &&
    Array.isArray(profileCamAllowlist) &&
    profileCamAllowlist.length > 0 &&
    !profileCamAllowlist.includes(camera.id)
  ) {
    return false;
  }

  if (camera.accessMode === 'admin_only') {
    return Boolean(ctx.profile.permissions.canAccessAdmin);
  }
  if (camera.accessMode === 'selected_profiles') {
    return camera.allowedProfileIds.includes(ctx.profile.id);
  }
  if (camera.accessMode === 'all_family') {
    return true;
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
  const dir = path.join(getRecordingsRoot(), safeId);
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
  const full = path.resolve(getRecordingsRoot(), safeId, baseName);
  if (!full.startsWith(path.resolve(getRecordingsRoot(), safeId))) return null;
  return full;
}

export async function pruneCameraRecordings(options?: {
  maxAgeDays?: number;
  maxFilesPerCamera?: number;
  maxTotalBytes?: number;
}): Promise<{ deletedCount: number; freedBytes: number }> {
  const maxAgeDays = Math.max(
    1,
    options?.maxAgeDays ?? (Number(process.env.ONEHOME_RECORDING_MAX_AGE_DAYS) || DEFAULT_RECORDING_MAX_AGE_DAYS)
  );
  const maxFilesPerCamera = Math.max(
    1,
    options?.maxFilesPerCamera ??
      (Number(process.env.ONEHOME_RECORDING_MAX_FILES) || DEFAULT_RECORDING_MAX_FILES_PER_CAMERA)
  );
  const maxTotalBytes = Math.max(
    10 * 1024 * 1024,
    options?.maxTotalBytes ??
      (Number(process.env.ONEHOME_RECORDING_MAX_TOTAL_MB) || DEFAULT_RECORDING_MAX_TOTAL_MB) * 1024 * 1024
  );

  const root = getRecordingsRoot();
  const now = Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  const activeSafeIds = new Set(
    Array.from(activeRecordings.keys()).map((id) => id.replace(/[^a-zA-Z0-9_-]/g, '_'))
  );

  type RecordingFile = {
    fullPath: string;
    cameraDir: string;
    sizeBytes: number;
    mtimeMs: number;
    protectedActive: boolean;
  };

  let deletedCount = 0;
  let freedBytes = 0;
  const remaining: RecordingFile[] = [];

  try {
    const camDirs = await fsp.readdir(root, { withFileTypes: true });
    for (const dirEnt of camDirs) {
      if (!dirEnt.isDirectory()) continue;
      const camPath = path.join(root, dirEnt.name);
      const isCamActive = activeSafeIds.has(dirEnt.name);
      const entries = await fsp.readdir(camPath, { withFileTypes: true }).catch(() => []);
      const camFiles: RecordingFile[] = [];

      for (const ent of entries) {
        if (!ent.isFile() || !/\.(mp4|mkv|ts)$/i.test(ent.name)) continue;
        const fullPath = path.join(camPath, ent.name);
        try {
          const st = await fsp.stat(fullPath);
          const protectedActive = isCamActive && now - st.mtimeMs < ACTIVE_RECORDING_PROTECT_MS;
          if (!protectedActive && now - st.mtimeMs > maxAgeMs) {
            await fsp.unlink(fullPath);
            deletedCount++;
            freedBytes += st.size;
          } else {
            camFiles.push({
              fullPath,
              cameraDir: dirEnt.name,
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
              protectedActive,
            });
          }
        } catch {
          // ignore race or unreadable file
        }
      }

      // Enforce per-camera file cap (keep newest)
      if (camFiles.length > maxFilesPerCamera) {
        camFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
        const kept = camFiles.slice(0, maxFilesPerCamera);
        const overflow = camFiles.slice(maxFilesPerCamera);
        for (const f of overflow) {
          if (f.protectedActive) {
            kept.push(f);
            continue;
          }
          try {
            await fsp.unlink(f.fullPath);
            deletedCount++;
            freedBytes += f.sizeBytes;
          } catch {
            // ignore
          }
        }
        remaining.push(...kept);
      } else {
        remaining.push(...camFiles);
      }
    }

    // Enforce global total storage cap (delete oldest first)
    let totalBytes = remaining.reduce((sum, f) => sum + f.sizeBytes, 0);
    if (totalBytes > maxTotalBytes) {
      remaining.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const f of remaining) {
        if (totalBytes <= maxTotalBytes) break;
        if (f.protectedActive) continue;
        try {
          await fsp.unlink(f.fullPath);
          deletedCount++;
          freedBytes += f.sizeBytes;
          totalBytes -= f.sizeBytes;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // recordings root may not exist yet
  }

  return { deletedCount, freedBytes };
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
  const outDir = path.join(getRecordingsRoot(), safeId);
  await fsp.mkdir(outDir, { recursive: true });
  void pruneCameraRecordings();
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
  const retentionTimer = setInterval(() => {
    void pruneCameraRecordings();
  }, Math.max(60_000, segmentSec * 1000));
  retentionTimer.unref();
  activeRecordings.set(camera.id, { proc, startedAt, cameraId: camera.id, retentionTimer });

  const cleanupActive = () => {
    const cur = activeRecordings.get(camera.id);
    if (cur?.proc === proc) {
      if (cur.retentionTimer) clearInterval(cur.retentionTimer);
      activeRecordings.delete(camera.id);
    }
  };
  proc.on('exit', cleanupActive);
  proc.on('error', cleanupActive);

  return { ok: true, startedAt };
}

export function stopCameraRecording(cameraId: string): { ok: boolean; stopped: boolean } {
  const active = activeRecordings.get(cameraId);
  if (!active) return { ok: true, stopped: false };
  if (active.retentionTimer) clearInterval(active.retentionTimer);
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
