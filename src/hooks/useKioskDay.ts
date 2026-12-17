import { useEffect, useMemo, useState } from 'react';
import type { FamilyProfile, NetworkSnapshot } from '@shared/types';
import { selectKioskDay, type KioskDay } from '../kioskDay';

/**
 * Family-wide ("Alle") kiosk data from the live snapshot; updates with the current time so ended
 * appointments drop off automatically and rolls over at midnight while mounted. Prefers
 * `snapshot.familyCalendarData` so the kiosk always reflects all visible family calendars and all
 * children's timetables, regardless of which profile was last active.
 */
export function useKioskDay(
  snapshot: NetworkSnapshot | null,
  profiles: FamilyProfile[],
  externalNow?: Date
): KioskDay {
  const [internalNow, setInternalNow] = useState(() => new Date());

  useEffect(() => {
    if (externalNow) return;
    const tick = () => setInternalNow(new Date());
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [externalNow]);

  const effectiveNow = externalNow ?? internalNow;
  // Bucket by minute so we avoid unnecessary recalculations between rapid clock updates
  const nowMinute = Math.floor(effectiveNow.getTime() / 60_000);
  const familyBundle = snapshot?.familyCalendarData;

  return useMemo(
    () =>
      selectKioskDay({
        events: familyBundle?.calendarEvents ?? snapshot?.calendarEvents ?? [],
        webUntisData: familyBundle?.webUntisData ?? snapshot?.webUntisData ?? [],
        calendarSources: familyBundle?.calendarSources ?? snapshot?.calendarSources ?? [],
        profiles,
        now: effectiveNow,
      }),
    [
      familyBundle?.calendarEvents,
      familyBundle?.webUntisData,
      familyBundle?.calendarSources,
      snapshot?.calendarEvents,
      snapshot?.webUntisData,
      snapshot?.calendarSources,
      profiles,
      nowMinute,
    ]
  );
}
