import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { SESSION_CHANGED_EVENT } from '../api';
import { fetchDisplayPairing, setDisplayPairing } from '../wallDisplayApi';
import { UiButton } from './ui/Primitives';

/**
 * Admin section "Familien-Ansicht": pairs THIS device as wall display. A paired device shows the
 * read-only "Familie" view (calendars, tasks, meal plan, timetables) without sign-in; choosing a profile
 * switches to that profile as usual. Everyone else without a profile stays a plain guest. Pairing and
 * unpairing need the admin session plus a fresh confirmation (the fetch wrapper asks for it).
 */
export function FamilyDisplayPairing() {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [paired, setPaired] = useState(false);
  const [devices, setDevices] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const r = await fetchDisplayPairing();
    setPaired(r.paired);
    setDevices(r.devices ?? 0);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function change(pair: boolean) {
    setBusy(true);
    setNote(null);
    const res = await setDisplayPairing(pair);
    setBusy(false);
    if (!res.ok) {
      setNote({ kind: 'error', text: de ? 'Das hat nicht geklappt. Bitte erneut bestätigen und versuchen.' : 'That did not work. Confirm again and retry.' });
      return;
    }
    setPaired(Boolean(res.paired));
    setDevices(res.devices ?? 0);
    setNote({
      kind: 'ok',
      text: pair
        ? de ? 'Dieses Gerät ist jetzt als Wanddisplay gekoppelt.' : 'This device is now paired as wall display.'
        : de ? 'Alle Kopplungen aufgehoben.' : 'All pairings removed.',
    });
    // The live stream and the data were opened with the old rights
    window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
  }

  return (
    <div className="space-y-3 border-t border-slate-800/80 pt-4" data-testid="family-display-pairing">
      <div>
        <h4 className="text-sm font-bold text-white">{de ? 'Familien-Ansicht ohne Anmeldung' : 'Family view without sign-in'}</h4>
        <p className="mt-1 text-xs text-slate-400">
          {de
            ? 'Ein gekoppeltes Gerät zeigt ohne Profil lesend alle Termine, Aufgaben, den Speiseplan und die Stundenpläne der Familie. Ändern, Einstellungen und Sicherheit bleiben gesperrt; mit einem gewählten Profil gilt dessen Ansicht. Jedes andere Gerät ohne Profil sieht nichts davon.'
            : 'A paired device shows all appointments, tasks, the meal plan and the timetables of the family read-only without a profile. Editing, settings and security stay locked; a chosen profile brings its own view. Any other device without a profile sees none of it.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!paired && (
          <UiButton variant="primary" disabled={busy} onClick={() => void change(true)} data-testid="family-display-pair">
            {de ? 'Dieses Gerät als Wanddisplay koppeln' : 'Pair this device as wall display'}
          </UiButton>
        )}
        {(paired || devices > 0) && (
          <UiButton variant="danger" disabled={busy} onClick={() => void change(false)} data-testid="family-display-unpair">
            {de ? 'Alle Kopplungen aufheben' : 'Remove all pairings'}
          </UiButton>
        )}
        <span className="text-xs text-slate-400" data-testid="family-display-state">
          {paired
            ? de ? 'Dieses Gerät ist gekoppelt' : 'This device is paired'
            : de ? 'Dieses Gerät ist nicht gekoppelt' : 'This device is not paired'}
          {devices > 0 && ` · ${de ? 'Geräte gesamt' : 'Devices in total'}: ${devices}`}
        </span>
        {note && (
          <span role="status" className={`text-xs ${note.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
            {note.text}
          </span>
        )}
      </div>
    </div>
  );
}
