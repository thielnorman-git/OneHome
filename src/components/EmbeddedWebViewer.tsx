import { useState } from 'react';
import { ArrowLeft, Globe, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n';

interface EmbeddedWebViewerProps {
  url: string;
  title: string;
  onClose: () => void;
}

export function EmbeddedWebViewer({ url, title, onClose }: EmbeddedWebViewerProps) {
  const { lang } = useI18n();
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div className="flex h-[calc(100vh-7.5rem)] flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-950">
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
            </div>
            <div className="truncate font-mono text-[10px] text-slate-400">{url}</div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{lang === 'de' ? 'Neu laden' : 'Reload'}</span>
        </button>
      </div>

      <iframe
        key={`${url}-${reloadKey}`}
        title={title}
        src={url}
        className="w-full flex-1 border-0 bg-slate-950"
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
      />
    </div>
  );
}
