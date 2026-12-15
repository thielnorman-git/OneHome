import { useMemo, useState } from 'react';
import type { HueScene, SmartHomeEntity } from '@shared/types';
import { diagnoseDevices } from '@shared/deviceCapabilities';
import { isRoomless, resolveRooms, roomKey, systemRooms } from '@shared/roomName';

const NEW_ROOM = '__new__';
const AS_REPORTED = '';

interface Props {
  entities: SmartHomeEntity[];
  scenes: HueScene[];
  /** settings.dashboardPrefs.roomNameAliases: raw system room name -> room it is shown under */
  aliases: Record<string, string>;
  /** settings.roomlessDeviceRooms */
  roomless: Record<string, string>;
  lang: 'de' | 'en';
  onAliasesChange: (next: Record<string, string>) => void;
  onRoomlessChange: (next: Record<string, string>) => void;
}

const SOURCE_LABEL: Record<string, string> = { hue: 'Hue', bosch: 'Bosch' };
const fieldClass =
  'min-h-[44px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none';

/**
 * Smart Home rooms in the admin center: one row per room the systems report (Hue and Bosch spellings of
 * one room are one row), devices without a room, and a diagnosis of what each device can do.
 */
export function SmartHomeRoomAdmin({ entities, scenes, aliases, roomless, lang, onAliasesChange, onRoomlessChange }: Props) {
  const de = lang === 'de';
  const [newRoomFor, setNewRoomFor] = useState<string | null>(null);
  const [newRoomName, setNewRoomName] = useState('');

  const rooms = useMemo(() => systemRooms(entities, scenes), [entities, scenes]);

  // Every room a device can be put into: the reported rooms and the targets already chosen
  const choices = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rooms) seen.set(r.key, r.name);
    for (const target of Object.values(aliases)) if (target.trim() && !seen.has(roomKey(target))) seen.set(roomKey(target), target.trim());
    for (const target of Object.values(roomless)) if (target.trim() && !seen.has(roomKey(target))) seen.set(roomKey(target), target.trim());
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'de'));
  }, [rooms, aliases, roomless]);

  const aliasOfRow = (row: (typeof rooms)[number]) => {
    for (const name of row.names) if (aliases[name]?.trim()) return aliases[name].trim();
    // Written by the dashboard form under another spelling
    for (const [raw, target] of Object.entries(aliases)) if (roomKey(raw) === row.key && target.trim()) return target.trim();
    return '';
  };

  const setAlias = (row: (typeof rooms)[number], target: string) => {
    const next: Record<string, string> = {};
    for (const [raw, value] of Object.entries(aliases)) if (roomKey(raw) !== row.key) next[raw] = value;
    const clean = target.trim().replace(/\s+/g, ' ');
    if (clean && roomKey(clean) !== row.key) for (const name of row.names) next[name] = clean;
    onAliasesChange(next);
  };

  const roomlessDevices = useMemo(() => entities.filter((e) => e.domain !== 'hub' && e.domain !== 'camera' && isRoomless(e.room)), [entities]);
  const assignRoomless = (id: string, room: string) => {
    const next = { ...roomless };
    if (room.trim()) next[id] = room.trim();
    else delete next[id];
    onRoomlessChange(next);
  };

  // The diagnosis lists devices in the rooms they are shown in
  const diagnosis = useMemo(() => {
    const placed = resolveRooms(entities, scenes, { aliases, roomless }).entities;
    return diagnoseDevices(placed);
  }, [entities, scenes, aliases, roomless]);

  if (entities.length === 0) return null;

  return (
    <div className="space-y-3 border-t border-slate-800/80 pt-4" data-testid="smarthome-room-admin">
      <div>
        <h3 className="text-sm font-semibold text-white">{de ? 'Smart-Home-Räume' : 'Smart Home rooms'}</h3>
        <p className="text-xs text-slate-400">
          {de
            ? 'Eine Zeile je Raum, den Hue und Bosch melden. Schreibweisen wie „Max & Ben“ und „Max Ben“ sind schon zusammengeführt. Ordne einen Raum einem anderen zu, um ihn zusammenzulegen.'
            : 'One row per room Hue and Bosch report. Spellings such as "Max & Ben" and "Max Ben" are already merged. Pick another room to merge into it.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2" role="list">
        {rooms.map((row) => {
          const current = aliasOfRow(row);
          const creating = newRoomFor === row.key;
          const currentKey = current ? roomKey(current) : '';
          const selectValue = creating ? NEW_ROOM : current ? (choices.find(([k]) => k === currentKey)?.[1] ?? current) : AS_REPORTED;
          return (
            <div key={row.key} role="listitem" data-testid={`room-row-${row.key}`} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-100">{row.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {row.sources.map((s) => SOURCE_LABEL[s] ?? s).join(' + ')} · {row.count} {de ? 'Geräte' : 'devices'}
                  </div>
                </div>
                {current && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewRoomFor(null);
                      setAlias(row, '');
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 hover:text-white"
                  >
                    {de ? 'Zurücksetzen' : 'Reset'}
                  </button>
                )}
              </div>
              <label className="mt-2 block text-[11px] text-slate-400">
                {de ? 'Anzeigen als / zusammenlegen mit' : 'Show as / merge into'}
                <select
                  aria-label={`${de ? 'Raum zuordnen' : 'Assign room'} ${row.name}`}
                  value={selectValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === NEW_ROOM) {
                      setNewRoomFor(row.key);
                      setNewRoomName('');
                    } else {
                      setNewRoomFor(null);
                      setAlias(row, v);
                    }
                  }}
                  className={`${fieldClass} mt-1`}
                >
                  <option value={AS_REPORTED}>{de ? `Wie gemeldet (${row.name})` : `As reported (${row.name})`}</option>
                  {choices
                    .filter(([key]) => key !== row.key)
                    .map(([key, name]) => (
                      <option key={key} value={name}>
                        {name}
                      </option>
                    ))}
                  <option value={NEW_ROOM}>{de ? '+ Neuer Raum…' : '+ New room…'}</option>
                </select>
              </label>
              {creating && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={newRoomName}
                    maxLength={80}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    placeholder={de ? 'Name des neuen Raums' : 'Name of the new room'}
                    aria-label={de ? 'Neuer Raumname' : 'New room name'}
                    className={fieldClass}
                  />
                  <button
                    type="button"
                    disabled={!newRoomName.trim()}
                    onClick={() => {
                      setAlias(row, newRoomName);
                      setNewRoomFor(null);
                    }}
                    className="min-h-[44px] shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-200 disabled:opacity-40"
                  >
                    {de ? 'Übernehmen' : 'Apply'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {roomlessDevices.length > 0 && (
        <details className="rounded-xl border border-slate-800 bg-slate-950/50" data-testid="roomless-devices">
          <summary className="flex min-h-[44px] cursor-pointer items-center px-3 text-sm font-semibold text-slate-200">
            {de ? `Geräte ohne Raum (${roomlessDevices.length})` : `Devices without a room (${roomlessDevices.length})`}
          </summary>
          <div className="space-y-2 border-t border-slate-800 p-3">
            {roomlessDevices.map((e) => (
              <label key={e.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <span className="min-w-0 flex-1 truncate">
                  {e.name} <span className="text-slate-500">· {SOURCE_LABEL[e.source] ?? e.source}</span>
                </span>
                <select
                  aria-label={`${de ? 'Raum für' : 'Room for'} ${e.name}`}
                  value={roomless[e.id] ?? ''}
                  onChange={(ev) => assignRoomless(e.id, ev.target.value)}
                  className={`${fieldClass} w-full sm:w-56`}
                >
                  <option value="">{de ? 'Unzugeordnet' : 'Unassigned'}</option>
                  {choices.map(([key, name]) => (
                    <option key={key} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      <details className="rounded-xl border border-slate-800 bg-slate-950/50" data-testid="device-diagnosis">
        <summary className="flex min-h-[44px] cursor-pointer items-center px-3 text-sm font-semibold text-slate-200">
          {de ? `Geräte-Diagnose (${diagnosis.length})` : `Device diagnosis (${diagnosis.length})`}
        </summary>
        <div className="overflow-x-auto border-t border-slate-800">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-[10px] tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-3 py-2">{de ? 'System' : 'System'}</th>
                <th className="px-3 py-2">{de ? 'Gerät' : 'Device'}</th>
                <th className="px-3 py-2">{de ? 'Raum' : 'Room'}</th>
                <th className="px-3 py-2">Capabilities</th>
                <th className="px-3 py-2">{de ? 'Status' : 'Status'}</th>
                <th className="px-3 py-2">{de ? 'Batterie' : 'Battery'}</th>
              </tr>
            </thead>
            <tbody>
              {diagnosis.map((d) => (
                <tr key={d.key} className="border-t border-slate-800/70" data-testid={`diag-${d.key}`}>
                  <td className="px-3 py-2 text-slate-300">{SOURCE_LABEL[d.source] ?? d.source}</td>
                  <td className="px-3 py-2 text-slate-100">{d.name}</td>
                  <td className="px-3 py-2 text-slate-400">{d.room || (de ? 'Unzugeordnet' : 'Unassigned')}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {d.capabilities.map((c) => (
                        <span key={c} className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                          {c}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className={`px-3 py-2 ${d.reachable ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {d.reachable ? (de ? 'Erreichbar' : 'Reachable') : de ? 'Offline' : 'Offline'}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-300 tabular-nums">{d.battery !== undefined ? `${d.battery} %` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
