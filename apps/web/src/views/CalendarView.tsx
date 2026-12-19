/**
 * 日历四视图（月 / 周 / 年 / 时间轴）
 * 涵盖精确农历、24 节气、法定节假日“休/班”、标签日历标记、4 档完成热力图、
 * 月历“显示标题”模式、7日×24小时半点网格时间轴、空白钟点点按添加与拖拽改期
 */
import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Flag, RotateCcw, Rows3 } from 'lucide-react';
import {
  daysBetween,
  getDayCalendarInfo,
  isoWeekday,
  shiftDate,
  todayStr,
  type DateStr,
  type Task,
  type TaskPriority,
  type TimeStr,
} from '@nub/core';
import { useNub, type CalendarWidgetMode } from '../store/NubContext';
import { QuickAddBar } from '../components/QuickAddBar';
import { TaskRow } from '../components/TaskRow';
import { resolveFolderHex } from '../theme/engine';
import { sortTasksSmart } from '../components/QuestHudBody';

type CalMode = CalendarWidgetMode;

const PRIORITY_META: Record<TaskPriority, { label: string; color: string; bg: string }> = {
  high: { label: '高重要', color: '#dc2626', bg: 'rgba(220, 38, 38, 0.14)' },
  medium: { label: '中重要', color: '#d97706', bg: 'rgba(217, 119, 6, 0.14)' },
  low: { label: '低', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.12)' },
};

const CAL_MODE_LABEL: Record<CalMode, string> = {
  day: '单日时间轴',
  month: '月历',
  week: '周历',
  year: '年历热力图',
  timeline: '7日时间轴',
};

const WEEKDAYS_MON = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAYS_SUN = ['日', '一', '二', '三', '四', '五', '六'];

function heatmapBg(count: number, yearMode = false): string | undefined {
  if (count <= 0) return undefined;
  if (yearMode) {
    if (count === 1) return 'color-mix(in srgb, var(--primary) 30%, transparent)';
    if (count <= 3) return 'color-mix(in srgb, var(--primary) 52%, transparent)';
    if (count <= 6) return 'color-mix(in srgb, var(--primary) 75%, transparent)';
    return 'var(--primary)';
  }
  if (count === 1) return 'color-mix(in srgb, var(--primary-container) 55%, transparent)';
  if (count <= 3) return 'var(--primary-container)';
  if (count <= 6) return 'color-mix(in srgb, var(--primary) 26%, var(--primary-container))';
  return 'color-mix(in srgb, var(--primary) 42%, var(--primary-container))';
}

