/**
 * ImportConfirmDialog — validates a JSON settings file before allowing import.
 * Shows schema version warning, field preview, and requires user confirmation.
 */
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { IntegrationSettings } from '../../../shared/types';
import { Dialog } from '../ui/Dialog';

export interface ImportValidationResult {
  /** true if JSON was parsed and schema is recognised */
  ok: boolean;
  /** Human-readable summary of what was found */
  summary: string[];
  /** Non-fatal warnings the user should know */
  warnings: string[];
  /** Fatal errors that prevent import */
  errors: string[];
  /** The parsed settings merged with defaults, ready to apply */
  merged: IntegrationSettings | null;
}

/** Validate and merge a raw JSON string against expected IntegrationSettings shape. */
export function validateImport(
  text: string,
  currentDefaults: IntegrationSettings,
): ImportValidationResult {
  const summary: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      summary: [],
      warnings: [],
      errors: [`Invalid JSON: ${e instanceof Error ? e.message : 'parse error'}`],
      merged: null,
    };
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, summary: [], warnings: [], errors: ['File must be a JSON object'], merged: null };
  }

  const data = raw as Record<string, unknown>;

  // Schema version check
  const schemaVersion = typeof data['schemaVersion'] === 'number' ? data['schemaVersion'] : undefined;
  if (schemaVersion === undefined) {
    warnings.push('No schemaVersion field — this may be a file from an older version of NetworkPulse. Import will proceed with best-effort field mapping.');
  } else if (schemaVersion !== 1) {
    warnings.push(`Schema version ${schemaVersion} does not match current version 1. Some fields may be ignored.`);
  }

  // Check for recognised top-level keys
  const known = ['schemaVersion', 'customSubnet', 'autoScanIntervalSec', 'automationCooldownMin', 'scanPorts', 'trustedMacs', 'weather', 'dashboardPrefs', 'spotify', 'youtube', 'bring', 'homeAssistant', 'hue', 'boschSmartHome', 'fritzBox', 'zigbee2mqtt', 'customServices', 'calendars', 'automations'];
  const unknown = Object.keys(data).filter((k) => !known.includes(k));
  if (unknown.length) warnings.push(`Unknown keys will be ignored: ${unknown.join(', ')}`);

  // Build summary
  const calCount = Array.isArray(data['calendars']) ? (data['calendars'] as unknown[]).length : 0;
  const svcCount = Array.isArray(data['customServices']) ? (data['customServices'] as unknown[]).length : 0;
  const automCount = Array.isArray(data['automations']) ? (data['automations'] as unknown[]).length : 0;
  summary.push(`${calCount} calendar source(s)`);
  summary.push(`${svcCount} pinned service(s)`);
  summary.push(`${automCount} automation rule(s)`);
  if (data['homeAssistant'] && typeof (data['homeAssistant'] as Record<string, unknown>)['url'] === 'string') {
    summary.push(`Home Assistant: ${(data['homeAssistant'] as Record<string, unknown>)['url'] as string}`);
  }

  // Merge with defaults so missing optional fields are filled in
  const merged: IntegrationSettings = {
    ...currentDefaults,
    ...(typeof data['customSubnet'] === 'string' && { customSubnet: data['customSubnet'] }),
    ...(typeof data['autoScanIntervalSec'] === 'number' && { autoScanIntervalSec: data['autoScanIntervalSec'] }),
    ...(typeof data['automationCooldownMin'] === 'number' && { automationCooldownMin: data['automationCooldownMin'] }),
    ...(Array.isArray(data['scanPorts']) && { scanPorts: (data['scanPorts'] as number[]).filter((n) => typeof n === 'number' && n > 0 && n <= 65535) }),
    ...(Array.isArray(data['trustedMacs']) && { trustedMacs: data['trustedMacs'] as string[] }),
    weather: typeof data['weather'] === 'object' && data['weather'] !== null
      ? { ...currentDefaults.weather, ...(data['weather'] as object) }
      : currentDefaults.weather,
    dashboardPrefs: typeof data['dashboardPrefs'] === 'object' && data['dashboardPrefs'] !== null
      ? { ...currentDefaults.dashboardPrefs, ...(data['dashboardPrefs'] as object) }
      : currentDefaults.dashboardPrefs,
    spotify: typeof data['spotify'] === 'object' && data['spotify'] !== null
      ? { ...currentDefaults.spotify, ...(data['spotify'] as object) }
      : currentDefaults.spotify,
    youtube: typeof data['youtube'] === 'object' && data['youtube'] !== null
      ? { ...currentDefaults.youtube, ...(data['youtube'] as object) }
      : currentDefaults.youtube,
    bring: typeof data['bring'] === 'object' && data['bring'] !== null
      ? { ...currentDefaults.bring, ...(data['bring'] as object) }
      : currentDefaults.bring,
    homeAssistant: typeof data['homeAssistant'] === 'object' && data['homeAssistant'] !== null
      ? { ...currentDefaults.homeAssistant, ...(data['homeAssistant'] as object) }
      : currentDefaults.homeAssistant,
    hue: typeof data['hue'] === 'object' && data['hue'] !== null
      ? { ...currentDefaults.hue, ...(data['hue'] as object) }
      : currentDefaults.hue,
    boschSmartHome: typeof data['boschSmartHome'] === 'object' && data['boschSmartHome'] !== null
      ? { ...currentDefaults.boschSmartHome, ...(data['boschSmartHome'] as object) }
      : currentDefaults.boschSmartHome,
    fritzBox: typeof data['fritzBox'] === 'object' && data['fritzBox'] !== null
      ? { ...currentDefaults.fritzBox, ...(data['fritzBox'] as object) }
      : currentDefaults.fritzBox,
    zigbee2mqtt: typeof data['zigbee2mqtt'] === 'object' && data['zigbee2mqtt'] !== null
      ? { ...currentDefaults.zigbee2mqtt, ...(data['zigbee2mqtt'] as object) }
      : currentDefaults.zigbee2mqtt,
    customServices: Array.isArray(data['customServices']) ? data['customServices'] as IntegrationSettings['customServices'] : currentDefaults.customServices,
    calendars: Array.isArray(data['calendars']) ? data['calendars'] as IntegrationSettings['calendars'] : currentDefaults.calendars,
    automations: Array.isArray(data['automations']) ? data['automations'] as IntegrationSettings['automations'] : currentDefaults.automations,
    schemaVersion: 1,
  };

  return { ok: errors.length === 0, summary, warnings, errors, merged };
}

