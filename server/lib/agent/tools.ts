/**
 * The agent's hands: every read and write goes through the same filters and rights as the HTTP routes.
 * The session decides what exists for the agent at all: the lists of rooms, stations, stops and calendars
 * in `scope` contain only what this session may address, and model output is matched against them.
 */
import { isValidHeatingTemperature, type AgentIntent, type AgentPendingActionView } from '../../../shared/agent.js';
import { resolveEffectiveProfileModules } from '../../../shared/profilePermissions.js';
import { resolveRooms, roomKey, type RoomConfig } from '../../../shared/roomName.js';
import { isTaskDueToday } from '../../../shared/todoSchedule.js';
import { dayKeyInZone, isValidTimeZone, resolveTimeZone, zonedLocalToUtcMs } from '../../../shared/timeZone.js';
import type {
  CalendarEvent,
  HueScene,
  SmartHomeActionRequest,
  SmartHomeEntity,
} from '../../../shared/types.js';
import type { AppContext } from '../../context.js';
import { filterHubForProfile, filterMediaPresetsForProfile, filterSnapshotForProfile } from '../../profileStore.js';
import { fetchStopDepartures, loadTransitCache } from '../../transitSocial.js';
import { fetchWeatherForecast } from '../../weather.js';
import { listWritableCalendars, type RequestSession } from '../calendarEvents.js';
import { findMention, normalizeText } from './intents.js';
import type { PendingActionStore } from './pendingActions.js';
import type { AgentToolbox, ToolOutcome } from './router.js';
import { reply, transitTemplate, type BriefingFacts, type TransitLine } from './templates.js';

export interface AgentToolDeps {
  performEntityActionOnSnapshot: (
    entityId: string,
    req: SmartHomeActionRequest
  ) => Promise<{ ok: boolean; newState?: string; error?: string }>;
  scheduleHueLiveRefresh: (delayMs?: number) => void;
  /** Same path as `POST /api/hue/scenes/:id/activate` (seed scenes are accepted without a bridge). */
  activateHueScene: (sceneId: string, groupId: string | undefined) => Promise<{ ok: boolean; error?: string }>;
  pending: PendingActionStore;
  now?: () => Date;
}

const MAX_TITLE = 200;
const DAY_MS = 86_400_000;

/** The household zone as every other server module resolves it. */
export function householdZone(ctx: AppContext): string {
  return resolveTimeZone(ctx.state.settings.timeZone, isValidTimeZone(process.env.TZ) ? process.env.TZ : undefined);
}

/** Matches a requested name against allowed names: exact room key first, then a unique "contains". */
function matchName(requested: string, allowed: string[]): string | null {
  const key = roomKey(requested);
  const exact = allowed.find((a) => roomKey(a) === key);
  if (exact) return exact;
  const mention = findMention(normalizeText(requested), allowed);
  if (mention) return mention;
  const n = normalizeText(requested);
  const partial = allowed.filter((a) => normalizeText(a).includes(n) || n.includes(normalizeText(a)));
  return n.length >= 3 && partial.length === 1 ? partial[0] : null;
}

