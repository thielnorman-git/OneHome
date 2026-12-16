/**
 * GoogleCalendarDialog — Multi-step Google Calendar Setup Agent & iCal/CalDAV dialog.
 * Supports:
 *   1. Google Account Setup Agent (OAuth2 Popup or Access Token) -> fetches calendarList ->
 *      interactive multi-calendar checklist picker so users choose which calendars to import.
 *   2. Google Secret/Public iCal (.ics) & CalDAV URL setup with live feed testing.
 */
import { useEffect, useState } from 'react';
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  Link2,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { CalendarSource, DiscoveredGoogleCalendar } from '../../../shared/types';
import { Dialog } from '../ui/Dialog';
import {
  getGoogleAuthUrlApi,
  listGoogleCalendarsApi,
  testIntegrationConnection,
} from '../../api';

interface GoogleCalendarDialogProps {
  source: CalendarSource;
  onSave: (next: CalendarSource) => void;
  onSaveMany?: (sources: CalendarSource[]) => void;
  onClose: () => void;
}

const COLOR_PRESETS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6', '#ef4444'];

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

function normalizeFeedInput(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (/^webcals?:\/\//i.test(t)) return t.replace(/^webcals?:\/\//i, 'https://');
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t}`;
}

export function GoogleCalendarDialog({
  source,
  onSave,
  onSaveMany,
  onClose,
}: GoogleCalendarDialogProps) {
  const isCalDav = source.type === 'caldav';
  const isNewGoogle = !isCalDav && !source.url && !source.googleCalendarId;

  const [agentTab, setAgentTab] = useState<'oauth' | 'ics'>(
    source.type === 'google_oauth' || isNewGoogle ? 'oauth' : 'ics'
  );
  const [local, setLocal] = useState<CalendarSource>({ ...source });

  // OAuth Agent state
  const [clientId, setClientId] = useState(source.clientId ?? '');
  const [clientSecret, setClientSecret] = useState(source.clientSecret ?? '');
  const [accessToken, setAccessToken] = useState(source.accessToken ?? '');
  const [refreshToken, setRefreshToken] = useState(source.refreshToken ?? '');
  const [tokenExpiry, setTokenExpiry] = useState<number | undefined>(source.tokenExpiry);
  const [authorizing, setAuthorizing] = useState(false);
  const [loadingCals, setLoadingCals] = useState(false);
  const [discoveredCals, setDiscoveredCals] = useState<DiscoveredGoogleCalendar[]>([]);
  const [selectedCalIds, setSelectedCalIds] = useState<Set<string>>(() => new Set());
  const [calColors, setCalColors] = useState<Record<string, string>>({});
  const [showOAuthSetupHelp, setShowOAuthSetupHelp] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  // ICS state
  const [showGuide, setShowGuide] = useState(!source.url);
  const [showAuth, setShowAuth] = useState(isCalDav || Boolean(source.username || source.password));
  const [testing, setTesting] = useState(false);
  const [statusResult, setStatusResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const redirectUri = `${window.location.origin}/api/google/oauth/callback`;

  const loadAccountCalendars = async (tokenToUse: string) => {
    setLoadingCals(true);
    setStatusResult(null);
    try {
      const res = await listGoogleCalendarsApi(tokenToUse);
      if (res.error) {
        setStatusResult({ ok: false, message: res.error });
        return;
      }
      setDiscoveredCals(res.calendars);
      const nextSelected = new Set<string>();
      const nextColors: Record<string, string> = {};
      res.calendars.forEach((c, idx) => {
        if (c.primary || idx < 2) nextSelected.add(c.id);
        nextColors[c.id] = c.backgroundColor || COLOR_PRESETS[idx % COLOR_PRESETS.length];
      });
      setSelectedCalIds(nextSelected);
      setCalColors(nextColors);
      setStatusResult({
        ok: true,
        message: `Loaded ${res.calendars.length} Google Calendar(s). Select the calendars to import below.`,
      });
    } finally {
      setLoadingCals(false);
    }
  };

  // Listen for OAuth popup completion via postMessage AND localStorage fallback (handles window.opener === null)
  useEffect(() => {
    const handledNonces = new Set<string>();

    const handleOAuthPayload = (
      data:
        | {
            type?: string;
            nonce?: string;
            ok?: boolean;
            accessToken?: string;
            refreshToken?: string;
            tokenExpiry?: number;
            clientId?: string;
            clientSecret?: string;
            error?: string;
          }
        | undefined
    ) => {
      if (!data || data.type !== 'np-google-oauth') return;
      if (data.nonce) {
        if (handledNonces.has(data.nonce)) return;
        handledNonces.add(data.nonce);
      }
      setAuthorizing(false);
      if (!data.ok || !data.accessToken) {
        setStatusResult({ ok: false, message: data.error || 'Google sign-in cancelled or failed.' });
        return;
      }
      if (data.clientId) setClientId(data.clientId);
      if (data.clientSecret) setClientSecret(data.clientSecret);
      setAccessToken(data.accessToken);
      if (data.refreshToken) setRefreshToken(data.refreshToken);
      if (data.tokenExpiry) setTokenExpiry(data.tokenExpiry);
      void loadAccountCalendars(data.accessToken);
    };

    const onMessage = (event: MessageEvent) => {
      handleOAuthPayload(event.data as Parameters<typeof handleOAuthPayload>[0]);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'np_google_oauth_result' || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as Parameters<typeof handleOAuthPayload>[0];
        handleOAuthPayload(parsed);
      } catch {
        // ignore malformed storage value
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleGoogleSignIn = async () => {
    if (!clientId.trim()) {
      setStatusResult({
        ok: false,
        message: 'Enter a Google OAuth Client ID (or paste an OAuth Access Token below).',
      });
      return;
    }
    setAuthorizing(true);
    setStatusResult(null);
    const res = await getGoogleAuthUrlApi({
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim() || undefined,
      redirectUri,
    });
    if (!res.ok || !res.authUrl) {
      setAuthorizing(false);
      setStatusResult({ ok: false, message: res.error || 'Failed to build Google OAuth URL.' });
      return;
    }
    const popup = window.open(res.authUrl, 'np-google-oauth', 'width=540,height=680');
    if (!popup) {
      setAuthorizing(false);
      setStatusResult({ ok: false, message: 'Popup was blocked by browser — allow popups for localhost and retry.' });
    }
  };

  const toggleCalendarPick = (calId: string) => {
    setSelectedCalIds((prev) => {
      const next = new Set(prev);
      if (next.has(calId)) next.delete(calId);
      else next.add(calId);
      return next;
    });
  };

  const handleImportPickedCalendars = () => {
    const picked = discoveredCals.filter((c) => selectedCalIds.has(c.id));
    if (picked.length === 0) {
      setStatusResult({ ok: false, message: 'Select at least one calendar to import.' });
      return;
    }

    const created: CalendarSource[] = picked.map((cal, idx) => ({
      id:
        idx === 0 && source.type === 'google_oauth'
          ? source.id
          : `gcal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cal.summary,
      type: 'google_oauth',
      enabled: true,
      color: calColors[cal.id] || COLOR_PRESETS[idx % COLOR_PRESETS.length],
      googleCalendarId: cal.id,
      accessToken: accessToken.trim(),
      refreshToken: refreshToken.trim() || undefined,
      clientId: clientId.trim() || undefined,
      clientSecret: clientSecret.trim() || undefined,
      tokenExpiry,
    }));

    if (onSaveMany) {
      onSaveMany(created);
    } else {
      created.forEach((c) => onSave(c));
    }
    onClose();
  };

  // ── ICS validation & handlers ───────────────────────────────────────────────

  const validateUrl = (rawUrl: string): string => {
    const clean = rawUrl.trim();
    if (!clean) return 'Calendar feed URL is required.';
    const normalized = normalizeFeedInput(clean);
    try {
      const u = new URL(normalized);
      if (
        u.hostname.includes('calendar.google.com') &&
        !u.pathname.endsWith('.ics') &&
        !u.searchParams.get('src') &&
        !u.searchParams.get('cid')
      ) {
        return 'This looks like a Google Calendar web page link. Copy the "Secret address in iCal format" ending in .ics from Google Calendar Settings, or use the Google Account Agent tab.';
      }
    } catch {
      return 'Invalid URL format.';
    }
    return '';
  };

  const handleTestIcs = async () => {
    const err = validateUrl(local.url ?? '');
    if (err) {
      setErrorMsg(err);
      return;
    }
    setTesting(true);
    setStatusResult(null);
    const normalizedUrl = normalizeFeedInput(local.url ?? '');
    const res = await testIntegrationConnection('calendar', {
      ...local,
      type: isCalDav ? 'caldav' : 'google_ics',
      url: normalizedUrl,
      enabled: true,
    });
    setStatusResult(res);
    setTesting(false);
  };

  const handleSaveIcs = () => {
    const err = validateUrl(local.url ?? '');
    if (err) {
      setErrorMsg(err);
      return;
    }
    onSave({
      ...local,
      type: isCalDav ? 'caldav' : 'google_ics',
      name: local.name.trim() || (isCalDav ? 'CalDAV Calendar' : 'Google Calendar'),
      url: normalizeFeedInput(local.url ?? ''),
    });
    onClose();
  };

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="gcal-dialog-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      panelClassName="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
    >
        <div className="mb-4">
          <h2 id="gcal-dialog-title" className="text-lg font-bold text-white">
            {isCalDav ? 'CalDAV Calendar Setup' : 'Google Calendar Setup Agent'}
          </h2>
          <p className="text-xs text-slate-400">
            {isCalDav
              ? 'Connect any CalDAV or private .ics subscription feed.'
              : 'Connect your Google Account to pick multiple calendars automatically, or paste a Secret iCal (.ics) address.'}
          </p>
        </div>

        {/* Mode Switcher (Google Account Picker vs iCal Feed) */}
        {!isCalDav && (
          <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => {
                setAgentTab('oauth');
                setStatusResult(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                agentTab === 'oauth'
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <CalendarCheck2 className="h-3.5 w-3.5" />
              Google Account &amp; Calendar Picker
            </button>
            <button
              type="button"
              onClick={() => {
                setAgentTab('ics');
                setStatusResult(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                agentTab === 'ics'
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Secret iCal (.ics) Link
            </button>
          </div>
        )}

        {/* ── TAB 1: GOOGLE ACCOUNT OAUTH & CALENDAR PICKER AGENT ─────────────── */}
        {!isCalDav && agentTab === 'oauth' ? (
          <div className="space-y-4">
            {/* Step 1: Connect Google Account */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Step 1 · Authorize Google Account
                </span>
              </div>

              {/* OAuth2 Client ID / Secret Sign-In */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center text-[11px] font-semibold text-slate-400 uppercase">
                    Google OAuth Client ID
                    <HelpTip text="Optional if pasting an Access Token below. Create a Web Application OAuth Client ID in Google Cloud Console with Calendar API enabled." />
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="123456-abc.apps.googleusercontent.com"
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    Client Secret (for refresh)
                  </label>
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder="GOCSPX-..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={authorizing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
                >
                  {authorizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                  {authorizing ? 'Waiting for Google Sign-In…' : 'Sign in with Google'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowOAuthSetupHelp((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
                >
                  {showOAuthSetupHelp ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  Redirect URI &amp; Setup Guide
                </button>
              </div>

              {showOAuthSetupHelp && (
                <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs text-slate-300 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">Authorized Redirect URI:</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(redirectUri);
                        setCopiedRedirect(true);
                        setTimeout(() => setCopiedRedirect(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-cyan-300 hover:bg-slate-700"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedRedirect ? 'Copied!' : redirectUri}
                    </button>
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-[11px] text-slate-400">
                    <li>Open Google Cloud Console → APIs &amp; Services → Enable <strong>Google Calendar API</strong>.</li>
                    <li>Create an <strong>OAuth 2.0 Client ID</strong> (Web application) and add the Redirect URI above.</li>
                    <li>
                      <strong className="text-amber-300">Important (prevents Error 403: access_denied):</strong> Go to{' '}
                      <strong>OAuth consent screen → Audience / Test users → + Add users</strong> and add your own Google email address.
                    </li>
                    <li>Or use <strong>Google OAuth 2.0 Playground</strong> with scope <code className="text-cyan-300">https://www.googleapis.com/auth/calendar</code> (Lese- &amp; Schreibrechte) and paste the Access Token directly below.</li>
                  </ol>
                </div>
              )}

              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                <strong>Getting Error 403 (access_denied)?</strong> In Google Cloud Console, open{' '}
                <strong>APIs &amp; Services → OAuth consent screen → Audience (Test users)</strong> and add your Gmail address as a Test User. Or skip OAuth completely and use the{' '}
                <strong>Secret iCal (.ics) Link</strong> tab above.
              </div>

              {/* Direct Access Token fallback (zero GCP setup via OAuth Playground) */}
              <div className="border-t border-slate-800/80 pt-3">
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-slate-400 uppercase">
                    Or Paste Google OAuth Access Token
                  </label>
                  <a
                    href="https://developers.google.com/oauthplayground/#step1&scopes=https://www.googleapis.com/auth/calendar"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
                  >
                    OAuth Playground <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="ya29.a0Af..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void loadAccountCalendars(accessToken)}
                    disabled={loadingCals || !accessToken.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-slate-700 disabled:opacity-50"
                  >
                    {loadingCals && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load Calendars
                  </button>
                </div>
              </div>
            </div>

            {/* Step 2: Interactive Calendar Picker Checklist */}
            {discoveredCals.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                    Step 2 · Choose Calendars to Import ({selectedCalIds.size}/{discoveredCals.length})
                  </span>
                  <div className="flex gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedCalIds(new Set(discoveredCals.map((c) => c.id)))}
                      className="text-cyan-400 hover:underline"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCalIds(new Set())}
                      className="text-slate-400 hover:underline"
                    >
                      None
                    </button>
                  </div>
                </div>

                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {discoveredCals.map((cal) => {
                    const checked = selectedCalIds.has(cal.id);
                    const color = calColors[cal.id] || cal.backgroundColor || '#06b6d4';

                    return (
                      <div
                        key={cal.id}
                        role="checkbox"
                        aria-checked={checked}
                        tabIndex={0}
                        onClick={() => toggleCalendarPick(cal.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleCalendarPick(cal.id);
                          }
                        }}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                          checked
                            ? 'border-cyan-500/50 bg-cyan-500/[0.07]'
                            : 'border-slate-800 bg-slate-900/60 opacity-70 hover:opacity-100'
                        }`}
                      >
                        <div
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                          style={{
                            backgroundColor: checked ? color : 'transparent',
                            borderColor: color,
                          }}
                        >
                          {checked && <Check className="h-3 w-3 text-slate-950" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-white">{cal.summary}</span>
                            {cal.primary && (
                              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                                Primary
                              </span>
                            )}
                            {cal.accessRole && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 uppercase">
                                {cal.accessRole}
                              </span>
                            )}
                          </div>
                          {cal.description && (
                            <p className="truncate text-[11px] text-slate-400">{cal.description}</p>
                          )}
                        </div>
                        <input
                          type="color"
                          value={color}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setCalColors((prev) => ({ ...prev, [cal.id]: e.target.value }))}
                          className="h-6 w-7 shrink-0 cursor-pointer rounded border border-slate-700 bg-slate-800 p-0.5"
                          title="Calendar color"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {statusResult && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  statusResult.ok
                    ? 'border-emerald-700 bg-emerald-900/30 text-emerald-300'
                    : 'border-rose-700 bg-rose-900/30 text-rose-300'
                }`}
              >
                {statusResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{statusResult.message}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleImportPickedCalendars}
                disabled={selectedCalIds.size === 0}
                className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                Import Selected ({selectedCalIds.size})
              </button>
            </div>
          </div>
        ) : (
          /* ── TAB 2: ICAL / CALDAV URL SETUP ────────────────────────────────── */
          <>
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Calendar Name
                </label>
                <input
                  type="text"
                  value={local.name}
                  onChange={(e) => setLocal({ ...local, name: e.target.value })}
                  placeholder={isCalDav ? 'Nextcloud Family' : 'Personal Google Calendar'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Color
                </label>
                <div className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2">
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setLocal({ ...local, color: c })}
                      className={`h-4 w-4 rounded-full transition ${
                        local.color === c
                          ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-800'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Select color ${c}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mb-4">
              <label className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-400">
                {isCalDav ? 'iCal / CalDAV Feed URL' : 'Secret or Public iCal (.ics) Address'}
                <HelpTip
                  text={
                    isCalDav
                      ? 'Full URL to the .ics calendar export or CalDAV resource. webcal:// links are automatically converted to https://.'
                      : 'Found in Google Calendar → Settings → [Your Calendar] → Integrate calendar → Secret address in iCal format.'
                  }
                />
              </label>
              <input
                type="text"
                value={local.url ?? ''}
                onChange={(e) => {
                  setLocal({ ...local, url: e.target.value });
                  setErrorMsg('');
                }}
                placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics"
                className={`w-full rounded-lg border bg-slate-800 px-3 py-2 font-mono text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
                  errorMsg ? 'border-rose-500' : 'border-slate-700'
                }`}
              />
              {errorMsg ? (
                <p className="mt-1 text-xs text-rose-400">{errorMsg}</p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Supports <code className="text-slate-300">https://</code> and{' '}
                  <code className="text-slate-300">webcal://</code> feeds, including recurring events (RRULE).
                </p>
              )}

              {!isCalDav && (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:underline"
                  >
                    {showGuide ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    How to copy your Google Calendar iCal address
                  </button>
                  {showGuide && (
                    <ol className="mt-2 list-decimal space-y-1 rounded-lg border border-slate-700 bg-slate-800/60 p-3 pl-6 text-xs leading-relaxed text-slate-300">
                      <li>
                        Open <strong className="text-white">Google Calendar</strong> on desktop → Settings gear icon.
                      </li>
                      <li>
                        Under <strong className="text-white">Settings for my calendars</strong>, click the calendar you want.
                      </li>
                      <li>
                        Scroll to <strong className="text-white">Integrate calendar</strong> and copy{' '}
                        <strong className="text-cyan-300">Secret address in iCal format</strong> (ends with{' '}
                        <code className="text-cyan-300">basic.ics</code>).
                      </li>
                    </ol>
                  )}
                </div>
              )}
            </div>

            <div className="mb-5">
              <button
                type="button"
                onClick={() => setShowAuth((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-200"
              >
                {showAuth ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                Authentication (optional for Google Secret iCal, required for private CalDAV)
              </button>

              {showAuth && (
                <div className="mt-2 grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">Username</label>
                    <input
                      type="text"
                      value={local.username ?? ''}
                      onChange={(e) => setLocal({ ...local, username: e.target.value })}
                      placeholder="Optional"
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                      Password / App Token
                    </label>
                    <input
                      type="password"
                      value={local.password ?? ''}
                      onChange={(e) => setLocal({ ...local, password: e.target.value })}
                      placeholder="Optional"
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>

            <label className="mb-4 flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={local.enabled}
                onChange={(e) => setLocal({ ...local, enabled: e.target.checked })}
                className="accent-cyan-500"
              />
              Sync this calendar automatically
            </label>

            {statusResult && (
              <div
                className={`mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  statusResult.ok
                    ? 'border-emerald-700 bg-emerald-900/30 text-emerald-300'
                    : 'border-rose-700 bg-rose-900/30 text-rose-300'
                }`}
              >
                {statusResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{statusResult.message}</span>
              </div>
            )}

            <div className="flex justify-between gap-2">
              <button
                type="button"
                onClick={handleTestIcs}
                disabled={testing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-60"
              >
                {testing && <Loader2 className="h-4 w-4 animate-spin" />}
                Test Feed
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveIcs}
                  className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  Save Calendar
                </button>
              </div>
            </div>
          </>
        )}
    </Dialog>
  );
}
