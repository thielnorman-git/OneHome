import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  Filter,
  Info,
  MapPin,
  RefreshCw,
  Search,
  Settings2,
  TrainFront,
  Wrench,
} from 'lucide-react';
import type {
  FamilyProfile,
  SocialPlatform,
  TransitAlert,
  TransitDeparture,
  TransitFeedSnapshot,
  TransitMode,
  TransitSeverity,
} from '@shared/types';
import { fetchStopDeparturesApi } from '../api';
import { useI18n } from '../i18n';
import { CARD_SURFACE_CLASS } from './ui/Primitives';
import { OverviewHeaderLink, OverviewWidgetHeader } from './overview/OverviewWidgetHeader';

export function lineBadgeStyle(line: string): string {
  if (/^S\d/i.test(line)) return 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300';
  if (/^U\d/i.test(line)) return 'border-blue-500/45 bg-blue-500/15 text-blue-300';
  if (/^(M\d|Tram)/i.test(line)) return 'border-rose-500/45 bg-rose-500/15 text-rose-300';
  if (/^(RE|RB|FEX|IC|ICE|EC|IRE|MEX)/i.test(line)) return 'border-red-500/45 bg-red-500/15 text-red-300';
  if (/^(Bus|[XN]\d)/i.test(line)) return 'border-purple-500/45 bg-purple-500/15 text-purple-300';
  if (/^F\d/i.test(line)) return 'border-cyan-500/45 bg-cyan-500/15 text-cyan-300';
  return 'border-slate-700 bg-slate-800 text-slate-200';
}

export function platformBadge(platform: SocialPlatform) {
  if (platform === 'bvg_api') {
    return { label: 'BVG / VBB API', cls: 'border-amber-500/50 bg-amber-500/20 text-amber-300' };
  }
  if (platform === 'bluesky') {
    return { label: 'Bluesky', cls: 'border-sky-500/45 bg-sky-500/15 text-sky-300' };
  }
  if (platform === 'mastodon') {
    return { label: 'Mastodon', cls: 'border-violet-500/45 bg-violet-500/15 text-violet-300' };
  }
  return platform === 'x'
    ? { label: 'X', cls: 'border-slate-600 bg-slate-800 text-slate-200' }
    : { label: 'Instagram', cls: 'border-pink-500/40 bg-pink-500/15 text-pink-300' };
}

