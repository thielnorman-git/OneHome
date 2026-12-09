/**
 * HomeAssistantDialog — dedicated modal for configuring the Home Assistant integration.
 * Features: field labels, inline help, URL/token validation, live connection test.
 */
import { useState } from 'react';
import { CheckCircle2, ExternalLink, Info, Loader2, XCircle } from 'lucide-react';
import { testIntegrationConnection } from '../../api';
import { Dialog } from '../ui/Dialog';

interface HaConfig {
  enabled: boolean;
  url: string;
  token: string;
}

interface HomeAssistantDialogProps {
  config: HaConfig;
  onSave: (next: HaConfig) => void;
  onClose: () => void;
}

function HelpTip({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex cursor-default items-center">
      <Info className="h-3.5 w-3.5 text-slate-500" />
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-56 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-2 text-[11px] leading-snug text-slate-300 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

export function HomeAssistantDialog({ config, onSave, onClose }: HomeAssistantDialogProps) {
  const [local, setLocal] = useState<HaConfig>({ ...config });
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [urlError, setUrlError] = useState('');

  const validateUrl = (val: string): string => {
    if (!val.trim()) return 'URL is required';
    try {
      const u = new URL(val.trim().startsWith('http') ? val.trim() : `http://${val.trim()}`);
      if (!['http:', 'https:'].includes(u.protocol)) return 'Must start with http:// or https://';
    } catch {
      return 'Invalid URL format';
    }
    return '';
  };

  const handleTest = async () => {
    const err = validateUrl(local.url);
    if (err) { setUrlError(err); return; }
    setTesting(true);
    setTestResult(null);
    const res = await testIntegrationConnection('homeAssistant', { url: local.url, token: local.token });
    setTestResult(res);
    setTesting(false);
  };

  const handleSave = () => {
    const err = validateUrl(local.url);
    if (err) { setUrlError(err); return; }
    onSave(local);
    onClose();
  };

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="ha-dialog-title"
      panelClassName="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <h2 id="ha-dialog-title" className="mb-4 text-lg font-bold text-white">Home Assistant Configuration</h2>

        {/* Enable toggle */}
        <label className="mb-4 flex items-center gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={local.enabled}
            onChange={(e) => setLocal({ ...local, enabled: e.target.checked })}
            className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-cyan-500"
          />
          Enable Home Assistant integration
        </label>

        {/* URL */}
        <div className="mb-4">
          <label htmlFor="ha-server-url" className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Server URL
            <HelpTip text="The base URL of your Home Assistant instance. Example: http://homeassistant.local:8123 or https://ha.yourdomain.com" />
          </label>
          <input
            id="ha-server-url"
            type="url"
            value={local.url}
            aria-invalid={Boolean(urlError)}
            onChange={(e) => { setLocal({ ...local, url: e.target.value }); setUrlError(''); }}
            placeholder="http://homeassistant.local:8123"
            className={`w-full rounded-lg border bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${urlError ? 'border-rose-500' : 'border-slate-700'}`}
          />
          {urlError && <p role="alert" className="mt-1 text-xs text-rose-400">{urlError}</p>}
        </div>

        {/* Token */}
        <div className="mb-5">
          <label htmlFor="ha-access-token" className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            Long-Lived Access Token
            <HelpTip text="Generate in Home Assistant: Profile → Security → Long-Lived Access Tokens → Create Token. This is a long opaque string that never expires unless revoked." />
          </label>
          <input
            id="ha-access-token"
            type="password"
            value={local.token}
            onChange={(e) => setLocal({ ...local, token: e.target.value })}
            placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
          <p className="mt-1 text-xs text-slate-500">
            Find it in HA → Profile → Security → Long-Lived Access Tokens.{' '}
            <a href="https://www.home-assistant.io/docs/authentication/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-cyan-400 hover:underline">
              Docs <ExternalLink className="h-3 w-3" />
            </a>
          </p>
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
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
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
