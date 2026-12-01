import fs from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryPoint } from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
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
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(HISTORY_FILE, JSON.stringify(next), 'utf8');
  } catch {
    // ignore disk persistence failures
  }
  return next;
}
