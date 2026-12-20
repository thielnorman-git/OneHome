/** Well filled views for the viewport audit: long titles and more entries than fit, so layouts show their limits. */

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function weekDays(): string[] {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return range(7).map((i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return isoDay(d);
  });
}

const ROOMS = ['Wohnzimmer', 'Küche', 'Schlafzimmer', 'Kinderzimmer Lina', 'Bad', 'Arbeitszimmer'];

export function auditSnapshot() {
  const now = new Date().toISOString();
  const days = weekDays();
  const entity = (id: string, name: string, source: string, domain: string, room: string, extra: object = {}) => ({
    id, name, source, domain, room, state: 'on', attributes: {}, controllable: true, lastUpdated: now, ...extra,
  });
  const smartHome = ROOMS.flatMap((room, r) => [
    ...range(3).map((i) =>
      entity(`hue-${r}-${i}`, `${room} Lampe ${i + 1}`, 'hue', 'light', room, {
        entityId: `${r}${i}`,
        numericValue: 60,
        attributes: { supportsColor: true, supportsColorTemp: true },
      })
    ),
    entity(`bosch-${r}`, `Raumklima ${room}`, 'bosch', 'climate', room, {
      state: 'heat',
      numericValue: 21,
      unit: '°C',
      attributes: { operationMode: 'AUTOMATIC', currentTemperature: 20.5 },
    }),
  ]);
  const lessons = days.slice(0, 5).flatMap((day) =>
    range(6).map((i) => ({
      id: `wu-${day}-${i}`,
      sourceId: 'wu-test-1',
      sourceName: 'Stundenplan Lina',
      sourceType: 'webuntis',
      title: ['Mathematik', 'Deutsch', 'Englisch', 'Naturwissenschaften', 'Sport', 'Gesellschaftslehre'][i],
      start: `${day}T${pad(8 + i)}:00:00`,
      end: `${day}T${pad(8 + i)}:45:00`,
      color: '#10b981',
      location: 'R204',
      meta: { entryType: 'lesson', subject: 'Fach', teacher: 'MUE', room: 'R204', code: i === 4 ? 'cancelled' : 'regular' },
    }))
  );
  const appointments = days.flatMap((day, d) =>
    range(3).map((i) => ({
      id: `evt-${d}-${i}`,
      sourceId: 'cal-family-test',
      sourceName: 'Familienkalender Test',
      sourceType: 'google_ics',
      title: i === 0 ? 'Elternabend der Klasse 5b mit anschließender Besprechung' : `Termin ${i + 1}`,
      // The first entry is all-day: a timed one would expire during the day and vanish from the overview
      ...(i === 0
        ? { allDay: true, start: `${day}T00:00:00`, end: `${day}T23:59:00` }
        : { start: `${day}T${pad(14 + i * 2)}:00:00`, end: `${day}T${pad(15 + i * 2)}:00:00` }),
      color: '#2563eb',
      location: 'Gemeindezentrum, Hauptstraße 12',
    }))
  );

  return {
    mode: 'live',
    scan: { running: false, phase: 'done', percent: 100, warnings: [] },
    devices: [],
    services: range(6).map((i) => ({
      id: `svc-${i}`, name: `Dienst ${i + 1}`, url: `http://192.168.1.${10 + i}`, ip: `192.168.1.${10 + i}`, port: 80,
      protocol: 'http', kind: 'dashboard', status: 'up', tags: [], lastChecked: now,
    })),
    smartHome,
    hueScenes: ROOMS.flatMap((room, r) =>
      ['Entspannen', 'Konzentrieren', 'Nachtlicht'].map((name, i) => ({
        id: `sc-${r}-${i}`, name, room, groupId: String(r + 1), type: 'GroupScene', lights: range(3).map((l) => `${r}${l}`),
      }))
    ),
    calendarEvents: [...appointments, ...lessons],
    calendarSources: [
      { id: 'cal-family-test', name: 'Familienkalender Test', type: 'google_ics', enabled: true, color: '#2563eb' },
      { id: 'wu-test-1', name: 'Stundenplan Lina', type: 'webuntis', enabled: true, color: '#10b981' },
    ],
    webUntisData: [
      {
        sourceId: 'wu-test-1', sourceName: 'Stundenplan Lina', syncedAt: now, rangeStart: days[0], rangeEnd: days[6],
        homeworks: range(4).map((i) => ({
          id: `hw-${i}`, sourceId: 'wu-test-1', sourceName: 'Stundenplan Lina', subject: 'Mathematik',
          text: 'Arbeitsblatt Seite 42 bis 45 vollständig bearbeiten und die Lösungen begründen', teachers: ['MUE'],
          dueDate: days[i], completed: false,
        })),
        exams: [], messages: [], absences: [], classbookEntries: [],
        capabilities: { homeworks: 'ok', exams: 'ok', messages: 'ok', absences: 'ok', classbook: 'ok' },
      },
    ],
    automations: [],
    automationLogs: [],
    history: [],
    stats: {
      totalDevices: 12, onlineDevices: 11, untrustedDevices: 0, smartHomeCount: smartHome.length, activeLights: 18,
      powerDrawW: 240, solarGenW: 0, dashboardsCount: 6, webServicesCount: 6, upcomingEventsCount: 21, avgLatencyMs: 8,
    },
  };
}

