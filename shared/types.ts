import type { WallDisplaySettings } from './wallDisplay.js';
import type { AgentSettings } from './agent.js';
export type DeviceCategory =
  | 'router'
  | 'switch_ap'
  | 'server_nas'
  | 'smarthome'
  | 'computer'
  | 'mobile'
  | 'media'
  | 'printer'
  | 'iot'
  | 'system'
  | 'unknown';

export interface DeviceOverride {
  category?: DeviceCategory;
  customName?: string;
}

export type DiscoveryMethod = 'arp' | 'mdns' | 'ssdp' | 'portscan' | 'manual' | 'integration';

export interface SsdpInfo {
  server?: string;
  st?: string;
  usn?: string;
  location?: string;
  friendlyName?: string;
  manufacturer?: string;
  modelName?: string;
  deviceType?: string;
}

export interface DiscoveredHueBridge {
  id: string;
  ip: string;
  name: string;
  modelId?: string;
  apiVersion?: string;
  swVersion?: string;
  source: 'mdns' | 'ssdp' | 'lan' | 'meethue';
}

export interface DiscoveredBoschController {
  id: string;
  ip: string;
  name: string;
  mac?: string;
  softwareVersion?: string;
  source: 'mdns' | 'ssdp' | 'lan';
}

export interface NetworkDevice {
  id: string;
  ip: string;
  mac?: string;
  hostname?: string;
  vendor?: string;
  category: DeviceCategory;
  status: 'online' | 'offline' | 'degraded';
  latencyMs?: number;
  openPorts: number[];
  discoveryMethods: DiscoveryMethod[];
  mdnsServices: string[];
  ssdpInfo?: SsdpInfo;
  isGateway?: boolean;
  isLocalHost?: boolean;
  trusted?: boolean;
  firstSeen?: string;
  lastSeen: string;
}

export type SmartHomeSource =
  | 'home_assistant'
  | 'bosch'
  | 'shelly'
  | 'hue'
  | 'tasmota'
  | 'esphome'
  | 'zigbee2mqtt'
  | 'matter'
  | 'mdns'
  | 'ssdp';

export type SmartHomeDomain =
  | 'light'
  | 'switch'
  | 'sensor'
  | 'climate'
  | 'media_player'
  | 'cover'
  | 'lock'
  | 'camera'
  | 'binary_sensor'
  | 'energy'
  | 'hub';

export interface SmartHomeEntity {
  id: string;
  entityId?: string;
  name: string;
  source: SmartHomeSource;
  domain: SmartHomeDomain;
  room: string;
  state: string;
  unit?: string;
  numericValue?: number;
  attributes: Record<string, string | number | boolean | null>;
  deviceIp?: string;
  controllable: boolean;
  lastUpdated: string;
}

export type SmartHomeActionType =
  | 'toggle'
  | 'turn_on'
  | 'turn_off'
  | 'set_brightness'
  | 'set_color'
  | 'set_color_temp'
  | 'set_effect'
  | 'activate_scene'
  | 'set_temperature'
  | 'set_mode'
  | 'set_calibration'
  | 'set_schedule'
  | 'set_position';

export interface SmartHomeActionRequest {
  action: SmartHomeActionType;
  value?: number;
  hexColor?: string;
  colorTempK?: number;
  /** Colour temperature in mirek (1,000,000 / Kelvin); alternative to `colorTempK` */
  colorTempMirek?: number;
  /** Hue light effect, "none" ends it */
  effect?: 'none' | 'colorloop';
  sceneId?: string;
  mode?: 'AUTOMATIC' | 'MANUAL';
  offset?: number;
  schedule?: string;
}

export interface HueScene {
  id: string;
  /** The scene's CLIP v2 id (what the EventStream talks about); `id` stays the v1 id the API uses. */
  uuid?: string;
  name: string;
  groupId?: string;
  room?: string;
  lights?: string[];
  type?: string;
}

export type ServiceKind =
  | 'dashboard'
  | 'smarthome'
  | 'router'
  | 'media'
  | 'monitoring'
  | 'storage'
  | 'network'
  | 'calendar'
  | 'webservice';

export interface WebService {
  id: string;
  name: string;
  url: string;
  ip: string;
  port: number;
  protocol: 'http' | 'https' | 'ws' | 'wss';
  kind: ServiceKind;
  appSignature?: string;
  status: 'up' | 'auth_required' | 'down';
  httpStatus?: number;
  responseTimeMs?: number;
  title?: string;
  websocketCapable?: boolean;
  tags: string[];
  lastChecked: string;
}

export type CalendarSourceType = 'google_ics' | 'google_oauth' | 'caldav' | 'webuntis';

export interface DiscoveredGoogleCalendar {
  id: string;
  summary: string;
  description?: string;
  backgroundColor?: string;
  primary?: boolean;
  accessRole?: string;
}

export interface CalendarSource {
  id: string;
  name: string;
  type: CalendarSourceType;
  enabled: boolean;
  /** Optional explicit visibility flags (respected alongside enabled) */
  visible?: boolean;
  hidden?: boolean;
  color: string;
  url?: string;
  googleCalendarId?: string;
  accessToken?: string;
  refreshToken?: string;
  createdByProfileId?: string;
  createdByName?: string;
  /** Google role of the account on this calendar (`owner`, `writer`, `reader`, …); `reader` is never written to. */
  accessRole?: string;
  /** Own calendar of this member profile; without it, a calendar assigned to exactly one member counts as theirs. */
  ownerProfileId?: string;
  clientId?: string;
  clientSecret?: string;
  tokenExpiry?: number;
  school?: string;
  username?: string;
  password?: string;
  className?: string;
  /** Optional WebUntis element override (1=Class, 2=Teacher, 3=Subject, 4=Room, 5=Student) — required for parent accounts (personType=12) */
  elementType?: number;
  /** Optional WebUntis element ID override (e.g. 511) */
  elementId?: number;
  /** WebUntis sync range: weeks into the past to fetch & retain (default: 6) */
  includeWeeksBack?: number;
  /** WebUntis sync range: weeks ahead to fetch (default: 3) */
  weeksAhead?: number;
  /** Prefix cancelled lessons with [ENTFALL] and mark red/strikethrough (default: true) */
  markCancelled?: boolean;
  /** Hide cancelled lessons completely instead of showing them struck through (default: false) */
  skipCancelled?: boolean;
  lastSynced?: string;
  eventCount?: number;
  error?: string;
}