export const CalendarView: React.FC = () => {
  const { board, snapshot, setSelectedTaskId, mutate, calFilter, isPluginEnabled, pinToSticky } = useNub();
  const today = board.today;

  const [mode, setMode] = useState<CalMode>('month');
  const [selectedDate, setSelectedDate] = useState<DateStr>(today);
  const [selectedHour, setSelectedHour] = useState<TimeStr | null>(null);
  const [showTitles, setShowTitles] = useState<boolean>(typeof window !== 'undefined' ? window.innerWidth >= 900 : true);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [slotSortMode, setSlotSortMode] = useState<'smart' | 'created'>('smart');

  const weekStart = snapshot.prefs.week_start ?? 'monday';
  const showLunar = isPluginEnabled('lunar');
  const showHolidays = isPluginEnabled('holidays');
  const region = snapshot.prefs.holiday_region ?? 'CN';
  const timeGridEnabled = snapshot.prefs.time_grid !== false;

  const viewYear = Number(selectedDate.slice(0, 4));
  const viewMonth = Number(selectedDate.slice(5, 7));

  // 计算当前视图所需的起止日期范围
  const { gridDays, rangeStart, rangeEnd } = useMemo(() => {
    if (mode === 'day') {
      return { gridDays: [selectedDate], rangeStart: selectedDate, rangeEnd: selectedDate };
    }
    if (mode === 'year') {
      return { gridDays: [] as DateStr[], rangeStart: `${viewYear}-01-01`, rangeEnd: `${viewYear}-12-31` };
    }
    if (mode === 'week' || mode === 'timeline') {
      const wd = isoWeekday(selectedDate);
      const lead = weekStart === 'sunday' ? wd % 7 : wd - 1;
      const start = shiftDate(selectedDate, -lead);
      const days = Array.from({ length: 7 }, (_, i) => shiftDate(start, i));
      return { gridDays: days, rangeStart: days[0], rangeEnd: days[6] };
    }
    const first = `${viewYear}-${String(viewMonth).padStart(2, '0')}-01`;
    const firstWd = isoWeekday(first);
    const lead = weekStart === 'sunday' ? firstWd % 7 : firstWd - 1;
    const start = shiftDate(first, -lead);
    const days = Array.from({ length: 42 }, (_, i) => shiftDate(start, i));
    return { gridDays: days, rangeStart: days[0], rangeEnd: days[41] };
  }, [mode, selectedDate, viewYear, viewMonth, weekStart]);

  const calData = useMemo(
    () =>
      board.calendarRange(rangeStart, rangeEnd, {
        showFutureRepeats: calFilter.showFutureRepeats ?? true,
        showDone: calFilter.showDone ?? true,
        folders: calFilter.folders,
        tags: calFilter.tags,
      }),
    [board, rangeStart, rangeEnd, calFilter]
  );

  const markedTagNames = useMemo(
    () => new Set((snapshot.prefs.tag_styles ?? []).filter((s) => s.mark).map((s) => s.name)),
    [snapshot.prefs.tag_styles]
  );

  const stepPage = (dir: -1 | 1) => {
    if (mode === 'day') {
      setSelectedDate(shiftDate(selectedDate, dir));
    } else if (mode === 'year') {
      setSelectedDate(`${viewYear + dir}-01-01`);
    } else if (mode === 'week' || mode === 'timeline') {
      setSelectedDate(shiftDate(selectedDate, dir * 7));
    } else {
      let ny = viewYear;
      let nm = viewMonth + dir;
      if (nm < 1) {
        nm = 12;
        ny -= 1;
      } else if (nm > 12) {
        nm = 1;
        ny += 1;
      }
      setSelectedDate(`${ny}-${String(nm).padStart(2, '0')}-01`);
    }
    setSelectedHour(null);
  };

  const handleDropToDate = async (targetDate: DateStr, targetTime?: TimeStr | null) => {
    if (!draggingTaskId) return;
    const task = board.task(draggingTaskId);
    setDraggingTaskId(null);
    if (!task || !task.due) return;
    const delta = daysBetween(task.due.date, targetDate);
    const nextDue = {
      ...task.due,
      date: targetDate,
      time: targetTime !== undefined ? targetTime : task.due.time,
      from: task.due.from ? { ...task.due.from, date: shiftDate(task.due.from.date, delta) } : undefined,
      repeat: task.due.repeat ? { ...task.due.repeat, moved_from: task.due.repeat.moved_from ?? task.due.date } : undefined,
    };
    await mutate([{ op: 'task.update', id: task.id, due: nextDue }], {
      toastMessage: `已移到 ${targetDate}${nextDue.time ? ` ${nextDue.time}` : ''}`,
    });
  };

  const selectedDayInfo = useMemo(
    () => getDayCalendarInfo(selectedDate, { region, showLunar, showHolidays }),
    [selectedDate, region, showLunar, showHolidays]
  );
  const selectedOccs = calData.byDate.get(selectedDate) ?? [];
  const selectedDone = calData.doneOnDate.get(selectedDate) ?? [];
  const overdueToday = useMemo(
    () =>
      selectedDate === today
        ? snapshot.tasks.filter((t) => board.isMyTask(t) && board.isOverdue(t) && t.due && t.due.date < today)
        : [],
    [selectedDate, today, snapshot.tasks, board]
  );

  const isWideMode = mode === 'timeline' || mode === 'day' || (mode === 'month' && showTitles);

  /** 单日时间轴同时间段任务排序与手动换序 */
  const dayTimelineData = useMemo(() => {
    const occs = calData.byDate.get(selectedDate) ?? [];
    const allDay = sortTasksSmart(occs.filter((o) => !o.time).map((o) => o.task));
    const timed = occs.filter((o) => Boolean(o.time));

    // 将同一小时段重叠的任务聚合，并按「手动权重 -> 重要程度 -> 创建时间」排序
    const byHour = new Map<number, typeof timed>();
    for (const o of timed) {
      const startTime = o.fromTime ?? o.time!;
      const h = Number(startTime.split(':')[0]);
      const arr = byHour.get(h) ?? [];
      arr.push(o);
      byHour.set(h, arr);
    }

    const sortedByHour = new Map<number, typeof timed>();
    for (const [h, list] of byHour.entries()) {
      const sorted = [...list].sort((a, b) => {
        const ao = a.task.timeline_order ?? Number.MAX_SAFE_INTEGER;
        const bo = b.task.timeline_order ?? Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
        if (slotSortMode === 'smart') {
          const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
          const ap = a.task.priority ? rank[a.task.priority] : 3;
          const bp = b.task.priority ? rank[b.task.priority] : 3;
          if (ap !== bp) return ap - bp;
        }
        return a.task.created_at - b.task.created_at;
      });
      sortedByHour.set(h, sorted);
    }
    return { allDay, sortedByHour };
  }, [calData, selectedDate, slotSortMode]);

  const reorderSlotTasks = async (tasksInSlot: Task[], fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= tasksInSlot.length || fromIdx === toIdx) return;
    const next = [...tasksInSlot];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await mutate(
      next.map((t, idx) => ({ op: 'task.update', id: t.id, timeline_order: idx + 1 })),
      { toastMessage: '已手动调整该时段任务排序' }
    );
  };

  const cycleTaskPriority = async (task: Task) => {
    const order: Array<TaskPriority | null> = ['high', 'medium', 'low', null];
    const curIdx = order.indexOf(task.priority ?? null);
    const next = order[(curIdx + 1) % order.length];
    await mutate([{ op: 'task.update', id: task.id, priority: next }], {
      toastMessage: next ? `已标记为「${PRIORITY_META[next].label}」` : '已清除重要度标记（按创建时间排序）',
    });
  };

  return (
    <div className={`${isWideMode ? 'max-w-[1120px]' : 'max-w-[740px]'} mx-auto px-4 md:px-7 py-5 space-y-4`}>
      {/* 标题与视图切换栏（右键标题可在 Windows 桌面悬浮当前日历视图并支持贴边隐藏） */}
      <div
        className="flex items-center justify-between gap-2 flex-wrap"
        onContextMenu={(e) => {
          e.preventDefault();
          pinToSticky({
            kind: 'calendar',
            targetId: `cal-${mode}`,
            title: `桌面${CAL_MODE_LABEL[mode]}`,
            calendarMode: mode,
            openDesktopWindow: true,
          });
        }}
        title="右键此栏可将当前日历/时间轴悬浮到 Windows 桌面并支持贴边隐藏"
      >
        <div className="flex items-center gap-2">
          <h1 className="text-[26px] font-bold tabular-nums leading-tight">
            {mode === 'year'
              ? `${viewYear} 年`
              : mode === 'day'
                ? `${viewMonth} 月 ${Number(selectedDate.slice(8))} 日 · 周${WEEKDAYS_MON[isoWeekday(selectedDate) - 1]}`
                : `${viewYear} 年 ${viewMonth} 月`}
          </h1>
          {selectedDate !== today && (
            <button
              type="button"
              onClick={() => {
                setSelectedDate(today);
                setSelectedHour(null);
              }}
              className="text-xs font-medium px-2.5 py-1 rounded-full cursor-pointer"
              style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
            >
              今天
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {mode === 'month' && (
            <button
              type="button"
              title="显示标题"
              onClick={() => setShowTitles((v) => !v)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium cursor-pointer transition-colors hover:bg-[var(--hover-tint)]"
              style={{
                background: showTitles ? 'var(--secondary-container)' : 'transparent',
                color: showTitles ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
              }}
            >
              <Rows3 size={14} />
              <span>显示标题</span>
            </button>
          )}

          <div className="flex items-center gap-0.5">
            <button type="button" onClick={() => stepPage(-1)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer">
              <ChevronLeft size={16} />
            </button>
            <button type="button" onClick={() => stepPage(1)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer">
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
            {(
              [
                { id: 'day', label: '单日轴' },
                { id: 'month', label: '月' },
                { id: 'week', label: '周' },
                { id: 'year', label: '年' },
                ...(timeGridEnabled ? [{ id: 'timeline', label: '7日轴' }] : []),
              ] as Array<{ id: CalMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className="px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-all"
                style={{
                  background: mode === m.id ? 'var(--seg-on)' : 'transparent',
                  color: mode === m.id ? 'var(--on-surface)' : 'var(--on-surface-variant)',
                  boxShadow: mode === m.id ? 'var(--shadow-1)' : undefined,
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 快速添加栏（年视图隐藏） */}
      {mode !== 'year' && (
        <QuickAddBar
          showFolderPicker
          defaultDueDate={selectedDate}
          defaultDueTime={selectedHour}
          placeholder={`添加到 ${selectedDate === today ? '今天' : selectedDate}${selectedHour ? ` ${selectedHour}` : ''}`}
        />
      )}

      {/* ==================== 视图 0：单日（1天）24小时时间轴（同时间段多任务智能+手动排序） ==================== */}
      {mode === 'day' && (
        <div className="nub-card nub-glass-card overflow-hidden">
          {/* 单日顶栏信息 + 排序模式切换 */}
          <div className="px-4 py-3 border-b flex items-center justify-between gap-2 flex-wrap" style={{ borderColor: 'var(--outline-variant)' }}>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold" style={{ color: 'var(--primary)' }}>
                {selectedDayInfo.lunar?.fullLabel ? `农历${selectedDayInfo.lunar.fullLabel}` : selectedDate}
              </span>
              {selectedDayInfo.festival && <span className="font-medium">{selectedDayInfo.festival}</span>}
              {selectedDayInfo.term && <span className="font-medium">{selectedDayInfo.term}</span>}
              <span style={{ color: 'var(--on-surface-variant)' }}>
                · 同时间段自动按「重要度 → 创建时间」排布，支持点击 ← / → 或拖拽手动调序
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setSlotSortMode((s) => (s === 'smart' ? 'created' : 'smart'))}
                className="px-2.5 py-1 rounded-full cursor-pointer font-medium"
                style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
              >
                {slotSortMode === 'smart' ? '智能排序：重要度优先' : '按建立时间先后'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const clearOps = selectedOccs
                    .filter((o) => o.task.timeline_order != null)
                    .map((o) => ({ op: 'task.update' as const, id: o.task.id, timeline_order: null }));
                  if (clearOps.length > 0) {
                    await mutate(clearOps, { toastMessage: '已恢复智能自动排序' });
                  }
                }}
                title="清除手动顺序，恢复智能重要度/创建时间排序"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                <RotateCcw size={12} />
                恢复自动
              </button>
            </div>
          </div>

          {/* 单日全天任务条区 */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDropToDate(selectedDate, null)}
            className="grid grid-cols-[68px_1fr] border-b min-h-[44px]"
            style={{ borderColor: 'var(--outline-variant)' }}
          >
            <div className="px-3 py-2.5 text-xs text-right font-medium" style={{ color: 'var(--outline)' }}>
              全天
            </div>
            <div className="p-2 border-l flex items-center gap-2 flex-wrap" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
              {dayTimelineData.allDay.length === 0 ? (
                <span className="text-xs opacity-50">暂无全天事项（可拖入此处改为全天）</span>
              ) : (
                dayTimelineData.allDay.map((t, idx) => (
                  <div
                    key={t.id}
                    draggable
                    onDragStart={() => setDraggingTaskId(t.id)}
                    onClick={() => setSelectedTaskId(t.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium cursor-pointer border"
                    style={{
                      background: 'var(--primary-container)',
                      color: 'var(--on-primary-container)',
                      borderColor: 'color-mix(in srgb, var(--primary) 28%, transparent)',
                    }}
                  >
                    {t.priority && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                        style={{ background: PRIORITY_META[t.priority].bg, color: PRIORITY_META[t.priority].color }}
                      >
                        {PRIORITY_META[t.priority].label}
                      </span>
                    )}
                    <span>{t.title}</span>
                    {dayTimelineData.allDay.length > 1 && (
                      <span className="inline-flex items-center gap-0.5 ml-1" onClick={(e) => e.stopPropagation()}>
                        {idx > 0 && (
                          <button type="button" onClick={() => reorderSlotTasks(dayTimelineData.allDay, idx, idx - 1)} className="p-0.5 rounded hover:bg-black/10 cursor-pointer">
                            <ArrowLeft size={11} />
                          </button>
                        )}
                        {idx < dayTimelineData.allDay.length - 1 && (
                          <button type="button" onClick={() => reorderSlotTasks(dayTimelineData.allDay, idx, idx + 1)} className="p-0.5 rounded hover:bg-black/10 cursor-pointer">
                            <ArrowRight size={11} />
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 单日 24 小时有序时段轨道（同一时间段多个任务条清晰并列排序、零遮挡） */}
          <div className="max-h-[560px] overflow-y-auto nub-scroll">
            {Array.from({ length: 24 }, (_, h) => {
              const hhStr = `${String(h).padStart(2, '0')}:00`;
              const slotOccs = dayTimelineData.sortedByHour.get(h) ?? [];
              const slotTasks = slotOccs.map((o) => o.task);
              const isNowHour = selectedDate === today && Number(board.nowTime.split(':')[0]) === h;

              return (
                <div
                  key={h}
                  onClick={() => setSelectedHour(hhStr)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropToDate(selectedDate, hhStr)}
                  className="grid grid-cols-[68px_1fr] min-h-[54px] border-b transition-colors hover:bg-[var(--hover-tint)] cursor-pointer"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--outline-variant) 32%, transparent)',
                    background: isNowHour ? 'color-mix(in srgb, var(--primary) 6%, transparent)' : undefined,
                  }}
                >
                  <div className="px-3 py-2 text-[11px] text-right font-mono tabular-nums shrink-0" style={{ color: isNowHour ? 'var(--primary)' : 'var(--outline)' }}>
                    {hhStr}
                  </div>
                  <div
                    className="px-2.5 py-1.5 border-l flex items-stretch gap-2 flex-wrap"
                    style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 42%, transparent)' }}
                  >
                    {slotOccs.map((o, idx) => {
                      const t = o.task;
                      const pMeta = t.priority ? PRIORITY_META[t.priority] : null;
                      const fColor = resolveFolderHex(board.effectiveFolderColor(t.folder_id));
                      return (
                        <div
                          key={`${t.id}-${idx}`}
                          draggable
                          onDragStart={() => setDraggingTaskId(t.id)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTaskId(t.id);
                          }}
                          className="group flex-1 min-w-[200px] max-w-[360px] px-3 py-2 rounded-xl border flex flex-col justify-between gap-1 transition-all hover:shadow-md"
                          style={{
                            background: t.done_at ? 'var(--surface-container)' : 'var(--group-bg)',
                            borderColor: pMeta ? pMeta.color : fColor ?? 'var(--outline-variant)',
                            borderLeftWidth: 4,
                            opacity: t.done_at ? 0.55 : 1,
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className={`text-xs font-semibold leading-snug ${t.done_at ? 'line-through' : ''}`}>
                              <span className="font-mono text-[10px] opacity-60 mr-1">#{idx + 1}</span>
                              {t.title}
                            </div>
                            <button
                              type="button"
                              title="点击切换重要程度（高/中/低/无）"
                              onClick={(e) => {
                                e.stopPropagation();
                                cycleTaskPriority(t);
                              }}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 cursor-pointer"
                              style={{
                                background: pMeta ? pMeta.bg : 'var(--surface-container)',
                                color: pMeta ? pMeta.color : 'var(--on-surface-variant)',
                              }}
                            >
                              <Flag size={9.5} />
                              {pMeta ? pMeta.label : '标重要'}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--on-surface-variant)' }}>
                            <span className="font-mono tabular-nums">
                              {o.fromTime ? `${o.fromTime} – ${o.time}` : o.time}
                              {t.timeline_order != null ? ' · 手动顺序' : pMeta ? ' · 重要度排序' : ' · 创建时间排序'}
                            </span>

                            {/* 同一时段多个任务条时提供快捷手动调序按钮 */}
                            {slotTasks.length > 1 && (
                              <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  title="向前移动顺序"
                                  onClick={() => reorderSlotTasks(slotTasks, idx, idx - 1)}
                                  className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover-tint)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowLeft size={11} />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === slotTasks.length - 1}
                                  title="向后移动顺序"
                                  onClick={() => reorderSlotTasks(slotTasks, idx, idx + 1)}
                                  className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover-tint)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowRight size={11} />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== 视图 1 & 2：月视图 / 周视图 ==================== */}
      {(mode === 'month' || mode === 'week') && (
        <div className="nub-card nub-glass-card p-3 md:p-4">
          <div className="grid grid-cols-7 text-center text-xs font-medium mb-2" style={{ color: 'var(--on-surface-variant)' }}>
            {(weekStart === 'sunday' ? WEEKDAYS_SUN : WEEKDAYS_MON).map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          <div className={`grid grid-cols-7 ${mode === 'month' && showTitles ? 'border-t border-l' : 'gap-1'}`} style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
            {gridDays.map((d) => {
              const info = getDayCalendarInfo(d, { region, showLunar, showHolidays });
              const inMonth = mode === 'week' || Number(d.slice(5, 7)) === viewMonth;
              const isToday = d === today;
              const isSel = d === selectedDate;
              const occs = calData.byDate.get(d) ?? [];
              const heatCount = calData.heatmap.get(d) ?? 0;

              // 检查是否有带“在月历上标出”的标签事项
              const markedTag = occs
                .flatMap((o) => o.task.tags ?? [])
                .find((tg) => markedTagNames.has(tg));
              const pluginMark = snapshot.plugin_marks.find((m) => m.day === d);
              const subText = markedTag ?? pluginMark?.text ?? info.shortLabel;

              if (mode === 'month' && showTitles) {
                return (
                  <div
                    key={d}
                    onClick={() => setSelectedDate(d)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropToDate(d)}
                    className="min-h-[104px] p-1.5 border-r border-b cursor-pointer transition-colors flex flex-col gap-1"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)',
                      background: isToday
                        ? 'color-mix(in srgb, var(--primary) 7%, transparent)'
                        : undefined,
                      boxShadow: isSel ? 'inset 0 0 0 2px var(--primary)' : undefined,
                      opacity: inMonth ? 1 : 0.45,
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1 rounded-full text-xs font-semibold tabular-nums"
                        style={{
                          background: isToday ? 'var(--primary)' : 'transparent',
                          color: isToday ? 'var(--on-primary)' : 'var(--on-surface)',
                        }}
                      >
                        {Number(d.slice(8))}
                      </span>
                      <span
                        className="text-[10px] truncate"
                        style={{
                          color: markedTag || info.festival || info.term ? 'var(--primary)' : 'var(--on-surface-variant)',
                        }}
                      >
                        {subText}
                      </span>
                      {info.holiday && (
                        <span
                          className="w-3.5 h-3.5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0"
                          style={{
                            background: info.holiday === 'off' ? 'var(--primary)' : 'var(--warn)',
                            color: '#fff',
                          }}
                        >
                          {info.holiday === 'off' ? '休' : '班'}
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5 overflow-hidden">
                      {occs.slice(0, 3).map((o, idx) => {
                        const fColor = resolveFolderHex(board.effectiveFolderColor(o.task.folder_id));
                        const isOverdue = !o.isFutureRepeat && !o.isCompletionRecord && board.isOverdue(o.task);
                        return (
                          <div
                            key={`${o.task.id}-${idx}`}
                            draggable={!o.isFutureRepeat && !o.isCompletionRecord}
                            onDragStart={() => setDraggingTaskId(o.task.id)}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTaskId(o.task.id);
                            }}
                            className={`text-[11px] px-1.5 py-[1px] rounded truncate ${
                              o.task.done_at ? 'line-through opacity-55' : ''
                            }`}
                            style={{
                              background: isOverdue
                                ? 'var(--error-container)'
                                : o.isFutureRepeat
                                  ? 'transparent'
                                  : fColor
                                    ? `${fColor}22`
                                    : 'var(--primary-container)',
                              color: isOverdue
                                ? 'var(--error)'
                                : fColor ?? 'var(--on-primary-container)',
                              border: o.isFutureRepeat ? '1px solid var(--outline-variant)' : undefined,
                            }}
                          >
                            {o.task.title}
                          </div>
                        );
                      })}
                      {occs.length > 3 && (
                        <div className="text-[10px] font-medium px-1" style={{ color: 'var(--on-surface-variant)' }}>
                          +{occs.length - 3}
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              // 紧凑圆角热力图格子
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelectedDate(d)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropToDate(d)}
                  className="relative h-14 rounded-xl flex flex-col items-center justify-center transition-all cursor-pointer hover:bg-[var(--hover-tint)]"
                  style={{
                    background: inMonth && d <= today ? heatmapBg(heatCount) : undefined,
                    boxShadow: isSel ? 'inset 0 0 0 2px var(--primary)' : undefined,
                    opacity: inMonth ? 1 : 0.4,
                  }}
                >
                  <span
                    className="w-6 h-6 rounded-full flex items-center justify-center text-[13px] font-semibold tabular-nums"
                    style={{
                      background: isToday ? 'var(--primary)' : 'transparent',
                      color: isToday ? 'var(--on-primary)' : 'var(--on-surface)',
                    }}
                  >
                    {Number(d.slice(8))}
                  </span>
                  <span
                    className="text-[10px] leading-tight truncate max-w-[92%]"
                    style={{
                      color: markedTag || info.festival || info.term ? 'var(--primary)' : 'var(--on-surface-variant)',
                    }}
                  >
                    {subText}
                  </span>
                  <div className="flex items-center gap-0.5 h-1.5 mt-0.5">
                    {occs
                      .filter((o) => o.task.done_at === null)
                      .slice(0, 3)
                      .map((o, idx) => (
                        <span
                          key={idx}
                          className="w-1 h-1 rounded-full"
                          style={{
                            background: board.isOverdue(o.task)
                              ? 'var(--error)'
                              : resolveFolderHex(board.effectiveFolderColor(o.task.folder_id)) ?? 'var(--primary)',
                          }}
                        />
                      ))}
                  </div>
                  {info.holiday && (
                    <span
                      className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full text-[8.5px] font-bold flex items-center justify-center"
                      style={{
                        background: info.holiday === 'off' ? 'var(--primary)' : 'var(--warn)',
                        color: '#fff',
                      }}
                    >
                      {info.holiday === 'off' ? '休' : '班'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== 视图 3：年视图（12 个月热力图总览） ==================== */}
      {mode === 'year' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
          {Array.from({ length: 12 }, (_, mIdx) => {
            const m = mIdx + 1;
            const first = `${viewYear}-${String(m).padStart(2, '0')}-01`;
            const wd = isoWeekday(first);
            const lead = weekStart === 'sunday' ? wd % 7 : wd - 1;
            const daysCount = new Date(Date.UTC(viewYear, m, 0)).getUTCDate();
            return (
              <div key={m} className="nub-card nub-glass-card p-3">
                <div className="text-xs font-semibold mb-2">{m} 月</div>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: lead }, (_, i) => (
                    <span key={`e-${i}`} className="w-3 h-3" />
                  ))}
                  {Array.from({ length: daysCount }, (_, i) => {
                    const d = `${viewYear}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
                    const cnt = calData.heatmap.get(d) ?? 0;
                    return (
                      <button
                        key={d}
                        type="button"
                        title={`${d}：完成 ${cnt} 项`}
                        onClick={() => {
                          setSelectedDate(d);
                          setMode('month');
                        }}
                        className="w-3 h-3 rounded-[3px] cursor-pointer transition-transform hover:scale-125"
                        style={{
                          background: heatmapBg(cnt, true) ?? 'var(--surface-container)',
                          boxShadow: d === today ? 'inset 0 0 0 1px var(--primary)' : undefined,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ==================== 视图 4：7 日 × 24 小时时间轴 ==================== */}
      {mode === 'timeline' && (
        <div className="nub-card nub-glass-card overflow-hidden">
          {/* 顶部 7 日标题行 */}
          <div className="grid grid-cols-[54px_repeat(7,minmax(0,1fr))] border-b" style={{ borderColor: 'var(--outline-variant)' }}>
            <div className="p-2 text-[11px] text-center" style={{ color: 'var(--on-surface-variant)' }}>
              全天
            </div>
            {gridDays.map((d) => {
              const info = getDayCalendarInfo(d, { region, showLunar, showHolidays });
              const isToday = d === today;
              const isSel = d === selectedDate;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelectedDate(d)}
                  className="min-w-0 py-2 px-1 text-center border-l cursor-pointer hover:bg-[var(--hover-tint)] overflow-hidden"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)',
                    background: isToday ? 'color-mix(in srgb, var(--primary) 8%, transparent)' : undefined,
                    boxShadow: isSel ? 'inset 0 -2px 0 var(--primary)' : undefined,
                  }}
                >
                  <div className="text-[11px]" style={{ color: isToday ? 'var(--primary)' : 'var(--on-surface-variant)' }}>
                    周{WEEKDAYS_MON[isoWeekday(d) - 1]}
                  </div>
                  <div className="text-sm font-bold tabular-nums" style={{ color: isToday ? 'var(--primary)' : 'var(--on-surface)' }}>
                    {Number(d.slice(8))}
                  </div>
                  <div className="text-[10px] truncate" style={{ color: 'var(--on-surface-variant)' }}>
                    {info.shortLabel}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 全天栏 */}
          <div className="grid grid-cols-[54px_repeat(7,minmax(0,1fr))] border-b min-h-[38px]" style={{ borderColor: 'var(--outline-variant)' }}>
            <div className="p-1.5 text-[10px] text-right pr-2" style={{ color: 'var(--outline)' }}>
              全天
            </div>
            {gridDays.map((d) => {
              const allDay = (calData.byDate.get(d) ?? []).filter((o) => !o.time);
              return (
                <div
                  key={d}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropToDate(d, null)}
                  className="min-w-0 p-1 border-l space-y-1 overflow-hidden"
                  style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}
                >
                  {allDay.slice(0, 3).map((o, idx) => (
                    <div
                      key={`${o.task.id}-${idx}`}
                      draggable
                      onDragStart={() => setDraggingTaskId(o.task.id)}
                      onClick={() => setSelectedTaskId(o.task.id)}
                      className="text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer font-medium"
                      style={{
                        background: 'var(--primary-container)',
                        color: 'var(--on-primary-container)',
                      }}
                    >
                      {o.task.title}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>

          {/* 24 小时时间网格 */}
          <div className="max-h-[540px] overflow-y-auto nub-scroll relative">
            <div className="grid grid-cols-[54px_repeat(7,minmax(0,1fr))] relative" style={{ height: 24 * 56 }}>
              {/* 左侧钟点刻度 */}
              <div className="relative">
                {Array.from({ length: 24 }, (_, h) => (
                  <div
                    key={h}
                    className="h-[56px] text-[10.5px] text-right pr-2 -mt-1.5 tabular-nums"
                    style={{ color: 'var(--outline)' }}
                  >
                    {h > 0 ? `${String(h).padStart(2, '0')}:00` : ''}
                  </div>
                ))}
              </div>

              {/* 7 日时间列 */}
              {gridDays.map((d) => {
                const timedOccs = (calData.byDate.get(d) ?? []).filter((o) => Boolean(o.time));
                const isToday = d === today;
                const [nowH, nowM] = board.nowTime.split(':').map(Number);
                const nowTop = (nowH + nowM / 60) * 56;

                return (
                  <div
                    key={d}
                    className="relative border-l"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)',
                      background: isToday ? 'color-mix(in srgb, var(--primary) 4%, transparent)' : undefined,
                    }}
                  >
                    {Array.from({ length: 24 }, (_, h) => {
                      const hhStr = `${String(h).padStart(2, '0')}:00`;
                      return (
                        <div
                          key={h}
                          onClick={() => {
                            setSelectedDate(d);
                            setSelectedHour(hhStr);
                          }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropToDate(d, hhStr)}
                          className="h-[56px] border-b cursor-pointer hover:bg-[var(--hover-tint)]"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--outline-variant) 28%, transparent)',
                            boxShadow:
                              selectedDate === d && selectedHour === hhStr
                                ? 'inset 0 0 0 1.5px var(--primary)'
                                : undefined,
                          }}
                        />
                      );
                    })}

                    {/* 当前时间红/主色指示线 */}
                    {isToday && (
                      <div
                        className="absolute left-0 right-0 h-[2px] z-10 pointer-events-none"
                        style={{ top: nowTop, background: 'var(--primary)' }}
                      />
                    )}

                    {/* 事项时段块 */}
                    {timedOccs.map((o, idx) => {
                      const [eh, em] = o.time!.split(':').map(Number);
                      const [sh, sm] = o.fromTime ? o.fromTime.split(':').map(Number) : [eh, Math.max(0, em - 30)];
                      const startMins = sh * 60 + sm;
                      const endMins = Math.max(startMins + 30, eh * 60 + em);
                      const top = (startMins / 60) * 56;
                      const height = Math.max(26, ((endMins - startMins) / 60) * 56 - 2);
                      const overdue = !o.isFutureRepeat && board.isOverdue(o.task);
                      return (
                        <div
                          key={`${o.task.id}-${idx}`}
                          draggable
                          onDragStart={() => setDraggingTaskId(o.task.id)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTaskId(o.task.id);
                          }}
                          className="absolute left-0.5 right-0.5 px-1.5 py-1 rounded-md text-[11px] font-medium leading-tight overflow-hidden cursor-pointer z-20"
                          style={{
                            top,
                            height,
                            background: overdue ? 'var(--error-container)' : 'var(--primary-container)',
                            color: overdue ? 'var(--error)' : 'var(--on-primary-container)',
                          }}
                        >
                          <div className="truncate">{o.task.title}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 选中日期的日程详情列表 ==================== */}
      {mode !== 'year' && mode !== 'timeline' && mode !== 'day' && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center flex-wrap gap-2 px-1">
            <h2 className="text-base font-bold tabular-nums">
              {Number(selectedDate.slice(5, 7))} 月 {Number(selectedDate.slice(8))} 日 · 周
              {WEEKDAYS_MON[isoWeekday(selectedDate) - 1]}
            </h2>
            {showLunar && selectedDayInfo.lunar && (
              <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                农历{selectedDayInfo.lunar.fullLabel}
              </span>
            )}
            {selectedDayInfo.festival && (
              <span className="text-xs font-medium" style={{ color: 'var(--primary)' }}>
                {selectedDayInfo.festival}
              </span>
            )}
            {selectedDayInfo.term && (
              <span className="text-xs font-medium" style={{ color: 'var(--primary)' }}>
                {selectedDayInfo.term}
              </span>
            )}
            {selectedDayInfo.holiday && (
              <span
                className="text-xs font-bold"
                style={{ color: selectedDayInfo.holiday === 'off' ? 'var(--primary)' : 'var(--warn)' }}
              >
                {selectedDayInfo.holiday === 'off' ? '放假' : '补班'}
              </span>
            )}
          </div>

          {overdueToday.length > 0 && (
            <div>
              <div className="text-xs font-semibold px-2 mb-1" style={{ color: 'var(--error)' }}>
                已逾期（{overdueToday.length}）
              </div>
              <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                {overdueToday.map((t) => (
                  <TaskRow key={t.id} task={t} showFolderPath />
                ))}
              </div>
            </div>
          )}

          {selectedOccs.length > 0 && (
            <div>
              <div className="text-xs font-semibold px-2 mb-1" style={{ color: 'var(--on-surface-variant)' }}>
                日程
              </div>
              <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                {selectedOccs.map((o, i) => (
                  <TaskRow key={`${o.task.id}-${i}`} task={o.task} showFolderPath />
                ))}
              </div>
            </div>
          )}

          {selectedDone.length > 0 && (
            <div>
              <div className="text-xs font-semibold px-2 mb-1" style={{ color: 'var(--on-surface-variant)' }}>
                当天完成
              </div>
              <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                {selectedDone.map((t) => (
                  <TaskRow key={t.id} task={t} showFolderPath />
                ))}
              </div>
            </div>
          )}

          {overdueToday.length === 0 && selectedOccs.length === 0 && selectedDone.length === 0 && (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
              这一天暂无事项，可在上方快速添加。
            </div>
          )}
        </div>
      )}
    </div>
  );
};
