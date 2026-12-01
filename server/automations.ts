import type {
  AutomationLogEntry,
  AutomationRule,
  CalendarEvent,
  NetworkDevice,
  SmartHomeActionRequest,
  SmartHomeEntity,
} from '../shared/types.js';

export interface AutomationEvalContext {
  rules: AutomationRule[];
  devices: NetworkDevice[];
  smartHome: SmartHomeEntity[];
  calendarEvents: CalendarEvent[];
  cooldownMin?: number;
  performEntityAction: (entityId: string, req: SmartHomeActionRequest) => Promise<{ ok: boolean; error?: string }>;
  forceRuleId?: string;
}

function checkCondition(
  rule: AutomationRule,
  ctx: AutomationEvalContext
): { matched: boolean; reason: string } {
  switch (rule.triggerType) {
    case 'webuntis_cancelled': {
      const todayIso = new Date().toISOString().slice(0, 10);
      const tomorrowIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const cancelled = ctx.calendarEvents.find(
        (ev) =>
          ev.sourceType === 'webuntis' &&
          ev.meta?.code === 'cancelled' &&
          (ev.start.startsWith(todayIso) || ev.start.startsWith(tomorrowIso))
      );
      if (cancelled) {
        return { matched: true, reason: `Cancelled lesson detected: ${cancelled.title}` };
      }
      return { matched: false, reason: 'No cancelled WebUntis lessons in the next 24h' };
    }

    case 'device_presence_online': {
      const target = (rule.triggerTarget ?? '').toUpperCase();
      const dev = ctx.devices.find(
        (d) => d.status === 'online' && ((d.mac && d.mac.toUpperCase() === target) || d.ip === rule.triggerTarget)
      );
      return dev
        ? { matched: true, reason: `Device ${dev.hostname || dev.ip} is online` }
        : { matched: false, reason: `Device ${rule.triggerTarget || '?'} is not online` };
    }

    case 'device_presence_offline': {
      const target = (rule.triggerTarget ?? '').toUpperCase();
      const dev = ctx.devices.find(
        (d) => d.status === 'online' && ((d.mac && d.mac.toUpperCase() === target) || d.ip === rule.triggerTarget)
      );
      return !dev
        ? { matched: true, reason: `Device ${rule.triggerTarget || '?'} is offline/absent` }
        : { matched: false, reason: `Device ${dev.hostname || dev.ip} is currently online` };
    }

    case 'sensor_above':
    case 'sensor_below': {
      const sensor = ctx.smartHome.find(
        (e) => e.id === rule.triggerTarget || e.entityId === rule.triggerTarget
      );
      if (!sensor || typeof sensor.numericValue !== 'number' || typeof rule.threshold !== 'number') {
        return { matched: false, reason: 'Target sensor numeric reading unavailable' };
      }
      const matched =
        rule.triggerType === 'sensor_above'
          ? sensor.numericValue > rule.threshold
          : sensor.numericValue < rule.threshold;
      return {
        matched,
        reason: `${sensor.name} is ${sensor.numericValue}${sensor.unit ?? ''} (threshold ${rule.threshold})`,
      };
    }

    case 'calendar_upcoming': {
      const windowMin = rule.threshold ?? 15;
      const now = Date.now();
      const upcoming = ctx.calendarEvents.find((ev) => {
        const startMs = new Date(ev.start).getTime();
        return startMs >= now && startMs - now <= windowMin * 60 * 1000;
      });
      return upcoming
        ? { matched: true, reason: `Upcoming event within ${windowMin}m: ${upcoming.title}` }
        : { matched: false, reason: `No calendar events within next ${windowMin}m` };
    }
  }
}

export async function evaluateAutomations(ctx: AutomationEvalContext): Promise<{
  updatedRules: AutomationRule[];
  newLogs: AutomationLogEntry[];
}> {
  const now = new Date().toISOString();
  const newLogs: AutomationLogEntry[] = [];
  const updatedRules: AutomationRule[] = [];

  const cooldownMs = Math.max(0, ctx.cooldownMin ?? 15) * 60 * 1000;

  for (const rule of ctx.rules) {
    const isForced = ctx.forceRuleId === rule.id;
    if (!rule.enabled && !isForced) {
      updatedRules.push(rule);
      continue;
    }

    if (!isForced && cooldownMs > 0 && rule.lastTriggered) {
      const elapsed = Date.now() - new Date(rule.lastTriggered).getTime();
      if (Number.isFinite(elapsed) && elapsed < cooldownMs) {
        updatedRules.push(rule);
        continue;
      }
    }

    const cond = checkCondition(rule, ctx);
    if (!cond.matched && !isForced) {
      updatedRules.push(rule);
      continue;
    }

    if (rule.actionType === 'notify') {
      const msg = isForced && !cond.matched ? `Manual test: ${cond.reason}` : `Alert: ${cond.reason}`;
      newLogs.push({
        id: `alog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ruleId: rule.id,
        ruleName: rule.name,
        timestamp: now,
        status: 'triggered',
        message: msg,
      });
      updatedRules.push({ ...rule, lastTriggered: now, lastResult: msg });
      continue;
    }

    if (!rule.actionEntityId) {
      updatedRules.push(rule);
      continue;
    }

    const actionRes = await ctx.performEntityAction(rule.actionEntityId, {
      action: rule.actionType,
      value: rule.actionValue,
    });

    const msg = actionRes.ok
      ? `${cond.reason} → Executed ${rule.actionType} on ${rule.actionEntityId}`
      : `Failed ${rule.actionType}: ${actionRes.error}`;

    newLogs.push({
      id: `alog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ruleId: rule.id,
      ruleName: rule.name,
      timestamp: now,
      status: actionRes.ok ? 'triggered' : 'error',
      message: msg,
    });
    updatedRules.push({ ...rule, lastTriggered: now, lastResult: msg });
  }

  return { updatedRules, newLogs };
}