export interface CalendarEvent {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: CalendarSourceType;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  location?: string;
  description?: string;
  color: string;
  meta?: {
    entryType?: 'lesson' | 'exam' | 'homework' | 'message' | 'task';
    /** Only on entries the calendar builds from to-do tasks in the browser (`entryType: 'task'`). */
    task?: {
      listId: string;
      itemId: string;
      done: boolean;
      pending: boolean;
      /** Preview of a later repetition: it cannot be ticked off yet. */
      projected: boolean;
      assigneeIds: string[];
      /** The day of this entry (YYYY-MM-DD). */
      date: string;
      /** Ticked off per day (repeating task without points or approval), any day, also later ones. */
      perDay: boolean;
      /** A repeating task: its entries are never reopened as a whole. */
      recurring: boolean;
    };
    subject?: string;
    teacher?: string;
    room?: string;
    className?: string;
    code?: 'cancelled' | 'irregular' | 'regular';
    substText?: string;
    info?: string;
    lsText?: string;
    activityType?: string;
    examType?: string;
    grade?: string;
    originalTeacher?: string;
    originalRoom?: string;
    /** Google: the series this single occurrence belongs to (Google's own ID, not prefixed). */
    recurringEventId?: string;
  };
}

export type WebUntisEndpointStatus = 'ok' | 'forbidden' | 'unavailable';

export interface WebUntisHomeworkItem {
  id: string;
  sourceId: string;
  sourceName: string;
  subject: string;
  text: string;
  remark?: string;
  teachers: string[];
  /** YYYY-MM-DD when assigned */
  date?: string;
  /** YYYY-MM-DD due date */
  dueDate: string;
  completed: boolean;
}

export interface WebUntisExamItem {
  id: string;
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD */
  examDate: string;
  /** HH:MM */
  startTime?: string;
  /** HH:MM */
  endTime?: string;
  subject: string;
  examType?: string;
  name?: string;
  text?: string;
  rooms: string[];
  teachers: string[];
  classes: string[];
  grade?: string;
}

export interface WebUntisMessageItem {
  id: string;
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD */
  date: string;
  sentDateTime?: string;
  subject: string;
  body: string;
  sender?: string;
  recipients?: string[];
  unread: boolean;
  isReadConfirmation?: boolean;
  direction?: 'incoming' | 'sent';
  /** Dates (YYYY-MM-DD) referenced inside the message subject/body */
  targetDates: string[];
}

export interface WebUntisHolidayItem {
  id: string;
  name: string;
  longName?: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
}

export interface WebUntisClassServiceItem {
  id: string;
  sourceId: string;
  sourceName: string;
  duty: string;
  studentName: string;
  isOwnStudent: boolean;
  className?: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
  text?: string;
}

export interface WebUntisExemptionItem {
  id: string;
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
  startTime?: string;
  endTime?: string;
  subject?: string;
  reason?: string;
  text?: string;
}

export interface WebUntisNewsItem {
  id: string;
  subject: string;
  text: string;
}

export interface WebUntisAbsenceItem {
  id: string;
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
  /** HH:MM */
  startTime?: string;
  /** HH:MM */
  endTime?: string;
  reason?: string;
  text?: string;
  excuseStatus?: string;
  excuseText?: string;
  isExcused?: boolean;
  /** True when entry represents a tardiness / Verspätung */
  isLate: boolean;
  studentName?: string;
  createdBy?: string;
}

export interface WebUntisClassbookEntry {
  id: string;
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time?: string;
  category?: string;
  reason?: string;
  text: string;
  subject?: string;
  teacher?: string;
  studentName?: string;
}

export interface WebUntisSourceExtras {
  sourceId: string;
  sourceName: string;
  syncedAt: string;
  rangeStart: string;
  rangeEnd: string;
  /** Student's class name (e.g. "9d") */
  className?: string;
  /** Full names of class teachers (Klassenlehrer) */
  classTeachers?: string[];
  /** ISO timestamp when school last updated/imported the timetable */
  latestImportTime?: string;
  homeworks: WebUntisHomeworkItem[];
  exams: WebUntisExamItem[];
  messages: WebUntisMessageItem[];
  sentMessages?: WebUntisMessageItem[];
  absences: WebUntisAbsenceItem[];
  classbookEntries: WebUntisClassbookEntry[];
  holidays?: WebUntisHolidayItem[];
  classServices?: WebUntisClassServiceItem[];
  exemptions?: WebUntisExemptionItem[];
  newsOfDay?: WebUntisNewsItem[];
  systemMessage?: string;
  capabilities: {
    homeworks: WebUntisEndpointStatus;
    exams: WebUntisEndpointStatus;
    messages: WebUntisEndpointStatus;
    absences: WebUntisEndpointStatus;
    classbook: WebUntisEndpointStatus;
  };
}

export type AutomationTriggerType =
  | 'webuntis_cancelled'
  | 'device_presence_online'
  | 'device_presence_offline'
  | 'sensor_above'
  | 'sensor_below'
  | 'calendar_upcoming';

export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  triggerType: AutomationTriggerType;
  triggerTarget?: string; // MAC address, entity ID, or minutes
  threshold?: number;
  actionEntityId?: string;
  actionType: SmartHomeActionType | 'notify';
  actionValue?: number;
  lastTriggered?: string;
  lastResult?: string;
}

export interface AutomationLogEntry {
  id: string;
  ruleId: string;
  ruleName: string;
  timestamp: string;
  status: 'triggered' | 'skipped' | 'error';
  message: string;
}

export interface TelemetryPoint {
  ts: string;
  onlineDevices: number;
  avgLatencyMs: number;
  powerDrawW: number;
  solarGenW: number;
  indoorTempC?: number;
  co2Ppm?: number;
}

export interface WeatherSettings {
  enabled: boolean;
  locationName: string;
  latitude: number;
  longitude: number;
  units: 'C' | 'F';
}

export type WeatherIconKind = 'sun' | 'partly_cloudy' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';

export interface WeatherHourlyPoint {
  time: string;
  temp: number;
  feelsLike?: number;
  precipProb: number;
  precipMm: number;
  windKmh: number;
  uvIndex?: number;
  isDay?: boolean;
  condition: string;
  conditionDe?: string;
  icon: WeatherIconKind;
}

export interface WeatherDailyPoint {
  date: string;
  minTemp: number;
  maxTemp: number;
  precipProb: number;
  precipSumMm?: number;
  condition: string;
  conditionDe?: string;
  icon: WeatherIconKind;
  sunrise?: string;
  sunset?: string;
  daylightHours?: number;
  sunshineHours?: number;
  uvIndexMax?: number;
  windMaxKmh?: number;
  windGustsMaxKmh?: number;
  windDirectionLabel?: string;
}

