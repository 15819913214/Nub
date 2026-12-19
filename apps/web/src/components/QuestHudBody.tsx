/**
 * 3A 游戏任务追踪 HUD 核心内容体 + 桌面微缩日历组件
 * 共用于：应用内悬浮便签 & 真正脱离主界面的 Windows 独立桌面窗（/widget/sticky/:id）
 * 特性：
 * - 3A RPG 任务追踪美学（◆ 菱形主线标记、流光进度条、目标达成切换动效）
 * - 默认只显示当前正在进行的唯一主线任务，完成当前项自动无缝跳转到下一项
 * - 支持手动下拉展开查看完整任务队列顺序与锁定状态
 * - 支持渲染日历 5 视图（单日时间轴 / 7日时间轴 / 周 / 月 / 年热力图）桌面小组件
 */
import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  Sparkles,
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
  const [justCompletedTitle, setJustCompletedTitle] = useState<string | null>(null);

  // 计算该清单的全部有序任务（未完成优先按可执行度+拓扑排序，后接已完成计数）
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

    // 将立即可做（ready）排在前面，受前置阻塞（waiting）按顺序排在后面，确保 3A 主线永远指向当下可执行任务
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
    setJustCompletedTitle(task.title);
    await mutate([{ op: 'task.update', id: task.id, done: true }], {
      toastMessage: `◆ 目标达成：「${task.title}」`,
    });
    window.setTimeout(() => {
      setJustCompletedTitle((cur) => (cur === task.title ? null : cur));
    }, 1150);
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
        <div className="flex items-center justify-between gap-1 px-3 py-2 border-b border-white/10">
          <div className="flex items-center gap-1 text-[10.5px]">
            {(
              [
                ['day', '单日轴'],
                ['week', '周'],
                ['month', '月'],
                ['year', '年'],
                ['timeline', '7日轴'],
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
          {/* 单日时间轴紧凑预览 */}
          {mode === 'day' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-amber-300/90">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Clock size={12} />
                  今日日程轴（按重要度排序）
                </span>
                <span>{todayTasks.length} 项</span>
              </div>
              {todayTasks.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">今日暂无定时事项</div>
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

          {/* 周视图 / 7日轴 */}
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

          {/* 月视图 */}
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

          {/* 年视图热力概览 */}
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
                    <div className="text-[10px] text-amber-300/90 mt-0.5 tabular-nums">{cnt} 项事项</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== 分支 B：3A 游戏任务追踪 HUD（仅显示当前主线 + 自动跳转 + 可下拉全队列） ====================
  if (!questData) return null;
  const { total, doneCount, pendingCount, currentTask, orderedQueue } = questData;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="flex flex-col h-full text-slate-100 select-none">
      {/* 进度与目标计数细条 */}
      <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between text-[10.5px] tracking-wider uppercase">
        <span className="inline-flex items-center gap-1.5 font-bold text-amber-300">
          <span className="inline-block w-2 h-2 rotate-45 bg-amber-400 shadow-[0_0_8px_#f5c451]" />
          当前追踪任务
        </span>
        <span className="font-mono text-slate-300 tabular-nums">
          已完成 {doneCount} / {Math.max(total, 1)}
        </span>
      </div>

      {/* 3A 锐利发光进度细轨 */}
      <div className="mx-3.5 h-[3px] rounded-full bg-white/10 overflow-hidden">
        <div
          className="h-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background: 'linear-gradient(90deg, #f5c451, #7cebc0)',
            boxShadow: '0 0 10px rgba(245, 196, 81, 0.7)',
          }}
        />
      </div>

      {/* 目标达成即时动效横幅 */}
      {justCompletedTitle && (
        <div className="mx-3.5 mt-2.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold flex items-center gap-1.5 nub-animate-in">
          <Sparkles size={12} />
          <span className="truncate">目标达成！已切换下一主线任务</span>
        </div>
      )}

      {/* 当前唯一主线任务聚焦区 */}
      <div className="p-3.5 flex-1 overflow-y-auto nub-scroll space-y-3">
        {currentTask ? (
          <div
            className="relative p-3 rounded-xl border transition-all"
            style={{
              background: 'linear-gradient(135deg, rgba(245, 196, 81, 0.12), rgba(255, 255, 255, 0.04))',
              borderColor: 'rgba(245, 196, 81, 0.36)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
            }}
          >
            <div className="flex items-start gap-2.5">
              {/* 3A 菱形任务勾选框 */}
              <button
                type="button"
                onClick={() => handleCompleteCurrent(currentTask)}
                title="完成当前任务，自动跳转下一个任务"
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
                <div className="flex items-center flex-wrap gap-2 mt-1.5 text-[11px] text-slate-300/90">
                  {currentTask.due?.date && (
                    <span className="inline-flex items-center gap-1 tabular-nums text-amber-200/95">
                      <Clock size={11} />
                      {currentTask.due.date === board.today ? '今天' : currentTask.due.date.slice(5)}
                      {currentTask.due.from?.time ? ` ${currentTask.due.from.time}-${currentTask.due.time}` : currentTask.due.time ? ` ${currentTask.due.time}` : ''}
                    </span>
                  )}
                  {currentTask.priority === 'high' && (
                    <span className="px-1.5 py-0.2 rounded bg-rose-500/25 text-rose-200 text-[10px] font-semibold">
                      高重要
                    </span>
                  )}
                  {board.unlockedIfDone(currentTask.id).length > 0 && (
                    <span className="text-[10.5px] text-emerald-300">
                      完成后解锁 +{board.unlockedIfDone(currentTask.id).length} 步
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="py-6 text-center space-y-1.5">
            <div className="text-amber-300 text-sm font-bold">◆ 全部主线任务已清空</div>
            <div className="text-xs text-slate-400">这个清单里的所有事项都已顺利完成！</div>
          </div>
        )}

        {/* 手动下拉展开查看完整任务队列顺序 */}
        {orderedQueue.length > 1 && (
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={onToggleExpand}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-300 bg-white/5 hover:bg-white/10 cursor-pointer transition-colors"
            >
              <span>{expandedQueue ? '收起全部任务顺序' : `下拉查看全部任务顺序（共 ${pendingCount} 项）`}</span>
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
                      onClick={() => onTaskSelect?.(t.id)}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors hover:bg-white/10"
                      style={{
                        background: isCurrent ? 'rgba(245, 196, 81, 0.14)' : 'rgba(255, 255, 255, 0.03)',
                        opacity: isWaiting ? 0.6 : 1,
                      }}
                    >
                      <span className="font-mono text-[10px] w-4 text-center text-amber-300/90 shrink-0">
                        {isCurrent ? '◆' : `${idx + 1}.`}
                      </span>
                      <span className="truncate flex-1">{t.title}</span>
                      {isWaiting ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 shrink-0">
                          <Lock size={9.5} />
                          待解锁
                        </span>
                      ) : isCurrent ? (
                        <span className="text-[10px] text-amber-300 font-semibold shrink-0">进行中</span>
                      ) : (
                        <span className="text-[10px] text-emerald-300/80 shrink-0">下一步</span>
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
