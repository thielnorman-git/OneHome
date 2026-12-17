import type {
  MemberBonusChest,
  MemberRewardAccount,
  MemberVoucher,
  PointsLedgerEntry,
  RewardPoolItem,
  RewardsStoreData,
  StreakRuleConfig,
  TodoItem,
  TodoList,
  TodoTaskTemplate,
  TreasureChestConfig,
} from '../shared/types.js';
import { openDatabase } from './db/connection.js';
import { readRewards, writeRewards } from './db/repo.js';
import {
  calculateNextDueDate,
  isRecurringRecurrence,
  normalizeRecurrenceIntervalDays,
  parseIsoDateOnly,
} from '../shared/taskRules.js';

export const DEFAULT_FAMILY_TASK_TEMPLATES: TodoTaskTemplate[] = [
  {
    id: 'tpl-dishwasher',
    titleDe: 'Geschirrspüler ausräumen',
    titleEn: 'Empty the dishwasher',
    category: 'kitchen',
    points: 10,
    recurrence: 'daily',
    requiresApproval: true,
    linkedChestId: 'chest-bronze',
  },
  {
    id: 'tpl-trash',
    titleDe: 'Müll & Pfand runterbringen',
    titleEn: 'Take out trash & bottles',
    category: 'kitchen',
    points: 10,
    recurrence: 'bonus',
    requiresApproval: true,
    linkedChestId: 'chest-bronze',
  },
  {
    id: 'tpl-room',
    titleDe: 'Zimmer aufräumen & saugen',
    titleEn: 'Tidy & vacuum room',
    category: 'personal',
    points: 20,
    recurrence: 'weekly',
    recurrenceDays: [6],
    requiresApproval: true,
    linkedChestId: 'chest-silver',
  },
  {
    id: 'tpl-homework',
    titleDe: 'Hausaufgaben & Schultasche für morgen packen',
    titleEn: 'Homework & pack school bag for tomorrow',
    category: 'school',
    points: 15,
    recurrence: 'daily',
    recurrenceDays: [1, 2, 3, 4, 5],
    requiresApproval: true,
    linkedChestId: 'chest-bronze',
  },
  {
    id: 'tpl-laundry',
    titleDe: 'Wäsche sortieren / aufhängen',
    titleEn: 'Sort / hang laundry',
    category: 'household',
    points: 15,
    recurrence: 'weekly',
    recurrenceDays: [3, 6],
    requiresApproval: true,
    linkedChestId: 'chest-silver',
  },
  {
    id: 'tpl-kitchen-wipe',
    titleDe: 'Küche nach dem Essen wischen',
    titleEn: 'Wipe kitchen after dinner',
    category: 'kitchen',
    points: 10,
    recurrence: 'daily',
    requiresApproval: true,
    linkedChestId: 'chest-bronze',
  },
  {
    id: 'tpl-table',
    titleDe: 'Tisch decken & abräumen',
    titleEn: 'Set & clear the table',
    category: 'kitchen',
    points: 5,
    recurrence: 'daily',
    requiresApproval: true,
    linkedChestId: 'chest-bronze',
  },
  {
    id: 'tpl-bathroom',
    titleDe: 'Badezimmer-Check / Handtücher wechseln',
    titleEn: 'Bathroom check / change towels',
    category: 'household',
    points: 15,
    recurrence: 'weekly',
    recurrenceDays: [0],
    requiresApproval: true,
    linkedChestId: 'chest-silver',
  },
];

export const DEFAULT_CHESTS: TreasureChestConfig[] = [
  {
    id: 'chest-bronze',
    name: 'Bronze-Truhe',
    description: 'Kleine Alltags-Belohnungen & schnelle Extras für zwischendurch.',
    tier: 'bronze',
    cost: 50,
    active: true,
    icon: '🥉',
    accentColor: '#d97706',
  },
  {
    id: 'chest-silver',
    name: 'Silber-Truhe',
    description: 'Beliebte Prämien, Joker & kleines Wunsch-Guthaben.',
    tier: 'silver',
    cost: 120,
    active: true,
    icon: '🥈',
    accentColor: '#94a3b8',
  },
  {
    id: 'chest-gold',
    name: 'Gold-Truhe',
    description: 'Große Highlights, Ausflüge & höheres Wunsch-Guthaben.',
    tier: 'gold',
    cost: 250,
    active: true,
    icon: '🏆',
    accentColor: '#eab308',
  },
  {
    id: 'chest-streak',
    name: '5-Tage-Streak-Truhe',
    description: 'Automatische Bonus-Truhe nach 5 Tagen in Folge mit erledigten Tagesaufgaben.',
    tier: 'streak',
    cost: 0,
    active: true,
    icon: '🔥',
    accentColor: '#10b981',
  },
];