export interface WeatherAirQuality {
  europeanAqi?: number;
  aqiCategory?: 'good' | 'fair' | 'moderate' | 'poor' | 'very_poor';
  pm25?: number;
  pm10?: number;
  no2?: number;
  ozone?: number;
  pollen?: {
    alder?: number;
    birch?: number;
    grass?: number;
    mugwort?: number;
    olive?: number;
    ragweed?: number;
  };
}

export interface WeatherAdvisory {
  level: 'info' | 'warn';
  kind: 'rain' | 'wind' | 'frost' | 'heat' | 'uv' | 'air' | 'pollen' | 'fog';
  textDe: string;
  textEn: string;
}

export interface WeatherForecastData {
  locationName: string;
  units: 'C' | 'F';
  updatedAt: string;
  current: {
    temp: number;
    feelsLike: number;
    humidity: number;
    windKmh: number;
    condition: string;
    conditionDe?: string;
    icon: WeatherIconKind;
    weatherCode?: number;
    isDay?: boolean;
    dewPoint?: number;
    pressureHpa?: number;
    cloudCoverPct?: number;
    windDirectionDeg?: number;
    windDirectionLabel?: string;
    windGustsKmh?: number;
    precipitationMm?: number;
    visibilityKm?: number;
    uvIndex?: number;
  };
  sun?: {
    sunrise: string;
    sunset: string;
    daylightMinutes: number;
    sunshineHours?: number;
    progressPct: number;
    isDaylight: boolean;
  };
  hourly?: WeatherHourlyPoint[];
  daily: WeatherDailyPoint[];
  airQuality?: WeatherAirQuality;
  advisories?: WeatherAdvisory[];
}

export type AppLanguage = 'de' | 'en';

export type WidgetSize = 'sm' | 'md' | 'lg';

export type KioskModuleId =
  | 'weather'
  | 'rooms'
  | 'scenes'
  | 'climate'
  | 'calendars'
  | 'timetables'
  | 'meals'
  | 'shopping'
  | 'transit'
  | 'media'
  | 'todos'
  | 'dashboards'
  | 'smarthome';

export interface KioskModuleConfig {
  id: KioskModuleId;
  visible: boolean;
  /** Legacy 1|2 supported; 1=small(4/12), 2=medium(6/12), 3=large(12/12). */
  colSpan: 1 | 2 | 3;
  size?: WidgetSize;
}

export type KioskMediaDisplayMode = 'custom' | 'default' | 'mixed';

export interface KioskMediaItem {
  id: string;
  filename: string;
  name: string;
  /** true = "Rahmen an" (visible in active kiosk rotation pool), false = "Rahmen aus" (hidden, kept for re-enabling). */
  frameEnabled: boolean;
  order: number;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  url: string;
}

export interface KioskSleepSchedule {
  enabled: boolean;
  /** Start time in 24h HH:MM format (e.g. "23:00"). */
  startTime: string;
  /** End time in 24h HH:MM format (e.g. "06:00"). */
  endTime: string;
  /** Optional separate schedule for Saturday and Sunday. */
  weekendSeparate?: boolean;
  weekendStartTime?: string;
  weekendEndTime?: string;
  /** Grace period in minutes after waking via touch/key before sleep mode re-engages (default: 5). */
  wakeGraceMinutes?: number;
}

export type MediaBackgroundMode = 'mini_player' | 'background_only' | 'stop_on_leave';
export type DesignPreset = 'card_board' | 'swiss_grid' | 'classic';
export type ColorMode = 'system' | 'light' | 'dark';
export type NavLayout = 'top' | 'left';

export interface ProfileOverviewLayout {
  order: string[];
  hidden: string[];
  sizes?: Record<string, WidgetSize>;
}

export interface DashboardPrefs {
  hiddenServiceIds: string[];
  showOnlyPinnedServices: boolean;
  visibleCalendarIds: string[];
  language?: AppLanguage;
  activeProfileId?: string;
  adminPin?: string;
  adminPasswordHash?: string;
  /** Salted scrypt hash of the optional admin PIN (4-8 digits); alternative to the password. Never sent to clients. */
  adminPinHash?: string;
  /** Auto-logout minutes for Administration profile on inactivity (default: 60, 0 = disabled) */
  adminAutoLogoutMinutes?: number;
  overviewOrder?: string[];
  profileOverviewLayouts?: Record<string, ProfileOverviewLayout>;
  kioskLayout?: KioskModuleConfig[];
  kioskHiddenRooms?: string[];
  /** Minutes of inactivity before the screensaver kiosk activates automatically (0 = disabled). */
  kioskIdleMinutes?: number;
  /** Optional custom background image URL for the screensaver kiosk mode (fallback when no custom images are active). */
  kioskBackgroundUrl?: string;
  /** Slideshow rotation interval in seconds for the screensaver kiosk (default: 30, 5..3600). */
  kioskRotationIntervalSec?: number;
  /** Source pool for the screensaver kiosk background: custom uploaded images, default ambient motifs, or mixed. */
  kioskDisplayMode?: KioskMediaDisplayMode;
  /** Optional scheduled sleep mode (deep-black screen-off overlay) for the kiosk/wall display. */
  kioskSleepSchedule?: KioskSleepSchedule;
  /** Optional raw-room names hidden from the Dashboard Rooms widget */
  hiddenDashboardRooms?: string[];
  /** Optional raw-room -> display-name/merge-target overrides for Dashboard Rooms */
  roomNameAliases?: Record<string, string>;
  mediaBackgroundMode?: MediaBackgroundMode;
  designPreset?: DesignPreset;
  colorMode?: ColorMode;
  navLayout?: NavLayout;
  hiddenDeviceCategories?: DeviceCategory[];
  mediaAccounts?: {
    spotifyConnected?: boolean;
    spotifyProvider?: 'spotify' | 'google' | 'apple' | 'facebook';
    youtubeConnected?: boolean;
  };
}

export type FamilyRole = 'admin' | 'parent' | 'member';

export type ProfileModuleKey =
  | 'calendars'
  | 'timetables'
  | 'todos'
  | 'shopping'
  | 'inventory'
  | 'meals'
  | 'media'
  | 'smarthome'
  | 'security'
  | 'cameras'
  | 'transit'
  | 'services';

export interface ProfileAdminOverrides {
  /** Modules explicitly locked/disabled by Admin (cannot be enabled by profile owner) */
  lockedModules?: ProfileModuleKey[];
  /** Modules explicitly required/enforced by Admin (cannot be hidden by profile owner) */
  enforcedModules?: ProfileModuleKey[];
  /** Calendar IDs enforced by Admin (always included, cannot be removed by profile owner) */
  enforcedCalendarIds?: string[];
  /** To-Do list IDs enforced by Admin (always included, cannot be removed by profile owner) */
  enforcedTodoListIds?: string[];
  /** Explicitly lock camera access regardless of any other preference */
  lockCameraAccess?: boolean;
}

