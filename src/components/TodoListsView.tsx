import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Edit3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { FamilyProfile, TodoItem, TodoList } from '@shared/types';
import { useI18n } from '../i18n';

interface TodoListsViewProps {
  todoLists: TodoList[];
  activeProfile?: FamilyProfile | null;
  onSaveTodoLists: (next: TodoList[]) => Promise<void>;
}

const LIST_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6'];

export function TodoListsView({ todoLists, activeProfile, onSaveTodoLists }: TodoListsViewProps) {
  const { lang } = useI18n();
  const [activeListId, setActiveListId] = useState<string>(() => todoLists[0]?.id ?? '');
  const [profileOnly, setProfileOnly] = useState(true);
  const [newListName, setNewListName] = useState('');
  const [showNewList, setShowNewList] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TodoItem['priority']>('normal');
  const [newTaskDue, setNewTaskDue] = useState('');

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPriority, setEditPriority] = useState<TodoItem['priority']>('normal');
  const [editDue, setEditDue] = useState('');

  const canEdit = !activeProfile || activeProfile.permissions.canEditTodos;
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

  const handleCreateList = async () => {
    if (!canEdit) return;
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
    if (!canEdit) return;
    const next = todoLists.filter((l) => l.id !== id);
    await onSaveTodoLists(next);
    if (activeListId === id) setActiveListId(next[0]?.id ?? '');
  };

  const updateActiveListItems = async (updater: (items: TodoItem[]) => TodoItem[]) => {
    if (!activeList || !canEdit) return;
    const next = todoLists.map((l) =>
      l.id === activeList.id ? { ...l, items: updater(l.items) } : l
    );
    await onSaveTodoLists(next);
  };

  const handleAddTask = async () => {
    const title = newTaskTitle.trim();
    if (!title || !activeList) return;
    const item: TodoItem = {
      id: `task-${Date.now()}`,
      title,
      done: false,
      priority: newTaskPriority,
      dueDate: newTaskDue || undefined,
      createdAt: new Date().toISOString(),
      createdByProfileId: activeProfile?.id,
      createdByName: activeProfile?.displayName || activeProfile?.name,
    };
    await updateActiveListItems((items) => [item, ...items]);
    setNewTaskTitle('');
    setNewTaskDue('');
    setNewTaskPriority('normal');
  };

  const handleToggleDone = async (id: string) => {
    await updateActiveListItems((items) =>
      items.map((it) => (it.id === id ? { ...it, done: !it.done } : it))
    );
  };

  const handleDeleteTask = async (id: string) => {
    await updateActiveListItems((items) => items.filter((it) => it.id !== id));
  };

  const handleMoveTask = async (idx: number, dir: -1 | 1) => {
    await updateActiveListItems((items) => {
      const target = idx + dir;
      if (target < 0 || target >= items.length) return items;
      const copy = [...items];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const startEditTask = (item: TodoItem) => {
    setEditingItemId(item.id);
    setEditTitle(item.title);
    setEditPriority(item.priority ?? 'normal');
    setEditDue(item.dueDate ?? '');
  };

  const saveEditTask = async () => {
    if (!editingItemId || !editTitle.trim()) return;
    await updateActiveListItems((items) =>
      items.map((it) =>
        it.id === editingItemId
          ? {
              ...it,
              title: editTitle.trim(),
              priority: editPriority,
              dueDate: editDue || undefined,
            }
          : it
      )
    );
    setEditingItemId(null);
  };

  const clearCompleted = async () => {
    await updateActiveListItems((items) => items.filter((it) => !it.done));
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Lists Sidebar */}
      <aside className="np-card space-y-4 rounded-3xl p-5 lg:col-span-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckSquare className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              {lang === 'de' ? 'Meine Listen' : 'My Lists'}
            </h2>
          </div>
          {canEdit && (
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
          <div className="flex items-center justify-between rounded-2xl border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-cyan-200">
              <span>{activeProfile.avatar || activeProfile.initials || (activeProfile.displayName || activeProfile.name).slice(0, 2).toUpperCase()}</span>
              <span>{activeProfile.displayName || activeProfile.name}</span>
            </span>
            <button
              type="button"
              onClick={() => setProfileOnly((v) => !v)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-cyan-500/40"
            >
              {profileOnly
                ? lang === 'de'
                  ? 'Alle Listen zeigen'
                  : 'Show all lists'
                : lang === 'de'
                  ? 'Nur Profil-Listen'
                  : 'Profile lists only'}
            </button>
          </div>
        )}

        {showNewList && canEdit && (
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
            const openCount = list.items.filter((i) => !i.done).length;
            const selected = activeList?.id === list.id;
            return (
              <div
                key={list.id}
                onClick={() => setActiveListId(list.id)}
                className={`flex cursor-pointer items-center justify-between rounded-2xl border px-3.5 py-3 transition ${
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
                  {canEdit && todoLists.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteList(list.id);
                      }}
                      className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Right: Active List Tasks */}
      <section className="np-card space-y-4 rounded-3xl p-5 lg:col-span-8">
        {!activeList ? (
          <p className="text-xs text-slate-400">
            {lang === 'de' ? 'Lege links zuerst eine To-Do-Liste an.' : 'Create a To-Do list on the left first.'}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: activeList.color }} />
                <h2 className="text-base font-bold text-white">{activeList.name}</h2>
                <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-cyan-300 tabular-nums">
                  {activeList.items.filter((i) => !i.done).length} {lang === 'de' ? 'offen' : 'open'}
                </span>
              </div>
              {canEdit && activeList.items.some((i) => i.done) && (
                <button
                  type="button"
                  onClick={() => void clearCompleted()}
                  className="text-xs text-rose-400 hover:underline"
                >
                  {lang === 'de' ? 'Erledigte entfernen' : 'Clear completed'}
                </button>
              )}
            </div>

            {/* Add Task Bar */}
            {canEdit ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAddTask()}
                  placeholder={lang === 'de' ? 'Neue Aufgabe hinzufügen…' : 'Add a new task…'}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-6"
                />
                <select
                  value={newTaskPriority}
                  onChange={(e) => setNewTaskPriority(e.target.value as TodoItem['priority'])}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 sm:col-span-2"
                >
                  <option value="low">{lang === 'de' ? 'Niedrig' : 'Low'}</option>
                  <option value="normal">{lang === 'de' ? 'Normal' : 'Normal'}</option>
                  <option value="high">{lang === 'de' ? 'Hoch' : 'High'}</option>
                </select>
                <input
                  type="date"
                  value={newTaskDue}
                  onChange={(e) => setNewTaskDue(e.target.value)}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 sm:col-span-2"
                />
                <button
                  type="button"
                  onClick={() => void handleAddTask()}
                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 sm:col-span-2"
                >
                  <Plus className="h-3.5 w-3.5" /> {lang === 'de' ? 'Hinzufügen' : 'Add'}
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                {lang === 'de'
                  ? `Profil "${activeProfile?.name}" hat nur Lesezugriff auf To-Do-Listen.`
                  : `Profile "${activeProfile?.name}" has read-only access to To-Do lists.`}
              </div>
            )}

            {/* Tasks List */}
            {activeList.items.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                {lang === 'de' ? 'Keine Aufgaben in dieser Liste.' : 'No tasks in this list yet.'}
              </div>
            ) : (
              <div className="space-y-2">
                {activeList.items.map((item, idx) => {
                  const isEditing = editingItemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 transition ${
                        item.done
                          ? 'border-slate-800/50 bg-slate-950/30 opacity-60'
                          : 'border-slate-800 bg-slate-950/70'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex w-full flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && void saveEditTask()}
                            className="min-w-[160px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                          />
                          <select
                            value={editPriority}
                            onChange={(e) => setEditPriority(e.target.value as TodoItem['priority'])}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
                          >
                            <option value="low">{lang === 'de' ? 'Niedrig' : 'Low'}</option>
                            <option value="normal">{lang === 'de' ? 'Normal' : 'Normal'}</option>
                            <option value="high">{lang === 'de' ? 'Hoch' : 'High'}</option>
                          </select>
                          <input
                            type="date"
                            value={editDue}
                            onChange={(e) => setEditDue(e.target.value)}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => void saveEditTask()}
                            className="rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950"
                          >
                            {lang === 'de' ? 'Speichern' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="rounded-lg p-1.5 text-slate-400 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleDone(item.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                item.done
                                  ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                  : 'border-slate-600'
                              }`}
                            >
                              {item.done && <Check className="h-3.5 w-3.5" />}
                            </span>
                            <span
                              className={`truncate text-sm font-medium ${
                                item.done ? 'text-slate-500 line-through' : 'text-slate-100'
                              }`}
                            >
                              {item.title}
                            </span>
                            {item.createdByName && (
                              <span className="shrink-0 text-[11px] text-slate-500">
                                · {item.createdByName}
                              </span>
                            )}
                            {item.priority === 'high' && !item.done && (
                              <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                                {lang === 'de' ? 'Wichtig' : 'High'}
                              </span>
                            )}
                            {item.dueDate && (
                              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                {item.dueDate}
                              </span>
                            )}
                          </button>

                          {canEdit && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void handleMoveTask(idx, -1)}
                                className="rounded p-1 text-slate-500 hover:text-slate-200 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === activeList.items.length - 1}
                                onClick={() => void handleMoveTask(idx, 1)}
                                className="rounded p-1 text-slate-500 hover:text-slate-200 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditTask(item)}
                                className="rounded p-1 text-slate-500 hover:text-cyan-300"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTask(item.id)}
                                className="rounded p-1 text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