export function auditWeather() {
  const days = weekDays();
  const sky = { condition: 'Partly cloudy', conditionDe: 'Leicht bewölkt', icon: 'partly_cloudy' };
  return {
    locationName: 'Berlin',
    units: 'C',
    updatedAt: new Date().toISOString(),
    current: { temp: 12, feelsLike: 10, humidity: 70, windKmh: 14, ...sky },
    hourly: range(24).map((h) => ({ time: `${days[0]}T${pad(h)}:00`, temp: 10 + (h % 6), precipProb: 20, precipMm: 0, windKmh: 12, ...sky })),
    daily: days.map((date) => ({ date, minTemp: 6, maxTemp: 14, precipProb: 30, ...sky })),
  };
}

export function auditHub() {
  const days = weekDays();
  const createdAt = new Date().toISOString();
  const recipe = (i: number) => ({
    id: `rec-${i}`,
    title: i % 2 === 0 ? 'Ofengemüse mit Kräuterquark und knusprigen Rosmarinkartoffeln' : `Rezept ${i + 1}`,
    ingredients: ['Kartoffeln', 'Quark', 'Rosmarin'],
    instructions: 'Alles schneiden, würzen und im Ofen backen.',
    prepTime: '40 Min.',
  });
  return {
    savedRecipes: range(12).map(recipe),
    mealCalendar: Object.fromEntries(
      days.map((day, i) => [day, { breakfast: 'Müsli', lunch: recipe(i).title, dinner: 'Abendbrot', ingredients: [] }])
    ),
    shoppingList: range(24).map((i) => ({
      id: `s-${i}`, name: i % 5 === 0 ? 'Vollkorn-Dinkel-Toastbrot mit Saaten' : `Artikel ${i + 1}`, quantity: '2 Stück',
      category: 'Pantry', checked: i > 19, addedAt: createdAt,
    })),
    todoLists: [
      {
        id: 'list-family',
        name: 'Familie',
        color: '#0ea5e9',
        items: range(14).map((i) => ({
          id: `t-${i}`,
          title: i % 4 === 0 ? 'Spülmaschine ausräumen und die Arbeitsfläche gründlich abwischen' : `Aufgabe ${i + 1}`,
          done: false,
          status: 'open',
          recurrence: i % 2 === 0 ? 'daily' : 'weekly',
          category: 'household',
          points: 5,
          assignedUserIds: [i % 2 === 0 ? 'profile-admin' : 'profile-kid'],
          createdAt,
        })),
      },
    ],
  };
}
