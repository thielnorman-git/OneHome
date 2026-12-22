import { Bot } from 'lucide-react';
import { useState } from 'react';
import { DEFAULT_AGENT_SETTINGS, type AgentBackendTarget, type AgentSettings } from '@shared/agent';
import type { IntegrationSettings } from '@shared/types';
import { testAgentBackendApi } from '../api';
import { UiButton, UiInput } from './ui/Primitives';

interface AgentSettingsCardProps {
  form: IntegrationSettings;
  onChange: (next: IntegrationSettings) => void;
  /** Server flag: a Gemini key is stored (the key itself never reaches the client). */
  geminiKeyConfigured: boolean;
  /** `ONEHOME_AGENT_ENABLED=0` on the server beats the switch below. */
  envDisabled?: boolean;
}

const LABEL = 'text-[11px] font-semibold uppercase tracking-wide text-slate-400';

const ERROR_LABEL: Record<string, string> = {
  timeout: 'Zeitlimit überschritten',
  network: 'Nicht erreichbar',
  http: 'Fehlerantwort',
  rate_limited: 'Kontingent erschöpft',
  bad_response: 'Unbrauchbare Antwort',
  config: 'Einstellung unvollständig',
};

/** "Verbindung testen" for one backend: one fixed question with the values of the form, the result below. */
function BackendTest({ target, agent }: { target: AgentBackendTarget; agent: AgentSettings }) {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const run = async () => {
    setRunning(true);
    setState(null);
    const res = await testAgentBackendApi(target, agent);
    setRunning(false);
    if (!res.ok) {
      const text =
        res.code === 'agent_disabled'
          ? 'Erst „Assistent aktiv“ einschalten und speichern.'
          : (res.error ?? 'Der Test ist fehlgeschlagen.');
      setState({ tone: 'error', text });
      return;
    }
    const r = res.result;
    const seconds = (r.durationMs / 1000).toFixed(1).replace('.', ',');
    if (!r.ok) {
      const parts = [ERROR_LABEL[r.errorKind ?? ''] ?? 'Fehler', r.status ? `HTTP ${r.status}` : '', r.message ?? '', r.detail ?? ''];
      setState({ tone: 'error', text: `${parts.filter(Boolean).join(' · ')} (nach ${seconds} s)` });
      return;
    }
    const mode = r.jsonMode === 'plain' ? ' Ohne JSON-Modus (vom Backend abgelehnt).' : '';
    setState(
      r.intentRecognized
        ? { tone: 'ok', text: `Verbunden: ${r.model} hat die Testfrage in ${seconds} s verstanden.${mode}` }
        : { tone: 'warn', text: `${r.model} antwortet (${seconds} s), aber nicht mit dem erwarteten Befehl.${mode}` }
    );
  };

  const color = state?.tone === 'ok' ? 'text-emerald-300' : state?.tone === 'warn' ? 'text-amber-300' : 'text-rose-300';
  return (
    <div className="space-y-2">
      <UiButton className="min-h-[44px]" data-testid={`agent-test-${target}`} disabled={running} onClick={() => void run()}>
        {running ? 'Teste…' : 'Verbindung testen'}
      </UiButton>
      {state && (
        <p className={`break-words text-xs ${color}`} role="status" data-testid={`agent-test-${target}-result`}>
          {state.text}
        </p>
      )}
    </div>
  );
}

/**
 * Admin card for the KI assistant: on/off, local model (Ollama), cloud model (Gemini) and the
 * sanitizer. The Gemini key is write-only: an empty field keeps the stored key.
 */
