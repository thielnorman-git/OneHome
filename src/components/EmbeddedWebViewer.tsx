import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, Globe, RefreshCw, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n';

interface EmbeddedWebViewerProps {
  url: string;
  title: string;
  onClose: () => void;
}

function isLanUrl(raw: string): boolean {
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

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildLanProxyUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const enc = toBase64Url(u.origin);
    const pathPart = u.pathname && u.pathname !== '/' ? u.pathname : '/';
    return `/api/lan-proxy/${enc}${pathPart}${u.search}`;
  } catch {
    return null;
  }
}

export function EmbeddedWebViewer({ url, title, onClose }: EmbeddedWebViewerProps) {
  const { lang } = useI18n();
  const [reloadKey, setReloadKey] = useState(0);
  const canUseProxy = useMemo(() => isLanUrl(url), [url]);
  const [useProxy, setUseProxy] = useState<boolean>(() => isLanUrl(url));

  useEffect(() => {
    setUseProxy(isLanUrl(url));
  }, [url]);

  const effectiveSrc = useMemo(() => {
    if (useProxy && canUseProxy) {
      return buildLanProxyUrl(url) ?? url;
    }
    return url;
  }, [url, useProxy, canUseProxy]);

  return (
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[420px] flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Zurück' : 'Back'}</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Globe className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span className="truncate">{title}</span>
              {useProxy && canUseProxy && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  LAN-Proxy
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[10px] text-slate-400">{url}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canUseProxy && (
            <button
              type="button"
              onClick={() => {
                setUseProxy((v) => !v);
                setReloadKey((k) => k + 1);
              }}
              className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                useProxy
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
              }`}
              title={
                lang === 'de'
                  ? 'LAN-Proxy umgeht X-Frame-Options & selbstsignierte Zertifikate im selben Fenster'
                  : 'LAN proxy bypasses X-Frame-Options & self-signed certs in the same window'
              }
            >
              {useProxy ? 'LAN-Proxy' : lang === 'de' ? 'Direkt' : 'Direct'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Neu laden' : 'Reload'}</span>
          </button>

          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-500/40 hover:text-cyan-300"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{lang === 'de' ? 'Im Browser' : 'Open Tab'}</span>
          </a>
        </div>
      </div>

      <iframe
        key={`${effectiveSrc}-${reloadKey}`}
        title={title}
        src={effectiveSrc}
        className="w-full flex-1 border-0 bg-slate-950"
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
      />
    </div>
  );
}
