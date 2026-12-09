import fs from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryPoint } from '../shared/types.js';
import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';

const DATA_DIR = getDataDir();
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const MAX_POINTS = 48;

export async function loadHistory(): Promise<TelemetryPoint[]> {
  try {
    const raw = await fs.readFile(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw) as TelemetryPoint[];
    return Array.isArray(parsed) ? parsed.slice(-MAX_POINTS) : [];
  } catch {
    return [];
  }
}

export async function appendHistoryPoint(
  history: TelemetryPoint[],
  point: TelemetryPoint
): Promise<TelemetryPoint[]> {
  const next = [...history, point].slice(-MAX_POINTS);
  try {
    await writeJsonAtomic(HISTORY_FILE, next, { compact: true });
  } catch {
    // ignore disk persistence failures
  }
  return next;
}
