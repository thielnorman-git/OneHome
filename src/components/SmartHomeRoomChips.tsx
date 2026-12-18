import { sameRoom } from '@shared/roomName';
import type { SmartHomeRoomOption } from '@shared/smartHomeRooms';
import { useI18n } from '../i18n';

const SOURCE_LABELS: Record<string, string> = { hue: 'Hue', bosch: 'Bosch' };

interface Props {
  options: SmartHomeRoomOption[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

/** Room selection of a child profile. Assigned rooms that are gone stay listed so they can be removed. */
export function SmartHomeRoomChips({ options, value, onChange, disabled }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const rooms = [
    ...options,
    ...value.filter((v) => !options.some((o) => sameRoom(o.name, v))).map((name) => ({ name, sources: [] })),
  ];
  const chip = 'min-h-[44px] rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-50';
  const plain = 'border-slate-700 text-slate-300 hover:border-slate-500';

  if (rooms.length === 0) {
    return (
      <p className="text-xs text-slate-400">
        {de ? 'Keine Smart-Home-Räume vorhanden.' : 'No Smart Home rooms available.'}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2" data-testid="smarthome-room-chips">
      {rooms.map((room) => {
        const on = value.some((v) => sameRoom(v, room.name));
        const source = room.sources.map((s) => SOURCE_LABELS[s]).filter(Boolean).join(' · ');
        return (
          <button
            key={room.name}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? value.filter((v) => !sameRoom(v, room.name)) : [...value, room.name])}
            className={`${chip} ${on ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300' : plain}`}
          >
            {room.name}
            {source && <span className="ml-1.5 text-[10px] font-normal opacity-70">{source}</span>}
          </button>
        );
      })}
      <button type="button" disabled={disabled} onClick={() => onChange(rooms.map((r) => r.name))} className={`${chip} ${plain}`}>
        {de ? 'Alle' : 'All'}
      </button>
      <button type="button" disabled={disabled} onClick={() => onChange([])} className={`${chip} ${plain}`}>
        {de ? 'Keine' : 'None'}
      </button>
    </div>
  );
}