export const DEFAULT_REWARDS: RewardPoolItem[] = [
  {
    id: 'rew-screen-30',
    title: '30 Min. extra Bildschirm-/Gaming-Zeit',
    description: 'Zusätzliche 30 Minuten am PC, Konsole oder Handy nach Absprache.',
    icon: '🎮',
    rarity: 'common',
    weight: 45,
    chestIds: ['chest-bronze', 'chest-silver', 'chest-streak'],
    directRedeemEnabled: true,
    directCost: 60,
    stock: null,
    cooldownHours: 24,
    active: true,
  },
  {
    id: 'rew-dinner-choice',
    title: 'Freie Essenswahl für das nächste Abendessen',
    description: 'Du bestimmst das Wunschgericht für den Familien-Wochenplan.',
    icon: '🍕',
    rarity: 'common',
    weight: 40,
    chestIds: ['chest-bronze', 'chest-silver', 'chest-streak'],
    directRedeemEnabled: true,
    directCost: 70,
    stock: null,
    cooldownHours: 48,
    active: true,
  },
  {
    id: 'rew-chore-joker',
    title: '1x Haushalts-Joker (Pflichtaufgabe aussetzen)',
    description: 'Einmalig eine eigene Pflichtaufgabe ohne Punktabzug aussetzen.',
    icon: '🃏',
    rarity: 'rare',
    weight: 30,
    chestIds: ['chest-bronze', 'chest-silver', 'chest-streak'],
    directRedeemEnabled: true,
    directCost: 90,
    stock: null,
    cooldownHours: 72,
    active: true,
  },
  {
    id: 'rew-stay-up',
    title: 'Länger wach bleiben am Wochenende (+60 Min.)',
    description: 'Am Freitag oder Samstag eine Stunde länger aufbleiben.',
    icon: '🌙',
    rarity: 'rare',
    weight: 28,
    chestIds: ['chest-silver', 'chest-gold', 'chest-streak'],
    directRedeemEnabled: true,
    directCost: 110,
    stock: null,
    cooldownHours: 120,
    active: true,
  },
  {
    id: 'rew-voucher-5',
    title: '5 € Wunsch-Guthaben',
    description: '5 € Taschengeld-Bonus oder Wunsch-Guthaben (z. B. Steam, Buch, Snack).',
    icon: '💶',
    rarity: 'rare',
    weight: 24,
    chestIds: ['chest-silver', 'chest-gold', 'chest-streak'],
    directRedeemEnabled: true,
    directCost: 120,
    stock: null,
    cooldownHours: null,
    active: true,
  },
  {
    id: 'rew-voucher-10',
    title: '10 € Wunsch-Guthaben',
    description: '10 € Wunsch-Guthaben zum Sparen oder für ein größeres Extra.',
    icon: '💳',
    rarity: 'epic',
    weight: 18,
    chestIds: ['chest-gold'],
    directRedeemEnabled: true,
    directCost: 200,
    stock: null,
    cooldownHours: null,
    active: true,
  },
  {
    id: 'rew-cinema-bowling',
    title: 'Kino- oder Bowling-Abend nach Wahl',
    description: 'Gemeinsamer Ausflug ins Kino oder zum Bowling mit freier Auswahl.',
    icon: '🎬',
    rarity: 'legendary',
    weight: 10,
    chestIds: ['chest-gold'],
    directRedeemEnabled: true,
    directCost: 280,
    stock: null,
    cooldownHours: 168,
    active: true,
  },
];

export const DEFAULT_STREAK_RULE: StreakRuleConfig = {
  enabled: true,
  requiredDays: 5,
  bonusChestId: 'chest-streak',
  onlyDailyTasks: true,
};

