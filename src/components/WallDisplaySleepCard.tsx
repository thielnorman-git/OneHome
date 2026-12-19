import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, MonitorSmartphone } from 'lucide-react';
import type { IntegrationSettings, KioskSleepSchedule } from '../../shared/types';
import { DEFAULT_WALL_DISPLAY, type WallDisplayVisibility } from '../../shared/wallDisplay';
import { useI18n } from '../i18n';
import {
  fetchWallDisplayStatus,
  saveWallDisplayConfig,
  setWallDisplayBrightness,
  testWallDisplay,
  wallDisplayErrorText,
} from '../wallDisplayApi';
import { FamilyDisplayPairing } from './FamilyDisplayPairing';
import { SurfaceCard, UiButton, UiInput } from './ui/Primitives';

interface Props {
  settings: Pick<IntegrationSettings, 'wallDisplay' | 'configuredSecrets'>;
  /** Normalised sleep schedule from the settings form (saved with the normal settings save). */
  sleep: KioskSleepSchedule;
  onPatchSleep: (patch: Partial<KioskSleepSchedule>) => void;
  /** "Jetzt aktivieren": black overlay here and, with Fully Kiosk, the wall display off. */
  onEnterSleepMode?: () => void;
}

type Note = { kind: 'ok' | 'error'; text: string } | null;
type DeviceLine = { kind: 'ok' | 'error'; text: string } | null;

const LABEL = 'block text-[11px] font-semibold tracking-wider text-slate-400 uppercase';
const TIME_INPUT =
  'min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none';

/**
 * Admin card "Wanddisplay & Ruhemodus": one logic for the sleep schedule, the "now" button and the Fully Kiosk
 * wall display. With Fully Kiosk the wall display is switched off/on physically (server side, once per change);
 * everywhere else, and whenever the display is unreachable, the black overlay does the job.
 * Fully Kiosk settings save on their own (admin session + step-up, password write-only); the schedule is part of
 * the normal settings form.
 */
