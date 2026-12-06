import type {
  CleanupAuditItem,
  CleanupAuditResponse,
  CleanupCategory,
  HubData,
  IntegrationSettings,
  NetworkSnapshot,
} from '../shared/types.js';

export function buildCleanupAudit(
  settings: IntegrationSettings,
  hub: HubData,
  snapshot: NetworkSnapshot
): CleanupAuditResponse {
  const items: CleanupAuditItem[] = [];

  // ── 1. Smart Home (Hue / Bosch): unreachable bridges, rooms, scenes, stale devices ──
  const liveEntities = snapshot.smartHome ?? [];
  const liveRooms = new Set(liveEntities.map((e) => e.room).filter(Boolean));
  const hueEntities = liveEntities.filter((e) => e.source === 'hue');
  const boschEntities = liveEntities.filter((e) => e.source === 'bosch');

  if (settings.hue.bridgeIp?.trim() && hueEntities.length === 0) {
    items.push({
      id: 'smarthome:hue_bridge',
      category: 'smarthome',
      kind: 'hue_bridge',
      label: `Philips Hue Bridge (${settings.hue.bridgeIp.trim()})`,
      detail: 'Nicht erreichbar oder keine aktiven Geräte gefunden',
      targetId: settings.hue.bridgeIp.trim(),
    });
  }

  if (settings.boschSmartHome.controllerIp?.trim() && boschEntities.length === 0) {
    items.push({
      id: 'smarthome:bosch_bridge',
      category: 'smarthome',
      kind: 'bosch_bridge',
      label: `Bosch Smart Home Controller (${settings.boschSmartHome.controllerIp.trim()})`,
      detail: 'Nicht erreichbar oder keine aktiven Geräte gefunden',
      targetId: settings.boschSmartHome.controllerIp.trim(),
    });
  }

  for (const entity of liveEntities) {
    if (entity.attributes?.reachable === false || entity.state === 'unavailable') {
      items.push({
        id: `smarthome:entity:${entity.id}`,
        category: 'smarthome',
        kind: 'smarthome_entity',
        label: entity.name,
        detail: `${entity.room || 'Smart Home'} · ${entity.source.toUpperCase()} · Nicht erreichbar`,
        targetId: entity.id,
      });
    }
  }

  const hiddenRooms = settings.dashboardPrefs?.kioskHiddenRooms ?? [];
  for (const room of hiddenRooms) {
    if (liveRooms.size > 0 && !liveRooms.has(room)) {
      items.push({
        id: `smarthome:room:${room}`,
        category: 'smarthome',
        kind: 'kiosk_hidden_room',
        label: `Verwaister Raum: ${room}`,
        detail: 'In Kiosk-Raumfilter hinterlegt, existiert aber nicht mehr',
        targetId: room,
      });
    }
  }

  const hueSceneList = snapshot.hueScenes ?? [];
  if (hueEntities.length === 0 && hueSceneList.length > 0) {
    for (const sc of hueSceneList) {
      items.push({
        id: `smarthome:scene:${sc.id}`,
        category: 'smarthome',
        kind: 'hue_scene',
        label: `Szene: ${sc.name}`,
        detail: 'Veraltete Hue-Szene ohne aktive Hue-Geräte',
        targetId: sc.id,
      });
    }
  }

  // ── 2. Kalender & WebUntis: invalid/broken sources & orphaned profile links ──
  const allCalIds = new Set((settings.calendars ?? []).map((c) => c.id));
  const snapshotCalById = new Map((snapshot.calendarSources ?? []).map((c) => [c.id, c]));
  for (const cal of settings.calendars ?? []) {
    const liveCal = snapshotCalById.get(cal.id) as
      | (typeof cal & { lastError?: string; syncError?: string })
      | undefined;
    const missingConfig =
      cal.type === 'webuntis'
        ? !cal.url?.trim() || !cal.school?.trim()
        : !cal.url?.trim() && !cal.googleCalendarId?.trim();
    const errText = liveCal?.lastError || liveCal?.syncError;
    if (missingConfig || Boolean(errText)) {
      items.push({
        id: `calendars:source:${cal.id}`,
        category: 'calendars',
        kind: 'calendar_source',
        label: cal.name || cal.id,
        detail: missingConfig
          ? `${cal.type.toUpperCase()} · Unvollständige Konfiguration`
          : `${cal.type.toUpperCase()} · Fehlerhaft (${errText})`,
        targetId: cal.id,
      });
    }
  }

  for (const visId of settings.dashboardPrefs?.visibleCalendarIds ?? []) {
    if (!allCalIds.has(visId)) {
      items.push({
        id: `calendars:visible_pref:${visId}`,
        category: 'calendars',
        kind: 'visible_calendar_ref',
        label: `Verwaister Kalender-Filter (${visId})`,
        detail: 'Referenziert eine gelöschte Kalenderquelle',
        targetId: visId,
      });
    }
  }

  for (const profile of hub.familyProfiles ?? []) {
    for (const cid of profile.assignedCalendarIds ?? []) {
      if (!allCalIds.has(cid)) {
        items.push({
          id: `calendars:prof_cal:${profile.id}:${cid}`,
          category: 'calendars',
          kind: 'profile_calendar_ref',
          label: `${profile.displayName || profile.name} → Kalender ${cid}`,
          detail: 'Verwaiste Kalender-Verknüpfung im Familienprofil',
          targetId: cid,
          parentId: profile.id,
        });
      }
    }
    for (const tid of profile.assignedTimetableIds ?? []) {
      if (!allCalIds.has(tid)) {
        items.push({
          id: `calendars:prof_tt:${profile.id}:${tid}`,
          category: 'calendars',
          kind: 'profile_timetable_ref',
          label: `${profile.displayName || profile.name} → WebUntis ${tid}`,
          detail: 'Verwaiste Stundenplan-Verknüpfung im Familienprofil',
          targetId: tid,
          parentId: profile.id,
        });
      }
    }
  }

  // ── 3. ÖPNV & Feeds: broken channels, invalid stops ──
  const ts = settings.transitSocial;
  if (ts) {
    for (const ch of ts.channels ?? []) {
      const broken = !ch.handle?.trim() && !ch.rssBridgeUrl?.trim();
      if (broken || !ch.enabled) {
        items.push({
          id: `transit:channel:${ch.id}`,
          category: 'transit',
          kind: 'transit_channel',
          label: ch.label || ch.handle || ch.id,
          detail: broken ? 'ÖPNV-Feed ohne URL/Handle' : 'Deaktivierter ÖPNV-Feed',
          targetId: ch.id,
        });
      }
    }

    for (const stop of ts.bvgApi?.stops ?? []) {
      if (!stop.id?.trim() || !stop.name?.trim()) {
        items.push({
          id: `transit:stop:${stop.id || stop.name || 'empty'}`,
          category: 'transit',
          kind: 'transit_stop',
          label: stop.name || stop.id || 'Ungültige Haltestelle',
          detail: 'Unvollständige oder ungültige ÖPNV-Haltestelle',
          targetId: stop.id || '',
        });
      }
    }
  }

  // ── 4. Familienprofile: orphaned references across todos, layouts, media presets ──
  const validProfileIds = new Set((hub.familyProfiles ?? []).map((p) => p.id));
  const validTodoIds = new Set((hub.todoLists ?? []).map((t) => t.id));

  for (const profile of hub.familyProfiles ?? []) {
    for (const todoId of profile.assignedTodoListIds ?? []) {
      if (!validTodoIds.has(todoId)) {
        items.push({
          id: `profiles:todo_ref:${profile.id}:${todoId}`,
          category: 'profiles',
          kind: 'profile_todo_ref',
          label: `${profile.displayName || profile.name} → To-Do ${todoId}`,
          detail: 'Verwaiste To-Do-Listen-Zuweisung',
          targetId: todoId,
          parentId: profile.id,
        });
      }
    }
  }

  const layoutKeys = Object.keys(settings.dashboardPrefs?.profileOverviewLayouts ?? {});
  for (const key of layoutKeys) {
    if (key !== '__family__' && !validProfileIds.has(key)) {
      items.push({
        id: `profiles:layout:${key}`,
        category: 'profiles',
        kind: 'profile_layout_ref',
        label: `Verwaistes Dashboard-Layout (${key})`,
        detail: 'Gehört zu einem gelöschten Familienprofil',
        targetId: key,
      });
    }
  }

  for (const preset of hub.mediaPresets ?? []) {
    if (preset.profileId && !validProfileIds.has(preset.profileId)) {
      items.push({
        id: `profiles:media_preset:${preset.id}`,
        category: 'profiles',
        kind: 'profile_media_ref',
        label: `Medien-Favorit: ${preset.title}`,
        detail: 'Verknüpft mit einem gelöschten Familienprofil',
        targetId: preset.id,
      });
    }
  }

  if (
    settings.dashboardPrefs?.activeProfileId &&
    !validProfileIds.has(settings.dashboardPrefs.activeProfileId)
  ) {
    items.push({
      id: `profiles:active_pref:${settings.dashboardPrefs.activeProfileId}`,
      category: 'profiles',
      kind: 'active_profile_ref',
      label: `Verwaistes Standard-Profil (${settings.dashboardPrefs.activeProfileId})`,
      detail: 'Aktives Profil existiert nicht mehr',
      targetId: settings.dashboardPrefs.activeProfileId,
    });
  }

  const counts: Record<CleanupCategory, number> = {
    smarthome: 0,
    calendars: 0,
    transit: 0,
    profiles: 0,
  };
  for (const it of items) counts[it.category]++;

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    items,
    counts,
  };
}

