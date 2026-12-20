/**
 * 3A 任务便签核心内容体 + 桌面微缩日历组件
 * 1. 多主线任务独立呈现，对应支线/未解锁任务归属显示在各自对应主线下方，支持独立展开/收缩
 * 2. 所有任务勾选完成后不消失，只变淡并加删除线，且随时可再次点击取消完成状态
 * 3. 所有事项均支持双击编辑（内容、时间、重要程度）
 * 4. 便签内支持拖动调整任务顺序（主线组、各主线支线组、日历单日列表均支持）
 * 5. 任务便签右下角提供「关系图」入口，点击展示当前便签窗口内所有任务的关系图
 */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  GripVertical,
  List,
  Lock,
  X,
} from 'lucide-react';
import {
  getDayCalendarInfo,
  isoWeekday,
  shiftDate,
  sortKeyBetween,
  type Due,
  type MutationOp,
  type Task,
  type TaskPriority,
} from '@nub/core';
import { useNub, type CalendarWidgetMode, type StickyTab } from '../store/NubContext';

const StickyTaskGraph = lazy(() =>
  import('./StickyTaskGraph').then((m) => ({ default: m.StickyTaskGraph }))
);

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export function sortTasksSmart(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const ao = a.timeline_order ?? Number.MAX_SAFE_INTEGER;
    const bo = b.timeline_order ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    const ap = a.priority ? PRIORITY_RANK[a.priority] : 3;
    const bp = b.priority ? PRIORITY_RANK[b.priority] : 3;
    if (ap !== bp) return ap - bp;
    return a.created_at - b.created_at;
  });
}

interface SubTaskEntry {
  task: Task;
  depth: number;
}

interface MainlineGroup {
  root: Task;
  children: SubTaskEntry[];
}

interface EditDraft {
  id: string;
  title: string;
  description: string;
  dueDate: string;
  startTime: string;
  dueTime: string;
  priority: TaskPriority | null;
}

interface QuestHudBodyProps {
  tab: StickyTab;
  expandedQueue: boolean;
  onToggleExpand: () => void;
  onCalendarModeChange?: (mode: CalendarWidgetMode) => void;
  onTaskSelect?: (taskId: string) => void;
}