export function WallDisplaySleepCard({ settings, sleep, onPatchSleep, onEnterSleepMode }: Props) {
  const { lang } = useI18n();
  const l = lang === 'de' ? 'de' : 'en';
  const de = l === 'de';
  const stored = settings.wallDisplay ?? DEFAULT_WALL_DISPLAY;

  const [enabled, setEnabled] = useState(stored.enabled);
  const [host, setHost] = useState(stored.host);
  const [port, setPort] = useState(String(stored.port));
  const [visibility, setVisibility] = useState<WallDisplayVisibility>(stored.visibility);
  const [password, setPassword] = useState('');
  const [passwordSet, setPasswordSet] = useState(Boolean(settings.configuredSecrets?.wallDisplayPassword));
  const [saved, setSaved] = useState(stored.enabled);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [device, setDevice] = useState<DeviceLine>(null);
  const [brightness, setBrightness] = useState<number | null>(null);
  const [brightnessNote, setBrightnessNote] = useState<string | null>(null);
  const sendTimer = useRef<number | undefined>(undefined);

  const portNumber = Number(port);
  const portValid = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;

  /** Status line: connected + values, or the connection error (only here, the sleep mode itself never shows it). */
  const refreshStatus = useCallback(async () => {
    const res = await fetchWallDisplayStatus();
    if (res.ok && res.device) {
      const d = res.device;
      const parts = [
        d.screenOn === null ? null : d.screenOn ? (de ? 'Bildschirm an' : 'screen on') : de ? 'Bildschirm aus' : 'screen off',
        d.brightness != null ? `${de ? 'Helligkeit' : 'brightness'} ${d.brightness}/255` : null,
        d.battery != null ? `${de ? 'Akku' : 'battery'} ${d.battery} %` : null,
      ].filter(Boolean);
      setDevice({ kind: 'ok', text: `${de ? 'Verbunden' : 'Connected'}${parts.length ? ': ' + parts.join(' · ') : ''}` });
      if (d.brightness != null) setBrightness(d.brightness);
    } else if (res.enabled !== false) {
      setDevice({ kind: 'error', text: wallDisplayErrorText(res.code, l) });
    }
  }, [de, l]);

  useEffect(() => {
    if (!saved) {
      setDevice(null);
      setBrightness(null);
      return;
    }
    void refreshStatus();
  }, [saved, refreshStatus]);

  useEffect(() => () => window.clearTimeout(sendTimer.current), []);

  const test = async () => {
    setBusy(true);
    setNote(null);
    const res = await testWallDisplay({ host, port: portNumber, password });
    setBusy(false);
    if (res.ok) {
      const d = res.device;
      const parts = [
        d?.screenOn == null ? null : d.screenOn ? (de ? 'Bildschirm an' : 'screen on') : de ? 'Bildschirm aus' : 'screen off',
        d?.brightness != null ? `${de ? 'Helligkeit' : 'brightness'} ${d.brightness}/255` : null,
        d?.battery != null ? `${de ? 'Akku' : 'battery'} ${d.battery} %` : null,
      ].filter(Boolean);
      setNote({ kind: 'ok', text: `${de ? 'Verbunden' : 'Connected'}${parts.length ? ': ' + parts.join(' · ') : ''}` });
    } else {
      setNote({ kind: 'error', text: wallDisplayErrorText(res.code, l) });
    }
  };

  const save = async (extra: { clearPassword?: boolean } = {}) => {
    if (!portValid) {
      setNote({ kind: 'error', text: de ? 'Port muss 1 bis 65535 sein.' : 'Port must be 1 to 65535.' });
      return;
    }
    setBusy(true);
    setNote(null);
    const res = await saveWallDisplayConfig({ enabled, host, port: portNumber, visibility, password, ...extra });
    setBusy(false);
    if (res.ok) {
      setPassword('');
      setPasswordSet(Boolean(res.passwordSet));
      setSaved(enabled);
      setNote({ kind: 'ok', text: de ? 'Gespeichert.' : 'Saved.' });
      if (enabled) void refreshStatus();
    } else {
      setNote({ kind: 'error', text: res.error ?? wallDisplayErrorText(res.code, l) });
    }
  };

  const onBrightness = (value: number) => {
    setBrightness(value);
    setBrightnessNote(null);
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      void setWallDisplayBrightness(value).then((res) => {
        if (!res.ok) setBrightnessNote(wallDisplayErrorText(res.code, l));
      });
    }, 250);
  };

  const enterNow = () => {
    onEnterSleepMode?.();
    // The server sends screenOff in the background; read the state again shortly after
    if (saved) window.setTimeout(() => void refreshStatus(), 1500);
  };

  const options: Array<{ id: WallDisplayVisibility; de: string; en: string }> = [
    { id: 'wall_only', de: 'Nur auf dem Wanddisplay (Kiosk bzw. Fully Kiosk)', en: 'Only on the wall display (kiosk / Fully Kiosk)' },
    { id: 'remote_all', de: 'Auch als Fernsteuerung auf anderen Geräten (steuert immer das Wanddisplay)', en: 'Also as a remote on other devices (always controls the wall display)' },
  ];

  return (
    <SurfaceCard className="space-y-4 p-4 sm:p-5" data-testid="wall-display-settings">
      {/* Kopfzeile: Zeitplan-Schalter + „Jetzt aktivieren“ und gemeinsamer Status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">{de ? 'Wanddisplay & Ruhemodus' : 'Wall display & sleep mode'}</h2>
            <p className="text-xs text-slate-400">
              {de
                ? 'Ein Ruhemodus für Zeitplan und Knopf. Mit Fully Kiosk wird das Wanddisplay dabei aus- und eingeschaltet, sonst zeigt der schwarze Ruhemodus.'
                : 'One sleep mode for the schedule and the button. With Fully Kiosk the wall display is switched off and on, otherwise the black sleep screen is shown.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onEnterSleepMode && (
            <button
              type="button"
              data-testid="sleep-mode-activate-now"
              onClick={enterNow}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
            >
              <Moon className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <span>{de ? 'Jetzt aktivieren' : 'Activate now'}</span>
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={sleep.enabled}
            data-testid="sleep-mode-toggle"
            onClick={() => onPatchSleep({ enabled: !sleep.enabled })}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
              sleep.enabled ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 bg-slate-900 text-slate-300'
            }`}
          >
            <span>{sleep.enabled ? (de ? 'Zeitplan aktiv' : 'Schedule active') : de ? 'Zeitplan aus' : 'Schedule off'}</span>
          </button>
        </div>
      </div>

      {device && (
        <p
          role="status"
          data-testid="wall-display-status"
          className={`rounded-lg border px-3 py-2 text-xs ${
            device.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          {device.text}
        </p>
      )}

      {/* Bereich A: Zeitplan */}
      <div className="space-y-3" data-testid="sleep-mode-settings">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="sleep-start-time" className={LABEL}>
              {sleep.weekendSeparate ? (de ? 'Startzeit (Mo–Fr)' : 'Start time (Mon–Fri)') : de ? 'Startzeit (täglich)' : 'Start time (daily)'}
            </label>
            <input id="sleep-start-time" type="time" value={sleep.startTime} onChange={(e) => onPatchSleep({ startTime: e.target.value })} className={TIME_INPUT} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sleep-end-time" className={LABEL}>
              {sleep.weekendSeparate ? (de ? 'Endzeit (Mo–Fr)' : 'End time (Mon–Fri)') : de ? 'Endzeit (täglich)' : 'End time (daily)'}
            </label>
            <input id="sleep-end-time" type="time" value={sleep.endTime} onChange={(e) => onPatchSleep({ endTime: e.target.value })} className={TIME_INPUT} />
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={Boolean(sleep.weekendSeparate)}
          data-testid="sleep-weekend-toggle"
          onClick={() => onPatchSleep({ weekendSeparate: !sleep.weekendSeparate })}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-medium transition ${
            sleep.weekendSeparate ? 'border-cyan-500/55 bg-cyan-500/15 text-cyan-200' : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
          }`}
        >
          <span>{de ? 'Wochenende (Sa/So) separat regeln' : 'Separate weekend schedule (Sat/Sun)'}</span>
        </button>

        {sleep.weekendSeparate && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="sleep-weekend-start" className={LABEL}>{de ? 'Startzeit (Sa–So)' : 'Start time (Sat–Sun)'}</label>
              <input id="sleep-weekend-start" type="time" value={sleep.weekendStartTime ?? '23:30'} onChange={(e) => onPatchSleep({ weekendStartTime: e.target.value })} className={TIME_INPUT} />
            </div>
            <div className="space-y-1">
              <label htmlFor="sleep-weekend-end" className={LABEL}>{de ? 'Endzeit (Sa–So)' : 'End time (Sat–Sun)'}</label>
              <input id="sleep-weekend-end" type="time" value={sleep.weekendEndTime ?? '08:00'} onChange={(e) => onPatchSleep({ weekendEndTime: e.target.value })} className={TIME_INPUT} />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="sleep-wake-grace" className={LABEL}>{de ? 'Schonzeit nach Aufwecken (Minuten)' : 'Wake grace period (minutes)'}</label>
          <div className="flex flex-wrap items-center gap-2">
            {[1, 2, 5, 10, 15].map((mins) => {
              const active = (sleep.wakeGraceMinutes ?? 5) === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onPatchSleep({ wakeGraceMinutes: mins })}
                  className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                    active ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200' : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {mins} min
                </button>
              );
            })}
            <input
              id="sleep-wake-grace"
              type="number"
              min={1}
              max={120}
              value={sleep.wakeGraceMinutes ?? 5}
              onChange={(e) => onPatchSleep({ wakeGraceMinutes: Number(e.target.value) || 5 })}
              className={`${TIME_INPUT} w-24`}
            />
          </div>
        </div>

        <p className="text-xs text-slate-400">
          {de
            ? 'Mit aktiviertem Fully Kiosk wird das Wanddisplay im Ruhefenster physisch aus- und danach wieder eingeschaltet; auf anderen Geräten greift der schwarze Ruhemodus. Tippen oder eine Taste weckt auf, danach gilt die Schonzeit.'
            : 'With Fully Kiosk enabled the wall display is physically switched off during the window and on again afterwards; other devices use the black sleep screen. A tap or key wakes it, then the grace period applies.'}
        </p>
      </div>

      {/* Bereich B: Hardware-Anbindung Fully Kiosk */}
      <div className="space-y-4 border-t border-slate-800/80 pt-4" data-testid="wall-display-fully">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">{de ? 'Fully Kiosk (Wanddisplay)' : 'Fully Kiosk (wall display)'}</h3>
            <p className="text-xs text-slate-400">
              {de
                ? 'Remote-Admin-API des Android-Wanddisplays (Port 2323). Gilt nur für dieses Wanddisplay, nicht für iPad, iPhone oder Browser.'
                : 'Remote admin API of the Android wall display (port 2323). Applies only to this display, not to iPad, iPhone or browsers.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            data-testid="wall-display-enabled"
            onClick={() => setEnabled(!enabled)}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
              enabled ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 bg-slate-900 text-slate-300'
            }`}
          >
            {de ? 'Fully Kiosk für Wanddisplay nutzen' : 'Use Fully Kiosk for wall display'}: {enabled ? (de ? 'an' : 'on') : de ? 'aus' : 'off'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="space-y-1 sm:col-span-2">
            <span className={LABEL}>{de ? 'Host / IP des Wanddisplays' : 'Wall display host / IP'}</span>
            <UiInput className="w-full" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.50" autoComplete="off" data-testid="wall-display-host" />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Port</span>
            <UiInput className="w-full" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} data-testid="wall-display-port" />
          </label>
          <label className="space-y-1 sm:col-span-3">
            <span className={LABEL}>
              {de ? 'Remote-Admin-Passwort' : 'Remote admin password'} · {passwordSet ? (de ? 'gesetzt' : 'set') : de ? 'nicht gesetzt' : 'not set'}
            </span>
            <UiInput
              className="w-full"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={passwordSet ? (de ? 'Leer lassen = beibehalten' : 'Leave empty to keep') : ''}
              autoComplete="new-password"
              data-testid="wall-display-password"
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className={`mb-1 ${LABEL}`}>{de ? 'Anzeige der Steuerung' : 'Where the control is shown'}</legend>
          {options.map((opt) => (
            <label key={opt.id} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950 px-3 text-xs text-slate-200">
              <input
                type="radio"
                name="wall-display-visibility"
                checked={visibility === opt.id}
                onChange={() => setVisibility(opt.id)}
                data-testid={`wall-display-visibility-${opt.id}`}
                className="h-4 w-4"
              />
              <span>{de ? opt.de : opt.en}</span>
            </label>
          ))}
        </fieldset>

        <p className="text-xs text-slate-400">
          {de
            ? 'Hinweis: Fully Kiosk spricht im LAN unverschlüsselt (HTTP). Das Passwort wird nur serverseitig gespeichert und im Heimnetz übertragen; das Netz sollte vertrauenswürdig sein.'
            : 'Note: Fully Kiosk talks plain HTTP in the LAN. The password is stored on the server only and sent over your home network; keep that network trusted.'}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <UiButton variant="primary" disabled={busy} onClick={() => void save()} data-testid="wall-display-save">
            {de ? 'Speichern' : 'Save'}
          </UiButton>
          <UiButton disabled={busy || !host.trim() || !portValid} onClick={() => void test()} data-testid="wall-display-test">
            {de ? 'Verbindung testen' : 'Test connection'}
          </UiButton>
          {passwordSet && (
            <UiButton variant="danger" disabled={busy} onClick={() => void save({ clearPassword: true })} data-testid="wall-display-clear-password">
              {de ? 'Passwort entfernen' : 'Remove password'}
            </UiButton>
          )}
          {note && (
            <span role="status" data-testid="wall-display-note" className={`text-xs ${note.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
              {note.text}
            </span>
          )}
        </div>

        {saved && (
          <div className="space-y-1">
            <label htmlFor="wall-display-brightness" className={LABEL}>
              {de ? 'Helligkeit des Wanddisplays' : 'Wall display brightness'}
              {brightness !== null && ` · ${Math.round((brightness / 255) * 100)} %`}
            </label>
            <input
              id="wall-display-brightness"
              type="range"
              min={0}
              max={255}
              step={5}
              value={brightness ?? 128}
              disabled={brightness === null}
              onChange={(e) => onBrightness(Number(e.target.value))}
              className="h-[44px] w-full"
              data-testid="wall-display-brightness"
            />
            {brightnessNote && <p className="text-xs text-rose-300">{brightnessNote}</p>}
          </div>
        )}
      </div>

      {/* Bereich C: Familien-Ansicht (dieses Gerät koppeln) */}
      <FamilyDisplayPairing />
    </SurfaceCard>
  );
}