export function todayDateIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Monday (YYYY-MM-DD) of the ISO-8601 week (Monday–Sunday, weekStartsOn: 1) containing `date`. */
export function startOfIsoWeekIso(date: Date | string = new Date()): string {
  const d =
    typeof date === 'string'
      ? new Date(`${date.slice(0, 10)}T12:00:00`)
      : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return todayDateIso(d);
}

/** ISO-8601 calendar week key e.g. '2026-W50' (Monday–Sunday). */
export function getIsoWeekKey(date: Date | string = new Date()): string {
  const d =
    typeof date === 'string'
      ? new Date(`${date.slice(0, 10)}T12:00:00`)
      : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = target.getUTCDay() || 7; // Mon=1 .. Sun=7
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function createDefaultRewardsStore(): RewardsStoreData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    chests: DEFAULT_CHESTS.map((c) => ({ ...c })),
    rewards: DEFAULT_REWARDS.map((r) => ({ ...r, chestIds: [...r.chestIds] })),
    streakRule: { ...DEFAULT_STREAK_RULE },
    accounts: {},
    vouchers: [],
    bonusChests: [],
    ledger: [],
  };
}

export function getOrCreateAccount(store: RewardsStoreData, profileId: string): MemberRewardAccount {
  const existing = store.accounts[profileId];
  if (existing) {
    if (!Array.isArray(existing.completedDaysHistory)) existing.completedDaysHistory = [];
    return existing;
  }
  const created: MemberRewardAccount = {
    profileId,
    points: 0,
    currentStreak: 0,
    longestStreak: 0,
    completedDaysHistory: [],
  };
  store.accounts[profileId] = created;
  return created;
}

/** Fills in what stored rewards data may lack. */
export function normalizeRewardsData(parsed: Partial<RewardsStoreData>): RewardsStoreData {
  const defaults = createDefaultRewardsStore();
  return {
    version: 1,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : defaults.updatedAt,
    chests: Array.isArray(parsed.chests) && parsed.chests.length > 0 ? parsed.chests : defaults.chests,
    rewards: Array.isArray(parsed.rewards) ? parsed.rewards : defaults.rewards,
    streakRule: parsed.streakRule
      ? {
          enabled: Boolean(parsed.streakRule.enabled),
          requiredDays: Math.max(1, Math.min(30, Number(parsed.streakRule.requiredDays) || 5)),
          bonusChestId: String(parsed.streakRule.bonusChestId || 'chest-streak'),
          onlyDailyTasks: parsed.streakRule.onlyDailyTasks !== false,
        }
      : defaults.streakRule,
    accounts: parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {},
    vouchers: Array.isArray(parsed.vouchers) ? parsed.vouchers : [],
    bonusChests: Array.isArray(parsed.bonusChests) ? parsed.bonusChests : [],
    ledger: Array.isArray(parsed.ledger) ? parsed.ledger : [],
  };
}

export async function loadRewardsStore(): Promise<RewardsStoreData> {
  const stored = readRewards(openDatabase());
  return stored ? normalizeRewardsData(stored) : saveRewardsStore(createDefaultRewardsStore());
}

export async function saveRewardsStore(store: RewardsStoreData): Promise<RewardsStoreData> {
  const payload: RewardsStoreData = {
    ...store,
    version: 1,
    updatedAt: new Date().toISOString(),
    ledger: (store.ledger ?? []).slice(0, 300),
  };
  writeRewards(openDatabase(), payload);
  return payload;
}

/**
 * Seeds practical everyday family tasks ONCE into the first list if no structured tasks exist yet,
 * without deleting or overwriting any existing user tasks.
 */
