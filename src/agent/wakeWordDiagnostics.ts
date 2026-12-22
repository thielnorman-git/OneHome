/**
 * Why the wake word does or does not listen, as one code with a sentence. Pure; the panel writes it to the console and,
 * where it helps, shows it on screen. It only describes the gates of `AgentPanel`, it decides nothing.
 */
import { WakeWordError, type WakeWordState, type WakeWordStep } from './wakeWord';

/** `?wakeDebug=1` shows the wake-word diagnosis on any device; remembered for the browser session. */
export function readWakeDebug(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get('wakeDebug');
    if (param !== null) sessionStorage.setItem('onehome_wake_debug', param);
    return sessionStorage.getItem('onehome_wake_debug') === '1';
  } catch {
    return false;
  }
}

/** One event of the wake word / voice chain, only with `?wakeDebug=1`. Never the words that were said. */
export function wakeLog(message: string): void {
  if (readWakeDebug()) console.warn(`[wake-word-diag] ${message}`);
}

export interface WakeWordDiagnosisInput {
  available: boolean;
  screenDark: boolean;
  settingOn: boolean;
  voice: string;
  wallDevice: boolean;
  tabVisible: boolean;
  state: WakeWordState;
  step: WakeWordStep | null;
  error: unknown;
  /** Device signals, named when the device gate is closed. */
  kiosk: boolean;
  fullyApi: boolean;
  userAgent: string;
}

export interface WakeWordDiagnosis {
  code: string;
  text: string;
  /** Normal operation: nothing to show. */
  normal: boolean;
}

const VOICE_TEXT: Record<string, string> = {
  unsupported: 'Spracherkennung wird hier nicht unterstützt',
  denied: 'Spracherkennung: Mikrofon wurde verweigert (gilt bis zum Neuladen)',
  unavailable: 'Spracherkennung mehrfach gescheitert, pausiert und erholt sich selbst',
};

const STEP_TEXT: Record<WakeWordStep, string> = {
  models: 'lädt die Modelle',
  runtime: 'lädt die ONNX-Laufzeit',
  session: 'startet die Modelle',
  mic: 'wartet auf das Mikrofon',
  audio_context: 'öffnet den AudioContext',
  worklet: 'lädt das AudioWorklet',
  waiting_for_touch: 'AudioContext blockiert, wartet auf eine Berührung',
};

export function diagnoseWakeWord(input: WakeWordDiagnosisInput): WakeWordDiagnosis {
  const result = (code: string, text: string, normal = false): WakeWordDiagnosis => ({ code, text, normal });
  if (!input.available) return result('agent_unavailable', 'Assistent nicht verfügbar (aus, ohne Sitzung oder Status noch offen)');
  if (input.screenDark) return result('screen_dark', 'Ruhemodus', true);
  if (!input.settingOn) return result('disabled', 'In den Einstellungen ausgeschaltet');
  if (VOICE_TEXT[input.voice]) return result(`voice_${input.voice}`, VOICE_TEXT[input.voice]);
  if (!input.wallDevice) {
    return result(
      'not_kiosk',
      `Kein Wanddisplay erkannt: Kiosk-Modus ${input.kiosk ? 'an' : 'aus'}, window.fully ${input.fullyApi ? 'da' : 'fehlt (JavaScript-Interface in Fully)'}, User-Agent ohne „Fully“: ${input.userAgent}`
    );
  }
  if (!input.tabVisible) return result('tab_hidden', 'Seite gilt als nicht sichtbar', true);
  const detail = input.error instanceof Error ? input.error.message : input.error ? String(input.error) : '';
  const withDetail = (text: string) => (detail ? `${text}: ${detail}` : text);
  if (input.state === 'no_model') return result('no_model', withDetail('Modelldateien fehlen'));
  if (input.state === 'error') {
    // A failed download keeps its own error type; the step says where it happened
    const code = input.error instanceof WakeWordError ? input.error.code : input.step === 'models' ? 'load_error' : 'engine_error';
    return result(code, withDetail('Nach drei Versuchen aufgegeben'));
  }
  if (input.state === 'starting') {
    const step = input.step ?? 'models';
    const text = `Start läuft, ${STEP_TEXT[step]}`;
    return result(`starting:${step}`, detail ? `${text}; letzter Fehler: ${detail}` : text);
  }
  return result(input.state, input.state === 'listening' ? 'Hört zu' : 'Pausiert', true);
}

const WAKE_MIC_KEY = 'onehome_wake_mic';

/**
 * A/B test of the detector's microphone on the device: `?wakeDebug=1&wakeAgc=0&wakeEcho=0`. Only with wakeDebug; a URL
 * with `wakeDebug=1` sets exactly what it names (nothing named: the defaults), kept for the browser session.
 */
export function readWakeMicOverrides(): { autoGainControl?: boolean; echoCancellation?: boolean } {
  try {
    if (!readWakeDebug()) return {};
    const query = new URLSearchParams(window.location.search);
    if (query.get('wakeDebug') === '1') {
      sessionStorage.setItem(WAKE_MIC_KEY, `agc=${query.get('wakeAgc') ?? ''}&echo=${query.get('wakeEcho') ?? ''}`);
    }
    const stored = new URLSearchParams(sessionStorage.getItem(WAKE_MIC_KEY) ?? '');
    const flag = (name: string) => (stored.get(name) === '1' ? true : stored.get(name) === '0' ? false : undefined);
    const agc = flag('agc');
    const echo = flag('echo');
    return {
      ...(agc === undefined ? {} : { autoGainControl: agc }),
      ...(echo === undefined ? {} : { echoCancellation: echo }),
    };
  } catch {
    return {};
  }
}
