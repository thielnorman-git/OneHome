/**
 * WebUntisDialog — dedicated modal for configuring a WebUntis timetable source.
 * Features:
 *   - Clear explanation of "School identifier" vs server host
 *   - URL auto-normalisation (adds https:// if missing)
 *   - Derives school ID from hostname when field is left blank
 *   - Input validation, inline help, live connection test
 */
import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Info, Loader2, XCircle } from 'lucide-react';
import type { CalendarSource } from '../../../shared/types';
import { testIntegrationConnection } from '../../api';
import { Dialog } from '../ui/Dialog';

interface WebUntisDialogProps {
  source: CalendarSource;
  /** The server holds a password for this source; the form never sees it (empty keeps it). */
  passwordConfigured?: boolean;
  onSave: (next: CalendarSource) => void;
  onClose: () => void;
}

function HelpTip({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex cursor-default items-center">
      <Info className="h-3.5 w-3.5 text-slate-500" />
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-64 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-2 text-[11px] leading-snug text-slate-300 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

function normalizeUrl(raw: string): string {
  const t = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function deriveSchoolId(normalizedUrl: string, school: string): string {
  if (school.trim()) return school.trim();
  try {
    return new URL(normalizedUrl).hostname.replace(/\.webuntis\.com$/i, '');
  } catch { return ''; }
}

export function WebUntisDialog({ source, passwordConfigured = false, onSave, onClose }: WebUntisDialogProps) {
  const [local, setLocal] = useState<CalendarSource>({ ...source });
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [showSchoolHelp, setShowSchoolHelp] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!local.url?.trim()) e.url = 'Server URL is required';
    if (!local.username?.trim()) e.username = 'Username is required';
    if (!local.password?.trim() && !passwordConfigured) e.password = 'Password is required';
    const normalizedUrl = normalizeUrl(local.url ?? '');
    const schoolId = deriveSchoolId(normalizedUrl, local.school ?? '');
    if (!schoolId) e.school = 'School identifier could not be derived — please enter it manually';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleTest = async () => {
    if (!validate()) return;
    setTesting(true);
    setTestResult(null);
    const normalizedUrl = normalizeUrl(local.url ?? '');
    const schoolId = deriveSchoolId(normalizedUrl, local.school ?? '');
    const res = await testIntegrationConnection('calendar', {
      // An empty password field means "the stored one" of this source
      secretSourceId: local.id,
      type: 'webuntis',
      url: normalizedUrl,
      school: schoolId,
      username: local.username,
      password: local.password,
      ...(local.elementType ? { elementType: local.elementType } : {}),
      ...(local.elementId ? { elementId: local.elementId } : {}),
      includeWeeksBack: local.includeWeeksBack ?? 6,
      weeksAhead: local.weeksAhead ?? 3,
      markCancelled: local.markCancelled !== false,
      skipCancelled: local.skipCancelled === true,
    });
    setTestResult(res);
    setTesting(false);
  };

  const handleSave = () => {
    if (!validate()) return;
    const normalizedUrl = normalizeUrl(local.url ?? '');
    const schoolId = deriveSchoolId(normalizedUrl, local.school ?? '');
    onSave({
      ...local,
      url: normalizedUrl,
      school: schoolId,
      elementType: local.elementType || undefined,
      elementId: local.elementId || undefined,
      includeWeeksBack: local.includeWeeksBack ?? 6,
      weeksAhead: local.weeksAhead ?? 3,
      markCancelled: local.markCancelled !== false,
      skipCancelled: local.skipCancelled === true,
    });
    onClose();
  };

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="webuntis-dialog-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      panelClassName="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <h2 id="webuntis-dialog-title" className="mb-1 text-lg font-bold text-white">WebUntis Timetable</h2>
        <p className="mb-5 text-xs text-slate-400">Sync your class timetable from your school's WebUntis server.</p>

        {/* Name */}
        <div className="mb-4">
          <label htmlFor="webuntis-display-name" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Display Name</label>
          <input
            id="webuntis-display-name"
            type="text"
            value={local.name}
            onChange={(e) => setLocal({ ...local, name: e.target.value })}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>

        {/* Server URL */}
        <div className="mb-4">
          <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Server URL
            <HelpTip text="The WebUntis host for your school. Example: 'herak.webuntis.com' or 'https://herak.webuntis.com'. Do NOT include /WebUntis/ — OneHome adds it automatically." />
          </label>
          <input
            type="text"
            value={local.url ?? ''}
            onChange={(e) => { setLocal({ ...local, url: e.target.value }); setErrors((p) => ({ ...p, url: '' })); }}
            placeholder="herak.webuntis.com"
            className={`w-full rounded-lg border bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${errors.url ? 'border-rose-500' : 'border-slate-700'}`}
          />
          {errors.url ? (
            <p className="mt-1 text-xs text-rose-400">{errors.url}</p>
          ) : (
            <p className="mt-1 text-xs text-slate-500">You can enter the host only — the protocol will be added automatically.</p>
          )}
        </div>

        {/* School identifier */}
        <div className="mb-4">
          <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            School Identifier
            <HelpTip text="The short internal WebUntis school name — NOT the full domain. It is usually visible in the WebUntis login URL or app. If left blank, OneHome derives it from the server URL hostname." />
          </label>
          <input
            type="text"
            value={local.school ?? ''}
            onChange={(e) => { setLocal({ ...local, school: e.target.value }); setErrors((p) => ({ ...p, school: '' })); }}
            placeholder="lasker-schule (auto-derived if blank)"
            className={`w-full rounded-lg border bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${errors.school ? 'border-rose-500' : 'border-slate-700'}`}
          />
          {errors.school && <p className="mt-1 text-xs text-rose-400">{errors.school}</p>}

          {/* Expandable help block */}
          <button
            type="button"
            onClick={() => setShowSchoolHelp((v) => !v)}
            className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
          >
            {showSchoolHelp ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            What is the School Identifier?
          </button>
          {showSchoolHelp && (
            <div className="mt-2 rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-xs leading-relaxed text-slate-300">
              <p className="font-semibold text-slate-100">School Identifier vs. Server URL</p>
              <p className="mt-1">WebUntis uses <strong>two separate concepts</strong>:</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li><strong>Server URL</strong> — the host your school uses, e.g. <code className="text-cyan-300">herak.webuntis.com</code></li>
                <li><strong>School Identifier</strong> — a short unique internal name that identifies your specific school on that server. It is <em>not</em> the hostname. Example: <code className="text-cyan-300">lasker-schule</code></li>
              </ul>
              <p className="mt-1.5">You can find the school identifier in your WebUntis login page URL:<br />
                <code className="text-cyan-300">https://herak.webuntis.com/WebUntis/?school=<strong>lasker-schule</strong></code>
              </p>
              <p className="mt-1.5 text-slate-400">If your school is on its own subdomain (e.g. <code>lasker-schule.webuntis.com</code>), leave this field blank — OneHome will derive <code className="text-cyan-300">lasker-schule</code> automatically.</p>
            </div>
          )}
        </div>

        {/* Username */}
        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Username</label>
            <input
              type="text"
              value={local.username ?? ''}
              onChange={(e) => { setLocal({ ...local, username: e.target.value }); setErrors((p) => ({ ...p, username: '' })); }}
              autoComplete="username"
              className={`w-full rounded-lg border bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${errors.username ? 'border-rose-500' : 'border-slate-700'}`}
            />
            {errors.username && <p className="mt-1 text-xs text-rose-400">{errors.username}</p>}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Password</label>
            <input
              type="password"
              value={local.password ?? ''}
              onChange={(e) => { setLocal({ ...local, password: e.target.value }); setErrors((p) => ({ ...p, password: '' })); }}
              autoComplete="current-password"
              className={`w-full rounded-lg border bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${errors.password ? 'border-rose-500' : 'border-slate-700'}`}
            />
            {errors.password && <p className="mt-1 text-xs text-rose-400">{errors.password}</p>}
          </div>
        </div>

        {/* Optional Element Type & Element ID (for Parent/Guardian accounts or direct class timetables) */}
        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
              Element Type (optional)
              <HelpTip text="Required for Parent/Guardian accounts (personType 12) or when selecting a specific class directly: 1 = Class (Klasse), 5 = Student (Schüler), 2 = Teacher, 4 = Room." />
            </label>
            <select
              value={local.elementType ?? ''}
              onChange={(e) => {
                const v = e.target.value ? Number(e.target.value) : undefined;
                setLocal({ ...local, elementType: v });
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
            >
              <option value="">Auto (Account default)</option>
              <option value="1">1 — Klasse (Class)</option>
              <option value="5">5 — Schüler (Student)</option>
              <option value="2">2 — Lehrer (Teacher)</option>
              <option value="4">4 — Raum (Room)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">
              Element ID (optional)
            </label>
            <input
              type="number"
              min={1}
              value={local.elementId ?? ''}
              onChange={(e) => {
                const raw = e.target.value.trim();
                const parsed = raw ? Number(raw) : undefined;
                setLocal({ ...local, elementId: parsed && parsed > 0 ? parsed : undefined });
              }}
              placeholder="z. B. 511"
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>
        </div>

        {/* Sync Range & Cancellation Display */}
        <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Sync-Zeitraum &amp; Verlauf
            </span>
            <span className="text-[11px] text-emerald-400">Vergangene Tage werden behalten</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-400">
                Wochen zurück (Standard: 6)
              </label>
              <input
                type="number"
                min={0}
                max={24}
                value={local.includeWeeksBack ?? 6}
                onChange={(e) =>
                  setLocal({ ...local, includeWeeksBack: Math.max(0, Math.min(24, Number(e.target.value) || 0)) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-400">
                Wochen voraus (Standard: 3)
              </label>
              <input
                type="number"
                min={1}
                max={16}
                value={local.weeksAhead ?? 3}
                onChange={(e) =>
                  setLocal({ ...local, weeksAhead: Math.max(1, Math.min(16, Number(e.target.value) || 1)) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
          </div>
          <div className="mt-3 space-y-2 text-xs text-slate-300">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={local.skipCancelled !== true}
                onChange={(e) => setLocal({ ...local, skipCancelled: !e.target.checked })}
                className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500"
              />
              <span>Entfallene Stunden anzeigen (rot &amp; durchgestrichen)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={local.markCancelled !== false}
                onChange={(e) => setLocal({ ...local, markCancelled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500"
              />
              <span>Entfall im Titel mit <code className="text-rose-300">[ENTFALL]</code> markieren</span>
            </label>
          </div>
        </div>

        {/* Color */}
        <div className="mb-5">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Calendar Color</label>
          <input
            type="color"
            value={local.color}
            onChange={(e) => setLocal({ ...local, color: e.target.value })}
            className="h-9 w-16 cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1"
          />
        </div>

        {/* Test result */}
        {testResult && (
          <div className={`mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${testResult.ok ? 'border-emerald-700 bg-emerald-900/30 text-emerald-300' : 'border-rose-700 bg-rose-900/30 text-rose-300'}`}>
            {testResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{testResult.message}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex justify-between gap-2">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-60"
          >
            {testing && <Loader2 className="h-4 w-4 animate-spin" />}
            Test Connection
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700">
              Cancel
            </button>
            <button type="button" onClick={handleSave} className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400">
              Save
            </button>
          </div>
        </div>
    </Dialog>
  );
}
