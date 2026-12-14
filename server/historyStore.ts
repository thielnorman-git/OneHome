import type { TelemetryPoint } from '../shared/types.js';
import { openDatabase } from './db/connection.js';
import { appendHistory, readHistory } from './db/repo.js';

const MAX_POINTS = 48;

export async function loadHistory(): Promise<TelemetryPoint[]> {
  return readHistory(openDatabase(), MAX_POINTS);
}

export async function appendHistoryPoint(
  history: TelemetryPoint[],
  point: TelemetryPoint
): Promise<TelemetryPoint[]> {
  const next = [...history, point].slice(-MAX_POINTS);
  try {
    appendHistory(openDatabase(), [point], MAX_POINTS);
  } catch {
    // ignore disk persistence failures
  }
  return next;
}
