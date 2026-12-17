import { useEffect, useMemo, useState } from 'react';
import type { FamilyProfile, NetworkSnapshot } from '@shared/types';
import { localDateKey, selectKioskDay, type KioskDay } from '../kioskDay';

/**
 * Today's family-wide ("Alle") kiosk data from the live snapshot; rolls over at midnight while
 * mounted. Prefers `snapshot.familyCalendarData` so the kiosk always reflects all visible family
 * calendars and all children's timetables, regardless of which profile was last active.
 */
export function useKioskDay(snapshot: NetworkSnapshot | null, profiles: FamilyProfile[]): KioskDay {
  const [date, setDate] = useState(() => localDateKey(new Date()));

  useEffect(() => {
    const tick = () => setDate(localDateKey(new Date()));
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const familyBundle = snapshot?.familyCalendarData;

  return useMemo(
    () =>
      selectKioskDay({
        events: familyBundle?.calendarEvents ?? snapshot?.calendarEvents ?? [],
        webUntisData: familyBundle?.webUntisData ?? snapshot?.webUntisData ?? [],
        calendarSources: familyBundle?.calendarSources ?? snapshot?.calendarSources ?? [],
        profiles,
        now: new Date(`${date}T12:00:00`),
      }),
    [
      familyBundle?.calendarEvents,
      familyBundle?.webUntisData,
      familyBundle?.calendarSources,
      snapshot?.calendarEvents,
      snapshot?.webUntisData,
      snapshot?.calendarSources,
      profiles,
      date,
    ]
  );
}