export function seedDefaultFamilyTasksIfNeeded(todoLists: TodoList[]): { lists: TodoList[]; changed: boolean } {
  if (!Array.isArray(todoLists) || todoLists.length === 0) return { lists: todoLists, changed: false };
  const allItems = todoLists.flatMap((l) => l.items ?? []);
  const alreadyHasStructured = allItems.some(
    (it) => typeof it.points === 'number' || Boolean(it.category) || Boolean(it.recurrence)
  );
  if (alreadyHasStructured) return { lists: todoLists, changed: false };

  const targetIdx = Math.max(
    0,
    todoLists.findIndex((l) => l.id === 'todo-home' || /haushalt|familie/i.test(l.name))
  );
  const existingTitles = new Set(allItems.map((it) => it.title.trim().toLowerCase()));
  const nowIso = new Date().toISOString();
  const today = todayDateIso();

  const seeded: TodoItem[] = DEFAULT_FAMILY_TASK_TEMPLATES.filter(
    (tpl) => !existingTitles.has(tpl.titleDe.trim().toLowerCase())
  ).map((tpl, idx) => ({
    id: `task-seed-${tpl.id}-${idx}`,
    title: tpl.titleDe,
    done: false,
    status: 'open',
    priority: tpl.points >= 20 ? 'high' : 'normal',
    category: tpl.category,
    points: tpl.points,
    recurrence: tpl.recurrence,
    ...(tpl.recurrenceDays ? { recurrenceDays: [...tpl.recurrenceDays] } : {}),
    requiresApproval: Boolean(tpl.requiresApproval),
    linkedChestId: tpl.linkedChestId,
    lastResetDate: today,
    createdAt: nowIso,
  }));

  if (seeded.length === 0) return { lists: todoLists, changed: false };
  const next = todoLists.map((l, idx) =>
    idx === targetIdx ? { ...l, items: [...l.items, ...seeded] } : l
  );
  return { lists: next, changed: true };
}

export function getTaskAssignedUserIds(item: {
  assignedUserIds?: string[];
  assignedToProfileId?: string;
}): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.map((id) => String(id).trim()).filter(Boolean)));
  }
  const legacy = item.assignedToProfileId ? String(item.assignedToProfileId).trim() : '';
  return legacy ? [legacy] : [];
}

export function getTaskAssignmentMode(item: {
  assignedUserIds?: string[];
  assignedToProfileId?: string;
  assignmentMode?: 'individual' | 'first_wins';
}): 'individual' | 'first_wins' {
  if (item.assignmentMode === 'first_wins') return 'first_wins';
  if (item.assignmentMode === 'individual') return 'individual';
  return getTaskAssignedUserIds(item).length > 1 ? 'individual' : 'first_wins';
}

export function isIndividualMultiTask(item: {
  assignedUserIds?: string[];
  assignedToProfileId?: string;
  assignmentMode?: 'individual' | 'first_wins';
}): boolean {
  return getTaskAssignedUserIds(item).length > 1 && getTaskAssignmentMode(item) === 'individual';
}

/** Opens a task to everyone again, unless someone has changed the assignment in the meantime. */
function releaseTemporaryAssignee(item: TodoList['items'][number]): TodoList['items'][number] {
  const { temporaryAssignee, ...rest } = item;
  if (!temporaryAssignee) return item;
  const ids = getTaskAssignedUserIds(item);
  if (ids.length !== 1 || ids[0] !== temporaryAssignee.profileId) return rest;
  return { ...rest, assignedUserIds: undefined, assignedToProfileId: undefined };
}

/**
 * Auto-resets completed recurring tasks ('daily' / 'weekly') on a new day without wiping points or history.
 */
