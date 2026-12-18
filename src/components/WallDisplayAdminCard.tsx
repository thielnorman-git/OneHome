import { useEffect, useRef, useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import type { IntegrationSettings } from '../../shared/types';
import { DEFAULT_WALL_DISPLAY, type WallDisplayVisibility } from '../../shared/wallDisplay';
import { useI18n } from '../i18n';
import {
  fetchWallDisplayStatus,
  saveWallDisplayConfig,
  setWallDisplayBrightness,
  testWallDisplay,
  wallDisplayErrorText,
} from '../wallDisplayApi';
import { SurfaceCard, UiButton, UiInput } from './ui/Primitives';

interface Props {
  settings: Pick<IntegrationSettings, 'wallDisplay' | 'configuredSecrets'>;
}

type Note = { kind: 'ok' | 'error'; text: string } | null;

/**
 * Admin card: wall display (Fully Kiosk Browser on the Android wall display) configuration and brightness.
 * It saves on its own (admin session + step-up); the generic settings save never touches this config.
 * The password is write-only: the field stays empty and only "set / not set" is shown.
 */
export function WallDisplayAdminCard({ settings }: Props) {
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
  const [brightness, setBrightness] = useState<number | null>(null);
  const [brightnessNote, setBrightnessNote] = useState<string | null>(null);
  const sendTimer = useRef<number | undefined>(undefined);

  const portNumber = Number(port);
  const portValid = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;

  // Read the current brightness once the integration is saved and on
  useEffect(() => {
    if (!saved) {
      setBrightness(null);
      return;
    }
    let alive = true;
    void fetchWallDisplayStatus().then((res) => {
      if (!alive) return;
      if (res.ok && res.device?.brightness != null) setBrightness(res.device.brightness);
      else if (!res.ok && res.code) setBrightnessNote(wallDisplayErrorText(res.code, l));
    });
    return () => {
      alive = false;
    };
  }, [saved, l]);

  useEffect(() => () => window.clearTimeout(sendTimer.current), []);

  const test = async () => {
    setBusy(true);
    setNote(null);
    const res = await testWallDisplay({ host, port: portNumber, password });
    setBusy(false);
    if (res.ok) {
      const d = res.device;
      const parts = [
        d?.screenOn === null || d?.screenOn === undefined ? null : d.screenOn ? (de ? 'Bildschirm an' : 'screen on') : de ? 'Bildschirm aus' : 'screen off',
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

  const options: Array<{ id: WallDisplayVisibility; de: string; en: string }> = [
    { id: 'wall_only', de: 'Nur auf dem Wanddisplay (Kiosk bzw. Fully Kiosk)', en: 'Only on the wall display (kiosk / Fully Kiosk)' },
    { id: 'remote_all', de: 'Auch als Fernsteuerung auf anderen Geräten (steuert immer das Wanddisplay)', en: 'Also as a remote on other devices (always controls the wall display)' },
  ];

  return (
    <SurfaceCard className="space-y-4 p-4 sm:p-5" data-testid="wall-display-settings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">{de ? 'Wanddisplay (Fully Kiosk Browser)' : 'Wall display (Fully Kiosk Browser)'}</h2>
            <p className="text-xs text-slate-400">
              {de
                ? 'Bildschirm ein/aus und Helligkeit des Android-Wanddisplays über die Remote-Admin-API (Port 2323). Gilt nur für das hier eingetragene Wanddisplay, nicht für iPad, iPhone oder Browser.'
                : 'Screen on/off and brightness of the Android wall display through the remote admin API (port 2323). Applies only to the display entered here, not to iPad, iPhone or browsers.'}
            </p>
          </div>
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
          {enabled ? (de ? 'Aktiv' : 'Active') : de ? 'Aus' : 'Off'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="space-y-1 sm:col-span-2">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{de ? 'Host / IP des Wanddisplays' : 'Wall display host / IP'}</span>
          <UiInput
            className="w-full"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="192.168.1.50"
            autoComplete="off"
            data-testid="wall-display-host"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Port</span>
          <UiInput
            className="w-full"
            inputMode="numeric"
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
            data-testid="wall-display-port"
          />
        </label>
        <label className="space-y-1 sm:col-span-3">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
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
        <legend className="mb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{de ? 'Anzeige der Steuerung' : 'Where the control is shown'}</legend>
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
          <span
            role="status"
            data-testid="wall-display-note"
            className={`text-xs ${note.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}
          >
            {note.text}
          </span>
        )}
      </div>

      {saved && (
        <div className="space-y-1 border-t border-slate-800 pt-3">
          <label htmlFor="wall-display-brightness" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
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
    </SurfaceCard>
  );
}