export function AgentSettingsCard({ form, onChange, geminiKeyConfigured, envDisabled = false }: AgentSettingsCardProps) {
  const agent: AgentSettings = { ...DEFAULT_AGENT_SETTINGS, ...form.agent };
  const patch = (next: Partial<AgentSettings>) => onChange({ ...form, agent: { ...agent, ...next } });
  const seconds = (ms: number) => String(Math.round(ms / 100) / 10);
  const timeoutField = (id: string, label: string, value: number, key: 'ollamaTimeoutMs' | 'geminiTimeoutMs') => (
    <label className="space-y-1" htmlFor={id}>
      <span className={LABEL}>{label}</span>
      <UiInput
        id={id}
        data-testid={id}
        type="number"
        inputMode="decimal"
        min={0.5}
        max={60}
        step={0.5}
        defaultValue={seconds(value)}
        key={`${id}-${value}`}
        onBlur={(ev) => {
          const sec = Number(ev.target.value.replace(',', '.'));
          if (Number.isFinite(sec)) patch({ [key]: Math.round(Math.min(60, Math.max(0.5, sec)) * 1000) });
        }}
        className="w-full"
      />
    </label>
  );

  return (
    <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5" data-testid="agent-settings-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">KI-Assistent</h2>
            <p className="text-xs text-slate-400">
              Befehle und Fragen per Text oder Sprache. Zuerst Regeln, dann lokales Modell, dann Gemini, zuletzt feste Antworten.
              Termine werden nie ohne Bestätigung gespeichert.
            </p>
          </div>
        </div>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            data-testid="agent-enabled"
            className="h-5 w-5 accent-cyan-500"
            checked={agent.enabled}
            disabled={envDisabled}
            onChange={(ev) => patch({ enabled: ev.target.checked })}
          />
          Assistent aktiv
        </label>
      </div>

      {envDisabled && (
        <p className="rounded-lg border border-amber-400/40 bg-slate-950 px-3 py-2 text-xs text-amber-300" data-testid="agent-env-disabled">
          Auf dem Server ist <code>ONEHOME_AGENT_ENABLED=0</code> gesetzt. Das hat Vorrang, der Assistent bleibt aus.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3">
          <h3 className="text-sm font-semibold text-slate-100">Lokal: Ollama oder LM Studio (OpenAI-kompatibel)</h3>
          <label className="block space-y-1" htmlFor="agent-ollama-url">
            <span className={LABEL}>Basis-URL</span>
            <UiInput id="agent-ollama-url" data-testid="agent-ollama-url" value={agent.ollamaBaseUrl} onChange={(ev) => patch({ ollamaBaseUrl: ev.target.value })} className="w-full" autoComplete="off" />
          </label>
          <label className="block space-y-1" htmlFor="agent-ollama-model">
            <span className={LABEL}>Modell</span>
            <UiInput id="agent-ollama-model" value={agent.ollamaModel} onChange={(ev) => patch({ ollamaModel: ev.target.value })} className="w-full" autoComplete="off" />
          </label>
          {timeoutField('agent-ollama-timeout', 'Zeitlimit (Sekunden)', agent.ollamaTimeoutMs, 'ollamaTimeoutMs')}
          <BackendTest target="ollama" agent={agent} />
        </div>

        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3">
          <h3 className="text-sm font-semibold text-slate-100">Cloud: Gemini</h3>
          <label className="block space-y-1" htmlFor="agent-gemini-url">
            <span className={LABEL}>Basis-URL</span>
            <UiInput id="agent-gemini-url" value={agent.geminiBaseUrl} onChange={(ev) => patch({ geminiBaseUrl: ev.target.value })} className="w-full" autoComplete="off" />
          </label>
          <label className="block space-y-1" htmlFor="agent-gemini-model">
            <span className={LABEL}>Modell</span>
            <UiInput id="agent-gemini-model" value={agent.geminiModel} onChange={(ev) => patch({ geminiModel: ev.target.value })} className="w-full" autoComplete="off" />
          </label>
          <label className="block space-y-1" htmlFor="agent-gemini-key">
            <span className={LABEL}>API-Schlüssel</span>
            <UiInput
              id="agent-gemini-key"
              data-testid="agent-gemini-key"
              type="password"
              value={agent.geminiApiKey ?? ''}
              onChange={(ev) => patch({ geminiApiKey: ev.target.value })}
              placeholder={geminiKeyConfigured ? 'Gespeichert, leer lassen zum Behalten' : 'Nicht gesetzt'}
              className="w-full"
              autoComplete="off"
            />
          </label>
          {timeoutField('agent-gemini-timeout', 'Zeitlimit (Sekunden)', agent.geminiTimeoutMs, 'geminiTimeoutMs')}
          <BackendTest target="gemini" agent={agent} />
        </div>
      </div>

      <label className="flex min-h-[44px] cursor-pointer items-start gap-2 text-sm text-slate-200">
        <input
          type="checkbox"
          data-testid="agent-cloud-sanitize"
          className="mt-0.5 h-5 w-5 shrink-0 accent-cyan-500"
          checked={agent.cloudSanitize}
          onChange={(ev) => patch({ cloudSanitize: ev.target.checked })}
        />
        <span>
          Vor Gemini anonymisieren
          <span className="block text-xs text-slate-400">
            Namen, Räume, E-Mail-Adressen, IPs, Links und Telefonnummern werden ersetzt, Termine auf Uhrzeit und wenige Wörter gekürzt. Die Antwort wird lokal zurückübersetzt.
          </span>
        </span>
      </label>

      <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3">
        <h3 className="text-sm font-semibold text-slate-100">Wake-Word „Hey OneHome“</h3>
        <label className="flex min-h-[44px] cursor-pointer items-start gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            data-testid="agent-wake-word"
            className="mt-0.5 h-5 w-5 shrink-0 accent-cyan-500"
            checked={agent.wakeWordEnabled}
            onChange={(ev) => patch({ wakeWordEnabled: ev.target.checked })}
          />
          <span>
            Assistent am Wanddisplay per Zuruf starten
            <span className="block text-xs text-slate-400">
              Nur am Wanddisplay. Das Mikrofon hört dort dauerhaft zu, solange der Bildschirm an ist; die Erkennung läuft auf dem Gerät.
              Erst nach dem Wort geht Ton an die normale Spracherkennung des Browsers. Ein Hinweis zeigt, solange das Mikrofon offen ist.
              Ohne die Modell-Dateien auf dem Server passiert nichts (Ablage siehe README im Ordner models/wake-word).
            </span>
          </span>
        </label>
        <label className="block space-y-1" htmlFor="agent-wake-threshold">
          <span className={LABEL}>Empfindlichkeit (Schwellenwert 0,1 bis 0,95)</span>
          <UiInput
            id="agent-wake-threshold"
            data-testid="agent-wake-threshold"
            type="number"
            min={0.1}
            max={0.95}
            step={0.05}
            value={agent.wakeWordThreshold}
            onChange={(ev) => patch({ wakeWordThreshold: Number(ev.target.value) })}
            className="w-full max-w-[160px]"
          />
          <span className="block text-xs text-slate-400">
            Niedriger = reagiert leichter, aber öfter fälschlich. Zu hoch = das Wort wird überhört. Am Wanddisplay in 0,05er-Schritten einstellen.
          </span>
        </label>
      </div>

      <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3">
        <h3 className="text-sm font-semibold text-slate-100">Websuche</h3>
        <label className="flex min-h-[44px] cursor-pointer items-start gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            data-testid="agent-web-search"
            className="mt-0.5 h-5 w-5 shrink-0 accent-cyan-500"
            checked={agent.webSearchEnabled}
            onChange={(ev) => patch({ webSearchEnabled: ev.target.checked })}
          />
          <span>
            Für allgemeine und aktuelle Fragen im Internet suchen
            <span className="block text-xs text-slate-400">
              Nur für Fragen ohne Namen, Räume oder persönliche Angaben; solche Anfragen werden nie gesucht.
              <code> ONEHOME_AGENT_WEBSEARCH=0</code> am Server schaltet die Suche immer aus.
            </span>
          </span>
        </label>
        <label className="block space-y-1" htmlFor="agent-searxng-url">
          <span className={LABEL}>SearXNG-Adresse (funktioniert mit Ollama und Gemini)</span>
          <UiInput
            id="agent-searxng-url"
            data-testid="agent-searxng-url"
            value={agent.searxngUrl}
            onChange={(ev) => patch({ searxngUrl: ev.target.value })}
            placeholder="http://192.168.1.20:8080"
            className="w-full"
            autoComplete="off"
          />
        </label>
        <label className="flex min-h-[44px] cursor-pointer items-start gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            data-testid="agent-gemini-grounding"
            className="mt-0.5 h-5 w-5 shrink-0 accent-cyan-500"
            checked={agent.geminiGrounding}
            onChange={(ev) => patch({ geminiGrounding: ev.target.checked })}
          />
          <span>
            Gemini-Suche nutzen, wenn keine SearXNG-Adresse gesetzt ist
            <span className="block text-xs text-slate-400">
              Braucht den Gemini-Schlüssel; die anonymisierte Frage geht an Google und zählt zum Kontingent.
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}