function formatDepartureCountdown(iso: string, lang: 'de' | 'en', locale: string): string {
  const diffMin = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (Number.isNaN(diffMin)) return '';
  if (diffMin <= 0) return lang === 'de' ? 'jetzt' : 'now';
  if (diffMin < 60) return lang === 'de' ? `in ${diffMin} Min.` : `in ${diffMin}m`;
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function severityMeta(sev: TransitSeverity, lang: 'de' | 'en') {
  if (sev === 'disruption') {
    return {
      label: lang === 'de' ? 'Störung' : 'Disruption',
      cls: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
      icon: AlertTriangle,
    };
  }
  if (sev === 'delay') {
    return {
      label: lang === 'de' ? 'Verspätung' : 'Delay',
      cls: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
      icon: Clock,
    };
  }
  if (sev === 'construction') {
    return {
      label: lang === 'de' ? 'Bauarbeiten' : 'Construction',
      cls: 'border-orange-500/45 bg-orange-500/15 text-orange-300',
      icon: Wrench,
    };
  }
  return {
    label: lang === 'de' ? 'Hinweis' : 'Info',
    cls: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    icon: Info,
  };
}

export function formatRelativeTime(iso: string, lang: 'de' | 'en', locale: string): string {
  const diffMin = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (Number.isNaN(diffMin)) return '';
  if (diffMin < 1) return lang === 'de' ? 'gerade eben' : 'just now';
  if (diffMin < 60) return lang === 'de' ? `vor ${diffMin} Min.` : `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return lang === 'de' ? `vor ${diffH} Std.` : `${diffH}h ago`;
  return new Date(iso).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

interface TransitAlertsViewProps {
  feed: TransitFeedSnapshot | null;
  activeProfile?: FamilyProfile | null;
  refreshing?: boolean;
  isAdmin?: boolean;
  onRefresh: () => Promise<void>;
  onOpenSettings?: () => void;
  onOpenInApp?: (url: string, title: string) => void;
}

const MODE_OPTIONS: Array<{ id: 'all' | TransitMode; de: string; en: string }> = [
  { id: 'all', de: 'Alle Verkehrsmittel', en: 'All Modes' },
  { id: 'sbahn', de: 'S-Bahn', en: 'S-Bahn' },
  { id: 'ubahn', de: 'U-Bahn', en: 'Subway / U-Bahn' },
  { id: 'tram', de: 'Tram', en: 'Tram' },
  { id: 'bus', de: 'Bus / SEV', en: 'Bus / SEV' },
  { id: 'regio', de: 'Regio / Bahn', en: 'Regional Rail' },
  { id: 'ferry', de: 'Fähre', en: 'Ferry' },
];

export function TransitAlertsView({
  feed,
  activeProfile,
  refreshing = false,
  isAdmin = false,
  onRefresh,
  onOpenSettings,
  onOpenInApp,
}: TransitAlertsViewProps) {
  const { lang, locale } = useI18n();
  const [modeFilter, setModeFilter] = useState<'all' | TransitMode>('all');
  const [platformFilter, setPlatformFilter] = useState<'all' | SocialPlatform>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [lineFilter, setLineFilter] = useState<string>('all');
  const [stopFilter, setStopFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [personalDeps, setPersonalDeps] = useState<TransitDeparture[]>([]);

  const personalStop = activeProfile?.personalSettings?.homeTransitStop ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!personalStop) {
      setPersonalDeps([]);
      return;
    }
    void fetchStopDeparturesApi(personalStop.id, personalStop.name).then((deps) => {
      if (!cancelled) setPersonalDeps(deps ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [personalStop?.id, feed?.updatedAt]);

  const alerts = feed?.alerts ?? [];
  const departures = feed?.departures ?? [];
  const statuses = feed?.channelStatuses ?? [];

  const availableStops = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departures) map.set(d.stopId, d.stopName);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [departures]);

  const filteredDepartures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return departures
      .filter((d) => {
        if (stopFilter !== 'all' && d.stopId !== stopFilter) return false;
        if (modeFilter !== 'all' && d.mode !== modeFilter) return false;
        if (lineFilter !== 'all' && d.line !== lineFilter) return false;
        if (q && !`${d.line} ${d.direction} ${d.stopName}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 16);
  }, [departures, stopFilter, modeFilter, lineFilter, query]);

  const availableLines = useMemo(() => {
    const set = new Set<string>();
    for (const a of alerts) {
      for (const l of a.lines) set.add(l);
    }
    return Array.from(set).sort();
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return alerts.filter((a) => {
      if (modeFilter !== 'all' && !a.modes.includes(modeFilter)) return false;
      if (platformFilter !== 'all' && a.platform !== platformFilter) return false;
      if (channelFilter !== 'all' && a.channelId !== channelFilter) return false;
      if (lineFilter !== 'all' && !a.lines.includes(lineFilter)) return false;
      if (q && !`${a.summary} ${a.channelLabel} ${a.handle} ${a.lines.join(' ')}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [alerts, modeFilter, platformFilter, channelFilter, lineFilter, query]);

  const warningStatuses = statuses.filter((s) => s.status !== 'ok');

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="np-card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
            <TrainFront className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {lang === 'de' ? 'Nahverkehr & ÖPNV-Störungen' : 'Public Transit & Traffic Alerts'}
            </h2>
            <p className="text-xs text-slate-400">
              {lang === 'de'
                ? 'Streng gefilterte ÖPNV-Meldungen aus konfigurierten X/Twitter- und Instagram-Kanälen (inkl. Cache-Fallback).'
                : 'Strictly filtered transit & disruption alerts from configured X/Twitter and Instagram channels (with cache fallback).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {feed && (
            <span className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-[11px] text-slate-400 tabular-nums">
              {feed.stats.relevantCount} {lang === 'de' ? 'relevant' : 'relevant'} · {feed.stats.filteredOutCount}{' '}
              {lang === 'de' ? 'gefiltert' : 'filtered'}
            </span>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{lang === 'de' ? 'Kanäle abrufen' : 'Refresh Channels'}</span>
          </button>
          {isAdmin && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Settings2 className="h-3.5 w-3.5 text-cyan-400" />
              <span>{lang === 'de' ? 'Kanäle verwalten' : 'Manage Channels'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Channel Status & Graceful Degradation Notices */}
      {statuses.length > 0 && (
        <div className="np-card space-y-2.5 rounded-3xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              {lang === 'de' ? 'Kanal-Status (X & Instagram)' : 'Channel Status (X & Instagram)'}
            </span>
            {feed?.updatedAt && (
              <span className="text-[11px] text-slate-500">
                {lang === 'de' ? 'Stand:' : 'Updated:'} {formatRelativeTime(feed.updatedAt, lang, locale)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {statuses.map((st) => {
              const p = platformBadge(st.platform);
              const ok = st.status === 'ok';
              const cached = st.status === 'cached';
              return (
                <div
                  key={st.channelId}
                  className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                    ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : cached
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-slate-700 bg-slate-950/70 text-slate-300'
                  }`}
                  title={lang === 'de' ? st.messageDe : st.messageEn}
                >
                  <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${p.cls}`}>
                    {p.label}
                  </span>
                  <span className="font-semibold">{st.channelLabel}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {ok
                      ? `${st.relevantCount} OK`
                      : cached
                        ? `${st.relevantCount} Cache`
                        : st.status === 'rate_limited'
                          ? 'Rate-Limit'
                          : st.status === 'auth_required'
                            ? lang === 'de'
                              ? 'Zugang nötig'
                              : 'Auth needed'
                            : lang === 'de'
                              ? 'Blockiert'
                              : 'Blocked'}
                  </span>
                </div>
              );
            })}
          </div>
          {warningStatuses.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  {Array.from(
                    new Set(
                      warningStatuses
                        .map((w) => (lang === 'de' ? w.messageDe : w.messageEn))
                        .filter(Boolean)
                    )
                  ).map((msg, i) => (
                    <div key={i}>{msg}</div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filter Bar */}
      <div className="np-card space-y-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === 'de' ? 'Nach Linie, Haltestelle oder Störung filtern…' : 'Filter by line, station or disruption…'}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white focus:border-cyan-500/50 focus:outline-none"
            />
          </div>

          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as 'all' | SocialPlatform)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          >
            <option value="all">{lang === 'de' ? 'Alle Quellen' : 'All Sources'}</option>
            <option value="bvg_api">BVG / VBB Live-API</option>
            <option value="bluesky">Bluesky</option>
            <option value="mastodon">Mastodon</option>
            <option value="x">X / Twitter</option>
            <option value="instagram">Instagram</option>
          </select>

          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          >
            <option value="all">{lang === 'de' ? 'Alle Kanäle' : 'All Channels'}</option>
            {statuses.map((st) => (
              <option key={st.channelId} value={st.channelId}>
                {st.channelLabel} (@{st.handle})
              </option>
            ))}
          </select>
        </div>

        {/* Mode Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Filter className="mr-1 h-3.5 w-3.5 text-slate-500" />
          {MODE_OPTIONS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setModeFilter(m.id)}
              className={`rounded-xl border px-2.5 py-1 text-xs font-medium transition ${
                modeFilter === m.id
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? m.de : m.en}
            </button>
          ))}
        </div>

        {/* Detected Line Filter Pills */}
        {availableLines.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 pt-2.5">
            <button
              type="button"
              onClick={() => setLineFilter('all')}
              className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                lineFilter === 'all'
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-950 text-slate-400'
              }`}
            >
              {lang === 'de' ? 'Alle Linien' : 'All Lines'}
            </button>
            {availableLines.map((line) => (
              <button
                key={line}
                type="button"
                onClick={() => setLineFilter(lineFilter === line ? 'all' : line)}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold transition ${
                  lineFilter === line ? 'ring-2 ring-cyan-400 ' : ''
                }${lineBadgeStyle(line)}`}
              >
                {line}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Personal Start Stop Board (from Active Family Profile) */}
      {personalStop && (
        <section className="np-card space-y-3 rounded-3xl border border-cyan-500/35 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-300 uppercase">
                <MapPin className="h-3 w-3" />
                {activeProfile?.displayName || activeProfile?.name}
              </span>
              <h3 className="text-sm font-bold text-white">
                {lang === 'de'
                  ? `Start-Haltestelle: ${personalStop.name}`
                  : `Start Stop: ${personalStop.name}`}
              </h3>
            </div>
          </div>
          {personalDeps.length === 0 ? (
            <p className="text-xs text-slate-400">
              {lang === 'de' ? 'Lade Live-Abfahrten für deine Start-Haltestelle…' : 'Loading departures for your start stop…'}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {personalDeps.slice(0, 8).map((dep) => (
                <div
                  key={`p-${dep.id}`}
                  className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2 text-xs ${
                    dep.cancelled
                      ? 'border-rose-500/40 bg-rose-500/10'
                      : dep.delayMinutes > 2
                        ? 'border-amber-500/35 bg-amber-500/5'
                        : 'border-slate-800/80 bg-slate-950/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`shrink-0 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold ${lineBadgeStyle(
                        dep.line
                      )}`}
                    >
                      {dep.line}
                    </span>
                    <div className="min-w-0">
                      <div className={`truncate font-semibold text-white ${dep.cancelled ? 'line-through opacity-70' : ''}`}>
                        {dep.direction}
                      </div>
                      {dep.platform && (
                        <div className="text-[10px] text-slate-400">
                          {lang === 'de' ? 'Steig / Gleis' : 'Platform'} {dep.platform}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    {dep.cancelled ? (
                      <span className="font-bold text-rose-400">
                        {lang === 'de' ? 'Ausfall' : 'Cancelled'}
                      </span>
                    ) : (
                      <>
                        <div className="font-bold text-cyan-300">
                          {formatDepartureCountdown(dep.when, lang, locale)}
                        </div>
                        {dep.delayMinutes > 0 && (
                          <div className="text-[10px] text-amber-300">+{dep.delayMinutes} min</div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Live Departures Monitor (BVG / VBB API) */}
      {departures.length > 0 && (
        <section className="np-card space-y-3 rounded-3xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                BVG / VBB Live
              </span>
              <h3 className="text-sm font-bold text-white">
                {lang === 'de' ? 'Echtzeit-Abfahrtsmonitor' : 'Live Departure Board'}
              </h3>
            </div>
            {availableStops.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setStopFilter('all')}
                  className={`rounded-xl border px-2.5 py-1 text-[11px] font-medium ${
                    stopFilter === 'all'
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  {lang === 'de' ? 'Alle Haltestellen' : 'All Stops'}
                </button>
                {availableStops.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStopFilter(st.id)}
                    className={`rounded-xl border px-2.5 py-1 text-[11px] font-medium ${
                      stopFilter === st.id
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border-slate-800 bg-slate-950 text-slate-300'
                    }`}
                  >
                    {st.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {filteredDepartures.map((dep) => (
              <div
                key={dep.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-xs ${
                  dep.cancelled
                    ? 'border-rose-500/40 bg-rose-500/10'
                    : 'border-slate-800/90 bg-slate-950/60'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`shrink-0 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold ${lineBadgeStyle(
                      dep.line
                    )}`}
                  >
                    {dep.line}
                  </span>
                  <div className="min-w-0">
                    <div className={`truncate font-semibold ${dep.cancelled ? 'text-rose-300 line-through' : 'text-white'}`}>
                      {dep.direction}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {dep.stopName}
                      {dep.platform ? ` · ${lang === 'de' ? 'Gleis/Steig' : 'Platform'} ${dep.platform}` : ''}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  {dep.cancelled ? (
                    <span className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                      {lang === 'de' ? 'Fällt aus' : 'Cancelled'}
                    </span>
                  ) : (
                    <>
                      <div className="font-semibold text-white">
                        {formatDepartureCountdown(dep.when, lang, locale)}
                      </div>
                      {dep.delayMinutes > 0 && (
                        <div className="font-mono text-[10px] text-amber-300">+{dep.delayMinutes} min</div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Alerts List */}
      {filteredAlerts.length === 0 ? (
        <div className="np-card rounded-3xl p-8 text-center">
          <TrainFront className="mx-auto h-8 w-8 text-slate-600" />
          <h3 className="mt-3 text-sm font-semibold text-white">
            {lang === 'de' ? 'Aktuell keine passenden ÖPNV-Meldungen' : 'No matching transit alerts right now'}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            {lang === 'de'
              ? 'Entweder liegen aktuell keine Störungen vor, die Filter sind sehr eng gewählt, oder X/Instagram erfordert einen API-Token bzw. eine RSS-Bridge in den Admin-Einstellungen.'
              : 'Either there are no current disruptions, your filters are narrow, or X/Instagram requires an API token or RSS bridge in Admin Settings.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {filteredAlerts.map((alert) => (
            <TransitAlertCard key={alert.id} alert={alert} onOpenInApp={onOpenInApp} />
          ))}
        </div>
      )}
    </div>
  );
}

function TransitAlertCard({
  alert,
  onOpenInApp,
}: {
  alert: TransitAlert;
  onOpenInApp?: (url: string, title: string) => void;
}) {
  const { lang, locale } = useI18n();
  const plat = platformBadge(alert.platform);
  const sev = severityMeta(alert.severity, lang);
  const SevIcon = sev.icon;

  return (
    <article className="np-card flex flex-col justify-between gap-3 rounded-3xl p-4">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold uppercase ${plat.cls}`}>
              {plat.label}
            </span>
            <span className="text-xs font-bold text-white">{alert.channelLabel}</span>
            <span className="text-[11px] text-slate-500">@{alert.handle}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${sev.cls}`}>
              <SevIcon className="h-3 w-3" />
              {sev.label}
            </span>
            {alert.fromCache && (
              <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                Cache
              </span>
            )}
          </div>
        </div>

        {alert.lines.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {alert.lines.map((line) => (
              <span
                key={line}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold ${lineBadgeStyle(line)}`}
              >
                {line}
              </span>
            ))}
          </div>
        )}

        <p className="text-xs leading-relaxed text-slate-200">{alert.summary}</p>
      </div>

      <div className="flex items-center justify-between border-t border-slate-800/70 pt-2.5 text-[11px] text-slate-400">
        <span>
          {formatRelativeTime(alert.publishedAt, lang, locale)} · Score {alert.relevanceScore}
        </span>
        {onOpenInApp ? (
          <button
            type="button"
            onClick={() => onOpenInApp(alert.url, `${alert.channelLabel} (@${alert.handle})`)}
            className="inline-flex items-center gap-1 font-medium text-cyan-400 hover:underline"
          >
            <span>{lang === 'de' ? 'Beitrag öffnen' : 'Open post'}</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        ) : (
          <a
            href={alert.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-cyan-400 hover:underline"
          >
            <span>{lang === 'de' ? 'Beitrag' : 'Post'}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </article>
  );
}

/** Compact card reused on OverviewView & KioskView (adapts to sm / md / lg size) */
export function TransitAlertsCompactWidget({
  feed,
  limit,
  size = 'md',
  onOpenFull,
  onOpenInApp,
  rounded = false,
}: {
  feed: TransitFeedSnapshot | null;
  limit?: number;
  size?: 'sm' | 'md' | 'lg';
  onOpenFull?: () => void;
  onOpenInApp?: (url: string, title: string) => void;
  /** Level-based radius tokens (overview); the kiosk keeps its previous ones. */
  rounded?: boolean;
}) {
  const { lang, locale } = useI18n();
  const chip = rounded ? 'rounded-md' : 'rounded';
  const effectiveAlertLimit = limit ?? (size === 'sm' ? 1 : size === 'md' ? 3 : 6);
  const effectiveDepLimit = size === 'sm' ? 3 : size === 'md' ? 4 : 8;
  const alerts = (feed?.alerts ?? []).slice(0, effectiveAlertLimit);
  const nextDeps = (feed?.departures ?? []).slice(0, effectiveDepLimit);
  const issues = (feed?.channelStatuses ?? []).filter((s) => s.status !== 'ok' && s.status !== 'cached');

  const title =
    size === 'sm'
      ? lang === 'de'
        ? 'ÖPNV'
        : 'Transit'
      : lang === 'de'
        ? 'Nahverkehr & Störungen (ÖPNV)'
        : 'Public Transit & Disruptions';
  const count = (feed?.alerts.length ?? 0) > 0 && (
    <span className={`shrink-0 ${rounded ? 'rounded-md leading-none' : 'rounded-lg'} bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300 tabular-nums`}>
      {feed?.alerts.length}
    </span>
  );

  // The overview (`rounded`) uses its common widget head; the kiosk keeps the card as it was
  const body = (
    <>
      {nextDeps.length > 0 && (
        <div
          className={`grid gap-1.5 ${
            size === 'sm' ? 'grid-cols-1' : size === 'lg' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {nextDeps.map((dep) => (
            <div
              key={dep.id}
              onClick={onOpenFull}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-2 text-xs transition hover:border-amber-500/40"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`shrink-0 ${chip} border px-1.5 py-0.5 font-mono text-[10px] font-bold ${lineBadgeStyle(
                    dep.line
                  )}`}
                >
                  {dep.line}
                </span>
                <span className={`truncate font-medium ${dep.cancelled ? 'text-rose-300 line-through' : 'text-slate-100'}`}>
                  {dep.direction}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-amber-300 tabular-nums">
                {dep.cancelled
                  ? lang === 'de'
                    ? 'Ausfall'
                    : 'Canc.'
                  : `${formatDepartureCountdown(dep.when, lang, locale)}${dep.delayMinutes > 0 ? ` +${dep.delayMinutes}` : ''}`}
              </span>
            </div>
          ))}
        </div>
      )}

      {alerts.length === 0 ? (
        <div className={`${rounded ? 'rounded-xl' : 'rounded-2xl'} border border-slate-800/80 bg-slate-950/60 px-3.5 py-3 text-xs text-slate-400`}>
          {issues.length > 0
            ? lang === 'de'
              ? `${issues.length} Kanal/Kanäle derzeit blockiert oder erfordern Zugang/Bridge — Details unter „Nahverkehr“.`
              : `${issues.length} channel(s) currently blocked or require auth/bridge — see Transit view.`
            : lang === 'de'
              ? 'Keine aktuellen ÖPNV-Störungen in den überwachten Kanälen.'
              : 'No current transit disruptions in monitored channels.'}
        </div>
      ) : (
        <div className="space-y-2">
          {alerts.map((a) => {
            const plat = platformBadge(a.platform);
            const sev = severityMeta(a.severity, lang);
            return (
              <div
                key={a.id}
                onClick={() => onOpenInApp?.(a.url, a.channelLabel)}
                className={`flex cursor-pointer flex-col gap-1.5 ${rounded ? 'rounded-xl' : 'rounded-2xl'} border border-slate-800/90 bg-slate-950/60 p-3 transition hover:border-cyan-500/40`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`${chip} border px-1.5 py-0.5 text-[9px] font-bold uppercase ${plat.cls}`}>
                      {plat.label}
                    </span>
                    <span className="text-xs font-semibold text-white">{a.channelLabel}</span>
                    {a.lines.slice(0, 4).map((l) => (
                      <span
                        key={l}
                        className={`${chip} border px-1.5 py-0.5 font-mono text-[10px] font-bold ${lineBadgeStyle(l)}`}
                      >
                        {l}
                      </span>
                    ))}
                  </div>
                  <span className={`${chip} border px-1.5 py-0.5 text-[9px] font-semibold ${sev.cls}`}>
                    {sev.label}
                  </span>
                </div>
                <p className="line-clamp-2 text-xs text-slate-300">{a.summary}</p>
                <div className="text-[10px] text-slate-500">
                  {formatRelativeTime(a.publishedAt, lang, locale)}
                  {a.fromCache ? ' · Cache' : ''}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  if (rounded) {
    return (
      <section className={`${CARD_SURFACE_CLASS} h-full`}>
        <OverviewWidgetHeader
          icon={<TrainFront className="h-4 w-4" />}
          title={title}
          badge={count}
          action={onOpenFull && <OverviewHeaderLink label={lang === 'de' ? 'Nahverkehr' : 'Transit'} onClick={onOpenFull} />}
        />
        <div className={`space-y-3 ${size === 'sm' ? 'p-4' : 'p-5'}`}>{body}</div>
      </section>
    );
  }

  return (
    <section className={`np-card h-full space-y-3 rounded-3xl ${size === 'sm' ? 'p-4' : 'p-5'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrainFront className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          {count}
        </div>
        {onOpenFull && (
          <button type="button" onClick={onOpenFull} className="text-xs font-medium text-cyan-400 hover:underline">
            {lang === 'de' ? 'Alle' : 'All'}
          </button>
        )}
      </div>
      {body}
    </section>
  );
}