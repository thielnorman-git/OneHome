import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { guardFavicons } from '../faviconGuard';

interface EmbeddedWebViewerProps {
  url: string;
  title: string;
  onClose: () => void;
}

interface HistoryEntry {
  url: string;
  title: string;
}

export function isLanUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === 'fritz.box') return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.test(h)) {
      const s = Number(h.split('.')[1]);
      return s >= 16 && s <= 31;
    }
    if (!h.includes('.') && /^[a-z0-9-]+$/.test(h)) return true;
    return (
      h.endsWith('.local') ||
      h.endsWith('.lan') ||
      h.endsWith('.home') ||
      h.endsWith('.box') ||
      h.endsWith('.internal')
    );
  } catch {
    return false;
  }
}

export function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildLanProxyUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const enc = toBase64Url(u.origin);
    const pathPart = u.pathname && u.pathname !== '/' ? u.pathname : '/';
    return `/api/lan-proxy/${enc}${pathPart}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

/**
 * Eingebettete Browser-Ansicht in OneHome:
 * - Leitet sowohl LAN-Dienste als auch externe HTTP(S)-Webseiten standardmäßig über den
 *   OneHome-LAN-/Web-Proxy (`/api/lan-proxy/<origin>/...`), sodass `X-Frame-Options` und
 *   blockierende `CSP: frame-ancestors`-Header sauber bereinigt werden.
 * - Kompakte Touch-Toolbar (>= 44px): Zurück, Vor, Neu laden, Titel/URL, Proxy/Direkt,
 *   „Extern öffnen“-Fallback und Schließen.
 * - Klarer Fallback-Hinweis bei Zeitüberschreitung, Ladefehler oder striktem Client-Framebuster.
 */
export function EmbeddedWebViewer({ url, title, onClose }: EmbeddedWebViewerProps) {
  const { lang } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(() => [{ url, title }]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [proxyAck, setProxyAck] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<'timeout' | 'error' | 'framebuster' | null>(null);
  const [fallbackDismissed, setFallbackDismissed] = useState(false);

  const activeEntry = history[historyIdx] ?? { url, title };
  const activeUrl = activeEntry.url;
  const activeTitle = activeEntry.title || title;
  const isLan = useMemo(() => isLanUrl(activeUrl), [activeUrl]);
  const canUseProxy = useMemo(() => isHttpOrHttpsUrl(activeUrl), [activeUrl]);
  const [useProxy, setUseProxy] = useState<boolean>(() => isHttpOrHttpsUrl(url));

  useEffect(() => guardFavicons(document.head), []);

  // Reset navigation stack when the caller opens a new top-level target URL
  useEffect(() => {
    setHistory([{ url, title }]);
    setHistoryIdx(0);
    setUseProxy(isHttpOrHttpsUrl(url));
    setReloadKey((k) => k + 1);
    setLoading(true);
    setProxyAck(false);
    setFallbackReason(null);
    setFallbackDismissed(false);
  }, [url, title]);

  const effectiveSrc = useMemo(() => {
    if (useProxy && canUseProxy) {
      return buildLanProxyUrl(activeUrl) ?? activeUrl;
    }
    return activeUrl;
  }, [activeUrl, useProxy, canUseProxy]);

  // Listen for URL & title navigation notifications from the proxied iframe runtime shim
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; url?: string; title?: string } | null;
      if (!data || data.type !== 'oh-embedded-nav' || typeof data.url !== 'string') return;
      const nextUrl = data.url.trim();
      if (!isHttpOrHttpsUrl(nextUrl)) return;
      const nextTitle = (data.title ?? '').trim() || activeTitle;
      setProxyAck(true);
      setLoading(false);
      setFallbackReason(null);
      setHistory((prev) => {
        const current = prev[historyIdx];
        if (current && current.url === nextUrl) {
          if (current.title === nextTitle) return prev;
          const updated = [...prev];
          updated[historyIdx] = { url: nextUrl, title: nextTitle };
          return updated;
        }
        const trimmed = prev.slice(0, historyIdx + 1);
        const next = [...trimmed, { url: nextUrl, title: nextTitle }];
        setHistoryIdx(next.length - 1);
        return next;
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [historyIdx, activeTitle]);

  // Timeout fallback hint if the target page stalls or blocks embedding silently
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => {
      setFallbackReason((prev) => prev ?? 'timeout');
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [loading, effectiveSrc, reloadKey]);

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < history.length - 1;

  const handleBack = useCallback(() => {
    if (canGoBack) {
      setHistoryIdx((idx) => Math.max(0, idx - 1));
      setLoading(true);
      setProxyAck(false);
      setFallbackReason(null);
      return;
    }
    try {
      iframeRef.current?.contentWindow?.history.back();
    } catch {
      // Cross-origin iframe history unavailable
    }
  }, [canGoBack]);

  const handleForward = useCallback(() => {
    if (canGoForward) {
      setHistoryIdx((idx) => Math.min(history.length - 1, idx + 1));
      setLoading(true);
      setProxyAck(false);
      setFallbackReason(null);
      return;
    }
    try {
      iframeRef.current?.contentWindow?.history.forward();
    } catch {
      // Cross-origin iframe history unavailable
    }
  }, [canGoForward, history.length]);

  const handleReload = useCallback(() => {
    setLoading(true);
    setProxyAck(false);
    setFallbackReason(null);
    setFallbackDismissed(false);
    setReloadKey((k) => k + 1);
  }, []);

  const handleIframeLoad = useCallback(() => {
    setLoading(false);
    // If proxy mode loaded a cross-origin redirect or strict framebuster without shim ack,
    // wait briefly before showing an unobtrusive fallback hint.
    if (useProxy && canUseProxy) {
      window.setTimeout(() => {
        setProxyAck((acked) => {
          if (!acked) {
            try {
              const docTitle = iframeRef.current?.contentDocument?.title;
              if (docTitle) return true;
            } catch {
              setFallbackReason((prev) => prev ?? 'framebuster');
            }
          }
          return acked;
        });
      }, 600);
    }
  }, [useProxy, canUseProxy]);

  const proxyBadgeLabel = isLan ? 'LAN-Proxy' : 'Web-Proxy';

  return (
    <div
      data-testid="embedded-web-viewer"
      className="oh-fill-view min-h-[68dvh] overflow-x-clip rounded-2xl border border-slate-800 bg-slate-950"
    >
      {/* Kompakte Touch-Toolbar (>= 44px): Zurück, Vor, Neu laden, Titel/URL, Proxy/Direkt, Extern öffnen, Schließen */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleBack}
              disabled={!canGoBack}
              aria-label={lang === 'de' ? 'Zurück' : 'Back'}
              title={lang === 'de' ? 'Zurück' : 'Back'}
              data-testid="embedded-back"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={!canGoForward}
              aria-label={lang === 'de' ? 'Vor' : 'Forward'}
              title={lang === 'de' ? 'Vor' : 'Forward'}
              data-testid="embedded-forward"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleReload}
              aria-label={lang === 'de' ? 'Neu laden' : 'Reload'}
              title={lang === 'de' ? 'Neu laden' : 'Reload'}
              data-testid="embedded-reload"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 transition hover:bg-slate-700"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-cyan-400' : ''}`} aria-hidden="true" />
            </button>
          </div>

          <div className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <Globe className="h-3.5 w-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
              <span className="truncate" data-testid="embedded-title">
                {activeTitle}
              </span>
              {useProxy && canUseProxy && (
                <span
                  data-testid="embedded-proxy-badge"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                >
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  <span>{proxyBadgeLabel}</span>
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400" data-testid="embedded-url">
              {activeUrl}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {canUseProxy && (
            <button
              type="button"
              data-testid="embedded-proxy-toggle"
              onClick={() => {
                setUseProxy((v) => !v);
                setLoading(true);
                setProxyAck(false);
                setFallbackReason(null);
                setFallbackDismissed(false);
                setReloadKey((k) => k + 1);
              }}
              className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 text-xs font-medium transition ${
                useProxy
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
              }`}
              title={
                lang === 'de'
                  ? 'Proxy bereinigt X-Frame-Options & CSP frame-ancestors für eingebettete Ansicht'
                  : 'Proxy strips X-Frame-Options & CSP frame-ancestors for embedded viewing'
              }
            >
              {useProxy ? proxyBadgeLabel : lang === 'de' ? 'Direkt' : 'Direct'}
            </button>
          )}

          <a
            href={activeUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="embedded-open-external"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-300"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{lang === 'de' ? 'Extern öffnen' : 'Open External'}</span>
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Eingebettete Ansicht schließen' : 'Close embedded view'}
            title={lang === 'de' ? 'Schließen' : 'Close'}
            data-testid="embedded-close"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-100 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
          >
            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">{lang === 'de' ? 'Schließen' : 'Close'}</span>
          </button>
        </div>
      </div>

      {/* Fallback-Hinweis bei Framebuster, fehlender Auth oder Zeitüberschreitung */}
      {fallbackReason && !fallbackDismissed && (
        <div
          role="status"
          data-testid="embedded-fallback-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              {fallbackReason === 'framebuster'
                ? lang === 'de'
                  ? 'Diese Webseite blockiert die Einbettung per Client-Skript oder erfordert eine direkte Anmeldung. Öffne sie bei Bedarf extern.'
                  : 'This website blocks embedding via client script or requires direct sign-in. Open it externally if needed.'
                : lang === 'de'
                  ? 'Die Seite lädt ungewöhnlich lange oder verweigert die Proxy-Einbettung. Du kannst direkt laden oder die Seite extern öffnen.'
                  : 'The page is taking a long time or refusing proxy embedding. Try direct mode or open it externally.'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {useProxy && canUseProxy && (
              <button
                type="button"
                onClick={() => {
                  setUseProxy(false);
                  setFallbackReason(null);
                  setLoading(true);
                  setReloadKey((k) => k + 1);
                }}
                className="min-h-[44px] rounded-lg border border-amber-400/40 bg-slate-900 px-3 text-xs font-semibold text-amber-200 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Direkt laden' : 'Load direct'}
              </button>
            )}
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-300"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'de' ? 'Extern öffnen' : 'Open External'}</span>
            </a>
            <button
              type="button"
              onClick={() => setFallbackDismissed(true)}
              aria-label={lang === 'de' ? 'Hinweis ausblenden' : 'Dismiss notice'}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-amber-300 hover:bg-amber-500/15"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="relative flex min-h-[540px] flex-1 flex-col">
        <iframe
          ref={iframeRef}
          key={`${effectiveSrc}-${reloadKey}`}
          title={activeTitle}
          src={effectiveSrc}
          onLoad={handleIframeLoad}
          onError={() => {
            setLoading(false);
            setFallbackReason('error');
          }}
          className="min-h-[540px] w-full flex-1 border-0 bg-slate-950"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
        />
      </div>
    </div>
  );
}
