import crypto from 'node:crypto';

/**
 * Isolated test fixtures written into a temporary `data/` directory.
 * Never touches production `data/*.json` files in the repository.
 */

export function hashTestPin(pin: string): string {
  return crypto.createHash('sha256').update(`onehome-profile-pin-v1:${pin}`).digest('hex');
}

export function hashTestAdminPassword(password: string): string {
  return crypto.createHash('sha256').update(`np-admin-v1:${password}`).digest('hex');
}

export function createTestProfilesFixture() {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    profiles: [
      {
        id: 'profile-admin',
        name: 'Norman Admin',
        role: 'admin',
        color: '#2563eb',
        initials: 'NA',
        avatarEmoji: '🛡️',
        calendarIds: ['cal-family-test'],
        timetableSourceIds: ['wu-test-1'],
        todoListIds: ['list-family'],
        permissions: {
          canAccessAdmin: true,
          canControlSmartHome: true,
          canViewCameras: true,
          canManageAutomations: true,
          canManageSettings: true,
          canManageFamily: true,
          canManageRewards: true,
          canEditCalendars: true,
          canEditTodos: true,
          canEditMeals: true,
          canEditShopping: true,
          canEditInventory: true,
          canExitKiosk: true,
          canChangeOwnPin: true,
        },
        userPreferences: { defaultTodoView: 'list' },
        visibleModules: {
          overview: true,
          smarthome: true,
          calendars: true,
          timetables: true,
          transit: true,
          todos: true,
          meals: true,
          shopping: true,
          inventory: true,
          media: true,
          services: true,
          cameras: true,
          admin: true,
        },
      },
      {
        id: 'profile-kid',
        name: 'Lina Kind',
        role: 'member',
        color: '#10b981',
        initials: 'LK',
        avatarEmoji: '🌟',
        pinHash: hashTestPin('1234'),
        calendarIds: ['cal-family-test'],
        timetableSourceIds: ['wu-test-1'],
        todoListIds: ['list-family'],
        permissions: {
          canAccessAdmin: false,
          canControlSmartHome: false,
          canViewCameras: false,
          canManageAutomations: false,
          canManageSettings: false,
          canManageFamily: false,
          canManageRewards: false,
          canEditCalendars: false,
          canEditTodos: false,
          canEditMeals: false,
          canEditShopping: false,
          canEditInventory: false,
          canExitKiosk: false,
          canChangeOwnPin: false,
        },
        userPreferences: { defaultTodoView: 'list' },
        visibleModules: {
          overview: true,
          smarthome: false,
          calendars: true,
          timetables: true,
          transit: false,
          todos: true,
          meals: true,
          shopping: false,
          inventory: false,
          media: true,
          services: false,
          cameras: false,
          admin: false,
        },
      },
    ],
  };
}

/** Non-admin profile with shopping edit rights (the kiosk/family case that triggered the P1 bug). */
export function createParentShoppingProfile() {
  return {
    id: 'profile-parent',
    name: 'Paula Eltern',
    role: 'parent',
    // Without a PIN a parent profile only gets member rights
    pinHash: hashTestPin('4321'),
    color: '#f59e0b',
    initials: 'PE',
    avatarEmoji: '🛒',
    calendarIds: [],
    timetableSourceIds: [],
    todoListIds: [],
    permissions: {
      canAccessAdmin: false,
      canControlSmartHome: false,
      canViewCameras: false,
      canManageAutomations: false,
      canManageSettings: false,
      canManageFamily: false,
      canManageRewards: false,
      canEditCalendars: false,
      canEditTodos: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditInventory: true,
      canExitKiosk: false,
      canChangeOwnPin: false,
    },
    visibleModules: {
      overview: true,
      smarthome: false,
      calendars: true,
      timetables: false,
      transit: false,
      todos: true,
      meals: true,
      shopping: true,
      inventory: true,
      media: false,
      services: false,
      cameras: false,
      admin: false,
    },
  };
}

