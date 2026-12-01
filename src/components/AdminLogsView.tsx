import { useEffect, useMemo, useState } from 'react';
import { Copy, RefreshCw, Search, Terminal, Trash2 } from 'lucide-react';
import type { DebugLogEntry, DebugLogLevel } from '@shared/types';
import { clearAdminLogsApi, fetchAdminLogsApi } from '../api';

export function AdminLogsView() {
  const [logs, setLogs] = useState<DebugLogEntry[]>([]);
  const [level, setLevel] = useState<'all' | DebugLogLevel>('all');
  const [scope, setScope] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchAdminLogsApi();
      setLogs(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, []);

  const scopes = useMemo(
    () => ['all', ...Array.from(new Set(logs.map((l) => l.scope))).sort()],
    [logs]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (level !== 'all' && l.level !== level) return false;
      if (scope !== 'all' && l.scope !== scope) return false;
      if (q && !`${l.scope} ${l.message} ${l.details ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, level, scope, search]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(JSON.stringify(filtered, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleClear = async () => {
    const next = await clearAdminLogsApi();
    setLogs(next);
  };

  return (
    <div className="space-y-4">
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs…"
              className="rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100"
            />
          </div>
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value as 'all' | DebugLogLevel)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="all">Level: All</option>
            <option value="info">Info</option>
            <option value="warn">Warning</option>
            <option value="error">Error</option>
          </select>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
          >
            {scopes.map((s) => (
              <option key={s} value={s}>
                Scope: {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy JSON'}
          </button>
          <button
            type="button"
            onClick={() => void handleClear()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="np-card overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-4 py-2.5 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Terminal className="h-3.5 w-3.5 text-cyan-400" /> Server Diagnostics &amp; Debug Stream
          </span>
          <span className="font-mono tabular-nums">{filtered.length} entries</span>
        </div>

        <div className="max-h-[600px] divide-y divide-slate-800/70 overflow-y-auto font-mono text-xs">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No log entries match your filter.</div>
          ) : (
            filtered.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-1 px-4 py-2.5 hover:bg-slate-900/50">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {new Date(entry.ts).toLocaleTimeString()}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      entry.level === 'error'
                        ? 'bg-rose-500/20 text-rose-300'
                        : entry.level === 'warn'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-cyan-500/15 text-cyan-300'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                    {entry.scope}
                  </span>
                  <span className="text-slate-100">{entry.message}</span>
                </div>
                {entry.details && (
                  <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-400">
                    {entry.details}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