export function applyCleanupPurge(params: {
  itemIds: string[];
  settings: IntegrationSettings;
  hub: HubData;
  snapshot: NetworkSnapshot;
}): {
  nextSettings: IntegrationSettings;
  nextHub: HubData;
  nextSnapshot: NetworkSnapshot;
  settingsChanged: boolean;
  hubChanged: boolean;
  snapshotChanged: boolean;
  removedCount: number;
  skippedProtected: number;
} {
  const currentAudit = buildCleanupAudit(params.settings, params.hub, params.snapshot);
  const selectedIds = new Set(params.itemIds);
  const toRemove = currentAudit.items.filter((it) => selectedIds.has(it.id));

  let nextSettings = structuredClone(params.settings);
  let nextHub = structuredClone(params.hub);
  let nextSnapshot = { ...params.snapshot };
  let settingsChanged = false;
  let hubChanged = false;
  let snapshotChanged = false;
  let removedCount = 0;
  let skippedProtected = 0;

  for (const item of toRemove) {
    if (item.protected) {
      skippedProtected++;
      continue;
    }

    switch (item.kind) {
      case 'hue_bridge':
        nextSettings.hue = { ...nextSettings.hue, enabled: false, bridgeIp: '', apiKey: '' };
        settingsChanged = true;
        removedCount++;
        break;
      case 'bosch_bridge':
        nextSettings.boschSmartHome = {
          ...nextSettings.boschSmartHome,
          enabled: false,
          controllerIp: '',
          clientCertPem: '',
          clientKeyPem: '',
        };
        settingsChanged = true;
        removedCount++;
        break;
      case 'smarthome_entity':
        nextSnapshot = {
          ...nextSnapshot,
          smartHome: nextSnapshot.smartHome.filter((e) => e.id !== item.targetId),
        };
        snapshotChanged = true;
        removedCount++;
        break;
      case 'hue_scene':
        nextSnapshot = {
          ...nextSnapshot,
          hueScenes: (nextSnapshot.hueScenes ?? []).filter((s) => s.id !== item.targetId),
        };
        snapshotChanged = true;
        removedCount++;
        break;
      case 'kiosk_hidden_room':
        if (nextSettings.dashboardPrefs?.kioskHiddenRooms) {
          nextSettings.dashboardPrefs.kioskHiddenRooms =
            nextSettings.dashboardPrefs.kioskHiddenRooms.filter((r) => r !== item.targetId);
          settingsChanged = true;
          removedCount++;
        }
        break;
      case 'calendar_source':
        nextSettings.calendars = (nextSettings.calendars ?? []).filter((c) => c.id !== item.targetId);
        nextSnapshot = {
          ...nextSnapshot,
          calendarSources: nextSnapshot.calendarSources.filter((c) => c.id !== item.targetId),
          calendarEvents: nextSnapshot.calendarEvents.filter((ev) => ev.sourceId !== item.targetId),
          webUntisData: (nextSnapshot.webUntisData ?? []).filter((d) => d.sourceId !== item.targetId),
        };
        settingsChanged = true;
        snapshotChanged = true;
        removedCount++;
        break;
      case 'visible_calendar_ref':
        if (nextSettings.dashboardPrefs?.visibleCalendarIds) {
          nextSettings.dashboardPrefs.visibleCalendarIds =
            nextSettings.dashboardPrefs.visibleCalendarIds.filter((id) => id !== item.targetId);
          settingsChanged = true;
          removedCount++;
        }
        break;
      case 'profile_calendar_ref': {
        const prof = (nextHub.familyProfiles ?? []).find((p) => p.id === item.parentId);
        if (prof) {
          prof.assignedCalendarIds = (prof.assignedCalendarIds ?? []).filter((id) => id !== item.targetId);
          hubChanged = true;
          removedCount++;
        }
        break;
      }
      case 'profile_timetable_ref': {
        const prof = (nextHub.familyProfiles ?? []).find((p) => p.id === item.parentId);
        if (prof) {
          prof.assignedTimetableIds = (prof.assignedTimetableIds ?? []).filter((id) => id !== item.targetId);
          hubChanged = true;
          removedCount++;
        }
        break;
      }
      case 'transit_channel':
        if (nextSettings.transitSocial?.channels) {
          nextSettings.transitSocial.channels = nextSettings.transitSocial.channels.filter(
            (c) => c.id !== item.targetId
          );
          settingsChanged = true;
          removedCount++;
        }
        break;
      case 'transit_stop':
        if (nextSettings.transitSocial?.bvgApi?.stops) {
          nextSettings.transitSocial.bvgApi.stops = nextSettings.transitSocial.bvgApi.stops.filter(
            (s) => s.id !== item.targetId && Boolean(s.id?.trim() && s.name?.trim())
          );
          settingsChanged = true;
          removedCount++;
        }
        break;
      case 'profile_todo_ref': {
        const prof = (nextHub.familyProfiles ?? []).find((p) => p.id === item.parentId);
        if (prof) {
          prof.assignedTodoListIds = (prof.assignedTodoListIds ?? []).filter((id) => id !== item.targetId);
          hubChanged = true;
          removedCount++;
        }
        break;
      }
      case 'profile_layout_ref':
        if (nextSettings.dashboardPrefs?.profileOverviewLayouts) {
          delete nextSettings.dashboardPrefs.profileOverviewLayouts[item.targetId];
          settingsChanged = true;
          removedCount++;
        }
        break;
      case 'profile_media_ref':
        nextHub.mediaPresets = (nextHub.mediaPresets ?? []).filter((m) => m.id !== item.targetId);
        hubChanged = true;
        removedCount++;
        break;
      case 'active_profile_ref':
        if (nextSettings.dashboardPrefs) {
          nextSettings.dashboardPrefs.activeProfileId = '';
          settingsChanged = true;
          removedCount++;
        }
        break;
    }
  }

  return {
    nextSettings,
    nextHub,
    nextSnapshot,
    settingsChanged,
    hubChanged,
    snapshotChanged,
    removedCount,
    skippedProtected,
  };
}
