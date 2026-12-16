import { useEffect, useMemo, useState } from 'react';
import type { FamilyProfile, NetworkSnapshot } from '@shared/types';
import { localDateKey, selectKioskDay, type KioskDay } from '../kioskDay';

/** Today's kiosk data from the live snapshot; rolls over at midnight while mounted. */
export function useKioskDay(snapshot: NetworkSnapshot | null, profiles: FamilyProfile[]): KioskDay {
  const [date, setDate] = useState(() => localDateKey(new Date()));

  useEffect(() => {
    const tick = () => setDate(localDateKey(new Date()));
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  return useMemo(
    () =>
      selectKioskDay({
        events: snapshot?.calendarEvents ?? [],
        webUntisData: snapshot?.webUntisData ?? [],
        calendarSources: snapshot?.calendarSources ?? [],
        profiles,
        now: new Date(`${date}T12:00:00`),
      }),
    [snapshot?.calendarEvents, snapshot?.webUntisData, snapshot?.calendarSources, profiles, date]
  );
}
