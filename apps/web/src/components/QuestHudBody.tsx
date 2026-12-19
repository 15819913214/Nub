/**
 * 3A 游戏任务追踪 HUD 核心内容体 + 桌面微缩日历组件
 * 清爽极简版：仅展示核心任务/日历内容与必要交互，无任何冗余状态说明文字
 */
import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
} from 'lucide-react';
import { getDayCalendarInfo, isoWeekday, shiftDate, type Task } from '@nub/core';
import { useNub, type CalendarWidgetMode, type StickyTab } from '../store/NubContext';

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

interface QuestHudBodyProps {
  tab: StickyTab;
  expandedQueue: boolean;
  onToggleExpand: () => void;
  onCalendarModeChange?: (mode: CalendarWidgetMode) => void;
  onTaskSelect?: (taskId: string) => void;
}

export const QuestHudBody: React.FC<QuestHudBodyProps> = ({
  tab,
  expandedQueue,
  onToggleExpand,
  onCalendarModeChange,
  onTaskSelect,
}) => {
  const { board, snapshot, mutate } = useNub();
  const [, setCompletingPulse] = useState<string | null>(null);

  const questData = useMemo(() => {
    if (tab.kind === 'calendar') return null;

    let scopeAll: Task[] = [];
    if (tab.kind === 'next') {
      scopeAll = snapshot.tasks.filter((t) => !t.dropped);
    } else if (tab.kind === 'folder') {
      const subIds = tab.targetId ? board.folderSubtreeIds(tab.targetId) : null;
      scopeAll = snapshot.tasks.filter((t) =>
        subIds ? Boolean(t.folder_id && subIds.has(t.folder_id)) : t.folder_id === null
      );
    } else {
      const single = snapshot.tasks.find((t) => t.id === tab.targetId);
      scopeAll = single ? [single] : [];
    }

    const doneCount = scopeAll.filter((t) => t.done_at !== null).length;
    const pendingRaw = scopeAll.filter((t) => t.done_at === null && !t.dropped);

    const readyList = sortTasksSmart(pendingRaw.filter((t) => board.status(t) === 'ready'));
    const blockedList = sortTasksSmart(pendingRaw.filter((t) => board.status(t) !== 'ready'));
    const orderedQueue = [...readyList, ...blockedList];

    return {
      total: scopeAll.length,
      doneCount,
      pendingCount: orderedQueue.length,
      currentTask: orderedQueue[0] ?? null,
      orderedQueue,
    };
  }, [tab, snapshot.tasks, board]);

  const handleCompleteCurrent = async (task: Task) => {
    setCompletingPulse(task.id);
    await mutate([{ op: 'task.update', id: task.id, done: true }], { silent: true });
    window.setTimeout(() => {
      setCompletingPulse((cur) => (cur === task.id ? null : cur));
    }, 600);
  };

  // ==================== 分支 A：桌面微缩日历（月/周/年/单日时间轴/7日时间轴） ====================
  if (tab.kind === 'calendar') {
    const mode: CalendarWidgetMode = tab.calendarMode ?? 'day';
    const today = board.today;
    const region = snapshot.prefs.holiday_region ?? 'CN';

    const todayTasks = sortTasksSmart(
      snapshot.tasks.filter((t) => t.done_at === null && t.due?.date === today)
    );

    const weekStart = shiftDate(today, -(isoWeekday(today) - 1));
    const weekDays = Array.from({ length: 7 }, (_, i) => shiftDate(weekStart, i));

    const [y, m] = today.split('-').map(Number);
    const monthFirst = `${y}-${String(m).padStart(2, '0')}-01`;
    const monthLead = isoWeekday(monthFirst) - 1;
    const monthDays = Array.from({ length: 35 }, (_, i) => shiftDate(monthFirst, i - monthLead));

    return (
      <div className="flex flex-col h-full text-slate-100 select-none">
        {/* 模式快速切换胶囊 */}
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
                todayTasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/6 border border-white/10 hover:bg-white/10"
                  >
                    <button
                      type="button"
                      onClick={() => handleCompleteCurrent(t)}
                      className="w-4 h-4 rounded-sm border border-amber-300/80 flex items-center justify-center shrink-0 cursor-pointer hover:bg-amber-400/20"
                    />
                    <span className="text-[10.5px] font-mono text-amber-300 shrink-0 tabular-nums">
                      {t.due?.from?.time ? `${t.due.from.time}-${t.due.time}` : t.due?.time || '全天'}
                    </span>
                    <span className="text-xs truncate flex-1">{t.title}</span>
                    {t.priority === 'high' && (
                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-200 shrink-0">重要</span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {(mode === 'week' || mode === 'timeline') && (
            <div className="space-y-1.5">
              {weekDays.map((d) => {
                const info = getDayCalendarInfo(d, { region, showLunar: true, showHolidays: true });
                const list = snapshot.tasks.filter((t) => t.done_at === null && t.due?.date === d);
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
                        list.slice(0, 2).map((t) => (
                          <div key={t.id} className="text-[11px] truncate text-slate-200">
                            {t.due?.time ? `${t.due.time} ` : ''}{t.title}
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
                  <div key={w} className="text-slate-400 py-0.5">{w}</div>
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
      </div>
    );
  }

  // ==================== 分支 B：极简任务追踪本体（无冗余状态文案） ====================
  if (!questData) return null;
  const { total, doneCount, pendingCount, currentTask, orderedQueue } = questData;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="flex flex-col h-full text-slate-100 select-none">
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

      {/* 当前唯一主线任务聚焦区 */}
      <div className="p-3 flex-1 overflow-y-auto nub-scroll space-y-2.5">
        {currentTask ? (
          <div
            className="relative p-3 rounded-xl border transition-all"
            style={{
              background: 'linear-gradient(135deg, rgba(245, 196, 81, 0.12), rgba(255, 255, 255, 0.04))',
              borderColor: 'rgba(245, 196, 81, 0.36)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <button
                type="button"
                onClick={() => handleCompleteCurrent(currentTask)}
                className="mt-0.5 w-5 h-5 rounded-[5px] rotate-45 border-2 border-amber-300 flex items-center justify-center shrink-0 cursor-pointer hover:bg-amber-400/25 transition-all active:scale-90"
              >
                <Check size={11} strokeWidth={3} className="-rotate-45 opacity-0 hover:opacity-100 text-amber-200" />
              </button>

              <div
                className="min-w-0 flex-1 cursor-pointer"
                onClick={() => onTaskSelect?.(currentTask.id)}
              >
                <div className="text-[14px] font-bold leading-snug text-white">
                  {currentTask.title}
                </div>
                {(currentTask.due?.date || currentTask.priority === 'high') && (
                  <div className="flex items-center flex-wrap gap-2 mt-1.5 text-[11px] text-slate-300/90">
                    {currentTask.due?.date && (
                      <span className="inline-flex items-center gap-1 tabular-nums text-amber-200/95">
                        <Clock size={11} />
                        {currentTask.due.date === board.today ? '今天' : currentTask.due.date.slice(5)}
                        {currentTask.due.from?.time
                          ? ` ${currentTask.due.from.time}-${currentTask.due.time}`
                          : currentTask.due.time
                            ? ` ${currentTask.due.time}`
                            : ''}
                      </span>
                    )}
                    {currentTask.priority === 'high' && (
                      <span className="px-1.5 py-0.2 rounded bg-rose-500/25 text-rose-200 text-[10px] font-semibold">
                        重要
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-400">暂无待办</div>
        )}

        {/* 手动下拉展开查看完整任务队列顺序 */}
        {orderedQueue.length > 1 && (
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={onToggleExpand}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-300 bg-white/5 hover:bg-white/10 cursor-pointer transition-colors"
            >
              <span>{expandedQueue ? '收起全部任务' : `展开全部任务 (${pendingCount})`}</span>
              {expandedQueue ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {expandedQueue && (
              <div className="space-y-1 pt-0.5 nub-animate-in">
                {orderedQueue.map((t, idx) => {
                  const isCurrent = idx === 0;
                  const isWaiting = board.status(t) === 'waiting';
                  return (
                    <div
                      key={t.id}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors hover:bg-white/8"
                      style={{
                        background: isCurrent ? 'rgba(245, 196, 81, 0.14)' : 'rgba(255, 255, 255, 0.03)',
                        opacity: isWaiting ? 0.62 : 1,
                      }}
                    >
                      <span className="text-[10px] font-mono w-4 text-center text-amber-300/80 shrink-0">
                        {idx + 1}
                      </span>
                      {isWaiting ? (
                        <Lock size={11} className="text-slate-400 shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleCompleteCurrent(t)}
                          className="w-3.5 h-3.5 rounded-sm border border-amber-300/80 shrink-0 cursor-pointer hover:bg-amber-400/20"
                        />
                      )}
                      <span
                        onClick={() => onTaskSelect?.(t.id)}
                        className="truncate flex-1 cursor-pointer"
                      >
                        {t.title}
                      </span>
                      {t.due?.time && (
                        <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                          {t.due.time}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