export function createTestSettingsFixture(options?: {
  adminPassword?: string;
  includeSecretStub?: boolean;
}) {
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const startIso = `${todayIso}T10:00:00.000Z`;
  const endIso = `${todayIso}T11:30:00.000Z`;

  return {
    language: 'de',
    autoScanMinutes: 0,
    scanSubnet: '',
    dashboardPrefs: {
      adminPasswordHash: options?.adminPassword
        ? hashTestAdminPassword(options.adminPassword)
        : '',
      adminAutoLogoutMinutes: 30,
    },
    homeAssistant: {
      enabled: false,
      url: '',
      token: options?.includeSecretStub ? 'TEST_SUPER_SECRET_HA_TOKEN_12345' : '',
    },
    hue: {
      enabled: false,
      bridgeIp: '',
      apiKey: options?.includeSecretStub ? 'TEST_HUE_SECRET_KEY_999' : '',
    },
    boschSmartHome: {
      enabled: false,
      controllerIp: '',
      systemPassword: options?.includeSecretStub ? 'TEST_BOSCH_SYS_PW_777' : '',
      clientKeyPem: options?.includeSecretStub
        ? '-----BEGIN PRIVATE KEY-----\nTEST_BOSCH_KEY_PEM\n-----END PRIVATE KEY-----'
        : '',
    },
    calendars: [
      {
        id: 'cal-family-test',
        name: 'Familienkalender Test',
        type: 'google_ics',
        enabled: true,
        color: '#2563eb',
        url: '',
        cachedEvents: [
          {
            id: 'evt-test-1',
            sourceId: 'cal-family-test',
            sourceName: 'Familienkalender Test',
            title: 'Familien-Frühstück',
            start: startIso,
            end: endIso,
            allDay: false,
            color: '#2563eb',
          },
        ],
      },
      {
        id: 'wu-test-1',
        name: 'Stundenplan Lina',
        type: 'webuntis',
        enabled: true,
        color: '#10b981',
        url: 'https://example.webuntis.com',
        school: 'testschule',
        username: 'lina.test',
        password: options?.includeSecretStub ? 'TEST_WEBUNTIS_PW' : '',
      },
    ],
    cameras: [],
    automations: [],
    customServices: [],
    bring: { enabled: false },
    spotify: { enabled: false },
    youtube: { enabled: false },
    transitSocial: { enabled: false, channels: [] },
  };
}

export function createTestWebUntisCacheFixture() {
  const today = new Date();
  // Normalize to Monday of current ISO week so timetable grid always displays the lessons
  const day = today.getDay();
  const diffToMon = (day === 0 ? -6 : 1) - day;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMon);
  const isoDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const monIso = isoDate(monday);

  return {
    'wu-test-1': {
      updatedAt: new Date().toISOString(),
      events: [
        {
          id: 'wu-evt-1',
          sourceId: 'wu-test-1',
          sourceName: 'Stundenplan Lina',
          sourceType: 'webuntis',
          title: 'Mathematik',
          subject: 'Mathematik',
          teacher: 'MUE',
          location: 'R204',
          start: `${monIso}T08:00:00`,
          end: `${monIso}T08:45:00`,
          allDay: false,
          color: '#10b981',
          status: 'regular',
        },
        {
          id: 'wu-evt-2',
          sourceId: 'wu-test-1',
          sourceName: 'Stundenplan Lina',
          sourceType: 'webuntis',
          title: 'Deutsch (Entfall)',
          subject: 'Deutsch',
          teacher: 'SCH',
          location: 'R101',
          start: `${monIso}T08:50:00`,
          end: `${monIso}T09:35:00`,
          allDay: false,
          color: '#ef4444',
          status: 'cancelled',
        },
      ],
      extras: {
        sourceId: 'wu-test-1',
        sourceName: 'Stundenplan Lina',
        syncedAt: new Date().toISOString(),
        rangeStart: monIso,
        rangeEnd: monIso,
        homeworks: [],
        exams: [],
        absences: [],
        messages: [],
        sentMessages: [],
        classbookEntries: [],
        holidays: [],
        classServices: [],
        exemptions: [],
        newsOfDay: [],
        capabilities: {
          homeworks: 'ok',
          exams: 'ok',
          messages: 'ok',
          absences: 'ok',
          classbook: 'ok',
        },
      },
    },
  };
}