export function resetRecurringTasksForToday(
  todoLists: TodoList[],
  now = new Date()
): { lists: TodoList[]; changed: boolean } {
  const today = todayDateIso(now);
  const currentWeekStart = startOfIsoWeekIso(now);
  const weekday = now.getDay();
  let changed = false;

  const lists = todoLists.map((list) => {
    const items = list.items.map((it) => {
      const hasPerUserCompletions =
        Boolean(it.completionsByUser) && Object.keys(it.completionsByUser ?? {}).length > 0;
      // A rejected task nobody redid is still open, but has to lose its temporary assignee too
      const isDone = it.done || it.status === 'done' || hasPerUserCompletions;
      const awaitsRedo = Boolean(it.temporaryAssignee) && it.status !== 'pending_approval';
      if (!isDone && !awaitsRedo) return it;
      const completionDates = Object.values(it.completionsByUser ?? {})
        .map((c) => (c.completedAt ? c.completedAt.slice(0, 10) : ''))
        .filter(Boolean)
        .sort();
      const latestUserDate = completionDates[completionDates.length - 1] ?? '';
      const last = isDone
        ? it.lastResetDate || (it.completedAt ? it.completedAt.slice(0, 10) : '') || latestUserDate
        : it.temporaryAssignee?.since ?? '';

      if (it.recurrence === 'daily') {
        if (last && last < today) {
          changed = true;
          return {
            ...releaseTemporaryAssignee(it),
            done: false,
            status: 'open' as const,
            completedAt: undefined,
            completedByProfileId: undefined,
            completedByName: undefined,
            approvedAt: undefined,
            approvedByProfileId: undefined,
            completionsByUser: undefined,
            lastResetDate: today,
          };
        }
      } else if (it.recurrence === 'weekly') {
        // Weekly reset triggers on Monday 00:00 (new ISO week Mon–Sun) AND on configured additional weekdays
        const days = Array.isArray(it.recurrenceDays) && it.recurrenceDays.length > 0 ? it.recurrenceDays : [6];
        const lastWeekStart = last ? startOfIsoWeekIso(last) : '';
        const enteredNewIsoWeek = Boolean(lastWeekStart && lastWeekStart < currentWeekStart);
        const matchedScheduledDay = Boolean(days.includes(weekday) && last && last < today);
        if (enteredNewIsoWeek || matchedScheduledDay) {
          changed = true;
          return {
            ...releaseTemporaryAssignee(it),
            done: false,
            status: 'open' as const,
            completedAt: undefined,
            completedByProfileId: undefined,
            completedByName: undefined,
            approvedAt: undefined,
            approvedByProfileId: undefined,
            completionsByUser: undefined,
            lastResetDate: today,
          };
        }
      } else if (it.recurrence === 'monthly' || it.recurrence === 'yearly' || it.recurrence === 'custom') {
        const nextDue =
          parseIsoDateOnly(it.dueDate)
            ? it.dueDate!.trim()
            : last
              ? calculateNextDueDate({ ...it, dueDate: undefined }, last)
              : undefined;
        if (last && last < today && nextDue && nextDue <= today) {
          changed = true;
          return {
            ...releaseTemporaryAssignee(it),
            done: false,
            status: 'open' as const,
            completedAt: undefined,
            completedByProfileId: undefined,
            completedByName: undefined,
            approvedAt: undefined,
            approvedByProfileId: undefined,
            completionsByUser: undefined,
            lastResetDate: today,
          };
        }
      }
      return it;
    });
    return { ...list, items };
  });

  return { lists, changed };
}

/**
 * The period a completion pays for. 'once' pays once ever; 'daily' and on-demand 'bonus' tasks once per
 * day; 'weekly' once per period between two resets (Monday or a configured weekday).
 */
export function rewardCycleKey(item: TodoItem, completedAt: Date): string {
  if (item.recurrence === 'daily' || item.recurrence === 'bonus') return todayDateIso(completedAt);
  if (item.recurrence === 'monthly') return todayDateIso(completedAt).slice(0, 7);
  if (item.recurrence === 'yearly') return todayDateIso(completedAt).slice(0, 4);
  if (item.recurrence === 'custom') {
    const interval = normalizeRecurrenceIntervalDays(item.recurrenceIntervalDays);
    const dayKey = todayDateIso(completedAt);
    const anchor = parseIsoDateOnly(item.dueDate) ? item.dueDate!.trim() : dayKey;
    return `custom:${interval}:${anchor}`;
  }
  if (item.recurrence !== 'weekly') return 'once';
  const days = Array.isArray(item.recurrenceDays) && item.recurrenceDays.length > 0 ? item.recurrenceDays : [6];
  const weekStart = startOfIsoWeekIso(completedAt);
  const cursor = new Date(completedAt);
  while (todayDateIso(cursor) > weekStart && !days.includes(cursor.getDay())) cursor.setDate(cursor.getDate() - 1);
  return todayDateIso(cursor);
}

/**
 * Marks the cycle of this completion as paid. False if it already was. `slot` is the profile id for
 * 'individual' tasks and '*' otherwise. Call before saving the task.
 */
export function claimTaskReward(item: TodoItem, slot: string, completedAt: string): boolean {
  if (!(Number(item.points ?? 0) > 0) && !item.unlocksBonusChestId) return true;
  const key = rewardCycleKey(item, new Date(completedAt));
  if (item.awards?.[slot] === key) return false;
  item.awards = { ...(item.awards ?? {}), [slot]: key };
  return true;
}

