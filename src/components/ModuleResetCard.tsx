import { useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';
import { resetModuleApi, type ModuleReset } from '../api';

interface ResetOption {
  id: string;
  reset: ModuleReset;
  title: { de: string; en: string };
  effect: { de: string; en: string };
  keeps: { de: string; en: string };
}

const OPTIONS: ResetOption[] = [
  {
    id: 'rewards',
    reset: { module: 'rewards' },
    title: { de: 'Belohnungssystem zurücksetzen', en: 'Reset reward system' },
    effect: {
      de: 'Alle Punkte, Streaks, Gutscheine, Bonus-Truhen und die Buchungshistorie werden gelöscht. Aufgaben zahlen danach in ihrem aktuellen Zyklus wieder aus.',
      en: 'All points, streaks, vouchers, bonus chests and the booking history are deleted. Tasks pay out again in their current cycle.',
    },
    keeps: {
      de: 'Bleibt: Belohnungs-Pool, Truhen-Einstellungen und Streak-Regel.',
      en: 'Stays: reward pool, chest setup and streak rule.',
    },
  },
  {
    id: 'tasks-progress',
    reset: { module: 'tasks', mode: 'progress' },
    title: { de: 'Erledigt-Stände der Aufgaben zurücksetzen', en: 'Reset task progress' },
    effect: {
      de: 'Alle Aufgaben sind wieder offen; Abschlüsse, Freigaben und Rückmeldungen verschwinden. Bereits gebuchte Punkte bleiben.',
      en: 'Every task is open again; completions, approvals and feedback disappear. Points already booked stay.',
    },
    keeps: {
      de: 'Bleibt: Aufgaben, Listen, Wiederholungen und Zuweisungen.',
      en: 'Stays: tasks, lists, recurrences and assignments.',
    },
  },
  {
    id: 'tasks-all',
    reset: { module: 'tasks', mode: 'all' },
    title: { de: 'Alle Aufgaben löschen', en: 'Delete all tasks' },
    effect: {
      de: 'Alle Aufgaben in allen Listen werden gelöscht. Das lässt sich nicht rückgängig machen.',
      en: 'All tasks in all lists are deleted. This cannot be undone.',
    },
    keeps: {
      de: 'Bleibt: die Listen selbst, Punkte und Belohnungen.',
      en: 'Stays: the lists themselves, points and rewards.',
    },
  },
];

/**
 * Admincenter › Bereinigen: Module gezielt zurücksetzen. Jede Aktion nennt vorher, was passiert und
 * was bleibt, braucht eine Bestätigung im Dialog und danach die erneute Passwort-/PIN-Eingabe.
 */
export function ModuleResetCard() {
  const { lang } = useI18n();
  const de = lang === 'de';
  const l = (o: { de: string; en: string }) => (de ? o.de : o.en);
  const [pending, setPending] = useState<ResetOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    if (!pending || busy) return;
    setBusy(true);
    const res = await resetModuleApi(pending.reset);
    setBusy(false);
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `${l(pending.title)}: ${de ? 'erledigt.' : 'done.'}`
        : res.error || (de ? 'Nicht zurückgesetzt.' : 'Not reset.'),
    });
    setPending(null);
  };

  return (
    <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5" data-testid="module-reset-card">
      <div>
        <h2 className="text-base font-semibold text-white">{de ? 'Module zurücksetzen' : 'Reset modules'}</h2>
        <p className="text-xs text-slate-400">
          {de
            ? 'Gezielt einzelne Module leeren. Jede Aktion fragt vorher nach und verlangt erneut dein Passwort oder deine PIN.'
            : 'Empty single modules on purpose. Every action asks first and needs your password or PIN again.'}
        </p>
      </div>
      <ul className="space-y-2">
        {OPTIONS.map((opt) => (
          <li key={opt.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-100">{l(opt.title)}</div>
              <div className="text-[11px] text-slate-400">{l(opt.keeps)}</div>
            </div>
            <button
              type="button"
              data-testid={`reset-${opt.id}`}
              onClick={() => {
                setFeedback(null);
                setPending(opt);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {de ? 'Zurücksetzen…' : 'Reset…'}
            </button>
          </li>
        ))}
      </ul>
      {feedback && (
        <p role="status" data-testid="module-reset-feedback" className={`text-xs ${feedback.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
          {feedback.text}
        </p>
      )}

      {pending && (
        <Dialog
          role="alertdialog"
          onClose={() => !busy && setPending(null)}
          ariaLabelledBy="module-reset-title"
          panelClassName="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6"
        >
          <div data-testid="module-reset-dialog" className="space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
              <div className="space-y-2">
                <h3 id="module-reset-title" className="text-sm font-semibold text-white">
                  {l(pending.title)}
                </h3>
                <p className="text-xs text-slate-300">{l(pending.effect)}</p>
                <p className="text-xs text-slate-400">{l(pending.keeps)}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
              <button
                type="button"
                data-testid="module-reset-cancel"
                disabled={busy}
                onClick={() => setPending(null)}
                className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-4 text-sm font-medium text-slate-300 hover:border-slate-500"
              >
                {de ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="module-reset-confirm"
                disabled={busy}
                onClick={() => void run()}
                className="min-h-[44px] rounded-lg border border-rose-500/60 bg-rose-500/15 px-4 text-sm font-semibold text-rose-200 disabled:opacity-60"
              >
                {busy ? (de ? 'Setze zurück…' : 'Resetting…') : de ? 'Ja, zurücksetzen' : 'Yes, reset'}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
