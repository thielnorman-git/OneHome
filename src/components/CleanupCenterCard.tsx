import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Shield, Trash2 } from 'lucide-react';
import type { CleanupAuditResponse, CleanupCategory } from '@shared/types';
import { fetchCleanupAuditApi, purgeCleanupItemsApi } from '../api';
import { useI18n } from '../i18n';

interface CleanupCenterCardProps {
  onAfterPurge?: () => void;
}

export function CleanupCenterCard({ onAfterPurge }: CleanupCenterCardProps) {
  const { lang } = useI18n();
  const [audit, setAudit] = useState<CleanupAuditResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [purging, setPurging] = useState(false);
  const [activeCat, setActiveCat] = useState<'all' | CleanupCategory>('all');
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const runAudit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchCleanupAuditApi();
      setAudit(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runAudit();
  }, [runAudit]);

  const visibleItems = (audit?.items ?? []).filter(
    (it) => activeCat === 'all' || it.category === activeCat
  );

  const handleDeleteOne = async (itemId: string) => {
    setPurging(true);
    setFeedback(null);
    try {
      const res = await purgeCleanupItemsApi({ itemIds: [itemId] });
      setAudit(res.audit);
      setFeedback(
        lang === 'de'
          ? `${res.removedCount} Eintrag bereinigt.`
          : `Cleaned up ${res.removedCount} item.`
      );
      onAfterPurge?.();
    } finally {
      setPurging(false);
    }
  };

  const handleBulkPurge = async () => {
    setPurging(true);
    setConfirmBulk(false);
    setFeedback(null);
    try {
      const res = await purgeCleanupItemsApi({ category: activeCat });
      setAudit(res.audit);
      setFeedback(
        lang === 'de'
          ? `${res.removedCount} inaktive/verwaiste Einträge entfernt.`
          : `Removed ${res.removedCount} inactive/orphaned items.`
      );
      onAfterPurge?.();
    } finally {
      setPurging(false);
    }
  };

  const categories: Array<{ id: 'all' | CleanupCategory; label: string; count: number }> = [
    {
      id: 'all',
      label: lang === 'de' ? 'Alle' : 'All',
      count: audit?.items.length ?? 0,
    },
    {
      id: 'smarthome',
      label: 'Smart Home',
      count: audit?.counts.smarthome ?? 0,
    },
    {
      id: 'calendars',
      label: lang === 'de' ? 'Kalender & WebUntis' : 'Calendars & WebUntis',
      count: audit?.counts.calendars ?? 0,
    },
    {
      id: 'transit',
      label: lang === 'de' ? 'ÖPNV & Feeds' : 'Transit & Feeds',
      count: audit?.counts.transit ?? 0,
    },
    {
      id: 'profiles',
      label: lang === 'de' ? 'Familienprofile' : 'Family Profiles',
      count: audit?.counts.profiles ?? 0,
    },
  ];

  return (
    <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">
            {lang === 'de' ? 'Inaktive & Verwaiste bereinigen' : 'Inactive & Orphaned Cleanup'}
          </h2>
          <p className="text-xs text-slate-400">
            {lang === 'de'
              ? 'Erkennt nicht erreichbare Hue-/Bosch-Bridges & Geräte, fehlerhafte Kalender/ÖPNV-Feeds und verwaiste Profil-Verknüpfungen (das letzte Admin-Profil bleibt geschützt).'
              : 'Detects unreachable Hue/Bosch bridges & devices, broken calendar/transit feeds, and orphaned profile links (last admin profile is protected).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runAudit()}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{lang === 'de' ? 'Prüfen' : 'Audit'}</span>
          </button>

          {visibleItems.length > 0 && !confirmBulk && (
            <button
              type="button"
              onClick={() => setConfirmBulk(true)}
              disabled={purging}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>
                {lang === 'de'
                  ? `Inaktive bereinigen (${visibleItems.length})`
                  : `Clean up inactive (${visibleItems.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Bulk Confirmation */}
      {confirmBulk && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>
              {lang === 'de'
                ? `${visibleItems.length} inaktive/verwaiste Einträge wirklich dauerhaft entfernen?`
                : `Permanently remove ${visibleItems.length} inactive/orphaned items?`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmBulk(false)}
              className="min-h-[34px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300 hover:text-white"
            >
              {lang === 'de' ? 'Abbrechen' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => void handleBulkPurge()}
              disabled={purging}
              className="min-h-[34px] rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400"
            >
              {lang === 'de' ? 'Ja, bereinigen' : 'Yes, clean up'}
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Category Filter Strip */}
      <div className="oh-tab-strip">
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => {
              setActiveCat(cat.id);
              setConfirmBulk(false);
            }}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              activeCat === cat.id
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-white'
            }`}
          >
            <span>{cat.label}</span>
            {cat.count > 0 && (
              <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                {cat.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Results List */}
      {visibleItems.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-3 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {lang === 'de'
              ? 'Alles sauber — keine inaktiven oder verwaisten Einträge gefunden.'
              : 'All clean — no inactive or orphaned items found.'}
          </span>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleItems.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-white">{item.label}</span>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 uppercase">
                    {item.category}
                  </span>
                  {item.protected && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                      <Shield className="h-3 w-3" /> {lang === 'de' ? 'Geschützt' : 'Protected'}
                    </span>
                  )}
                </div>
                <div className="truncate text-[11px] text-slate-400">{item.detail}</div>
              </div>

              {!item.protected && (
                <button
                  type="button"
                  onClick={() => void handleDeleteOne(item.id)}
                  disabled={purging}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Löschen' : 'Delete'}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