/**
 * Before a paid completion is taken back: records it for tasks finished before `awards` existed.
 * Open and pending entries were never paid and stay unmarked.
 */
export function rememberPaidCompletions(item: TodoItem): void {
  if (isIndividualMultiTask(item)) {
    for (const [profileId, entry] of Object.entries(item.completionsByUser ?? {})) {
      if (entry.status === 'done' && !entry.unpaid && entry.completedAt) claimTaskReward(item, profileId, entry.completedAt);
    }
  } else if ((item.done || item.status === 'done') && item.completedByProfileId && item.completedAt) {
    claimTaskReward(item, '*', item.completedAt);
  }
}

export function appendLedger(
  store: RewardsStoreData,
  entry: Omit<PointsLedgerEntry, 'id' | 'createdAt' | 'balanceAfter'>,
  balanceAfter: number
): PointsLedgerEntry {
  const rec: PointsLedgerEntry = {
    ...entry,
    id: `led-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    balanceAfter,
    createdAt: new Date().toISOString(),
  };
  store.ledger = [rec, ...(store.ledger ?? [])].slice(0, 300);
  return rec;
}

/**
 * Evaluates & updates a member's consecutive daily streak.
 * Automatically grants a Streak Bonus Chest on every `requiredDays` milestone without double-triggering.
 */
export function evaluateMemberStreak(params: {
  store: RewardsStoreData;
  profileId: string;
  todoLists: TodoList[];
  now?: Date;
}): { streakUpdated: boolean; bonusChestGranted?: MemberBonusChest; account: MemberRewardAccount } {
  const { store, profileId, todoLists } = params;
  const now = params.now ?? new Date();
  const today = todayDateIso(now);
  const weekday = now.getDay();
  const account = getOrCreateAccount(store, profileId);

  if (!store.streakRule.enabled) {
    return { streakUpdated: false, account };
  }

  // Already counted today — never double-count or double-grant
  if (account.lastCompletedDate === today) {
    return { streakUpdated: false, account };
  }

  const allItems = todoLists.flatMap((l) => l.items ?? []);

  const isDoneForProfileToday = (it: TodoList['items'][number]): boolean => {
    const ids = getTaskAssignedUserIds(it);
    if (isIndividualMultiTask(it)) {
      const entry = it.completionsByUser?.[profileId];
      return Boolean(
        entry &&
          entry.status === 'done' &&
          (!entry.completedAt || entry.completedAt.slice(0, 10) === today)
      );
    }
    if (!(it.done || it.status === 'done')) return false;
    if (it.completedAt && it.completedAt.slice(0, 10) !== today) return false;
    if (ids.length === 1 && ids[0] === profileId) return true;
    return it.completedByProfileId === profileId;
  };

  // Explicit personal daily tasks (single-assigned to this member OR multi-assigned in 'individual' mode)
  const relevantDailyTasks = allItems.filter((it) => {
    if (it.recurrence !== 'daily') return false;
    if (Array.isArray(it.recurrenceDays) && it.recurrenceDays.length > 0 && !it.recurrenceDays.includes(weekday)) {
      return false;
    }
    const ids = getTaskAssignedUserIds(it);
    if (!ids.includes(profileId)) return false;
    return ids.length === 1 || isIndividualMultiTask(it);
  });

  let dayQualified = false;
  if (relevantDailyTasks.length > 0) {
    // Member has explicit daily tasks assigned -> all of them must be done (and approved) today
    dayQualified = relevantDailyTasks.every((it) => isDoneForProfileToday(it));
  } else if (store.streakRule.onlyDailyTasks) {
    // Member has no personal daily tasks -> completing at least one shared/first_wins/daily task today qualifies
    dayQualified = allItems.some(
      (it) =>
        isDoneForProfileToday(it) &&
        (isRecurringRecurrence(it.recurrence) || !it.recurrence)
    );
  } else {
    dayQualified = allItems.some((it) => isDoneForProfileToday(it));
  }

  if (!dayQualified) {
    return { streakUpdated: false, account };
  }

  // ISO-8601 Monday–Sunday week alignment for weekly streak evaluation
  const currentWeekStart = startOfIsoWeekIso(now);
  const currentWeekKey = getIsoWeekKey(now);
  const historySet = new Set(account.completedDaysHistory ?? []);
  historySet.add(today);
  account.completedDaysHistory = Array.from(historySet).sort().slice(-60);

  // Count consecutive completed days ending on `today` strictly within the current Monday–Sunday ISO week
  let weekConsecutive = 0;
  const cursor = new Date(`${today}T12:00:00`);
  for (let i = 0; i < 7; i++) {
    const key = todayDateIso(cursor);
    if (key < currentWeekStart) break;
    if (historySet.has(key)) {
      weekConsecutive += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  account.currentStreak = Math.max(1, weekConsecutive);
  account.longestStreak = Math.max(account.longestStreak, account.currentStreak);
  account.lastCompletedDate = today;

  let bonusChestGranted: MemberBonusChest | undefined;
  const reqDays = Math.max(1, store.streakRule.requiredDays || 5);
  if (
    account.currentStreak >= reqDays &&
    account.lastStreakBonusCycleKey !== currentWeekKey
  ) {
    account.lastStreakBonusCycleKey = currentWeekKey;
    const bonusChestCfg =
      store.chests.find((c) => c.id === store.streakRule.bonusChestId && c.active) ??
      store.chests.find((c) => c.tier === 'streak' && c.active) ??
      store.chests.find((c) => c.tier === 'bronze' && c.active) ??
      store.chests[0];

    if (bonusChestCfg) {
      bonusChestGranted = {
        id: `bchest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        profileId,
        chestId: bonusChestCfg.id,
        chestName: bonusChestCfg.name,
        reason: `${reqDays}-Tage-Wochen-Streak (${currentWeekKey})`,
        grantedAt: new Date().toISOString(),
        opened: false,
      };
      store.bonusChests = [bonusChestGranted, ...(store.bonusChests ?? [])];
      appendLedger(
        store,
        {
          profileId,
          delta: 0,
          reason: `🔥 ${reqDays}-Tage-Wochen-Streak (${currentWeekKey}) → Bonus-Truhe „${bonusChestCfg.name}“ erhalten`,
          source: 'streak_bonus',
          chestId: bonusChestCfg.id,
        },
        account.points
      );
    }
  }

  return { streakUpdated: true, bonusChestGranted, account };
}