const formatTime = (iso: string, zone: string) =>
  new Intl.DateTimeFormat('de-DE', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function createAgentToolbox(
  ctx: AppContext,
  deps: AgentToolDeps,
  session: RequestSession,
  sessionKey: string
): AgentToolbox {
  const { state } = ctx;
  const now = deps.now ?? (() => new Date());
  const settings = () => state.settings;
  const zone = householdZone(ctx);
  const profile = session.profile;
  const isAdmin = session.isAdmin;
  // No profile, no admin, but a paired wall display: the kitchen kiosk
  const isDisplay = !profile && !isAdmin && session.familyDisplay;
  const eff = resolveEffectiveProfileModules(profile, isAdmin).visible;

  const roomConfig = (): RoomConfig => ({
    aliases: settings().dashboardPrefs?.roomNameAliases,
    roomless: settings().roomlessDeviceRooms,
  });

  /**
   * Smart Home devices this session may control. Admin: all. Profile: `canManageSmartHome` plus the room
   * filter of the snapshot (members only get their rooms). Paired wall display: lights and thermostats only,
   * the one extension of the otherwise read-only "Familie" view, made explicitly for the agent.
   */
  function smartHome(): { allowed: boolean; entities: SmartHomeEntity[] } {
    if (isAdmin) {
      return { allowed: true, entities: resolveRooms(state.snapshot.smartHome, [], roomConfig()).entities };
    }
    if (profile) {
      const p = profile.permissions;
      if (!(p.canManageSmartHome || p.canAccessAdmin)) return { allowed: false, entities: [] };
      const visible = filterSnapshotForProfile(state.snapshot, profile, false, roomConfig()).smartHome;
      return { allowed: true, entities: resolveRooms(visible, [], roomConfig()).entities };
    }
    if (isDisplay) {
      const basic = state.snapshot.smartHome.filter((e) => e.domain === 'light' || e.domain === 'climate');
      return { allowed: true, entities: resolveRooms(basic, [], roomConfig()).entities };
    }
    return { allowed: false, entities: [] };
  }

  /**
   * Scenes this session may activate, rooms as displayed. Same sources as the scene route: admin all, a profile the
   * scenes of its rooms (and only with the Smart Home right), the paired wall display the lighting scenes.
   */
  function scenes(): Array<HueScene & { room: string }> {
    if (!smartHome().allowed) return [];
    const raw =
      isAdmin || isDisplay
        ? (state.snapshot.hueScenes ?? [])
        : profile
          ? (filterSnapshotForProfile(state.snapshot, profile, false, roomConfig()).hueScenes ?? [])
          : [];
    return resolveRooms(state.snapshot.smartHome, raw, roomConfig()).scenes.filter(
      (s): s is HueScene & { room: string } => Boolean(s.room && s.name)
    );
  }

  const controllable = (domain: 'light' | 'climate') =>
    smartHome().entities.filter((e) => e.controllable && e.domain === domain);

  const roomsOf = (entities: SmartHomeEntity[]): string[] => {
    const seen = new Map<string, string>();
    for (const e of entities) {
      const key = roomKey(e.room);
      if (key && !seen.has(key)) seen.set(key, e.room);
    }
    return [...seen.values()];
  };

  const canSeeTransit = isAdmin || isDisplay || eff.transit;
  const radioPresets = () =>
    filterMediaPresetsForProfile(state.hub.mediaPresets, profile).filter((p) => p.kind === 'radio');
  const stops = () => (canSeeTransit ? (settings().transitSocial?.bvgApi?.stops ?? []) : []);
  const writableCalendars = () => listWritableCalendars(ctx, session);

  const scopeRooms = roomsOf([...controllable('light'), ...controllable('climate')]);
  const nowLabel = () =>
    `${new Intl.DateTimeFormat('de-DE', {
      timeZone: zone,
      weekday: 'long',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(now())} (${zone})`;

  const names = [
    ...(state.hub.familyProfiles ?? []).map((p) => p.name),
    ...(settings().calendars ?? []).map((c) => c.name),
  ].filter(Boolean);

  async function applyToRoom(
    domain: 'light' | 'climate',
    requestedRoom: string | null,
    toRequest: () => SmartHomeActionRequest | null
  ): Promise<{ outcome?: ToolOutcome; room: string | null; count: number }> {
    if (!smartHome().allowed) return { outcome: { reply: reply.noSmartHomeRight }, room: null, count: 0 };
    const entities = controllable(domain);
    const rooms = roomsOf(entities);
    if (!requestedRoom) return { outcome: { reply: reply.askRoom(rooms) }, room: null, count: 0 };
    let room: string | null = null;
    let targets: SmartHomeEntity[];
    if (requestedRoom === 'ALL') {
      targets = entities;
    } else {
      room = matchName(requestedRoom, rooms);
      if (!room) return { outcome: { reply: reply.noRoomMatch(requestedRoom) }, room: null, count: 0 };
      targets = entities.filter((e) => roomKey(e.room) === roomKey(room!));
    }
    const request = toRequest();
    if (!request) return { outcome: { reply: reply.fallback }, room, count: 0 };
    let count = 0;
    for (const entity of targets) {
      const result = await deps.performEntityActionOnSnapshot(entity.id, request);
      if (result.ok) count += 1;
    }
    if (targets.some((t) => t.source === 'hue')) deps.scheduleHueLiveRefresh(250);
    if (count === 0) {
      return { outcome: { reply: reply.noTargets(domain === 'light' ? 'Lampen' : 'Thermostate') }, room, count };
    }
    return { room, count };
  }

  return {
    scope: {
      rooms: scopeRooms,
      stations: radioPresets().map((p) => p.title),
      stops: stops().map((s) => s.name),
      scenes: scenes().map((s) => ({ name: s.name, room: s.room })),
      calendars: writableCalendars().map((c) => c.name),
      names,
      nowLabel: nowLabel(),
    },

    async setLight(intent) {
      let request: SmartHomeActionRequest | null = null;
      const done = await applyToRoom('light', intent.room, () => {
        if (typeof intent.brightness === 'number') {
          const pct = Math.min(100, Math.max(0, Math.round(intent.brightness)));
          request = pct === 0 ? { action: 'turn_off' } : { action: 'set_brightness', value: pct };
        } else if (typeof intent.on === 'boolean') {
          request = { action: intent.on ? 'turn_on' : 'turn_off' };
        }
        return request;
      });
      if (done.outcome) return done.outcome;
      const pct = typeof intent.brightness === 'number' ? Math.min(100, Math.max(0, Math.round(intent.brightness))) : undefined;
      return {
        reply: reply.lightDone(done.room, pct === 0 ? false : intent.on, pct === 0 ? undefined : pct, done.count),
      };
    },

    async setHeating(intent) {
      if (!isValidHeatingTemperature(intent.temperature)) {
        return { reply: reply.heatingOutOfRange(intent.temperature) };
      }
      const done = await applyToRoom('climate', intent.room, () => ({
        action: 'set_temperature',
        value: intent.temperature,
      }));
      if (done.outcome) return done.outcome;
      return { reply: reply.heatingDone(done.room, intent.temperature, done.count) };
    },

    async playRadio(intent) {
      const presets = radioPresets();
      if (presets.length === 0) return { reply: reply.noRadio };
      const match = intent.station ? matchName(intent.station, presets.map((p) => p.title)) : null;
      const preset = (match && presets.find((p) => p.title === match)) || presets[0];
      return {
        reply: reply.radioStarted(preset.title),
        clientAction: { type: 'play_radio', presetId: preset.id, title: preset.title, url: preset.url },
      };
    },

    async activateScene(intent) {
      if (!smartHome().allowed) return { reply: reply.noSmartHomeRight };
      const all = scenes();
      if (all.length === 0) return { reply: reply.noScenes };
      // Model output is matched against what this session may address, never trusted as an id
      let pool = all;
      let room: string | null = null;
      if (intent.room) {
        room = matchName(intent.room, [...new Set(all.map((s) => s.room))]);
        if (!room) return { reply: reply.noRoomMatch(intent.room) };
        pool = all.filter((s) => roomKey(s.room) === roomKey(room!));
      }
      const available = [...new Set(pool.map((s) => s.name))];
      const name = matchName(intent.scene, available);
      if (!name) return { reply: reply.sceneUnknown(intent.scene, room, available) };
      const hits = pool.filter((s) => s.name === name);
      const hitRooms = [...new Set(hits.map((s) => s.room))];
      if (hitRooms.length > 1) return { reply: reply.sceneAmbiguous(name, hitRooms) };
      const scene = hits[0];
      const result = await deps.activateHueScene(scene.id, scene.groupId);
      if (!result.ok) return { reply: `Die Szene „${name}“ konnte nicht aktiviert werden.` };
      deps.scheduleHueLiveRefresh(250);
      return { reply: reply.sceneDone(name, scene.room) };
    },

    async transitDelay(intent) {
      if (!canSeeTransit) return { reply: reply.noTransitRight };
      const configured = stops();
      if (configured.length === 0) return { reply: 'Es ist keine Haltestelle eingerichtet.' };
      const wanted = intent.stop ? matchName(intent.stop, configured.map((s) => s.name)) : null;
      const stop = (wanted && configured.find((s) => s.name === wanted)) || configured[0];
      const bvg = settings().transitSocial?.bvgApi;
      const departures = await fetchStopDepartures(stop, bvg?.baseUrl, bvg?.durationMinutes ?? 60);
      const lineKey = intent.line?.replace(/\s+/g, '').toUpperCase() ?? null;
      const rows: TransitLine[] = departures
        .filter((d) => !lineKey || d.line.replace(/\s+/g, '').toUpperCase() === lineKey)
        .map((d) => ({
          line: d.line,
          direction: d.direction,
          time: formatTime(d.plannedWhen ?? d.when, zone),
          delayMinutes: d.delayMinutes,
          cancelled: d.cancelled,
        }));
      return { reply: transitTemplate(stop.name, rows, lineKey) };
    },

    async collectBriefing(): Promise<BriefingFacts> {
      const today = dayKeyInZone(now(), zone);
      const snapshot = filterSnapshotForProfile(state.snapshot, profile, isAdmin, roomConfig(), isDisplay);
      const events = (snapshot.calendarEvents ?? [])
        .filter((e: CalendarEvent) => e.meta?.entryType !== 'lesson' && e.meta?.entryType !== 'homework' && e.meta?.entryType !== 'message')
        .filter((e) =>
          e.allDay
            ? dayKeyInZone(e.start, zone) <= today && today < dayKeyInZone(e.end, zone)
            : dayKeyInZone(e.start, zone) === today
        )
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
        .slice(0, 8)
        .map((e) => ({ time: e.allDay ? 'ganztägig' : formatTime(e.start, zone), title: e.title }));

      const hub = filterHubForProfile(state.hub, profile, isAdmin, isDisplay);
      const dayOf = (input: string | Date) => dayKeyInZone(input, zone);
      const tasks: Array<{ title: string }> = [];
      for (const list of hub.todoLists ?? []) {
        for (const item of list.items) {
          if (!isTaskDueToday(item, today, dayOf)) continue;
          // A profile's briefing names its own tasks and the ones open to everyone
          const assigned = item.assignedUserIds ?? (item.assignedToProfileId ? [item.assignedToProfileId] : []);
          if (profile && !isAdmin && assigned.length > 0 && !assigned.includes(profile.id)) continue;
          tasks.push({ title: item.title });
        }
      }

      let weather: BriefingFacts['weather'];
      try {
        const forecast = await fetchWeatherForecast(settings().weather);
        const day = forecast?.daily.find((d) => d.date === today) ?? forecast?.daily[0];
        if (forecast && day) {
          weather = {
            tempNow: forecast.current.temp,
            min: day.minTemp,
            max: day.maxTemp,
            condition: forecast.current.conditionDe ?? day.conditionDe ?? forecast.current.condition,
            precipProb: day.precipProb,
            unit: forecast.units,
          };
        }
      } catch {
        weather = undefined;
      }

      let transit: BriefingFacts['transit'];
      if (canSeeTransit) {
        try {
          const cache = await loadTransitCache();
          transit = {
            delays: (cache.departures ?? [])
              .filter((d) => d.cancelled || d.delayMinutes >= 5)
              .slice(0, 3)
              .map((d) => ({ line: d.line, direction: d.direction, delayMinutes: d.delayMinutes, cancelled: d.cancelled })),
            alertCount: cache.alerts.length,
          };
        } catch {
          transit = undefined;
        }
      }

      let shopping: BriefingFacts['shopping'];
      if ((isAdmin || (profile && eff.shopping)) && !isDisplay) {
        const open = (state.hub.shoppingList ?? []).filter((i) => !i.checked);
        shopping = { openCount: open.length, sample: open.slice(0, 5).map((i) => i.name) };
      }

      const dayLabel = new Intl.DateTimeFormat('de-DE', {
        timeZone: zone,
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(now());
      return { dayLabel, weather, events, tasks: tasks.slice(0, 8), transit, shopping };
    },

    async proposeCalendarEvent(intent: Extract<AgentIntent, { type: 'create_calendar_event' }>): Promise<ToolOutcome> {
      const writable = writableCalendars();
      if (writable.length === 0) return { reply: reply.calendarNone };
      let target = writable.length === 1 ? writable[0] : undefined;
      if (intent.calendar) {
        const name = matchName(intent.calendar, writable.map((c) => c.name));
        target = writable.find((c) => c.name === name) ?? target;
      }
      if (!target) return { reply: reply.calendarAmbiguous(writable.map((c) => c.name)) };

      const title = intent.title.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
      if (!title) return { reply: reply.calendarInvalid };

      let start: string;
      let end: string;
      const allDayDate = /^\d{4}-\d{2}-\d{2}/;
      if (intent.allDay) {
        if (!allDayDate.test(intent.start)) return { reply: reply.calendarInvalid };
        start = intent.start.slice(0, 10);
        end = allDayDate.test(intent.end) ? intent.end.slice(0, 10) : start;
        if (end < start) end = start;
      } else {
        const startMs = zonedLocalToUtcMs(intent.start, zone);
        let endMs = zonedLocalToUtcMs(intent.end, zone);
        if (startMs === null) return { reply: reply.calendarInvalid };
        if (endMs === null || endMs <= startMs) endMs = startMs + 3_600_000;
        start = new Date(startMs).toISOString();
        end = new Date(endMs).toISOString();
      }
      const startMs = Date.parse(intent.allDay ? `${start}T12:00:00Z` : start);
      // A typo'd year must not create a far-away event
      if (Number.isNaN(startMs) || startMs < now().getTime() - 2 * DAY_MS || startMs > now().getTime() + 800 * DAY_MS) {
        return { reply: reply.calendarInvalid };
      }

      const action = deps.pending.create(sessionKey, {
        sourceId: target.id,
        calendarName: target.name,
        title,
        start,
        end,
        allDay: intent.allDay,
        timeZone: zone,
      });
      const when = intent.allDay
        ? `${new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${start}T12:00:00Z`))} (ganztägig)`
        : `${new Intl.DateTimeFormat('de-DE', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(start))} Uhr`;
      const view: AgentPendingActionView = {
        id: action.id,
        kind: 'create_calendar_event',
        summary: reply.calendarPropose(title, when, target.name),
        calendarName: target.name,
        title,
        start,
        end,
        allDay: intent.allDay,
        expiresAt: new Date(action.expiresAt).toISOString(),
      };
      return { reply: view.summary, pendingAction: view };
    },
  };
}