export type ProfileCalendarView = 'week' | 'five_day' | 'month' | 'profiles' | 'day' | 'agenda';

export type ProfileWebUntisView = 'week_matrix' | 'profiles' | 'day';

export type ProfileTodoView = 'board' | 'list' | 'week' | 'month';

export interface ProfileUserPreferences {
  /** Modules the profile owner chose to hide (only applies to Admin-allowed, non-enforced modules) */
  hiddenModules?: ProfileModuleKey[];
  /** Optional default layout mode in CalendarsView for this profile */
  defaultCalendarView?: ProfileCalendarView;
  /** Optional default layout mode in TimetablesView (WebUntis) for this profile */
  defaultWebUntisView?: ProfileWebUntisView;
  /** Optional default layout mode in TodoListsView for this profile */
  defaultTodoView?: ProfileTodoView;
}

export interface FamilyPermissions {
  canAccessAdmin: boolean;
  canExitKiosk: boolean;
  canManageProfiles: boolean;
  canManageSmartHome: boolean;
  canEditMeals: boolean;
  canEditShopping: boolean;
  canEditTodos: boolean;
  /** Edit household pantry (`inventory.json`) & product catalog. Defaults to `canEditShopping` when missing. */
  canEditInventory?: boolean;
  /** Fine-grained module visibility flags (strictly hidden when false) */
  /** Category Sicherheit: parent right of canViewCameras. Missing = follows canViewCameras (legacy). */
  canViewSecurity?: boolean;
  canViewCameras?: boolean;
  canManageSettings?: boolean;
  allowedCameraIds?: string[];
  /** Smart Home rooms a member may see and switch (shown names); missing or empty = none */
  allowedSmartHomeRooms?: string[];
  canUseMedia?: boolean;
  canViewServices?: boolean;
  canViewCalendars?: boolean;
  canViewTimetables?: boolean;
  canViewTodos?: boolean;
  canViewShopping?: boolean;
  canViewInventory?: boolean;
  canViewMeals?: boolean;
  canViewTransit?: boolean;
  /** Delegatable by Admin (default true for parent): manage member profiles */
  canManageMembers?: boolean;
}

export interface FamilyProfilePersonalSettings {
  spotifyUrl?: string;
  spotifyLabel?: string;
  youtubeUrl?: string;
  youtubeLabel?: string;
  spotifyConnected?: boolean;
  spotifyProvider?: 'spotify' | 'google' | 'apple' | 'facebook';
  spotifyClientId?: string;
  /** Stored server-side only; stripped by sanitizeProfileForClient */
  spotifyClientSecret?: string;
  /** Safe client flag indicating a per-profile Spotify Client Secret is stored */
  hasSpotifyClientSecret?: boolean;
  /** Safe client flag indicating Spotify OAuth library authorization (refresh/access token) is stored */
  hasSpotifyLibraryAuth?: boolean;
  /** Stored server-side only; stripped by sanitizeProfileForClient */
  spotifyAccessToken?: string;
  /** Stored server-side only; stripped by sanitizeProfileForClient */
  spotifyRefreshToken?: string;
  spotifyTokenExpiry?: number;
  spotifyDisplayName?: string;
  /** Space-separated OAuth scopes granted by Spotify */
  spotifyScopes?: string;
  /** Safe client flag indicating Web Playback SDK scopes (streaming + playback state/modify) are granted */
  hasSpotifyStreamingScope?: boolean;
  youtubeConnected?: boolean;
  homeTransitStop?: TransitStopConfig | null;
}

export interface FamilyProfile {
  id: string;
  name: string;
  displayName: string;
  avatar?: string;
  initials?: string;
  color: string;
  /** Optional relative URL to a per-profile circular avatar photo stored under data/profile-avatars/ */
  avatarImageUrl?: string;
  /** Optional relative URL to a per-profile background photo stored under data/profile-backgrounds/ */
  backgroundImageUrl?: string;
  role: FamilyRole;
  /** Stored only server-side as SHA-256 hash; never returned to clients. */
  pinHash?: string;
  /** Client-facing indicator whether a 4-digit PIN is configured. */
  hasPin?: boolean;
  permissions: FamilyPermissions;
  assignedCalendarIds: string[];
  assignedTimetableIds: string[];
  assignedTodoListIds: string[];
  mealWishes: string[];
  personalSettings?: FamilyProfilePersonalSettings;
  /** Admin-enforced locks/requirements that always override parentOverrides & userPreferences */
  adminOverrides?: ProfileAdminOverrides;
  /** Parent-enforced locks/requirements on member profiles (cannot override adminOverrides) */
  parentOverrides?: ProfileAdminOverrides;
  /** Profile owner's own visibility preferences (clamped within Admin/Parent-allowed modules) */
  userPreferences?: ProfileUserPreferences;
  createdAt?: string;
  updatedAt?: string;
}

export interface FamilyProfilePayload {
  name: string;
  displayName?: string;
  avatar?: string;
  initials?: string;
  color: string;
  /** Optional relative URL to a per-profile circular avatar photo stored under data/profile-avatars/ */
  avatarImageUrl?: string;
  /** Optional relative URL to a per-profile background photo stored under data/profile-backgrounds/ */
  backgroundImageUrl?: string;
  role: FamilyRole;
  /** Optional 4-digit PIN to set/update; pass '' to remove existing PIN, omit to keep unchanged. */
  pin?: string;
  permissions: FamilyPermissions;
  assignedCalendarIds: string[];
  assignedTimetableIds: string[];
  assignedTodoListIds: string[];
  /** Admin-only bidirectional sync: individual task IDs assigned to this profile via item.assignedUserIds */
  assignedTaskIds?: string[];
  /** Admin-only flag to apply `assignedTaskIds` onto todoLists[*].items[*].assignedUserIds */
  syncTodoAssignments?: boolean;
  mealWishes: string[];
  personalSettings?: FamilyProfilePersonalSettings;
  adminOverrides?: ProfileAdminOverrides;
  parentOverrides?: ProfileAdminOverrides;
  userPreferences?: ProfileUserPreferences;
}

export interface StructuredIngredient {
  raw: string;
  rawText?: string;
  name: string;
  normalizedKey: string;
  amount: number | null;
  unit: InventoryUnit | null;
}

