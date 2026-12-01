import type { DebugLogEntry, DebugLogLevel } from '../shared/types.js';

const MAX_LOGS = 250;
const logs: DebugLogEntry[] = [];

export function logEvent(
  level: DebugLogLevel,
  scope: string,
  message: string,
  details?: string
): void {
  const entry: DebugLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: new Date().toISOString(),
    level,
    scope,
    message,
    details,
  };
  logs.unshift(entry);
  if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
}

export function getLogs(): DebugLogEntry[] {
  return [...logs];
}

export function clearLogs(): void {
  logs.length = 0;
}
