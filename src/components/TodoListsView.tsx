import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Coins,
  Edit3,
  Flame,
  Gift,
  History,
  Package,
  Plus,
  Repeat,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Settings2,
} from 'lucide-react';
import type {
  FamilyProfile,
  MemberVoucher,
  RewardRarity,
  TodoAssignmentMode,
  TodoCategory,
  TodoItem,
  TodoList,
  TodoRecurrence,
  TodoTaskStatus,
  TodoTaskTemplate,
  TreasureChestConfig,
} from '@shared/types';
import type { RewardsView } from '@shared/rewardsVisibility';
import {
  approveTodoItemApi,
  completeTodoItemApi,
  fetchRewardsApi,
  HUB_CHANGED_EVENT,
  fulfillVoucherApi,
  openTreasureChestApi,
  redeemDirectRewardApi,
  rejectTodoItemApi,
  reopenTodoItemApi,
} from '../api';
import { getFullTodoListIds } from '@shared/profilePermissions';
import { needsApproval } from '@shared/taskRules';
import { useI18n } from '../i18n';
import { recentReview, TaskFeedback } from './TaskFeedback';
import { Confetti } from './Confetti';
import { TreasureChest } from './TreasureChest';
import { TaskRecipientDialog, type RecipientRequest } from './TaskRecipientDialog';
import { RewardsAdminView } from './RewardsAdminView';
import {
  MONDAY_FIRST_WEEKDAYS,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';

interface TodoListsViewProps {
  todoLists: TodoList[];
  profiles?: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  /** Unlocked admin session on this device; an admin profile alone grants no admin rights. */
  isAdmin?: boolean;
  onSaveTodoLists: (next: TodoList[]) => Promise<void>;
  /** Lists the server has already saved (answer of a task action): show them, do not write them back. */
  onTodoListsChanged: (next: TodoList[]) => void;
}

/** Time to read what was won before the chest dialog closes. */
const CHEST_REVEAL_MS = 8000;

const ALREADY_AWARDED = {
  de: 'Erledigt. Die Punkte dafür wurden schon gutgeschrieben.',
  en: 'Done. The points for this have been awarded already.',
};

const LIST_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6'];

const CATEGORY_META: Record<TodoCategory, { de: string; en: string; cls: string }> = {
  household: { de: 'Haushalt', en: 'Household', cls: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200' },
  kitchen: { de: 'Küche & Müll', en: 'Kitchen & Trash', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' },
  school: { de: 'Schule & Lernen', en: 'School & Study', cls: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200' },
  personal: { de: 'Eigener Bereich', en: 'Own Space', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-200' },
  special: { de: 'Besonderes', en: 'Special', cls: 'border-pink-500/30 bg-pink-500/10 text-pink-200' },
};

const RECURRENCE_META: Record<TodoRecurrence, { de: string; en: string }> = {
  once: { de: 'Einmalig', en: 'Once' },
  daily: { de: 'Täglich', en: 'Daily' },
  weekly: { de: 'Wöchentlich', en: 'Weekly' },
  bonus: { de: 'Bei Bedarf / Bonus', en: 'On demand / Bonus' },
};

const RARITY_STYLES: Record<RewardRarity, { de: string; en: string; cls: string }> = {
  common: { de: 'Gewöhnlich', en: 'Common', cls: 'border-slate-600 bg-slate-800 text-slate-200' },
  rare: { de: 'Selten', en: 'Rare', cls: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' },
  epic: { de: 'Episch', en: 'Epic', cls: 'border-purple-500/40 bg-purple-500/15 text-purple-200' },
  legendary: { de: 'Legendär', en: 'Legendary', cls: 'border-amber-400/50 bg-amber-500/15 text-amber-200' },
};

/** Stored data may carry a value this release does not know; it must not blank the whole view. */
const rarityStyle = (rarity: RewardRarity) => RARITY_STYLES[rarity] ?? RARITY_STYLES.common;

function getTaskAssigneeIds(item: TodoItem): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.filter(Boolean)));
  }
  return item.assignedToProfileId ? [item.assignedToProfileId] : [];
}

function getTaskMode(item: TodoItem): TodoAssignmentMode {
  if (item.assignmentMode === 'first_wins') return 'first_wins';
  if (item.assignmentMode === 'individual') return 'individual';
  return getTaskAssigneeIds(item).length > 1 ? 'individual' : 'first_wins';
}

function isTaskIndividualMulti(item: TodoItem): boolean {
  return getTaskAssigneeIds(item).length > 1 && getTaskMode(item) === 'individual';
}

function getEffectiveTaskStatus(
  item: TodoItem,
  profileId: string | undefined,
  isManager: boolean
): TodoTaskStatus {
  if (isTaskIndividualMulti(item)) {
    const ids = getTaskAssigneeIds(item);
    const map = item.completionsByUser ?? {};
    if (!isManager && profileId && ids.includes(profileId)) {
      return map[profileId]?.status ?? 'open';
    }
    if (ids.every((uid) => map[uid]?.status === 'done')) return 'done';
    if (ids.some((uid) => map[uid]?.status === 'pending_approval')) return 'pending_approval';
    return 'open';
  }
  return item.status ?? (item.done ? 'done' : 'open');
}

interface TaskFormState {
  id?: string;
  listId: string;
  title: string;
  category: TodoCategory;
  points: number;
  recurrence: TodoRecurrence;
  recurrenceDays: number[];
  assignedUserIds: string[];
  assignmentMode: TodoAssignmentMode;
  /** 
ull follows the default, which depends on the points. */
  requiresApproval: boolean | null;
  priority: 'low' | 'normal' | 'high';
  dueDate: string;
  linkedChestId: string;
  unlocksBonusChestId: string;
}

export function TodoListsView({
  todoLists,
  profiles = [],
  activeProfile,
  isAdmin = false,
  onSaveTodoLists,
  onTodoListsChanged,
}: TodoListsViewProps) {
  const { lang } = useI18n();
  const isAdminUser = isAdmin || (!activeProfile && profiles.length === 0);
  const isManager = Boolean(
    isAdmin ||
      (activeProfile
        ? activeProfile.role === 'admin' || activeProfile.role === 'parent'
        : profiles.length === 0)
  );
  const canCreatePersonalNote = Boolean(
    isAdminUser || (activeProfile && activeProfile.permissions.canEditTodos)
  );

  // Lists not assigned to the profile only show its own tasks; the server refuses writes to them
  const fullListIds = !isAdminUser && activeProfile ? getFullTodoListIds(activeProfile) : null;
  const isWritableList = (listId: string) => fullListIds === null || fullListIds.has(listId);

  const canModifyTask = (item: TodoItem): boolean => {
    if (isAdminUser) return true;
    if (!activeProfile || !activeProfile.permissions.canEditTodos) return false;
    if (!todoLists.some((l) => isWritableList(l.id) && l.items.some((i) => i.id === item.id))) return false;
    if ((item.points ?? 0) > 0) return false;
    if (item.requiresApproval || item.linkedChestId || item.unlocksBonusChestId) return false;
    if (item.recurrence && item.recurrence !== 'once') return false;
    const itemAssignees = getTaskAssigneeIds(item);
    if (itemAssignees.length > 1 || (itemAssignees.length === 1 && itemAssignees[0] !== activeProfile.id)) {
      return false;
    }
    if (!item.createdByProfileId || item.createdByProfileId !== activeProfile.id) return false;
    return true;
  };

  const [selectedView, setViewMode] = useState<'tasks' | 'rewards' | 'manage'>('tasks');
  // Parents manage rewards right here; the server enforces the same rule (`isRewardsManager`)
  const canManageRewards = Boolean(isAdmin || activeProfile?.role === 'admin' || activeProfile?.role === 'parent');
  const viewMode = selectedView === 'manage' && !canManageRewards ? 'tasks' : selectedView;
  const [activeListId, setActiveListId] = useState<string>(() => todoLists[0]?.id ?? '');
  const [statusFilter, setStatusFilter] = useState<'all' | 'mine' | 'open' | 'approval' | 'done'>('open');
  const [categoryFilter, setCategoryFilter] = useState<TodoCategory | 'all'>('all');
  const [profileOnly, setProfileOnly] = useState(false);

  const [newListName, setNewListName] = useState('');
  const [showNewList, setShowNewList] = useState(false);

  // Quick-add bar
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPoints, setQuickPoints] = useState<number>(10);
  const [quickCategory, setQuickCategory] = useState<TodoCategory>('household');
  const [quickRecurrence, setQuickRecurrence] = useState<TodoRecurrence>('once');
  const [quickApproval, setQuickApproval] = useState(true);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  // Full Task Modal (no backdrop close!)
  const [taskModal, setTaskModal] = useState<TaskFormState | null>(null);

  // Rewards & Chests state
  const [rewardsData, setRewardsData] = useState<RewardsView | null>(null);
  const [templates, setTemplates] = useState<TodoTaskTemplate[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Selected member account for Managers inspecting Rewards/Inventory
  const memberProfiles = useMemo(
    () => profiles.filter((p) => p.role === 'member'),
    [profiles]
  );
  const [inspectProfileId, setInspectProfileId] = useState<string>(() => activeProfile?.id ?? '');

  // Chest Opening Reveal Modal (no backdrop close!)
  const [chestReveal, setChestReveal] = useState<{
    opening: boolean;
    chestName: string;
    accentColor?: string;
    voucher?: MemberVoucher;
  } | null>(null);

  // "Who did it?" before points are paid by a parent or admin
  const [recipientRequest, setRecipientRequest] = useState<RecipientRequest | null>(null);

  // Confetti rain: every number is a new one, 0 means none
  const [confettiRun, setConfettiRun] = useState(0);
  const celebrate = () => setConfettiRun((n) => n + 1);

  // The won voucher is stored, so the dialog can close by itself
  const revealedVoucherId = chestReveal?.voucher?.id;
  useEffect(() => {
    if (!revealedVoucherId) return;
    const timer = window.setTimeout(() => setChestReveal(null), CHEST_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [revealedVoucherId]);

  useEffect(() => {
    if (activeProfile?.id) {
      setInspectProfileId(activeProfile.id);
    }
  }, [activeProfile?.id]);

  const loadRewards = useCallback(async () => {
    const res = await fetchRewardsApi().catch(() => null);
    if (res?.ok && res.rewards) {
      setRewardsData(res.rewards);
      if (Array.isArray(res.templates)) setTemplates(res.templates);
    }
  }, []);

  useEffect(() => {
    void loadRewards();
    // viewMode: the management view changes points and chests on its own
  }, [loadRewards, activeProfile?.id, isAdmin, viewMode]);

  // An approval on another device also changes points and chests
  useEffect(() => {
    const reload = () => void loadRewards();
    window.addEventListener(HUB_CHANGED_EVENT, reload);
    return () => window.removeEventListener(HUB_CHANGED_EVENT, reload);
  }, [loadRewards]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const assignedIds = activeProfile?.assignedTodoListIds ?? [];
  const hasProfileFilter = Boolean(activeProfile && assignedIds.length > 0);
  const visibleLists = useMemo(() => {
    if (hasProfileFilter && profileOnly) {
      const matched = todoLists.filter((l) => assignedIds.includes(l.id));
      return matched.length > 0 ? matched : todoLists;
    }
    return todoLists;
  }, [todoLists, hasProfileFilter, profileOnly, assignedIds]);

  useEffect(() => {
    if (visibleLists.length > 0 && !visibleLists.some((l) => l.id === activeListId)) {
      setActiveListId(visibleLists[0].id);
    }
  }, [visibleLists, activeListId]);

  const activeList = visibleLists.find((l) => l.id === activeListId) ?? visibleLists[0] ?? null;

  const currentAccountProfileId = isManager
    ? inspectProfileId || activeProfile?.id || memberProfiles[0]?.id || ''
    : activeProfile?.id || '';

  const currentAccount = useMemo(() => {
    if (!rewardsData || !currentAccountProfileId) {
      return { profileId: currentAccountProfileId, points: 0, currentStreak: 0, longestStreak: 0, completedDaysHistory: [] };
    }
    return (
      rewardsData.accounts[currentAccountProfileId] ?? {
        profileId: currentAccountProfileId,
        points: 0,
        currentStreak: 0,
        longestStreak: 0,
        completedDaysHistory: [],
      }
    );
  }, [rewardsData, currentAccountProfileId]);

  const purchasableChests = useMemo(
    () =>
      (rewardsData?.chests ?? [])
        .filter((c) => c.active && c.tier !== 'streak' && c.cost > 0)
        .sort((a, b) => a.cost - b.cost),
    [rewardsData?.chests]
  );

  const nextChest = useMemo(() => {
    if (purchasableChests.length === 0) return null;
    return (
      purchasableChests.find((c) => c.cost > currentAccount.points) ??
      purchasableChests[purchasableChests.length - 1]
    );
  }, [purchasableChests, currentAccount.points]);

  const unopenedBonusChests = useMemo(
    () =>
      (rewardsData?.bonusChests ?? []).filter(
        (b) => !b.opened && b.profileId === currentAccountProfileId
      ),
    [rewardsData?.bonusChests, currentAccountProfileId]
  );

  const pendingApprovalCount = useMemo(() => {
    let count = 0;
    for (const l of todoLists) {
      for (const it of l.items) {
        if (isTaskIndividualMulti(it)) {
          const ids = getTaskAssigneeIds(it);
          for (const uid of ids) {
            if (it.completionsByUser?.[uid]?.status === 'pending_approval') count += 1;
          }
        } else if (it.status === 'pending_approval') {
          count += 1;
        }
      }
    }
    return count;
  }, [todoLists]);

  const profileMap = useMemo(() => {
    const m = new Map<string, FamilyProfile>();
    for (const p of profiles) m.set(p.id, p);
    return m;
  }, [profiles]);

  const profileNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of profiles) m.set(p.id, p.displayName || p.name);
    return m;
  }, [profiles]);

  const chestMap = useMemo(() => {
    const m = new Map<string, TreasureChestConfig>();
    for (const c of rewardsData?.chests ?? []) m.set(c.id, c);
    return m;
  }, [rewardsData?.chests]);

  // Filtered tasks (for 'approval' tab, show pending approvals across ALL lists so parents never miss one!)
  const displayedTasks = useMemo(() => {
    const source: Array<{ listId: string; listName: string; item: TodoItem }> =
      statusFilter === 'approval'
        ? todoLists.flatMap((l) => l.items.map((item) => ({ listId: l.id, listName: l.name, item })))
        : activeList
          ? activeList.items.map((item) => ({ listId: activeList.id, listName: activeList.name, item }))
          : [];

    return source.filter(({ item }) => {
      const st = getEffectiveTaskStatus(item, activeProfile?.id, isManager);
      if (categoryFilter !== 'all' && (item.category ?? 'household') !== categoryFilter) return false;
      if (statusFilter === 'open') return st === 'open' || st === 'pending_approval';
      if (statusFilter === 'done') return st === 'done';
      if (statusFilter === 'approval') return st === 'pending_approval';
      if (statusFilter === 'mine') {
        if (!activeProfile) return true;
        const ids = getTaskAssigneeIds(item);
        return ids.length === 0 || ids.includes(activeProfile.id);
      }
      return true;
    });
  }, [todoLists, activeList, statusFilter, categoryFilter, activeProfile, isManager]);

  const handleCreateList = async () => {
    if (!isAdminUser) return;
    const name = newListName.trim();
    if (!name) return;
    const created: TodoList = {
      id: `todo-${Date.now()}`,
      name,
      color: LIST_COLORS[todoLists.length % LIST_COLORS.length],
      items: [],
    };
    await onSaveTodoLists([...todoLists, created]);
    setActiveListId(created.id);
    setNewListName('');
    setShowNewList(false);
  };

  const handleDeleteList = async (id: string) => {
    if (!isAdminUser) return;
    const next = todoLists.filter((l) => l.id !== id);
    await onSaveTodoLists(next);
    if (activeListId === id) setActiveListId(next[0]?.id ?? '');
  };

  const handleQuickAddTask = async () => {
    const title = quickTitle.trim();
    if (!title || !activeList || !canCreatePersonalNote) return;
    const item: TodoItem = isAdminUser
      ? {
          id: `task-${Date.now()}`,
          title,
          done: false,
          status: 'open',
          priority: quickPoints >= 20 ? 'high' : 'normal',
          category: quickCategory,
          points: Math.max(0, Math.round(quickPoints)),
          recurrence: quickRecurrence,
          requiresApproval: quickApproval && quickPoints > 0,
          createdAt: new Date().toISOString(),
          createdByProfileId: activeProfile?.id,
          createdByName: activeProfile?.displayName || activeProfile?.name,
        }
      : {
          id: `task-${Date.now()}`,
          title,
          done: false,
          status: 'open',
          priority: 'normal',
          category: 'personal',
          points: 0,
          recurrence: 'once',
          requiresApproval: false,
          assignedToProfileId: activeProfile?.id,
          createdAt: new Date().toISOString(),
          createdByProfileId: activeProfile?.id,
          createdByName: activeProfile?.displayName || activeProfile?.name,
        };
    const next = todoLists.map((l) =>
      l.id === activeList.id ? { ...l, items: [item, ...l.items] } : l
    );
    await onSaveTodoLists(next);
    setQuickTitle('');
    setSelectedTemplateId('');
    setQuickApproval(true);
  };

  const handleSelectTemplate = (tplId: string) => {
    if (!isAdminUser) return;
    setSelectedTemplateId(tplId);
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setQuickTitle(lang === 'de' ? tpl.titleDe : tpl.titleEn);
    setQuickPoints(tpl.points);
    setQuickCategory(tpl.category);
    setQuickRecurrence(tpl.recurrence);
  };

  const openNewTaskModal = () => {
    if (!activeList || !isAdminUser) return;
    setTaskModal({
      listId: activeList.id,
      title: quickTitle.trim(),
      category: quickCategory,
      points: quickPoints,
      recurrence: quickRecurrence,
      recurrenceDays: [1, 2, 3, 4, 5],
      assignedUserIds: [],
      assignmentMode: 'individual',
      requiresApproval: quickApproval ? null : false,
      priority: 'normal',
      dueDate: '',
      linkedChestId: '',
      unlocksBonusChestId: '',
    });
  };

  const openEditTaskModal = (listId: string, item: TodoItem) => {
    if (!canModifyTask(item)) return;
    const existingIds = getTaskAssigneeIds(item);
    setTaskModal({
      id: item.id,
      listId,
      title: item.title,
      category: item.category ?? 'household',
      points: isAdminUser ? item.points ?? 10 : 0,
      recurrence: isAdminUser ? item.recurrence ?? 'once' : 'once',
      recurrenceDays: item.recurrenceDays ?? [6],
      assignedUserIds: isAdminUser ? existingIds : activeProfile ? [activeProfile.id] : [],
      assignmentMode: isAdminUser ? getTaskMode(item) : 'first_wins',
      requiresApproval: !isAdminUser
        ? false
        : (item.points ?? 0) > 0
          ? needsApproval(item)
          : item.requiresApproval || null,
      priority: item.priority ?? 'normal',
      dueDate: item.dueDate ?? '',
      linkedChestId: isAdminUser ? item.linkedChestId ?? '' : '',
      unlocksBonusChestId: isAdminUser ? item.unlocksBonusChestId ?? '' : '',
    });
  };

  const handleSaveTaskModal = async () => {
    if (!taskModal || !taskModal.title.trim()) return;
    const isEdit = Boolean(taskModal.id);
    if (!isEdit && !isAdminUser) return;
    const normalizedAssigneeIds = Array.from(new Set(taskModal.assignedUserIds.filter(Boolean)));
    const effectiveMode: TodoAssignmentMode | undefined =
      normalizedAssigneeIds.length > 1 ? taskModal.assignmentMode : undefined;

    const nextLists = todoLists.map((l) => {
      if (l.id !== taskModal.listId) return l;
      if (isEdit) {
        return {
          ...l,
          items: l.items.map((it) => {
            if (it.id !== taskModal.id) return it;
            if (!canModifyTask(it)) return it;
            if (!isAdminUser) {
              return {
                ...it,
                title: taskModal.title.trim(),
                category: taskModal.category,
                points: 0,
                recurrence: 'once' as const,
                recurrenceDays: undefined,
                assignedToProfileId: activeProfile?.id,
                assignedUserIds: activeProfile ? [activeProfile.id] : undefined,
                assignmentMode: undefined,
                requiresApproval: false,
                linkedChestId: undefined,
                unlocksBonusChestId: undefined,
              };
            }
            return {
              ...it,
              title: taskModal.title.trim(),
              category: taskModal.category,
              points: Math.max(0, Math.round(taskModal.points)),
              recurrence: taskModal.recurrence,
              recurrenceDays:
                taskModal.recurrence === 'weekly' || taskModal.recurrence === 'daily'
                  ? taskModal.recurrenceDays
                  : undefined,
              assignedUserIds: normalizedAssigneeIds.length > 0 ? normalizedAssigneeIds : undefined,
              assignedToProfileId: normalizedAssigneeIds.length === 1 ? normalizedAssigneeIds[0] : undefined,
              assignmentMode: effectiveMode,
              requiresApproval: taskModal.requiresApproval ?? taskModal.points > 0,
              priority: taskModal.priority,
              dueDate: taskModal.dueDate || undefined,
              linkedChestId: taskModal.linkedChestId || undefined,
              unlocksBonusChestId: taskModal.unlocksBonusChestId || undefined,
            };
          }),
        };
      }
      const created: TodoItem = {
        id: `task-${Date.now()}`,
        title: taskModal.title.trim(),
        done: false,
        status: 'open',
        category: taskModal.category,
        points: Math.max(0, Math.round(taskModal.points)),
        recurrence: taskModal.recurrence,
        recurrenceDays:
          taskModal.recurrence === 'weekly' ? taskModal.recurrenceDays : undefined,
        assignedUserIds: normalizedAssigneeIds.length > 0 ? normalizedAssigneeIds : undefined,
        assignedToProfileId: normalizedAssigneeIds.length === 1 ? normalizedAssigneeIds[0] : undefined,
        assignmentMode: effectiveMode,
        requiresApproval: taskModal.requiresApproval ?? taskModal.points > 0,
        priority: taskModal.priority,
        dueDate: taskModal.dueDate || undefined,
        linkedChestId: taskModal.linkedChestId || undefined,
        unlocksBonusChestId: taskModal.unlocksBonusChestId || undefined,
        createdAt: new Date().toISOString(),
        createdByProfileId: activeProfile?.id,
        createdByName: activeProfile?.displayName || activeProfile?.name,
      };
      return { ...l, items: [created, ...l.items] };
    });
    await onSaveTodoLists(nextLists);
    setTaskModal(null);
    setQuickTitle('');
    showToast('ok', lang === 'de' ? 'Aufgabe gespeichert.' : 'Task saved.');
  };

  const handleToggleTask = async (listId: string, item: TodoItem, explicitProfileId?: string) => {
    const individual = isTaskIndividualMulti(item);
    const targetUid =
      explicitProfileId ||
      (individual && !isManager ? activeProfile?.id : undefined) ||
      (individual && isManager && activeProfile && getTaskAssigneeIds(item).includes(activeProfile.id)
        ? activeProfile.id
        : undefined);
    const st =
      individual && targetUid
        ? item.completionsByUser?.[targetUid]?.status ?? 'open'
        : getEffectiveTaskStatus(item, activeProfile?.id, isManager);

    if (st === 'done' && !isManager) return;
    const open = st !== 'done' && st !== 'pending_approval';
    if (open && isManager && profiles.length > 0 && (item.points ?? 0) > 0) {
      setRecipientRequest({ kind: 'complete', listId, item, shareId: explicitProfileId });
      return;
    }
    setBusyId(item.id);
    try {
      if (st === 'done' || st === 'pending_approval') {
        const res = await reopenTodoItemApi(listId, item.id, targetUid);
        if (!res.ok) {
          showToast('err', res.error || (lang === 'de' ? 'Nicht erlaubt.' : 'Not allowed.'));
          return;
        }
        if (res.todoLists) {
          onTodoListsChanged(res.todoLists);
          if (res.rewards) setRewardsData(res.rewards);
        }
        return;
      }
      await completeTask(listId, item, targetUid ?? activeProfile?.id);
    } finally {
      setBusyId(null);
    }
  };

  /** Toast after a parent or admin has said who did it (`chosen`, `null` for without points). */
  const showAwarded = (
    res: {
      alreadyAwarded?: boolean;
      pointsAwarded?: number;
      awardedToProfileId?: string;
      bonusChestsGranted?: Array<{ chestName: string }>;
    },
    chosen: string | null
  ) => {
    const de = lang === 'de';
    if (res.alreadyAwarded) {
      showToast('ok', ALREADY_AWARDED[de ? 'de' : 'en']);
      return;
    }
    if (!res.awardedToProfileId) {
      // The server names nobody for a task that was done in the meantime, too
      if (chosen) showToast('ok', de ? 'War schon erledigt.' : 'Was done already.');
      else showToast('ok', de ? 'Erledigt — ohne Punkte.' : 'Done — without points.');
      return;
    }
    const name = profileNameMap.get(res.awardedToProfileId) || res.awardedToProfileId;
    const chest = res.bonusChestsGranted?.[0]?.chestName;
    const bonus = chest ? (de ? ` · Bonus-Truhe „${chest}“` : ` · Bonus chest "${chest}"`) : '';
    showToast('ok', `+${res.pointsAwarded ?? 0} ${de ? 'Pkt. an' : 'pts to'} ${name}${bonus}`);
  };

  /** `awardTo` is set when a parent or admin has named who did it. */
  const completeTask = async (
    listId: string,
    item: TodoItem,
    shareId: string | undefined,
    awardTo?: string | null
  ) => {
    const individual = isTaskIndividualMulti(item);
    setBusyId(item.id);
    try {
      const res = await completeTodoItemApi(listId, item.id, shareId, awardTo);
      if (!res.ok) {
        showToast('err', res.error || (lang === 'de' ? 'Fehler beim Abhaken.' : 'Could not complete task.'));
        return;
      }
      celebrate();
      if (res.todoLists) onTodoListsChanged(res.todoLists);
      if (res.rewards) setRewardsData(res.rewards);
      if (awardTo !== undefined) {
        showAwarded(res, awardTo);
      } else if (res.pendingApproval) {
        showToast(
          'ok',
          lang === 'de'
            ? 'Abgehakt — wartet auf Freigabe durch Eltern.'
            : 'Checked off — waiting for parent approval.'
        );
      } else if (res.alreadyAwarded) {
        showToast('ok', ALREADY_AWARDED[lang === 'de' ? 'de' : 'en']);
      } else if ((res.bonusChestsGranted ?? []).length > 0) {
        const b = res.bonusChestsGranted![0];
        showToast(
          'ok',
          lang === 'de'
            ? `+${res.pointsAwarded ?? 0} Pkt. · Bonus-Truhe „${b.chestName}“ freigeschaltet!`
            : `+${res.pointsAwarded ?? 0} pts · Bonus chest "${b.chestName}" unlocked!`
        );
      } else if (
        (res.pointsAwarded ?? 0) === 0 &&
        (item.points ?? 0) > 0 &&
        !individual &&
        getTaskAssigneeIds(item).length > 1 &&
        !(activeProfile && getTaskAssigneeIds(item).includes(activeProfile.id))
      ) {
        showToast(
          'ok',
          lang === 'de'
            ? 'Erledigt — ohne Punkte, weil offen ist, wer es gemacht hat.'
            : 'Done — no points, since it is unclear who did it.'
        );
      } else if ((res.pointsAwarded ?? 0) > 0) {
        showToast(
          'ok',
          lang === 'de'
            ? `+${res.pointsAwarded} Punkte gutgeschrieben!`
            : `+${res.pointsAwarded} points awarded!`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveTask = async (listId: string, item: TodoItem, profileId?: string) => {
    if (profiles.length > 0 && (item.points ?? 0) > 0) {
      const assignees = getTaskAssigneeIds(item);
      // Same order as the server: the share of a multi-member task, else who handed it in
      const submittedBy = isTaskIndividualMulti(item)
        ? profileId ?? assignees.find((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval')
        : item.completedByProfileId ?? (assignees.length === 1 ? assignees[0] : undefined);
      setRecipientRequest({ kind: 'approve', listId, item, shareId: profileId, submittedBy });
      return;
    }
    await approveTask(listId, item, profileId);
  };

  const approveTask = async (listId: string, item: TodoItem, shareId?: string, awardTo?: string | null) => {
    setBusyId(item.id);
    try {
      const res = await approveTodoItemApi(listId, item.id, shareId, awardTo);
      if (!res.ok) {
        showToast('err', res.error || 'Error');
        return;
      }
      if (res.todoLists) onTodoListsChanged(res.todoLists);
      if (res.rewards) setRewardsData(res.rewards);
      if (awardTo === undefined) showToast('ok', lang === 'de' ? 'Bestätigt.' : 'Approved.');
      else showAwarded(res, awardTo);
    } finally {
      setBusyId(null);
    }
  };

  const handleRecipient = (awardTo: string | null) => {
    if (!recipientRequest) return;
    const { kind, listId, item, shareId } = recipientRequest;
    setRecipientRequest(null);
    if (kind === 'approve') {
      void approveTask(listId, item, shareId, awardTo);
      return;
    }
    void completeTask(listId, item, shareId, awardTo);
  };

  const handleRejectTask = async (listId: string, item: TodoItem, profileId?: string) => {
    setBusyId(item.id);
    try {
      const res = await rejectTodoItemApi(listId, item.id, profileId);
      if (res.ok && res.todoLists) {
        onTodoListsChanged(res.todoLists);
        if (res.rewards) setRewardsData(res.rewards);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTask = async (listId: string, item: TodoItem) => {
    if (!canModifyTask(item)) return;
    const next = todoLists.map((l) =>
      l.id === listId ? { ...l, items: l.items.filter((it) => it.id !== item.id) } : l
    );
    await onSaveTodoLists(next);
  };

  const handleOpenChest = async (chest: TreasureChestConfig, bonusChestId?: string) => {
    if (!currentAccountProfileId) return;
    setChestReveal({
      opening: true,
      chestName: chest.name,
      accentColor: chest.accentColor,
    });
    const [res] = await Promise.all([
      // A lost connection must not leave the dialog shaking without a way out
      openTreasureChestApi({
        chestId: chest.id,
        bonusChestId,
        profileId: currentAccountProfileId,
      }).catch(() => ({ ok: false, error: undefined, voucher: undefined, rewards: undefined })),
      new Promise((resolve) => window.setTimeout(resolve, 700)),
    ]);
    if (!res.ok || !res.voucher) {
      setChestReveal(null);
      showToast('err', res.error || (lang === 'de' ? 'Truhe konnte nicht geöffnet werden.' : 'Failed to open chest.'));
      return;
    }
    if (res.rewards) setRewardsData(res.rewards);
    setChestReveal({
      opening: false,
      chestName: chest.name,
      accentColor: chest.accentColor,
      voucher: res.voucher,
    });
    celebrate();
  };

  const handleRedeemDirect = async (rewardId: string) => {
    if (!currentAccountProfileId) return;
    setBusyId(rewardId);
    try {
      const res = await redeemDirectRewardApi({ rewardId, profileId: currentAccountProfileId });
      if (!res.ok) {
        showToast('err', res.error || 'Error');
        return;
      }
      if (res.rewards) setRewardsData(res.rewards);
      showToast(
        'ok',
        lang === 'de'
          ? `Gutschein „${res.voucher?.title}“ im Inventar abgelegt.`
          : `Voucher "${res.voucher?.title}" added to inventory.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleFulfillVoucher = async (voucherId: string) => {
    setBusyId(voucherId);
    try {
      const res = await fulfillVoucherApi(voucherId);
      if (res.ok && res.rewards) {
        setRewardsData(res.rewards);
        showToast('ok', lang === 'de' ? 'Gutschein als eingelöst markiert.' : 'Voucher marked as redeemed.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const reqStreakDays = rewardsData?.streakRule.requiredDays ?? 5;
  const currentIsoWeekStart = useMemo(() => toLocalDateKey(startOfIsoWeek(new Date())), []);

  const getIsoWeekStreak = useCallback(
    (acc?: { currentStreak?: number; lastCompletedDate?: string }) => {
      if (!acc || !acc.currentStreak || acc.currentStreak <= 0) return 0;
      if (acc.lastCompletedDate && acc.lastCompletedDate < currentIsoWeekStart) return 0;
      return Math.min(reqStreakDays, acc.currentStreak);
    },
    [currentIsoWeekStart, reqStreakDays]
  );

  const streakProgressInCycle = getIsoWeekStreak(currentAccount);

  const memberVouchers = useMemo(
    () =>
      (rewardsData?.vouchers ?? []).filter((v) =>
        isManager && viewMode === 'rewards' && !inspectProfileId
          ? true
          : v.profileId === currentAccountProfileId
      ),
    [rewardsData?.vouchers, currentAccountProfileId, isManager, viewMode, inspectProfileId]
  );

  const openVouchersForParents = useMemo(
    () => (rewardsData?.vouchers ?? []).filter((v) => !v.redeemed),
    [rewardsData?.vouchers]
  );

  const memberLedger = useMemo(
    () =>
      (rewardsData?.ledger ?? [])
        .filter((e) => e.profileId === currentAccountProfileId)
        .slice(0, 15),
    [rewardsData?.ledger, currentAccountProfileId]
  );

  const directRewards = useMemo(
    () =>
      (rewardsData?.rewards ?? []).filter(
        (r) => r.active && r.directRedeemEnabled && (r.directCost ?? 0) > 0
      ),
    [rewardsData?.rewards]
  );

  const currentAccountProfile = useMemo(
    () => profiles.find((p) => p.id === currentAccountProfileId) ?? activeProfile ?? null,
    [profiles, currentAccountProfileId, activeProfile]
  );

  return (
    <div className="space-y-5">
      {/* ── Calm Top Summary Strip: Points, 5-Day Streak, Chest Progress & Mode Switch ── */}
      <div className="np-card oh-profile-bg-wrap flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:justify-between">
        {currentAccountProfile?.backgroundImageUrl && (
          <>
            <img
              src={currentAccountProfile.backgroundImageUrl}
              alt=""
              aria-hidden="true"
              className="oh-profile-bg-img"
            />
            <div className="oh-profile-bg-scrim" aria-hidden="true" />
          </>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {/* Points Pill */}
          <div className="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <Coins className="h-4 w-4 text-amber-400" />
            <div>
              <div className="text-[10px] font-medium tracking-wider text-amber-300/80 uppercase">
                {profileNameMap.get(currentAccountProfileId) || (lang === 'de' ? 'Punkte' : 'Points')}
              </div>
              <div className="font-mono text-sm font-bold text-amber-200 tabular-nums">
                {currentAccount.points} {lang === 'de' ? 'Pkt.' : 'pts'}
              </div>
            </div>
          </div>

          {/* 5-Day Weekly Streak Pill */}
          {rewardsData?.streakRule.enabled !== false && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
              <Flame className="h-4 w-4 text-emerald-400" />
              <div>
                <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-emerald-300/80 uppercase">
                  <span>{lang === 'de' ? 'Wochen-Streak' : 'Weekly Streak'}</span>
                  <span className="font-mono font-bold text-emerald-200">
                    {streakProgressInCycle}/{reqStreakDays}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1">
                  {Array.from({ length: reqStreakDays }).map((_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 w-4 rounded-full ${
                        i < streakProgressInCycle ? 'bg-emerald-400' : 'bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Progress to Next Chest */}
          {nextChest && (
            <div className="hidden min-w-[170px] flex-col gap-1 rounded-2xl border border-slate-800 bg-slate-950/70 px-3 py-2 md:flex">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span className="truncate font-medium text-slate-200">
                  {nextChest.icon} {nextChest.name}
                </span>
                <span className="font-mono tabular-nums">
                  {Math.min(currentAccount.points, nextChest.cost)}/{nextChest.cost}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all"
                  style={{ width: `${Math.min(100, Math.round((currentAccount.points / Math.max(1, nextChest.cost)) * 100))}%` }}
                />
              </div>
            </div>
          )}

          {unopenedBonusChests.length > 0 && (
            <button
              type="button"
              onClick={() => setViewMode('rewards')}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-emerald-400/50 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {unopenedBonusChests.length}{' '}
                {lang === 'de' ? 'Bonus-Truhe bereit!' : 'Bonus chest ready!'}
              </span>
            </button>
          )}
        </div>

        {/* Mode Switch: Aufgaben | Schatztruhen & Inventar */}
        <div className="flex flex-wrap items-center gap-2">
          {isManager && profiles.length > 1 && (
            <select
              value={currentAccountProfileId}
              onChange={(e) => setInspectProfileId(e.target.value)}
              aria-label={lang === 'de' ? 'Mitglied wählen' : 'Select member'}
              className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName || p.name} ({rewardsData?.accounts[p.id]?.points ?? 0} Pkt.)
                </option>
              ))}
            </select>
          )}
          <div className="flex flex-wrap rounded-2xl border border-slate-800 bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => setViewMode('tasks')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                viewMode === 'tasks'
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Aufgaben' : 'Tasks'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('rewards')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                viewMode === 'rewards'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Gift className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Schatztruhen' : 'Chests'}</span>
              {unopenedBonusChests.length > 0 && (
                <span className="rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold text-slate-950">
                  {unopenedBonusChests.length}
                </span>
              )}
            </button>
            {canManageRewards && (
              <button
                type="button"
                onClick={() => setViewMode('manage')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  viewMode === 'manage'
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Verwalten' : 'Manage'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-xs ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {activeProfile?.role === 'member' && <TaskFeedback todoLists={todoLists} profileId={activeProfile.id} />}

      {viewMode === 'manage' ? (
        <RewardsAdminView
          profiles={profiles}
          todoLists={todoLists}
          onTodoListsChanged={onTodoListsChanged}
          canSeedTasks={isAdmin}
        />
      ) : viewMode === 'tasks' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Lists & Family Points Overview */}
          <aside className="space-y-4 lg:col-span-4">
            <div className="np-card space-y-4 rounded-3xl p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckSquare className="h-4 w-4 text-cyan-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {lang === 'de' ? 'Listen' : 'Lists'}
                  </h2>
                </div>
                {isAdminUser && (
                  <button
                    type="button"
                    onClick={() => setShowNewList((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> {lang === 'de' ? 'Neue Liste' : 'New List'}
                  </button>
                )}
              </div>

              {hasProfileFilter && activeProfile && (
                <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px]">
                  <span className="text-slate-300">{activeProfile.displayName || activeProfile.name}</span>
                  <button
                    type="button"
                    onClick={() => setProfileOnly((v) => !v)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-cyan-500/40"
                  >
                    {profileOnly
                      ? lang === 'de'
                        ? 'Alle Listen'
                        : 'All lists'
                      : lang === 'de'
                        ? 'Nur meine'
                        : 'My lists only'}
                  </button>
                </div>
              )}

              {showNewList && isAdminUser && (
                <div className="flex gap-2 rounded-2xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <input
                    type="text"
                    autoFocus
                    value={newListName}
                    onChange={(e) => setNewListName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleCreateList()}
                    placeholder={lang === 'de' ? 'Listenname…' : 'List name…'}
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateList()}
                    className="rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                  >
                    {lang === 'de' ? 'OK' : 'Add'}
                  </button>
                </div>
              )}

              <div className="space-y-2">
                {visibleLists.map((list) => {
                  const openCount = list.items.filter(
                    (i) => getEffectiveTaskStatus(i, activeProfile?.id, isManager) !== 'done'
                  ).length;
                  const selected = activeList?.id === list.id && statusFilter !== 'approval';
                  return (
                    <div
                      key={list.id}
                      onClick={() => {
                        setActiveListId(list.id);
                        if (statusFilter === 'approval') setStatusFilter('open');
                      }}
                      className={`flex cursor-pointer items-center justify-between rounded-2xl border px-3.5 py-2.5 transition ${
                        selected
                          ? 'border-cyan-500/50 bg-cyan-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: list.color }} />
                        <span className="truncate text-sm font-medium text-white">{list.name}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300 tabular-nums">
                          {openCount}
                        </span>
                        {isAdminUser && todoLists.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteList(list.id);
                            }}
                            className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Family Members Points & Streak Card */}
            {profiles.length > 0 && (
              <div className="np-card space-y-2.5 rounded-3xl p-5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Award className="h-4 w-4 text-amber-400" />
                  <span>{lang === 'de' ? 'Familien-Streaks & Punkte' : 'Family streaks & points'}</span>
                </div>
                <div className="space-y-1.5">
                  {profiles.map((p) => {
                    const acc = rewardsData?.accounts[p.id];
                    const pts = acc?.points ?? 0;
                    const streakCycle = getIsoWeekStreak(acc);
                    const bonusCnt = (rewardsData?.bonusChests ?? []).filter(
                      (b) => b.profileId === p.id && !b.opened
                    ).length;
                    // Only the own row shows progress towards the goal. Others show a running streak,
                    // never a missing one; their waiting chests are visible to managers only.
                    const isOwnRow = p.id === activeProfile?.id;
                    const showVault = isManager || isOwnRow;
                    const openedCnt = acc?.chestsOpened ?? 0;
                    return (
                      <div
                        key={p.id}
                        data-member-progress={p.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-slate-950"
                            style={{ backgroundColor: p.color || '#06b6d4' }}
                          >
                            {p.avatar || (p.displayName || p.name).slice(0, 1).toUpperCase()}
                          </span>
                          <span className="truncate font-medium text-slate-200">{p.displayName || p.name}</span>
                          {showVault && bonusCnt > 0 && (
                            <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                              🎁 {bonusCnt}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          {(isOwnRow || streakCycle > 0) && (
                            <span className="text-emerald-300" title={lang === 'de' ? 'Wochen-Streak' : 'Weekly streak'}>
                              🔥 {isOwnRow ? `${streakCycle}/${reqStreakDays}` : streakCycle}
                            </span>
                          )}
                          <span className="text-slate-400">
                            {openedCnt}{' '}
                            {lang === 'de' ? (openedCnt === 1 ? 'Truhe' : 'Truhen') : openedCnt === 1 ? 'chest' : 'chests'}
                          </span>
                          <span className="font-semibold text-amber-300">{pts} Pkt.</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>

          {/* Right: Task Filters, Quick-Add & Task List */}
          <section className="np-card space-y-4 rounded-3xl p-5 lg:col-span-8">
            {/* Compact Filter Tabs & Category Dropdown */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-800 bg-slate-950 p-1">
                {(
                  [
                    { id: 'all', de: 'Alle', en: 'All' },
                    { id: 'mine', de: 'Meine', en: 'Mine' },
                    { id: 'open', de: 'Offen', en: 'Open' },
                    ...(isManager
                      ? [{ id: 'approval' as const, de: `Freigabe (${pendingApprovalCount})`, en: `Approval (${pendingApprovalCount})` }]
                      : []),
                    { id: 'done', de: 'Erledigt', en: 'Done' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                      statusFilter === tab.id
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? tab.de : tab.en}
                  </button>
                ))}
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as TodoCategory | 'all')}
                className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">{lang === 'de' ? 'Alle Kategorien' : 'All categories'}</option>
                {(Object.keys(CATEGORY_META) as TodoCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {lang === 'de' ? CATEGORY_META[cat].de : CATEGORY_META[cat].en}
                  </option>
                ))}
              </select>
            </div>

            {/* Quick-Add Bar (Admins: full task + coins; Non-Admins with canEditTodos: 0-pt personal note only) */}
            {canCreatePersonalNote && activeList && isWritableList(activeList.id) && statusFilter !== 'approval' && (
              <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleQuickAddTask()}
                    placeholder={
                      isAdminUser
                        ? lang === 'de'
                          ? 'Neue Aufgabe eintippen…'
                          : 'Add a task…'
                        : lang === 'de'
                          ? 'Eigene Notiz-Aufgabe (0 Pkt.)…'
                          : 'Personal note task (0 pts)…'
                    }
                    className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isAdminUser && (
                      <select
                        value={quickPoints}
                        onChange={(e) => setQuickPoints(Number(e.target.value))}
                        className="rounded-xl border border-slate-800 bg-slate-900 px-2 py-2 font-mono text-xs text-amber-300"
                      >
                        {[5, 10, 15, 20, 30, 50].map((p) => (
                          <option key={p} value={p}>
                            +{p} Pkt.
                          </option>
                        ))}
                      </select>
                    )}
                    {isAdminUser && (
                      <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={quickApproval}
                          onChange={(e) => setQuickApproval(e.target.checked)}
                          className="accent-cyan-400"
                        />
                        <span>{lang === 'de' ? 'Freigabe nötig' : 'Needs approval'}</span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleQuickAddTask()}
                      disabled={!quickTitle.trim()}
                      className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-45"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{lang === 'de' ? 'Hinzufügen' : 'Add'}</span>
                    </button>
                    {isAdminUser && (
                      <button
                        type="button"
                        onClick={openNewTaskModal}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
                      >
                        {lang === 'de' ? 'Details' : 'Details'}
                      </button>
                    )}
                  </div>
                </div>
                {isAdminUser && templates.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span>{lang === 'de' ? 'Vorlage:' : 'Template:'}</span>
                    <select
                      value={selectedTemplateId}
                      onChange={(e) => handleSelectTemplate(e.target.value)}
                      className="max-w-full flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 sm:max-w-xs"
                    >
                      <option value="">
                        {lang === 'de' ? 'Alltags-Aufgabe auswählen…' : 'Pick a family task template…'}
                      </option>
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {lang === 'de' ? tpl.titleDe : tpl.titleEn} (+{tpl.points} Pkt.)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Task Rows */}
            <div className="space-y-2">
              {displayedTasks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  {statusFilter === 'approval'
                    ? lang === 'de'
                      ? 'Aktuell warten keine Aufgaben auf Freigabe.'
                      : 'No tasks waiting for approval right now.'
                    : lang === 'de'
                      ? 'Keine Aufgaben in dieser Ansicht.'
                      : 'No tasks in this view.'}
                </div>
              ) : (
                displayedTasks.map(({ listId, listName, item }) => {
                  const itemAssignees = getTaskAssigneeIds(item);
                  const individualMulti = isTaskIndividualMulti(item);
                  const taskMode = getTaskMode(item);
                  const st = getEffectiveTaskStatus(item, activeProfile?.id, isManager);
                  const isDone = st === 'done';
                  const isPending = st === 'pending_approval';
                  const isAssignedToMe =
                    itemAssignees.length === 0 ||
                    !activeProfile ||
                    itemAssignees.includes(activeProfile.id);
                  const cat = CATEGORY_META[item.category ?? 'household'] ?? CATEGORY_META.household;
                  const rec = RECURRENCE_META[item.recurrence ?? 'once'] ?? RECURRENCE_META.once;
                  const targetChest = item.linkedChestId ? chestMap.get(item.linkedChestId) : undefined;
                  const bonusChest = item.unlocksBonusChestId ? chestMap.get(item.unlocksBonusChestId) : undefined;
                  const pendingMemberIds = individualMulti
                    ? itemAssignees.filter((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval')
                    : [];
                  const review = activeProfile?.role === 'member' ? recentReview(item, activeProfile.id) : null;

                  return (
                    <div
                      key={`${listId}-${item.id}`}
                      data-task={item.title}
                      className={`flex flex-col gap-2 rounded-2xl border p-3.5 transition sm:flex-row sm:items-center sm:justify-between ${
                        isPending
                          ? 'border-amber-500/40 bg-amber-500/5'
                          : isDone
                            ? 'border-slate-800/70 bg-slate-950/40 opacity-75'
                            : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <button
                          type="button"
                          disabled={
                            busyId === item.id ||
                            (isDone && !isManager) ||
                            (!isManager && !isAssignedToMe)
                          }
                          onClick={() => void handleToggleTask(listId, item)}
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition ${
                            isDone
                              ? 'border-emerald-500 bg-emerald-500 text-slate-950 disabled:cursor-default'
                              : isPending
                                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                                : 'border-slate-600 bg-slate-900 hover:border-cyan-400 disabled:opacity-40'
                          }`}
                          title={
                            !isManager && !isAssignedToMe
                              ? lang === 'de'
                                ? 'Anderen Mitgliedern zugewiesen'
                                : 'Assigned to other members'
                              : isDone
                                ? isManager
                                  ? lang === 'de'
                                    ? 'Wieder öffnen'
                                    : 'Reopen'
                                  : lang === 'de'
                                    ? 'Bereits erledigt'
                                    : 'Completed'
                                : isPending
                                  ? lang === 'de'
                                    ? 'Zurückziehen'
                                    : 'Undo'
                                  : lang === 'de'
                                    ? 'Abhaken'
                                    : 'Complete'
                          }
                        >
                          {isDone ? <Check className="h-3.5 w-3.5" /> : isPending ? <Clock className="h-3.5 w-3.5" /> : null}
                        </button>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`text-sm font-medium ${isDone ? 'text-slate-400 line-through' : 'text-white'}`}>
                              {item.title}
                            </span>
                            {(item.points ?? 0) > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                                +{item.points} Pkt.
                              </span>
                            )}
                            {review?.status === 'rejected' && st === 'open' && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                {lang === 'de' ? 'Bitte nochmal' : 'Please try again'} · {review.byName}
                              </span>
                            )}
                            {review?.status === 'approved' && isDone && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                                {lang === 'de' ? 'Genehmigt' : 'Approved'} · {review.byName}
                              </span>
                            )}
                            {isPending && !individualMulti && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                <Clock className="h-3 w-3" />
                                {lang === 'de' ? 'Wartet auf Freigabe' : 'Awaiting approval'}
                                {item.completedByName ? ` · ${item.completedByName}` : ''}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                            <span className={`rounded-md border px-1.5 py-0.5 ${cat.cls}`}>
                              {lang === 'de' ? cat.de : cat.en}
                            </span>
                            {item.recurrence && item.recurrence !== 'once' && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5">
                                <Repeat className="h-2.5 w-2.5" />
                                {lang === 'de' ? rec.de : rec.en}
                              </span>
                            )}

                            {/* Calm Assignee Badges / Stacked Avatars */}
                            {itemAssignees.length === 0 ? (
                              <span className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5">
                                {lang === 'de' ? 'Alle / Wer zuerst schnappt' : 'All / First come'}
                              </span>
                            ) : itemAssignees.length === 1 ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                <span
                                  className="inline-block h-2 w-2 rounded-full"
                                  style={{ backgroundColor: profileMap.get(itemAssignees[0])?.color || '#06b6d4' }}
                                />
                                {profileNameMap.get(itemAssignees[0]) || itemAssignees[0]}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                <span className="flex -space-x-1">
                                  {itemAssignees.slice(0, 4).map((uid) => {
                                    const p = profileMap.get(uid);
                                    const label = p?.displayName || p?.name || uid;
                                    return (
                                      <span
                                        key={uid}
                                        className="flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold text-slate-950 ring-1 ring-slate-900"
                                        style={{ backgroundColor: p?.color || '#06b6d4' }}
                                        title={label}
                                      >
                                        {p?.avatar || label.slice(0, 1).toUpperCase()}
                                      </span>
                                    );
                                  })}
                                </span>
                                <span>
                                  {itemAssignees
                                    .map((uid) => profileNameMap.get(uid) || uid)
                                    .join(', ')}
                                </span>
                                <span className="text-slate-500">
                                  · {taskMode === 'individual'
                                    ? lang === 'de'
                                      ? 'Jeder einzeln'
                                      : 'Each'
                                    : lang === 'de'
                                      ? 'Wer zuerst schnappt'
                                      : 'First come'}
                                </span>
                              </span>
                            )}

                            {needsApproval(item) && !isDone && (
                              <span className="inline-flex items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                <ShieldCheck className="h-2.5 w-2.5 text-cyan-400" />
                                {lang === 'de' ? 'Freigabe' : 'Approval'}
                              </span>
                            )}
                            {targetChest && (
                              <span className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                → {targetChest.icon} {targetChest.name}
                              </span>
                            )}
                            {bonusChest && (
                              <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-300">
                                🎁 {bonusChest.name}
                              </span>
                            )}
                            {statusFilter === 'approval' && (
                              <span className="text-slate-500">· {listName}</span>
                            )}
                          </div>

                          {/* Per-Member Progress Pills for Multi-Assigned 'individual' Tasks */}
                          {individualMulti && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {itemAssignees.map((uid) => {
                                const mStatus = item.completionsByUser?.[uid]?.status ?? 'open';
                                const mName = profileNameMap.get(uid) || uid;
                                const pillCls =
                                  mStatus === 'done'
                                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                                    : mStatus === 'pending_approval'
                                      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                      : 'border-slate-800 bg-slate-900/80 text-slate-400';
                                return isManager ? (
                                  <button
                                    key={uid}
                                    type="button"
                                    disabled={busyId === item.id}
                                    onClick={() =>
                                      mStatus === 'pending_approval'
                                        ? void handleApproveTask(listId, item, uid)
                                        : void handleToggleTask(listId, item, uid)
                                    }
                                    title={
                                      mStatus === 'done'
                                        ? lang === 'de'
                                          ? `${mName}: erledigt (klicken zum Zurücksetzen)`
                                          : `${mName}: done (click to reopen)`
                                        : mStatus === 'pending_approval'
                                          ? lang === 'de'
                                            ? `${mName}: wartet auf Freigabe (klicken zum Bestätigen)`
                                            : `${mName}: pending approval (click to approve)`
                                          : lang === 'de'
                                            ? `${mName}: offen (klicken zum Abhaken)`
                                            : `${mName}: open (click to complete)`
                                    }
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition hover:brightness-110 ${pillCls}`}
                                  >
                                    <span>{mStatus === 'done' ? '✓' : mStatus === 'pending_approval' ? '⏳' : '○'}</span>
                                    <span>{mName}</span>
                                  </button>
                                ) : (
                                  <span
                                    key={uid}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${pillCls}`}
                                  >
                                    <span>{mStatus === 'done' ? '✓' : mStatus === 'pending_approval' ? '⏳' : '○'}</span>
                                    <span>{mName}</span>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {isManager && individualMulti && pendingMemberIds.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {pendingMemberIds.map((uid) => {
                              const mName = profileNameMap.get(uid) || uid;
                              return (
                                <div key={uid} className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busyId === item.id}
                                    onClick={() => void handleApproveTask(listId, item, uid)}
                                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    <span>✓ {mName}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === item.id}
                                    onClick={() => void handleRejectTask(listId, item, uid)}
                                    className="rounded-xl border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-300 hover:text-rose-300"
                                  >
                                    {lang === 'de' ? 'Zurück' : 'Reject'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {isPending && !individualMulti && isManager && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void handleApproveTask(listId, item)}
                              className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>
                                {lang === 'de' ? '✓ Bestätigen & Punkte gutschreiben' : '✓ Approve & award points'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void handleRejectTask(listId, item)}
                              className="rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300 hover:text-rose-300"
                            >
                              {lang === 'de' ? 'Zurück' : 'Reject'}
                            </button>
                          </>
                        )}
                        {canModifyTask(item) && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditTaskModal(listId, item)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                              title={lang === 'de' ? 'Bearbeiten' : 'Edit'}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTask(listId, item)}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                              title={lang === 'de' ? 'Löschen' : 'Delete'}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      ) : (
        /* ── REWARDS, TREASURE CHESTS & INVENTORY VIEW ── */
        <div className="space-y-5">
          {/* Earned Bonus Chests (Streak / Special Tasks) */}
          {unopenedBonusChests.length > 0 && (
            <div className="np-card space-y-3 rounded-3xl border border-emerald-500/35 bg-emerald-500/5 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <span>
                  {lang === 'de' ? 'Freigeschaltete Bonus-Truhen' : 'Unlocked Bonus Chests'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {unopenedBonusChests.map((b) => {
                  const cfg = chestMap.get(b.chestId) ?? {
                    id: b.chestId,
                    name: b.chestName,
                    tier: 'streak' as const,
                    cost: 0,
                    active: true,
                    icon: '🔥',
                  };
                  return (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-slate-950/80 p-3.5"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white">
                          {cfg.icon || '🎁'} {b.chestName}
                        </div>
                        <div className="truncate text-[11px] text-emerald-300/80">{b.reason}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleOpenChest(cfg, b.id)}
                        className="shrink-0 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        {lang === 'de' ? 'Öffnen' : 'Open'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Treasure Chests Grid */}
          <div className="np-card space-y-4 rounded-3xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-semibold text-white">
                  {lang === 'de' ? 'Schatztruhen' : 'Treasure Chests'}
                </h2>
              </div>
              <span className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Löse gesammelte Punkte für zufällige Prämien aus dem Truhen-Pool ein.'
                  : 'Redeem earned points for rewards from the chest pool.'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {purchasableChests.map((chest) => {
                const canAfford = currentAccount.points >= chest.cost;
                const pct = Math.min(100, Math.round((currentAccount.points / Math.max(1, chest.cost)) * 100));
                const pool = (rewardsData?.rewards ?? []).filter(
                  (r) => r.active && r.chestIds.includes(chest.id)
                );
                return (
                  <div
                    key={chest.id}
                    className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/75 p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-bold text-white">
                          {chest.icon || '🎁'} {chest.name}
                        </span>
                        <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300 tabular-nums">
                          {chest.cost} Pkt.
                        </span>
                      </div>
                      {chest.description && (
                        <p className="text-xs text-slate-400">{chest.description}</p>
                      )}
                      <div className="space-y-1 pt-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full transition-all ${canAfford ? 'bg-emerald-400' : 'bg-cyan-400'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-500">
                          <span>{pool.length} {lang === 'de' ? 'mögliche Belohnungen' : 'possible rewards'}</span>
                          <span className="font-mono tabular-nums">{pct}%</span>
                        </div>
                      </div>
                      {pool.length > 0 && (
                        <div className="space-y-1 border-t border-slate-800/80 pt-2 text-[11px] text-slate-400">
                          {pool.slice(0, 4).map((r) => (
                            <div key={r.id} className="truncate">
                              {r.icon || '•'} {r.title}
                            </div>
                          ))}
                          {pool.length > 4 && (
                            <div className="text-[10px] text-slate-500">
                              +{pool.length - 4} {lang === 'de' ? 'weitere' : 'more'}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!canAfford || pool.length === 0}
                      onClick={() => void handleOpenChest(chest)}
                      className="w-full rounded-xl bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                    >
                      {canAfford
                        ? lang === 'de'
                          ? `Truhe öffnen (${chest.cost} Pkt.)`
                          : `Open chest (${chest.cost} pts)`
                        : lang === 'de'
                          ? `Noch ${chest.cost - currentAccount.points} Pkt. nötig`
                          : `${chest.cost - currentAccount.points} pts needed`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Direct Redeemable Wish Rewards */}
          {directRewards.length > 0 && (
            <div className="np-card space-y-3 rounded-3xl p-5">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">
                  {lang === 'de' ? 'Direkt-Wunsch-Prämien (Gezielt sparen)' : 'Direct Wish Rewards (Save Up)'}
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {directRewards.map((r) => {
                  const cost = r.directCost ?? 0;
                  const canAfford = currentAccount.points >= cost && (r.stock === null || r.stock === undefined || r.stock > 0);
                  return (
                    <div
                      key={r.id}
                      className="flex flex-col justify-between gap-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-white">
                            {r.icon || '🎯'} {r.title}
                          </span>
                          <span className="shrink-0 rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
                            {cost} Pkt.
                          </span>
                        </div>
                        {r.description && <p className="text-[11px] text-slate-400">{r.description}</p>}
                      </div>
                      <button
                        type="button"
                        disabled={!canAfford || busyId === r.id}
                        onClick={() => void handleRedeemDirect(r.id)}
                        className="w-full rounded-xl border border-cyan-500/40 bg-cyan-500/15 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-500"
                      >
                        {lang === 'de' ? 'Direkt einlösen' : 'Redeem directly'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Inventory (My Vouchers) + Points Ledger */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="np-card space-y-3 rounded-3xl p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {lang === 'de' ? 'Mein Inventar (Gutscheine)' : 'My Inventory (Vouchers)'}
                  </h2>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  {memberVouchers.filter((v) => !v.redeemed).length} {lang === 'de' ? 'offen' : 'open'}
                </span>
              </div>

              {memberVouchers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'de'
                    ? 'Noch keine Gutscheine gewonnen. Erledige Aufgaben und öffne deine erste Schatztruhe!'
                    : 'No vouchers yet. Complete tasks and open your first chest!'}
                </p>
              ) : (
                <div className="max-h-[320px] space-y-2 overflow-y-auto pr-1">
                  {memberVouchers.map((v) => (
                    <div
                      key={v.id}
                      className={`flex items-center justify-between gap-2.5 rounded-2xl border p-3 ${
                        v.redeemed
                          ? 'border-slate-800/60 bg-slate-950/40 opacity-65'
                          : 'border-emerald-500/30 bg-emerald-500/5'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <span>{v.icon || '🎟️'}</span>
                          <span className={v.redeemed ? 'line-through text-slate-400' : ''}>{v.title}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          {v.chestName ? `${v.chestName} · ` : ''}
                          {new Date(v.wonAt).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-US')}
                          {v.redeemed && v.redeemedByName
                            ? ` · ${lang === 'de' ? 'Eingelöst' : 'Redeemed'} (${v.redeemedByName})`
                            : ''}
                        </div>
                      </div>
                      {!v.redeemed && isManager ? (
                        <button
                          type="button"
                          disabled={busyId === v.id}
                          onClick={() => void handleFulfillVoucher(v.id)}
                          className="shrink-0 rounded-xl bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                        >
                          {lang === 'de' ? '✓ Eingelöst' : '✓ Fulfilled'}
                        </button>
                      ) : (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            v.redeemed
                              ? 'bg-slate-800 text-slate-400'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {v.redeemed
                            ? lang === 'de'
                              ? 'Abgehakt'
                              : 'Redeemed'
                            : lang === 'de'
                              ? 'Einlösbar'
                              : 'Available'}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Parent/Admin compact open vouchers across ALL members */}
              {isManager && openVouchersForParents.length > 0 && (
                <div className="space-y-2 border-t border-slate-800/80 pt-3">
                  <div className="text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
                    {lang === 'de' ? 'Alle offenen Familien-Gutscheine' : 'All Open Family Vouchers'} (
                    {openVouchersForParents.length})
                  </div>
                  {openVouchersForParents.slice(0, 6).map((v) => (
                    <div
                      key={`mgr-${v.id}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-amber-200">
                          {profileNameMap.get(v.profileId) || v.profileId}:
                        </span>{' '}
                        <span className="text-slate-200">{v.title}</span>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === v.id}
                        onClick={() => void handleFulfillVoucher(v.id)}
                        className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        {lang === 'de' ? '✓ Eingelöst' : '✓ Redeemed'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Points Ledger */}
            <div className="np-card space-y-3 rounded-3xl p-5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">
                  {lang === 'de' ? 'Punkte-Verlauf' : 'Points History'}
                </h2>
              </div>
              {memberLedger.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'de' ? 'Noch keine Punkte-Buchungen.' : 'No points activity yet.'}
                </p>
              ) : (
                <div className="max-h-[320px] space-y-1.5 overflow-y-auto pr-1">
                  {memberLedger.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-slate-200">{entry.reason}</div>
                        <div className="text-[10px] text-slate-500">
                          {new Date(entry.createdAt).toLocaleString(lang === 'de' ? 'de-DE' : 'en-US', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div
                          className={`text-xs font-bold ${
                            entry.delta > 0
                              ? 'text-emerald-400'
                              : entry.delta < 0
                                ? 'text-rose-400'
                                : 'text-cyan-300'
                          }`}
                        >
                          {entry.delta > 0 ? `+${entry.delta}` : entry.delta} Pkt.
                        </div>
                        <div className="text-[10px] text-slate-500">Σ {entry.balanceAfter}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Task Editor Modal (Backdrop Click-to-Close strictly disabled!) ── */}
      {taskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {taskModal.id
                  ? lang === 'de'
                    ? 'Aufgabe bearbeiten'
                    : 'Edit Task'
                  : lang === 'de'
                    ? 'Neue Aufgabe'
                    : 'New Task'}
              </h3>
              <button
                type="button"
                onClick={() => setTaskModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  {lang === 'de' ? 'Aufgabe' : 'Task title'}
                </label>
                <input
                  type="text"
                  value={taskModal.title}
                  onChange={(e) => setTaskModal({ ...taskModal, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </div>

              <div className={isAdminUser ? 'grid grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    {lang === 'de' ? 'Kategorie' : 'Category'}
                  </label>
                  <select
                    value={taskModal.category}
                    onChange={(e) => setTaskModal({ ...taskModal, category: e.target.value as TodoCategory })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                  >
                    {(Object.keys(CATEGORY_META) as TodoCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {lang === 'de' ? CATEGORY_META[cat].de : CATEGORY_META[cat].en}
                      </option>
                    ))}
                  </select>
                </div>
                {isAdminUser && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      {lang === 'de' ? 'Punkte / Münzen' : 'Points / Coins'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      step={5}
                      value={taskModal.points}
                      onChange={(e) => setTaskModal({ ...taskModal, points: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-amber-300"
                    />
                  </div>
                )}
              </div>

              {isAdminUser && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      {lang === 'de' ? 'Wiederholung' : 'Recurrence'}
                    </label>
                    <select
                      value={taskModal.recurrence}
                      onChange={(e) => setTaskModal({ ...taskModal, recurrence: e.target.value as TodoRecurrence })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                    >
                      {(Object.keys(RECURRENCE_META) as TodoRecurrence[]).map((r) => (
                        <option key={r} value={r}>
                          {lang === 'de' ? RECURRENCE_META[r].de : RECURRENCE_META[r].en}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Admin-Only Multi-Select Assignment */}
                  <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label className="text-[11px] font-medium text-slate-300">
                        {lang === 'de' ? 'Zuweisung (Mehrfachauswahl)' : 'Assignees (Multi-select)'}
                      </label>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setTaskModal({
                              ...taskModal,
                              assignedUserIds: [],
                              assignmentMode: 'first_wins',
                            })
                          }
                          className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                            taskModal.assignedUserIds.length === 0
                              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                          }`}
                        >
                          {lang === 'de' ? 'Alle (offen)' : 'All (open)'}
                        </button>
                        {profiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setTaskModal({
                                ...taskModal,
                                assignedUserIds: profiles.map((p) => p.id),
                                assignmentMode: taskModal.assignedUserIds.length > 1 ? taskModal.assignmentMode : 'individual',
                              })
                            }
                            className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
                          >
                            {lang === 'de' ? 'Alle Mitglieder' : 'All members'}
                          </button>
                        )}
                        {profiles.some((p) => p.role === 'member') && (
                          <button
                            type="button"
                            onClick={() => {
                              const kidIds = profiles.filter((p) => p.role === 'member').map((p) => p.id);
                              setTaskModal({
                                ...taskModal,
                                assignedUserIds: kidIds,
                                assignmentMode: kidIds.length > 1 ? 'individual' : 'first_wins',
                              });
                            }}
                            className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white"
                          >
                            {lang === 'de' ? 'Alle Kinder' : 'All kids'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {profiles.map((p) => {
                        const selected = taskModal.assignedUserIds.includes(p.id);
                        const label = p.displayName || p.name;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              const nextIds = selected
                                ? taskModal.assignedUserIds.filter((id) => id !== p.id)
                                : [...taskModal.assignedUserIds, p.id];
                              setTaskModal({
                                ...taskModal,
                                assignedUserIds: nextIds,
                                assignmentMode:
                                  nextIds.length > 1
                                    ? taskModal.assignedUserIds.length <= 1
                                      ? 'individual'
                                      : taskModal.assignmentMode
                                    : 'first_wins',
                              });
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition ${
                              selected
                                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            <span
                              className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-slate-950"
                              style={{ backgroundColor: p.color || '#06b6d4' }}
                            >
                              {p.avatar || label.slice(0, 1).toUpperCase()}
                            </span>
                            <span>{label}</span>
                            {selected && <Check className="h-3 w-3 text-cyan-300" />}
                          </button>
                        );
                      })}
                    </div>

                    {taskModal.assignedUserIds.length > 1 && (
                      <div className="space-y-1.5 border-t border-slate-800/80 pt-2">
                        <div className="text-[10px] font-medium text-slate-400">
                          {lang === 'de' ? 'Erledigungs-Modus' : 'Completion mode'}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setTaskModal({ ...taskModal, assignmentMode: 'individual' })}
                            className={`rounded-xl border px-2.5 py-2 text-left transition ${
                              taskModal.assignmentMode === 'individual'
                                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">
                              {lang === 'de' ? 'Jeder einzeln' : 'Each individually'}
                            </div>
                            <div className="text-[10px] opacity-75">
                              {lang === 'de'
                                ? 'Eigener Status & Münzen pro Mitglied'
                                : 'Own status & coins per member'}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setTaskModal({ ...taskModal, assignmentMode: 'first_wins' })}
                            className={`rounded-xl border px-2.5 py-2 text-left transition ${
                              taskModal.assignmentMode === 'first_wins'
                                ? 'border-amber-500/60 bg-amber-500/15 text-amber-100'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">
                              {lang === 'de' ? 'Wer zuerst schnappt' : 'First come'}
                            </div>
                            <div className="text-[10px] opacity-75">
                              {lang === 'de'
                                ? 'Einmal erledigt = für alle fertig'
                                : 'Completed once = done for all'}
                            </div>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {taskModal.recurrence === 'weekly' && (
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
                        {lang === 'de' ? 'Wochentage' : 'Weekdays'}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {MONDAY_FIRST_WEEKDAYS.map(({ jsDay, de, en }) => {
                          const active = taskModal.recurrenceDays.includes(jsDay);
                          return (
                            <button
                              key={jsDay}
                              type="button"
                              onClick={() =>
                                setTaskModal({
                                  ...taskModal,
                                  recurrenceDays: active
                                    ? taskModal.recurrenceDays.filter((d) => d !== jsDay)
                                    : [...taskModal.recurrenceDays, jsDay],
                                })
                              }
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                                active
                                  ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                                  : 'border-slate-800 bg-slate-950 text-slate-400'
                              }`}
                            >
                              {lang === 'de' ? de : en}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={needsApproval({
                        points: taskModal.points,
                        requiresApproval: taskModal.requiresApproval ?? undefined,
                      })}
                      onChange={(e) => setTaskModal({ ...taskModal, requiresApproval: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    <span>
                      <span className="block">
                        {lang === 'de' ? 'Vor der Punktevergabe durch Eltern prüfen' : 'Parent checks before points are paid'}
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        {lang === 'de'
                          ? 'Aus: Punkte gibt es sofort beim Abhaken.'
                          : 'Off: points are paid as soon as it is ticked off.'}
                      </span>
                    </span>
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-300">
                        {lang === 'de' ? 'Ziel-Truhe (Hinweis)' : 'Target Chest (Hint)'}
                      </label>
                      <select
                        value={taskModal.linkedChestId}
                        onChange={(e) => setTaskModal({ ...taskModal, linkedChestId: e.target.value })}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                      >
                        <option value="">{lang === 'de' ? 'Keine' : 'None'}</option>
                        {(rewardsData?.chests ?? []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.icon} {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-300">
                        {lang === 'de' ? 'Sonderaufgabe → Direkt-Truhe' : 'Special → Unlock Bonus Chest'}
                      </label>
                      <select
                        value={taskModal.unlocksBonusChestId}
                        onChange={(e) => setTaskModal({ ...taskModal, unlocksBonusChestId: e.target.value })}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                      >
                        <option value="">{lang === 'de' ? 'Keine' : 'None'}</option>
                        {(rewardsData?.chests ?? []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.icon} {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => setTaskModal(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!taskModal.title.trim()}
                onClick={() => void handleSaveTaskModal()}
                className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-45"
              >
                {lang === 'de' ? 'Speichern' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {recipientRequest && isManager && (
        <TaskRecipientDialog
          request={recipientRequest}
          profiles={profiles}
          assigneeIds={getTaskAssigneeIds(recipientRequest.item)}
          onPick={handleRecipient}
          onClose={() => setRecipientRequest(null)}
        />
      )}

      {/* ── Chest Opening Reveal Modal (Backdrop Click-to-Close strictly disabled!) ── */}
      {chestReveal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={chestReveal.chestName}
            className="max-h-[90vh] w-full max-w-sm space-y-4 overflow-y-auto overflow-x-hidden rounded-3xl border border-amber-500/40 bg-slate-900 p-6 text-center shadow-2xl"
          >
            <TreasureChest
              open={!chestReveal.opening}
              accentColor={chestReveal.accentColor}
              prize={chestReveal.voucher?.icon || '🎉'}
            />
            {chestReveal.opening ? (
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">{chestReveal.chestName}</h3>
                <p className="text-xs text-slate-400">
                  {lang === 'de' ? 'Truhe wird geöffnet…' : 'Opening chest…'}
                </p>
              </div>
            ) : chestReveal.voucher ? (
              <div className="space-y-2">
                {chestReveal.voucher.rarity && (
                  <span
                    className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                      rarityStyle(chestReveal.voucher.rarity).cls
                    }`}
                  >
                    {lang === 'de'
                      ? rarityStyle(chestReveal.voucher.rarity).de
                      : rarityStyle(chestReveal.voucher.rarity).en}
                  </span>
                )}
                <h3 className="text-base font-bold text-white">{chestReveal.voucher.title}</h3>
                {chestReveal.voucher.description && (
                  <p className="text-xs text-slate-400">{chestReveal.voucher.description}</p>
                )}
                <p className="text-[11px] text-emerald-300">
                  {lang === 'de'
                    ? 'In deinem Inventar als Gutschein gespeichert.'
                    : 'Saved as a voucher in your inventory.'}
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setChestReveal(null)}
                    className="w-full rounded-xl bg-amber-500 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    {lang === 'de' ? 'Schließen' : 'Close'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {confettiRun > 0 && <Confetti key={confettiRun} onDone={() => setConfettiRun(0)} />}
    </div>
  );
}