interface ImportConfirmDialogProps {
  result: ImportValidationResult;
  onConfirm: (merged: IntegrationSettings) => void;
  onClose: () => void;
}

export function ImportConfirmDialog({ result, onConfirm, onClose }: ImportConfirmDialogProps) {
  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="import-confirm-title"
      panelClassName="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <h2 id="import-confirm-title" className="mb-1 text-lg font-bold text-white">Import Configuration</h2>
        <p className="mb-4 text-xs text-slate-400">Review the contents of this file before overwriting your current settings.</p>

        {/* Errors */}
        {result.errors.length > 0 && (
          <div className="mb-4 rounded-lg border border-rose-700 bg-rose-900/30 p-3">
            <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-rose-300">
              <XCircle className="h-4 w-4 shrink-0" /> Cannot Import
            </div>
            {result.errors.map((e, i) => (
              <p key={i} className="text-xs text-rose-300">{e}</p>
            ))}
          </div>
        )}

        {/* Warnings */}
        {result.warnings.length > 0 && (
          <div className="mb-4 rounded-lg border border-amber-700 bg-amber-900/20 p-3">
            <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" /> Warnings
            </div>
            {result.warnings.map((w, i) => (
              <p key={i} className="text-xs text-amber-300">{w}</p>
            ))}
          </div>
        )}

        {/* Summary */}
        {result.summary.length > 0 && (
          <div className="mb-5 rounded-lg border border-slate-700 bg-slate-800/60 p-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> What will be imported
            </div>
            <ul className="space-y-0.5">
              {result.summary.map((s, i) => (
                <li key={i} className="text-xs text-slate-400">• {s}</li>
              ))}
            </ul>
          </div>
        )}

        <p className="mb-4 text-xs font-medium text-slate-300">
          This will <strong className="text-rose-300">overwrite</strong> your current configuration. This action cannot be undone (export first if needed).
        </p>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700">
            Cancel
          </button>
          {result.ok && result.merged && (
            <button
              type="button"
              onClick={() => { onConfirm(result.merged!); onClose(); }}
              className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
            >
              Overwrite & Import
            </button>
          )}
        </div>
    </Dialog>
  );
}