/**
 * Draws a weighted random reward from a chest's active pool (respecting stock & cooldown).
 */
export function drawRewardFromChest(params: {
  store: RewardsStoreData;
  profileId: string;
  chestId: string;
}): { ok: boolean; reward?: RewardPoolItem; error?: string } {
  const { store, profileId, chestId } = params;
  const now = Date.now();
  const candidates = store.rewards.filter((r) => {
    if (!r.active) return false;
    if (!Array.isArray(r.chestIds) || !r.chestIds.includes(chestId)) return false;
    if (typeof r.stock === 'number' && r.stock <= 0) return false;
    if (typeof r.cooldownHours === 'number' && r.cooldownHours > 0) {
      const cutoff = now - r.cooldownHours * 3_600_000;
      const recentlyWon = store.vouchers.some(
        (v) =>
          v.profileId === profileId &&
          v.rewardId === r.id &&
          new Date(v.wonAt).getTime() > cutoff
      );
      if (recentlyWon) return false;
    }
    return true;
  });

  // If cooldown filtered out everything, relax cooldown so an active chest is still openable
  const pool =
    candidates.length > 0
      ? candidates
      : store.rewards.filter(
          (r) =>
            r.active &&
            Array.isArray(r.chestIds) &&
            r.chestIds.includes(chestId) &&
            (r.stock === null || r.stock === undefined || r.stock > 0)
        );

  if (pool.length === 0) {
    return { ok: false, error: 'In dieser Schatztruhe sind aktuell keine aktiven Belohnungen hinterlegt.' };
  }

  const totalWeight = pool.reduce((sum, r) => sum + Math.max(1, Number(r.weight) || 1), 0);
  let pick = Math.random() * totalWeight;
  let chosen = pool[pool.length - 1];
  for (const r of pool) {
    pick -= Math.max(1, Number(r.weight) || 1);
    if (pick <= 0) {
      chosen = r;
      break;
    }
  }
  return { ok: true, reward: chosen };
}