export interface MealRecipe {
  id?: string;
  title: string;
  sourceType?: 'local' | 'chefkoch';
  sourceUrl?: string;
  ingredients: string[];
  structuredIngredients?: StructuredIngredient[];
  instructions: string;
  servings?: string;
  prepTime?: string;
  url?: string;
  imageUrl?: string;
  tags?: string[];
  createdByProfileId?: string;
  createdByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MealDayPlan {
  id?: string;
  day: string;
  breakfast: string;
  lunch: string;
  dinner: string;
  ingredients: string[];
  recipeUrl?: string;
  recipes?: Partial<Record<'breakfast' | 'lunch' | 'dinner', MealRecipe>>;
}

export interface ChefkochRecipe {
  id: string;
  title: string;
  subtitle?: string;
  url: string;
  imageUrl?: string;
  structuredIngredients?: StructuredIngredient[];
  servings?: string;
  prepTime?: string;
  rating?: number;
  ingredients: string[];
  instructions?: string;
}

export type BringAuthProvider = 'email' | 'apple' | 'google' | 'facebook' | 'token';

export interface BringSettings {
  enabled: boolean;
  email: string;
  password?: string;
  authProvider?: BringAuthProvider;
  accessToken?: string;
  refreshToken?: string;
  createdByProfileId?: string;
  createdByName?: string;
  userUuid?: string;
  listUuid?: string;
  listName?: string;
}

export type ShoppingCategory =
  | 'Produce'
  | 'Dairy'
  | 'Bakery'
  | 'Meat'
  | 'Pantry'
  | 'Frozen'
  | 'Drinks'
  | 'Household'
  | 'Other';

/** Item a child (`member`) profile asks for; not on the household list until a parent or admin approves it. */
export interface ShoppingSuggestion {
  id: string;
  name: string;
  quantity?: string;
  /** Set when picked from the food catalog; otherwise inferred from the name on approval. */
  category?: ShoppingCategory;
  profileId: string;
  profileName: string;
  createdAt: string;
}

/** What a parent or admin decided about a child's suggestion; kept for a while as feedback. */
export interface ShoppingSuggestionDecision {
  /** Id of the decided suggestion. */
  id: string;
  /** The name the child suggested. */
  name: string;
  /** Set when it was approved under another name. */
  listedAs?: string;
  profileId: string;
  status: 'approved' | 'rejected';
  at: string;
  byName: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity?: string;
  category: ShoppingCategory;
  checked: boolean;
  addedAt: string;
  /** Flag-based Bring! sync state (false for newly created OneHome items, true once synced with Bring!) */
  syncedWithBring?: boolean;
  /** Normalized comparison key (name + specification) for Bring! reconciliation */
  bringItemKey?: string;
  /** Legacy alias kept optional for seamless migration */
  bringSynced?: boolean;
  createdByProfileId?: string;
  createdByName?: string;
}

export type InventoryTrackingMode = 'quantity' | 'staple';

export type InventoryBaseUnit = 'g' | 'kg' | 'ml' | 'l' | 'Stk.';

export type InventoryPackageUnit =
  | 'Packung'
  | 'Sack'
  | 'Netz'
  | 'Beutel'
  | 'Dose'
  | 'Glas'
  | 'Flasche'
  | 'Bund'
  | 'Kasten';

export type InventoryUnit = InventoryBaseUnit | InventoryPackageUnit | 'Stück';

export interface PackageVariant {
  label?: string;
  packageUnit?: InventoryPackageUnit;
  packageContentAmount: number;
  packageContentUnit: InventoryBaseUnit;
}

export type InventoryLocation =
  | 'Kühlschrank'
  | 'Gefrierfach'
  | 'Vorratsschrank'
  | 'Gewürze & Basics';

export type InventoryShelfLifeClass = 'fresh_5d' | 'chilled_14d' | 'eggs_28d' | 'stable';

export interface ProductCatalogEntry {
  id: string;
  name: string;
  normalizedKey: string;
  defaultUnit: InventoryUnit;
  /** Standard base-unit content per package (e.g. 10 Stk., 2.5 kg) for container units */
  packageContentAmount?: number;
  packageContentUnit?: InventoryBaseUnit;
  /** Optional freely editable package size variants (e.g. 10er/18er Packung, 2.5/5 kg Sack) */
  packageVariants?: PackageVariant[];
  defaultLocation: InventoryLocation;
  defaultShelfLifeClass: InventoryShelfLifeClass;
  trackingMode: InventoryTrackingMode;
  category?: ShoppingCategory;
  createdByProfileId?: string;
  createdByName?: string;
  updatedAt?: string;
}

export interface PantryItem {
  id: string;
  name: string;
  normalizedKey: string;
  trackingMode: InventoryTrackingMode;
  quantity: number;
  unit: InventoryUnit;
  inStock: boolean;
  location: InventoryLocation;
  shelfLifeClass: InventoryShelfLifeClass;
  lastPurchasedAt: string;
  minQuantity?: number;
  createdByProfileId?: string;
  createdByName?: string;
  updatedAt?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  quantity?: string;
  category: ShoppingCategory;
  purchasedAt: string;
  source: 'bring' | 'onehome';
  purchasedByName?: string;
}

export interface MediaPreset {
  id: string;
  kind: 'radio' | 'spotify' | 'youtube';
  title: string;
  subtitle?: string;
  url: string;
  /** Optional owner profile ID; omitted/empty means shared family favorite. */
  profileId?: string;
  createdByProfileId?: string;
  createdByName?: string;
}

export type TodoCategory = 'household' | 'kitchen' | 'school' | 'personal' | 'special';
export type TodoTimeOfDay = 'morning' | 'anytime' | 'evening';
export type TodoRecurrence = 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom' | 'bonus';
export type TodoTaskStatus = 'open' | 'pending_approval' | 'done';

export type TodoAssignmentMode = 'individual' | 'first_wins';

export interface TodoUserCompletion {
  status: TodoTaskStatus;
  completedAt?: string;
  completedByName?: string;
  approvedByProfileId?: string;
  approvedAt?: string;
  /** Finished "without points": nobody has been paid for this share, so it stays payable. */
  unpaid?: boolean;
}

/** Server-written state of one member's latest hand-in; clients cannot set it. */
export interface TodoReview {
  status: 'submitted' | 'approved' | 'rejected';
  at: string;
  byName: string;
}

/** Where an imported task comes from, with the source values of the last sync; server-written. */
export interface TodoHomeworkOrigin {
  kind: 'webuntis-homework';
  sourceId: string;
  sourceName: string;
  homeworkId: string;
  subject: string;
  title: string;
  notes: string;
  dueDate: string;
  completed: boolean;
  assignedIds: string[];
}

export interface TodoItem {
  id: string;
  /** Set only by the homework sync; `PUT /api/hub` keeps the stored value */
  origin?: TodoHomeworkOrigin;
  reviews?: Record<string, TodoReview>;
  title: string;
  done: boolean;
  status?: TodoTaskStatus;
  priority?: 'low' | 'normal' | 'high';
  category?: TodoCategory;
  /** Optional time-of-day bucket for grouping in the Family Board view */
  timeOfDay?: TodoTimeOfDay;
  points?: number;
  recurrence?: TodoRecurrence;
  /** Weekdays 0 (Sun) .. 6 (Sat) when recurrence === 'weekly' */
  recurrenceDays?: number[];
  /** Custom interval in days (>= 1) when recurrence === 'custom' */
  recurrenceIntervalDays?: number;
  /** Legacy single assignee (kept synced when assignedUserIds has 1 entry) */
  assignedToProfileId?: string;
  /** Multi-assignee profile IDs (empty/undefined = All / open to everyone) */
  assignedUserIds?: string[];
  /**
   * Server-written: a rejected daily/weekly open-to-all task stays with this member only until the
   * next scheduled reset. `since` is the YYYY-MM-DD of the latest rejection.
   */
  temporaryAssignee?: { profileId: string; since: string };
  /**
   * Server-written: the cycle already paid out, per profile ('individual' mode) or under '*'.
   * Keeps a reopened and re-completed task from paying twice (see `rewardCycleKey`).
   */
  awards?: Record<string, string>;
  /**
   * Server-written: occurrences of a repeating task ticked off one by one in the calendar (key = day,
   * YYYY-MM-DD). Independent of done, the due date and the points; PUT /api/hub never takes it.
   */
  occurrenceDone?: Record<string, { at: string; byProfileId?: string; byName?: string }>;
  /**
   * 'individual' (default for multiple assignees): each assigned member completes independently via completionsByUser.
   * 'first_wins': first assigned member to complete finishes the task for everyone and receives the coins.
   */
  assignmentMode?: TodoAssignmentMode;
  /** Per-member status map for 'individual' multi-assignee tasks */
  completionsByUser?: Record<string, TodoUserCompletion>;
  /** Four-eyes approval: member marks pending_approval; parent/admin approves & awards points */
  requiresApproval?: boolean;
  /** Optional target chest progress hint */
  linkedChestId?: string;
  /** Optional special task that directly unlocks a bonus chest upon completion/approval */
  unlocksBonusChestId?: string;
  completedByProfileId?: string;
  completedByName?: string;
  completedAt?: string;
  approvedByProfileId?: string;
  approvedAt?: string;
  /** YYYY-MM-DD of the last auto-reset for recurring tasks */
  lastResetDate?: string;
  dueDate?: string;
  notes?: string;
  createdAt: string;
  createdByProfileId?: string;
  createdByName?: string;
}

export interface TodoList {
  id: string;
  name: string;
  color: string;
  items: TodoItem[];
  /** Profile that created the list; set by the server on creation, never taken from a client payload. */
  createdByProfileId?: string;
}

export type RewardRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type ChestTier = 'bronze' | 'silver' | 'gold' | 'streak';

export interface TreasureChestConfig {
  id: string;
  name: string;
  description?: string;
  tier: ChestTier;
  cost: number;
  active: boolean;
  icon?: string;
  accentColor?: string;
}

export interface RewardPoolItem {
  id: string;
  title: string;
  description?: string;
  icon?: string;
  rarity: RewardRarity;
  /** Relative draw weight inside assigned chests (e.g. 1..100) */
  weight: number;
  /** IDs of treasure chests that can draw this reward */
  chestIds: string[];
  /** Allow direct purchase without randomness */
  directRedeemEnabled?: boolean;
  directCost?: number;
  /** Optional remaining stock (null/undefined = unlimited) */
  stock?: number | null;
  /** Optional cooldown per member in hours (null/undefined = none) */
  cooldownHours?: number | null;
  active: boolean;
}

export interface StreakRuleConfig {
  enabled: boolean;
  /** Default 5 consecutive days */
  requiredDays: number;
  /** Chest ID automatically awarded when reaching requiredDays */
  bonusChestId: string;
  /** If true, tracks daily tasks; if false, any completed task counts for the day */
  onlyDailyTasks: boolean;
}

export interface MemberRewardAccount {
  profileId: string;
  points: number;
  currentStreak: number;
  longestStreak: number;
  /** YYYY-MM-DD of the latest day counted toward the streak */
  lastCompletedDate?: string;
  /** Deduplication key (e.g. "2026-12-08:5") to prevent double bonus grants */
  lastStreakBonusCycleKey?: string;
  /** Recent YYYY-MM-DD dates counted toward streaks (max 60) */
  completedDaysHistory: string[];
}

export interface MemberVoucher {
  id: string;
  profileId: string;
  rewardId: string;
  title: string;
  description?: string;
  icon?: string;
  rarity?: RewardRarity;
  source: 'chest' | 'streak_chest' | 'direct' | 'task_bonus';
  chestName?: string;
  wonAt: string;
  redeemed: boolean;
  redeemedAt?: string;
  redeemedByProfileId?: string;
  redeemedByName?: string;
}

export interface MemberBonusChest {
  id: string;
  profileId: string;
  chestId: string;
  chestName: string;
  reason: string;
  grantedAt: string;
  opened: boolean;
  openedAt?: string;
  wonVoucherId?: string;
}

export interface PointsLedgerEntry {
  id: string;
  profileId: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  source: 'task' | 'chest' | 'direct_reward' | 'streak_bonus' | 'manual_adjustment';
  taskId?: string;
  chestId?: string;
  rewardId?: string;
  createdAt: string;
  actorProfileId?: string;
  actorName?: string;
}

export interface RewardsStoreData {
  version: 1;
  updatedAt: string;
  chests: TreasureChestConfig[];
  rewards: RewardPoolItem[];
  streakRule: StreakRuleConfig;
  accounts: Record<string, MemberRewardAccount>;
  vouchers: MemberVoucher[];
  bonusChests: MemberBonusChest[];
  ledger: PointsLedgerEntry[];
}

export interface TodoTaskTemplate {
  id: string;
  titleDe: string;
  titleEn: string;
  category: TodoCategory;
  points: number;
  recurrence: TodoRecurrence;
  recurrenceDays?: number[];
  recurrenceIntervalDays?: number;
  requiresApproval?: boolean;
  linkedChestId?: string;
}

export interface MealCalendarEntry {
  breakfast: string;
  lunch: string;
  dinner: string;
  ingredients: string[];
  recipeUrl?: string;
  requestedByProfileId?: string;
  recipes?: Partial<Record<'breakfast' | 'lunch' | 'dinner', MealRecipe>>;
  /** Tracks which planned slots in the weekly meal plan have been cooked (entry stays in plan!) */
  cookedSlots?: Partial<Record<'breakfast' | 'lunch' | 'dinner', boolean>>;
}

export interface ManualNetworkDevice {
  id: string;
  name: string;
  ip: string;
  mac?: string;
  category: DeviceCategory;
  addedAt: string;
}

export interface KnownNetworkDeviceRecord {
  id: string;
  ip: string;
  mac?: string;
  hostname?: string;
  vendor?: string;
  category: DeviceCategory;
  lastSeen: string;
}

export interface HubData {
  mealPlan: MealDayPlan[];
  mealCalendar?: Record<string, MealCalendarEntry>;
  savedRecipes?: MealRecipe[];
  shoppingList: ShoppingItem[];
  /** Purchased items automatically booked into household stock / inventory */
  inventory?: InventoryItem[];
  mediaPresets: MediaPreset[];
  todoLists: TodoList[];
  familyProfiles?: FamilyProfile[];
  manualDevices?: ManualNetworkDevice[];
  knownDevices?: Record<string, KnownNetworkDeviceRecord>;
  /** Legacy field cleared automatically so deleted devices can be re-discovered */
  deletedDeviceIds?: string[];
  /** Explicitly ignored/permanently hidden devices (only set via Ignore action, never on Delete) */
  ignoredDeviceIds?: string[];
}

export type DebugLogLevel = 'info' | 'warn' | 'error';

export interface DebugLogEntry {
  id: string;
  ts: string;
  level: DebugLogLevel;
  scope: string;
  message: string;
  details?: string;
}

export interface SpotifySettings {
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  refreshToken?: string;
  createdByProfileId?: string;
  createdByName?: string;
  tokenExpiry?: number;
  displayName?: string;
}

export interface YouTubeSettings {
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  refreshToken?: string;
  createdByProfileId?: string;
  createdByName?: string;
  tokenExpiry?: number;
  channelTitle?: string;
}

export interface MediaSearchResult {
  id: string;
  kind: 'radio' | 'spotify' | 'youtube';
  title: string;
  subtitle?: string;
  url: string;
  artwork?: string;
}

export interface MediaLibrarySection {
  id: string;
  title: string;
  items: MediaSearchResult[];
}

export interface MediaLibraryNormalizedItem {
  id: string;
  name: string;
  uri: string;
  type: 'playlist' | 'album' | 'track';
  subtitle: string;
  imageUrl: string;
  url: string;
}

export interface SpotifyTrackItem {
  id: string;
  uri: string;
  name: string;
  artists: string;
  albumName?: string;
  durationMs: number;
  artwork?: string;
  url: string;
}

export interface SpotifyContextResponse {
  ok: boolean;
  title?: string;
  subtitle?: string;
  artwork?: string;
  uri?: string;
  tracks: SpotifyTrackItem[];
  error?: string;
}

export interface MediaLibraryResponse {
  ok: boolean;
  connected: boolean;
  configured?: boolean;
  needsUserAuth?: boolean;
  accountName?: string;
  accountAvatar?: string;
  insufficientScope?: boolean;
  sections: MediaLibrarySection[];
  items?: MediaLibraryNormalizedItem[];
  notice?: string;
  error?: string;
  errorMessage?: string;
}

export type TransitChannelPlatform = 'bluesky' | 'mastodon' | 'x' | 'instagram';
export type SocialPlatform = TransitChannelPlatform | 'bvg_api';
export type TransitMode = 'sbahn' | 'ubahn' | 'tram' | 'bus' | 'regio' | 'ferry' | 'other';
export type TransitSeverity = 'disruption' | 'delay' | 'construction' | 'info';

export interface TransitStopConfig {
  id: string;
  name: string;
}

export interface BvgApiSettings {
  enabled: boolean;
  baseUrl?: string;
  stops: TransitStopConfig[];
  durationMinutes?: number;
}

export interface TransitSocialChannel {
  id: string;
  platform: TransitChannelPlatform;
  handle: string;
  label: string;
  operator?: string;
  region?: string;
  enabled: boolean;
  rssBridgeUrl?: string;
}

export interface TransitFilterConfig {
  minRelevanceScore: number;
  includeKeywords: string[];
  excludeKeywords: string[];
  maxAgeHours: number;
}

export interface TransitSocialSettings {
  enabled: boolean;
  channels: TransitSocialChannel[];
  filter: TransitFilterConfig;
  bvgApi?: BvgApiSettings;
  xBearerToken?: string;
  instagramAccessToken?: string;
  nitterInstanceUrl?: string;
}

export interface TransitDeparture {
  id: string;
  stopId: string;
  stopName: string;
  line: string;
  mode: TransitMode;
  direction: string;
  when: string;
  plannedWhen?: string;
  delayMinutes: number;
  cancelled: boolean;
  platform?: string;
  remarks: string[];
}

export interface TransitAlert {
  id: string;
  channelId: string;
  channelLabel: string;
  handle: string;
  platform: SocialPlatform;
  publishedAt: string;
  summary: string;
  url: string;
  lines: string[];
  modes: TransitMode[];
  severity: TransitSeverity;
  relevanceScore: number;
  matchedKeywords: string[];
  fromCache?: boolean;
}

export interface TransitChannelStatus {
  channelId: string;
  channelLabel: string;
  handle: string;
  platform: SocialPlatform;
  status: 'ok' | 'cached' | 'rate_limited' | 'auth_required' | 'blocked' | 'error';
  fetchedCount: number;
  relevantCount: number;
  filteredOutCount: number;
  lastUpdated?: string;
  messageDe?: string;
  messageEn?: string;
}

export interface TransitFeedSnapshot {
  updatedAt: string;
  alerts: TransitAlert[];
  departures?: TransitDeparture[];
  channelStatuses: TransitChannelStatus[];
  stats: {
    totalScanned: number;
    relevantCount: number;
    filteredOutCount: number;
    activeChannels: number;
  };
}

export type CameraAccessMode = 'admin_only' | 'selected_profiles' | 'all_family';
export type CameraStreamQuality = 'sub' | 'main';

export interface CameraMotionConfig {
  enabled: boolean;
  /** 10 (wenig empfindlich) .. 100 (sehr empfindlich), Standard: 60 */
  sensitivity: number;
  /** Mindestabstand zwischen zwei Screenshots in Sekunden (Standard: 15) */
  cooldownSec: number;
  /** Prüfintervall in Sekunden (Standard: 2) */
  checkIntervalSec: number;
  /** Maximale Anzahl gespeicherter Motion-Screenshots pro Kamera (Standard: 50) */
  maxSnapshots: number;
}

export interface CameraConfig {
  id: string;
  name: string;
  room?: string;
  enabled: boolean;
  mainStreamUrl: string;
  subStreamUrl?: string;
  defaultQuality: CameraStreamQuality;
  accessMode: CameraAccessMode;
  allowedProfileIds: string[];
  showOnOverview: boolean;
  showInKiosk: boolean;
  allowRecording: boolean;
  segmentSeconds: number;
  motionDetection?: CameraMotionConfig;
}

export interface CameraSettings {
  enabled: boolean;
  ffmpegPath?: string;
  cameras: CameraConfig[];
}

export interface CameraRecordingItem {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

export interface CameraMotionSnapshotItem {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  scorePct?: number;
  url: string;
}

export interface CameraRuntimeInfo {
  config: CameraConfig;
  recording: boolean;
  recordingStartedAt?: string;
  recordingsCount: number;
  sharedStreamActive?: boolean;
  activeViewers?: number;
  activeQuality?: CameraStreamQuality;
  lastFrameAgeMs?: number;
  hasAudio?: boolean;
  streamFormat?: 'fmp4' | 'mjpeg';
  motionActive?: boolean;
  motionCount?: number;
  lastMotionAt?: string;
  lastMotionScorePct?: number;
}

export interface IntegrationSettings {
  /** Incremented when the schema changes so imports can warn on mismatch. */
  schemaVersion?: number;
  customSubnet?: string;
  autoScanIntervalSec: number;
  automationCooldownMin: number;
  scanPorts: number[];
  trustedMacs: string[];
  deviceOverrides?: Record<string, DeviceOverride>;
  /** Smart Home devices that report no room: entity id -> room chosen by an admin (aliases live in dashboardPrefs.roomNameAliases) */
  roomlessDeviceRooms?: Record<string, string>;
  /** IANA zone of the household (e.g. "America/New_York"); empty = system zone of the server, else the device zone. */
  timeZone?: string;
  /** Read-only, never stored: valid TZ of the server, sent to clients as the fallback for 	imeZone. */
  systemTimeZone?: string;
  weather: WeatherSettings;
  dashboardPrefs: DashboardPrefs;
  spotify: SpotifySettings;
  youtube: YouTubeSettings;
  bring: BringSettings;
  transitSocial?: TransitSocialSettings;
  cameras?: CameraSettings;
  homeAssistant: {
    enabled: boolean;
    url: string;
    token: string;
  };
  hue: {
    enabled: boolean;
    bridgeIp: string;
    apiKey: string;
  };
  boschSmartHome: {
    enabled: boolean;
    controllerIp: string;
    systemPassword: string;
    clientId: string;
    clientName: string;
    clientCertPem?: string;
    clientKeyPem?: string;
    paired?: boolean;
  };
  fritzBox: {
    enabled: boolean;
    url: string;
  };
  zigbee2mqtt: {
    enabled: boolean;
    url: string;
  };
  /** Fully Kiosk wall display control. Server-owned: only `PUT /api/display/config` writes it; clients never get the password. */
  wallDisplay?: WallDisplaySettings;
  /** KI-Agent (off by default). geminiApiKey is a secret; non-admins get no agent block. */
  agent?: AgentSettings;
  customServices: Array<{
    id: string;
    name: string;
    url: string;
    kind: ServiceKind;
    tags: string[];
  }>;
  calendars: CalendarSource[];
  automations: AutomationRule[];
  /** Server-computed, read-only status flags (never persisted). Safe to expose to every client. */
  configuredSecrets?: ConfiguredSecretFlags;
}

/** Boolean "is this secret configured?" flags derived server-side from settings.json. */
export interface ConfiguredSecretFlags {
  hueApiKey: boolean;
  boschClientKeyPem: boolean;
  boschClientCertPem: boolean;
  boschSystemPassword: boolean;
  homeAssistantToken: boolean;
  spotifyClientSecret: boolean;
  youtubeClientSecret: boolean;
  bringPassword: boolean;
  bringAccessToken: boolean;
  bringRefreshToken: boolean;
  /** Bring! is enabled and has usable credentials (token or email+password). */
  bringConnected: boolean;
  transitXBearerToken: boolean;
  transitInstagramToken: boolean;
  /** Fully Kiosk remote admin password is set. */
  wallDisplayPassword: boolean;
  /** Gemini API key of the agent is set. */
  geminiKey?: boolean;
  /** Stored credentials per calendar source ID (admin sessions only; empty for everyone else). */
  calendars?: Record<string, CalendarSecretFlags>;
}

export interface CalendarSecretFlags {
  password: boolean;
  clientSecret: boolean;
  accessToken: boolean;
  refreshToken: boolean;
}

export interface ScanProgress {
  running: boolean;
  phase: string;
  percent: number;
  startedAt?: string;
  completedAt?: string;
  subnet?: string;
  localIp?: string;
  gatewayIp?: string;
  warnings: string[];
}

export interface FamilyCalendarBundle {
  calendarSources: CalendarSource[];
  calendarEvents: CalendarEvent[];
  webUntisData: WebUntisSourceExtras[];
}

export interface NetworkSnapshot {
  mode: 'live';
  scan: ScanProgress;
  devices: NetworkDevice[];
  smartHome: SmartHomeEntity[];
  hueScenes?: HueScene[];
  services: WebService[];
  calendarEvents: CalendarEvent[];
  calendarSources: CalendarSource[];
  webUntisData?: WebUntisSourceExtras[];
  /**
   * Household-wide enabled & visible calendars and WebUntis timetables for the "Alle" family view
   * and the screensaver kiosk. Only populated for authenticated sessions (never guests).
   */
  familyCalendarData?: FamilyCalendarBundle;
  automations: AutomationRule[];
  automationLogs: AutomationLogEntry[];
  history: TelemetryPoint[];
  stats: {
    totalDevices: number;
    onlineDevices: number;
    untrustedDevices: number;
    smartHomeCount: number;
    activeLights: number;
    powerDrawW: number;
    solarGenW: number;
    dashboardsCount: number;
    webServicesCount: number;
    upcomingEventsCount: number;
    avgLatencyMs: number;
  };
}


export type CleanupCategory = 'smarthome' | 'calendars' | 'transit' | 'profiles';

export interface CleanupAuditItem {
  id: string;
  category: CleanupCategory;
  kind: string;
  label: string;
  detail: string;
  targetId: string;
  parentId?: string;
  protected?: boolean;
}

export interface CleanupAuditResponse {
  ok: boolean;
  checkedAt: string;
  items: CleanupAuditItem[];
  counts: Record<CleanupCategory, number>;
}

export interface CleanupPurgeResult {
  ok: boolean;
  removedCount: number;
  skippedProtected: number;
  audit: CleanupAuditResponse;
}