export const QuestHudBody: React.FC<QuestHudBodyProps> = ({
  tab,
  onCalendarModeChange,
}) => {
  const { board, snapshot, mutate } = useNub();

  // 便签模式：任务列表 vs 当前便签任务关系图
  const [viewMode, setViewMode] = useState<'list' | 'graph'>('list');
  // 各主线任务的支线展开/收缩状态（默认全部展开，true 表示已收缩）
  const [collapsedMains, setCollapsedMains] = useState<Record<string, boolean>>({});
  // 双击内联编辑浮层状态（使用 ref 同步镜像，防止快速点选+保存时读取旧闭包）
  const [editDraft, setEditDraftState] = useState<EditDraft | null>(null);
  const editDraftRef = React.useRef<EditDraft | null>(null);
  const setEditDraft = (next: EditDraft | null | ((prev: EditDraft | null) => EditDraft | null)) => {
    const val = typeof next === 'function' ? next(editDraftRef.current) : next;
    editDraftRef.current = val;
    setEditDraftState(val);
  };
  // 拖拽调序状态（同步 ref 防快速拖拽丢上下文）
  const [dragCtx, setDragCtxState] = useState<{ taskId: string; groupKey: string } | null>(null);
  const dragCtxRef = React.useRef<{ taskId: string; groupKey: string } | null>(null);
  const setDragCtx = (next: { taskId: string; groupKey: string } | null) => {
    dragCtxRef.current = next;
    setDragCtxState(next);
  };
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // 收集当前便签作用域内的全部任务（保留已完成任务，仅排除已放弃）
  const scopeAll = useMemo<Task[]>(() => {
    if (tab.kind === 'calendar') return [];
    if (tab.kind === 'next') {
      return snapshot.tasks.filter((t) => !t.dropped);
    }
    if (tab.kind === 'folder') {
      const subIds = tab.targetId ? board.folderSubtreeIds(tab.targetId) : null;
      return snapshot.tasks.filter(
        (t) => !t.dropped && (subIds ? Boolean(t.folder_id && subIds.has(t.folder_id)) : t.folder_id === null)
      );
    }
    const single = snapshot.tasks.find((t) => t.id === tab.targetId && !t.dropped);
    return single ? [single] : [];
  }, [tab, snapshot.tasks, board]);

  // 将作用域内任务重构为「多主线任务 + 归属支线/未解锁任务在各自对应主线下方」
  const { groups, total, doneCount } = useMemo(() => {
    const scopeMap = new Map(scopeAll.map((t) => [t.id, t]));
    const inMap = new Map<string, string[]>();
    const outMap = new Map<string, string[]>();

    for (const t of scopeAll) {
      inMap.set(t.id, []);
      outMap.set(t.id, []);
    }
    for (const dep of snapshot.dependencies) {
      if (scopeMap.has(dep.before) && scopeMap.has(dep.after)) {
        outMap.get(dep.before)!.push(dep.after);
        inMap.get(dep.after)!.push(dep.before);
      }
    }

    // 顶层主线：在当前便签作用域内无前置依赖的任务
    const rootList = sortTasksSmart(scopeAll.filter((t) => (inMap.get(t.id)?.length ?? 0) === 0));
    const claimed = new Set<string>(rootList.map((r) => r.id));
    const result: MainlineGroup[] = [];

    for (const root of rootList) {
      const children: SubTaskEntry[] = [];
      const queue: Array<{ id: string; depth: number }> = [{ id: root.id, depth: 0 }];
      const localVisited = new Set<string>([root.id]);

      while (queue.length > 0) {
        const cur = queue.shift()!;
        const nextIds = outMap.get(cur.id) ?? [];
        const nextTasks = sortTasksSmart(
          nextIds.map((id) => scopeMap.get(id)).filter((x): x is Task => Boolean(x))
        );
        for (const nt of nextTasks) {
          if (localVisited.has(nt.id)) continue;
          localVisited.add(nt.id);
          if (!claimed.has(nt.id)) {
            claimed.add(nt.id);
            children.push({ task: nt, depth: cur.depth + 1 });
          }
          queue.push({ id: nt.id, depth: cur.depth + 1 });
        }
      }

      // 若同一主线下有用户手动拖拽排序的 timeline_order，按最终排序稳定呈现
      const orderedChildren = [...children].sort((a, b) => {
        const ao = a.task.timeline_order ?? Number.MAX_SAFE_INTEGER;
        const bo = b.task.timeline_order ?? Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
        if (a.depth !== b.depth) return a.depth - b.depth;
        const ap = a.task.priority ? PRIORITY_RANK[a.task.priority] : 3;
        const bp = b.task.priority ? PRIORITY_RANK[b.task.priority] : 3;
        if (ap !== bp) return ap - bp;
        return a.task.created_at - b.task.created_at;
      });

      result.push({ root, children: orderedChildren });
    }

    // 防呆兜底：若出现未被归属的孤立节点则独立成主线
    for (const t of sortTasksSmart(scopeAll)) {
      if (!claimed.has(t.id)) {
        claimed.add(t.id);
        result.push({ root: t, children: [] });
      }
    }

    return {
      groups: result,
      total: scopeAll.length,
      doneCount: scopeAll.filter((t) => t.done_at !== null).length,
    };
  }, [scopeAll, snapshot.dependencies]);

  // 勾选完成 / 取消完成（完成后绝不消失，随时可反选恢复）
  const handleToggleDone = async (task: Task) => {
    const nextDone = task.done_at === null;
    await mutate([{ op: 'task.update', id: task.id, done: nextDone }], { silent: true });
  };

  // 打开双击内联编辑器（支持编辑内容、时间、重要程度）
  const openEditTask = (task: Task) => {
    setEditDraft({
      id: task.id,
      title: task.title,
      description: task.description || '',
      dueDate: task.due?.date || '',
      startTime: task.due?.from?.time || '',
      dueTime: task.due?.time || '',
      priority: task.priority ?? null,
    });
  };

  const saveEditTask = async () => {
    const draft = editDraftRef.current;
    if (!draft) return;
    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) return;

    const existing = snapshot.tasks.find((t) => t.id === draft.id);
    let nextDue: Due | null = null;
    if (draft.dueDate) {
      const dueTime = draft.dueTime.trim() || null;
      const startTime = draft.startTime.trim() || null;
      let from: Due['from'] = null;
      if (dueTime && startTime && startTime < dueTime) {
        from = { date: draft.dueDate, time: startTime };
      }
      nextDue = {
        date: draft.dueDate,
        time: dueTime,
        from,
        reminders: existing?.due?.reminders,
        repeat: existing?.due?.repeat ?? null,
      };
    }

    await mutate(
      [
        {
          op: 'task.update',
          id: draft.id,
          title: trimmedTitle,
          description: draft.description,
          due: nextDue,
          priority: draft.priority,
        },
      ],
      { silent: true }
    );
    setEditDraft(null);
  };

  // 同组内拖拽调整顺序（持久化 timeline_order 与 sort_key，实时跨窗同步）
  const handleReorderGroup = async (orderedList: Task[], draggedId: string, targetId: string) => {
    if (draggedId === targetId) return;
    const fromIdx = orderedList.findIndex((t) => t.id === draggedId);
    const toIdx = orderedList.findIndex((t) => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextList = [...orderedList];
    const [moved] = nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, moved);

    const ops: MutationOp[] = [];
    let prevKey: string | null = null;
    for (let i = 0; i < nextList.length; i++) {
      const sk = sortKeyBetween(prevKey, null);
      prevKey = sk;
      ops.push({
        op: 'task.update',
        id: nextList[i].id,
        timeline_order: i,
        sort_key: sk,
      });
    }
    await mutate(ops, { silent: true });
  };

  const renderPriorityBadge = (priority?: TaskPriority | null) => {
    if (priority === 'high') {
      return (
        <span className="px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-200 text-[9.5px] font-semibold shrink-0">
          高
        </span>
      );
    }
    if (priority === 'medium') {
      return (
        <span className="px-1.5 py-0.5 rounded bg-amber-500/22 text-amber-200 text-[9.5px] font-semibold shrink-0">
          中
        </span>
      );
    }
    if (priority === 'low') {
      return (
        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 text-[9.5px] font-semibold shrink-0">
          低
        </span>
      );
    }
    return null;
  };

  const renderDueChip = (t: Task) => {
    if (!t.due?.date) return null;
    const dateTxt = t.due.date === board.today ? '今天' : t.due.date.slice(5);
    const timeTxt = t.due.from?.time
      ? ` ${t.due.from.time}-${t.due.time}`
      : t.due.time
        ? ` ${t.due.time}`
        : '';
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums text-amber-200/90 shrink-0">
        <Clock size={9.5} />
        {dateTxt}
        {timeTxt}
      </span>
    );
  };

  // 共享双击编辑浮层（内容、时间、重要程度）
  const editOverlay = editDraft ? (
    <div
      data-sticky-task-editor="true"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-0 z-40 p-3 flex items-center justify-center bg-black/70 backdrop-blur-[2px]"
    >
      <div
        className="w-full max-w-[330px] max-h-full overflow-y-auto nub-scroll rounded-xl p-3 space-y-2.5 text-slate-100"
        style={{
          background: '#111a21',
          border: '1px solid rgba(245, 196, 81, 0.42)',
          boxShadow: '0 16px 36px rgba(0,0,0,0.65)',
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-bold text-amber-300">编辑事项</span>
          <button
            type="button"
            onClick={() => setEditDraft(null)}
            className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={12} />
          </button>
        </div>

        {/* 编辑内容（标题 + 备注） */}
        <div className="space-y-1.5">
          <input
            autoFocus
            data-edit-title="true"
            value={editDraft.title}
            onChange={(e) => setEditDraft((d) => (d ? { ...d, title: e.target.value } : null))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveEditTask();
              if (e.key === 'Escape') setEditDraft(null);
            }}
            placeholder="事项内容"
            className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium bg-black/45 border border-white/15 focus:border-amber-300/75 outline-none text-white"
          />
          <textarea
            data-edit-desc="true"
            rows={2}
            value={editDraft.description}
            onChange={(e) => setEditDraft((d) => (d ? { ...d, description: e.target.value } : null))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditDraft(null);
            }}
            placeholder="备注（可选）"
            className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-black/35 border border-white/10 focus:border-amber-300/60 outline-none text-slate-200 resize-none"
          />
        </div>

        {/* 编辑时间（日期 + 开始/截止时刻） */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <input
              data-edit-date="true"
              type="date"
              value={editDraft.dueDate}
              onChange={(e) => setEditDraft((d) => (d ? { ...d, dueDate: e.target.value } : null))}
              className="flex-1 min-w-0 px-2 py-1 rounded-lg text-[11px] bg-black/45 border border-white/15 text-slate-100 outline-none"
              style={{ colorScheme: 'dark' }}
            />
            <button
              type="button"
              onClick={() => setEditDraft((d) => (d ? { ...d, dueDate: board.today } : null))}
              className="px-2 py-1 rounded-md text-[10px] bg-white/10 hover:bg-amber-400/20 text-amber-200 cursor-pointer shrink-0"
            >
              今天
            </button>
            <button
              type="button"
              onClick={() => setEditDraft((d) => (d ? { ...d, dueDate: shiftDate(board.today, 1) } : null))}
              className="px-2 py-1 rounded-md text-[10px] bg-white/10 hover:bg-amber-400/20 text-slate-200 cursor-pointer shrink-0"
            >
              明天
            </button>
            {editDraft.dueDate && (
              <button
                type="button"
                onClick={() => setEditDraft((d) => (d ? { ...d, dueDate: '', startTime: '', dueTime: '' } : null))}
                className="px-1.5 py-1 rounded-md text-[10px] bg-white/8 hover:bg-rose-500/25 text-slate-300 cursor-pointer shrink-0"
              >
                清空
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center gap-1 text-[10px] text-slate-400">
              <span className="shrink-0">起</span>
              <input
                data-edit-start-time="true"
                type="time"
                value={editDraft.startTime}
                onChange={(e) => setEditDraft((d) => (d ? { ...d, startTime: e.target.value } : null))}
                className="flex-1 min-w-0 px-1.5 py-1 rounded-lg text-[11px] bg-black/45 border border-white/15 text-slate-100 outline-none"
                style={{ colorScheme: 'dark' }}
              />
            </label>
            <label className="flex items-center gap-1 text-[10px] text-slate-400">
              <span className="shrink-0">止</span>
              <input
                data-edit-due-time="true"
                type="time"
                value={editDraft.dueTime}
                onChange={(e) => setEditDraft((d) => (d ? { ...d, dueTime: e.target.value } : null))}
                className="flex-1 min-w-0 px-1.5 py-1 rounded-lg text-[11px] bg-black/45 border border-white/15 text-slate-100 outline-none"
                style={{ colorScheme: 'dark' }}
              />
            </label>
          </div>
        </div>

        {/* 编辑重要程度 */}
        <div className="flex items-center gap-1">
          {(
            [
              { val: 'high', label: '高', activeBg: 'rgba(244,63,94,0.3)', activeColor: '#fecdd3' },
              { val: 'medium', label: '中', activeBg: 'rgba(245,196,81,0.28)', activeColor: '#fde68a' },
              { val: 'low', label: '低', activeBg: 'rgba(56,189,248,0.24)', activeColor: '#bae6fd' },
              { val: null, label: '无', activeBg: 'rgba(255,255,255,0.16)', activeColor: '#e2e8f0' },
            ] as const
          ).map((item) => {
            const active = editDraft.priority === item.val;
            return (
              <button
                key={String(item.val)}
                type="button"
                data-edit-priority={item.val ?? 'none'}
                onClick={() => setEditDraft((d) => (d ? { ...d, priority: item.val } : null))}
                className="flex-1 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors"
                style={{
                  background: active ? item.activeBg : 'rgba(255,255,255,0.05)',
                  color: active ? item.activeColor : '#94a3b8',
                  border: active ? `1px solid ${item.activeColor}` : '1px solid transparent',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setEditDraft(null)}
            className="px-3 py-1 rounded-lg text-[11px] text-slate-300 bg-white/8 hover:bg-white/15 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            data-edit-save="true"
            onClick={() => void saveEditTask()}
            className="px-3.5 py-1 rounded-lg text-[11px] font-bold bg-amber-400 text-slate-950 hover:bg-amber-300 cursor-pointer"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // ==================== 分支 A：桌面微缩日历（保留已完成项 + 双击编辑 + 单日拖拽调序） ====================
  if (tab.kind === 'calendar') {
    const mode: CalendarWidgetMode = tab.calendarMode ?? 'day';
    const today = board.today;
    const region = snapshot.prefs.holiday_region ?? 'CN';

    const todayTasks = sortTasksSmart(
      snapshot.tasks.filter((t) => !t.dropped && t.due?.date === today)
    );

    const weekStart = shiftDate(today, -(isoWeekday(today) - 1));
    const weekDays = Array.from({ length: 7 }, (_, i) => shiftDate(weekStart, i));

    const [y, m] = today.split('-').map(Number);
    const monthFirst = `${y}-${String(m).padStart(2, '0')}-01`;
    const monthLead = isoWeekday(monthFirst) - 1;
    const monthDays = Array.from({ length: 35 }, (_, i) => shiftDate(monthFirst, i - monthLead));

    return (
      <div className="relative flex flex-col h-full text-slate-100 select-none">
        <div className="flex items-center justify-between gap-1 px-3 py-2 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-1 text-[10.5px]">
            {(
              [
                ['day', '日'],
                ['week', '周'],
                ['month', '月'],
                ['year', '年'],
                ['timeline', '7日'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onCalendarModeChange?.(id)}
                className="px-2 py-0.5 rounded-md cursor-pointer transition-colors"
                style={{
                  background: mode === id ? 'rgba(245, 196, 81, 0.24)' : 'transparent',
                  color: mode === id ? '#f8d57e' : 'rgba(226, 232, 240, 0.72)',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-[10px] font-mono text-slate-400 tabular-nums">{today}</span>
        </div>

        <div className="flex-1 overflow-y-auto nub-scroll p-3 space-y-2">
          {mode === 'day' && (
            <div className="space-y-1.5">
              {todayTasks.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">暂无事项</div>
              ) : (
                todayTasks.map((t) => {
                  const isDone = t.done_at !== null;
                  const isDropOver = dropTargetId === t.id && dragCtx?.groupKey === 'cal-day';
                  return (
                    <div
                      key={t.id}
                      data-sticky-task-id={t.id}
                      data-drag-group="cal-day"
                      draggable={!editDraft}
                      onDragStart={(e) => {
                        setDragCtx({ taskId: t.id, groupKey: 'cal-day' });
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', t.id);
                      }}
                      onDragOver={(e) => {
                        const cur = dragCtxRef.current;
                        if (cur?.groupKey === 'cal-day' && cur.taskId !== t.id) {
                          e.preventDefault();
                          setDropTargetId(t.id);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const cur = dragCtxRef.current;
                        if (cur?.groupKey === 'cal-day') {
                          void handleReorderGroup(todayTasks, cur.taskId, t.id);
                        }
                        setDragCtx(null);
                        setDropTargetId(null);
                      }}
                      onDragEnd={() => {
                        setDragCtx(null);
                        setDropTargetId(null);
                      }}
                      onDoubleClick={() => openEditTask(t)}
                      className="flex items-center gap-2 px-2 py-2 rounded-lg bg-white/[0.06] hover:bg-white/10 transition-all cursor-grab active:cursor-grabbing"
                      style={{
                        opacity: isDone ? 0.46 : 1,
                        borderTop: isDropOver ? '2px solid #f5c451' : '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <GripVertical size={11} className="text-slate-500 shrink-0" />
                      <button
                        type="button"
                        data-task-check={t.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleDone(t);
                        }}
                        className="w-4 h-4 rounded-[4px] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                        style={{
                          border: isDone ? '1.5px solid #6ef0bd' : '1.5px solid rgba(245, 196, 81, 0.8)',
                          background: isDone ? '#6ef0bd' : 'transparent',
                          color: '#08130f',
                        }}
                      >
                        {isDone && <Check size={10} strokeWidth={3} />}
                      </button>
                      <span className="text-[10.5px] font-mono text-amber-300 shrink-0 tabular-nums">
                        {t.due?.from?.time ? `${t.due.from.time}-${t.due.time}` : t.due?.time || '全天'}
                      </span>
                      <span className={`text-xs truncate flex-1 ${isDone ? 'line-through text-slate-400' : ''}`}>
                        {t.title}
                      </span>
                      {renderPriorityBadge(t.priority)}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {(mode === 'week' || mode === 'timeline') && (
            <div className="space-y-1.5">
              {weekDays.map((d) => {
                const info = getDayCalendarInfo(d, { region, showLunar: true, showHolidays: true });
                const list = snapshot.tasks.filter((t) => !t.dropped && t.due?.date === d);
                const isToday = d === today;
                return (
                  <div
                    key={d}
                    className="px-2.5 py-1.5 rounded-lg border flex items-start justify-between gap-2"
                    style={{
                      background: isToday ? 'rgba(245, 196, 81, 0.12)' : 'rgba(255,255,255,0.04)',
                      borderColor: isToday ? 'rgba(245, 196, 81, 0.45)' : 'rgba(255,255,255,0.08)',
                    }}
                  >
                    <div className="shrink-0">
                      <div className="text-[11px] font-bold tabular-nums">
                        {d.slice(5)} · 周{['一', '二', '三', '四', '五', '六', '日'][isoWeekday(d) - 1]}
                      </div>
                      <div className="text-[9.5px] text-slate-400">{info.shortLabel}</div>
                    </div>
                    <div className="flex-1 text-right space-y-0.5 min-w-0">
                      {list.length === 0 ? (
                        <span className="text-[10px] text-slate-500">—</span>
                      ) : (
                        list.slice(0, 3).map((t) => (
                          <div
                            key={t.id}
                            onDoubleClick={() => openEditTask(t)}
                            className={`text-[11px] truncate cursor-pointer ${
                              t.done_at !== null ? 'line-through opacity-45 text-slate-400' : 'text-slate-200'
                            }`}
                          >
                            {t.due?.time ? `${t.due.time} ` : ''}
                            {t.title}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {mode === 'month' && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <CalendarDays size={13} />
                {y} 年 {m} 月
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-[10px]">
                {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                  <div key={w} className="text-slate-400 py-0.5">
                    {w}
                  </div>
                ))}
                {monthDays.map((d) => {
                  const hasTask = snapshot.tasks.some((t) => t.done_at === null && t.due?.date === d);
                  const isToday = d === today;
                  const inM = Number(d.slice(5, 7)) === m;
                  return (
                    <div
                      key={d}
                      className="py-1 rounded-md flex flex-col items-center justify-center"
                      style={{
                        background: isToday ? '#d9a441' : 'rgba(255,255,255,0.04)',
                        color: isToday ? '#111' : inM ? '#e2e8f0' : '#64748b',
                      }}
                    >
                      <span className="font-semibold tabular-nums">{Number(d.slice(8))}</span>
                      <span
                        className="w-1 h-1 rounded-full mt-0.5"
                        style={{ background: hasTask ? (isToday ? '#111' : '#f5c451') : 'transparent' }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'year' && (
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 12 }, (_, idx) => {
                const mm = String(idx + 1).padStart(2, '0');
                const cnt = snapshot.tasks.filter((t) => t.due?.date?.startsWith(`${y}-${mm}`)).length;
                return (
                  <div
                    key={mm}
                    className="p-2 rounded-lg border text-center"
                    style={{
                      background: cnt > 0 ? 'rgba(245, 196, 81, 0.14)' : 'rgba(255,255,255,0.04)',
                      borderColor: Number(mm) === m ? 'rgba(245, 196, 81, 0.5)' : 'rgba(255,255,255,0.08)',
                    }}
                  >
                    <div className="text-[11px] font-bold">{idx + 1} 月</div>
                    <div className="text-[10px] text-amber-300/90 mt-0.5 tabular-nums">{cnt}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {editOverlay}
      </div>
    );
  }

  // ==================== 分支 B：重构后的多主线 + 归属支线/未解锁树 + 拖拽排序 + 右下角关系图 ====================
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
  const mainRoots = groups.map((g) => g.root);

  return (
    <div className="relative flex flex-col h-full text-slate-100 select-none">
      {/* 极细 2px 进度微光轨 */}
      <div className="h-[2px] w-full bg-white/8 overflow-hidden shrink-0">
        <div
          className="h-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background: 'linear-gradient(90deg, #f5c451, #7cebc0)',
          }}
        />
      </div>

      {viewMode === 'graph' ? (
        <div className="flex-1 min-h-0 relative">
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                加载关系图…
              </div>
            }
          >
            <StickyTaskGraph
              tasks={scopeAll}
              scopeKey={`${tab.kind}_${tab.targetId ?? 'all'}`}
              onEditTask={openEditTask}
            />
          </Suspense>
        </div>
      ) : (
        <div className="p-2.5 pb-12 flex-1 overflow-y-auto nub-scroll space-y-2">
          {groups.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">暂无待办</div>
          ) : (
            groups.map(({ root, children }) => {
              const rootDone = root.done_at !== null;
              const rootWaiting = !rootDone && board.status(root) === 'waiting';
              const isCollapsed = Boolean(collapsedMains[root.id]);
              const isMainDropOver = dropTargetId === root.id && dragCtx?.groupKey === 'main';
              const subGroupKey = `sub:${root.id}`;
              const subTaskList = children.map((c) => c.task);

              return (
                <div
                  key={root.id}
                  data-main-group={root.id}
                  className="rounded-xl overflow-hidden transition-all"
                  style={{
                    background: rootDone
                      ? 'rgba(255, 255, 255, 0.03)'
                      : 'linear-gradient(145deg, rgba(245, 196, 81, 0.11), rgba(255, 255, 255, 0.04))',
                    border: isMainDropOver
                      ? '1.5px solid #f5c451'
                      : rootDone
                        ? '1px solid rgba(255, 255, 255, 0.06)'
                        : '1px solid rgba(245, 196, 81, 0.28)',
                  }}
                >
                  {/* 主线任务行（支持双击编辑、勾选不消失变淡删除线可取消、拖拽调序、展开/收缩下方支线） */}
                  <div
                    data-sticky-task-id={root.id}
                    data-task-role="main"
                    data-drag-group="main"
                    draggable={!editDraft}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDragStart={(e) => {
                      setDragCtx({ taskId: root.id, groupKey: 'main' });
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', root.id);
                    }}
                    onDragOver={(e) => {
                      const cur = dragCtxRef.current;
                      if (cur?.groupKey === 'main' && cur.taskId !== root.id) {
                        e.preventDefault();
                        setDropTargetId(root.id);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const cur = dragCtxRef.current;
                      if (cur?.groupKey === 'main') {
                        void handleReorderGroup(mainRoots, cur.taskId, root.id);
                      }
                      setDragCtx(null);
                      setDropTargetId(null);
                    }}
                    onDragEnd={() => {
                      setDragCtx(null);
                      setDropTargetId(null);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      openEditTask(root);
                    }}
                    className="flex items-start gap-2 px-2.5 py-2.5 cursor-grab active:cursor-grabbing transition-opacity"
                    style={{ opacity: rootDone ? 0.46 : 1 }}
                  >
                    <GripVertical size={12} className="mt-1 text-slate-500/80 shrink-0" />

                    {rootWaiting ? (
                      <span className="mt-0.5 w-4 h-4 flex items-center justify-center text-slate-400 shrink-0">
                        <Lock size={12} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-task-check={root.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleDone(root);
                        }}
                        className="mt-0.5 w-4 h-4 rounded-[4px] flex items-center justify-center shrink-0 cursor-pointer transition-all active:scale-90"
                        style={{
                          border: rootDone
                            ? '1.5px solid #6ef0bd'
                            : '1.5px solid rgba(245, 196, 81, 0.9)',
                          background: rootDone ? '#6ef0bd' : 'transparent',
                          color: '#07130f',
                        }}
                      >
                        {rootDone && <Check size={10} strokeWidth={3.2} />}
                      </button>
                    )}

                    <div className="min-w-0 flex-1">
                      <div
                        data-task-title={root.id}
                        className={`text-[13px] font-bold leading-snug break-words ${
                          rootDone ? 'line-through text-slate-300' : 'text-white'
                        }`}
                      >
                        {root.title}
                      </div>
                      {(root.due?.date || root.priority) && (
                        <div className="flex items-center flex-wrap gap-1.5 mt-1">
                          {renderDueChip(root)}
                          {renderPriorityBadge(root.priority)}
                        </div>
                      )}
                    </div>

                    {/* 主线下方支线/未解锁任务 展开/收缩开关 */}
                    {children.length > 0 && (
                      <button
                        type="button"
                        data-main-toggle={root.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsedMains((prev) => ({ ...prev, [root.id]: !prev[root.id] }));
                        }}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-white/8 hover:bg-white/15 text-amber-200/90 cursor-pointer shrink-0 transition-colors"
                      >
                        <span>{children.length}</span>
                        {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                    )}
                  </div>

                  {/* 归属当前主线的支线任务 / 未解锁任务列表（紧贴在主线下方，支持独立展开收缩与拖拽调序） */}
                  {children.length > 0 && !isCollapsed && (
                    <div
                      data-main-children={root.id}
                      className="px-2.5 pb-2 pt-1 space-y-1 border-t border-white/[0.06]"
                      style={{ background: 'rgba(6, 10, 14, 0.34)' }}
                    >
                      {children.map(({ task: sub, depth }) => {
                        const subDone = sub.done_at !== null;
                        const subWaiting = !subDone && board.status(sub) === 'waiting';
                        const isSubDropOver = dropTargetId === sub.id && dragCtx?.groupKey === subGroupKey;
                        const indentPx = Math.min(20, (depth - 1) * 10);

                        return (
                          <div
                            key={sub.id}
                            data-sticky-task-id={sub.id}
                            data-task-role="sub"
                            data-parent-main={root.id}
                            data-drag-group={subGroupKey}
                            draggable={!editDraft}
                            onPointerDown={(e) => e.stopPropagation()}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDragCtx({ taskId: sub.id, groupKey: subGroupKey });
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', sub.id);
                            }}
                            onDragOver={(e) => {
                              const cur = dragCtxRef.current;
                              if (cur?.groupKey === subGroupKey && cur.taskId !== sub.id) {
                                e.preventDefault();
                                setDropTargetId(sub.id);
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const cur = dragCtxRef.current;
                              if (cur?.groupKey === subGroupKey) {
                                void handleReorderGroup(subTaskList, cur.taskId, sub.id);
                              }
                              setDragCtx(null);
                              setDropTargetId(null);
                            }}
                            onDragEnd={() => {
                              setDragCtx(null);
                              setDropTargetId(null);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              openEditTask(sub);
                            }}
                            className="flex items-center gap-1.5 pl-2 pr-2 py-1.5 rounded-lg text-[11.5px] transition-all hover:bg-white/[0.06] cursor-grab active:cursor-grabbing"
                            style={{
                              marginLeft: indentPx,
                              opacity: subDone ? 0.45 : subWaiting ? 0.68 : 1,
                              borderLeft: subWaiting
                                ? '2px solid rgba(148, 163, 184, 0.35)'
                                : subDone
                                  ? '2px solid rgba(110, 240, 189, 0.4)'
                                  : '2px solid rgba(245, 196, 81, 0.55)',
                              borderTop: isSubDropOver ? '2px solid #f5c451' : '1px solid transparent',
                            }}
                          >
                            <GripVertical size={10.5} className="text-slate-500 shrink-0" />
                            {subWaiting ? (
                              <Lock size={11} className="text-slate-400 shrink-0" />
                            ) : (
                              <button
                                type="button"
                                data-task-check={sub.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleDone(sub);
                                }}
                                className="w-3.5 h-3.5 rounded-[4px] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                                style={{
                                  border: subDone
                                    ? '1.5px solid #6ef0bd'
                                    : '1.5px solid rgba(245, 196, 81, 0.8)',
                                  background: subDone ? '#6ef0bd' : 'transparent',
                                  color: '#07130f',
                                }}
                              >
                                {subDone && <Check size={9} strokeWidth={3.2} />}
                              </button>
                            )}

                            <span
                              data-task-title={sub.id}
                              className={`flex-1 min-w-0 truncate ${
                                subDone ? 'line-through text-slate-400' : 'text-slate-100'
                              }`}
                            >
                              {sub.title}
                            </span>

                            {renderDueChip(sub)}
                            {renderPriorityBadge(sub.priority)}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 右下角「关系图」入口按钮（避开最右下角 se 缩放热区，一键展示/退出当前便签窗口内所有任务关系图） */}
      <button
        type="button"
        data-sticky-graph-toggle="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setViewMode((v) => (v === 'list' ? 'graph' : 'list'));
        }}
        className="absolute bottom-3 right-3.5 z-30 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all hover:scale-105 active:scale-95"
        style={{
          background: viewMode === 'graph' ? '#f5c451' : 'rgba(18, 28, 35, 0.92)',
          color: viewMode === 'graph' ? '#0b1217' : '#f8d57e',
          border: '1px solid rgba(245, 196, 81, 0.45)',
          boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
        }}
      >
        {viewMode === 'graph' ? (
          <>
            <List size={12} />
            <span>列表</span>
          </>
        ) : (
          <>
            <GitBranch size={12} />
            <span>关系图</span>
          </>
        )}
      </button>

      {editOverlay}
    </div>
  );
};
