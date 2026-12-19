/**
 * 事项行组件（高度还原 NextTodo 视觉层级、5态圆圈、次要信息、展开后续链与右键多页菜单）
 */
import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight, Ban, CalendarClock, Check, CheckCheck, ChevronDown, ChevronLeft,
  ChevronRight, Clock, Copy, FolderInput, Hourglass, Paperclip, Pause, Pin, Play, Repeat,
  RotateCcw, SkipForward, Trash2, X,
} from 'lucide-react';
import { daysBetween, isoWeekday, newId, shiftDate, type Task } from '@nub/core';
import { useNub } from '../store/NubContext';
import { resolveFolderHex } from '../theme/engine';
import { FolderIcon } from './FolderIcon';

export function formatShortDue(
  date: string,
  time: string | null | undefined,
  today: string,
  options?: { fromDate?: string | null; fromTime?: string | null; countdown?: boolean }
): string {
  if (options?.countdown) {
    const diff = daysBetween(today, date);
    if (diff === 0) return '今天';
    if (diff === 1) return '明天';
    if (diff === -1) return '昨天';
    return diff > 0 ? `剩余 ${diff} 天` : `逾期 ${Math.abs(diff)} 天`;
  }

  const fmtDate = (d: string) => {
    const diff = daysBetween(today, d);
    if (diff === 0) return '今天';
    if (diff === 1) return '明天';
    if (diff === -1) return '昨天';
    if (diff > 1 && diff <= 6) {
      const wd = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][isoWeekday(d)];
      return wd;
    }
    const [y, m, day] = d.split('-').map(Number);
    const ty = Number(today.slice(0, 4));
    return y === ty ? `${m}月${day}日` : `${y}年${m}月${day}日`;
  };

  if (options?.fromDate) {
    if (options.fromDate === date && options.fromTime && time) {
      return `${fmtDate(date)} ${options.fromTime}–${time}`;
    }
    if (!time) {
      return `${fmtDate(options.fromDate)}–${fmtDate(date)}`;
    }
    return `${fmtDate(options.fromDate)} ${options.fromTime ?? ''}–${fmtDate(date)} ${time}`;
  }

  return time ? `${fmtDate(date)} ${time}` : fmtDate(date);
}

function stripMarkdownFirstLine(md: string): string {
  const first = md
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!first) return '';
  return first
    .replace(/^[-*+]\s+\[[ xX]\]\s+/, '')
    .replace(/^[-*+#>]+\s+/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '');
}

interface TaskRowProps {
  task: Task;
  showFolderPath?: boolean;
  showProgress?: boolean;
  allowExpandDownstream?: boolean;
  gutterPx?: number;
  circleX?: number;
  fixedHeight?: number;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent, task: Task) => void;
  onDragOver?: (e: React.DragEvent, task: Task) => void;
  onDrop?: (e: React.DragEvent, task: Task) => void;
}

export const TaskRow: React.FC<TaskRowProps> = ({
  task,
  showFolderPath = false,
  showProgress = false,
  allowExpandDownstream = false,
  gutterPx,
  circleX,
  fixedHeight,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
}) => {
  const {
    board,
    snapshot,
    selectedTaskId,
    setSelectedTaskId,
    mutate,
    openFolder,
    batchMode,
    selectedBatchIds,
    toggleBatchId,
    enterBatchMode,
    flashingIds,
    completingIds,
    isPluginEnabled,
    pinToSticky,
  } = useNub();

  const [expandedDownstream, setExpandedDownstream] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number; page: 'main' | 'reschedule' } | null>(null);
  const [confirmAction, setConfirmAction] = useState<'forceDone' | 'dropWithAfter' | null>(null);

  const status = board.status(task);
  const isCompleting = completingIds.has(task.id);
  const isFlashing = flashingIds.has(task.id);
  const isSelected = selectedTaskId === task.id;
  const isBatchChecked = selectedBatchIds.has(task.id);
  const waitingCount = board.waitingOnCount(task.id);
  const unlocksCount = board.unlockedIfDone(task.id).length;
  const step = showProgress ? board.stepOf(task.id) : null;
  const effDue = board.effectiveDue(task.id);
  const downstream = useMemo(
    () => (allowExpandDownstream ? board.downstreamChain(task.id) : []),
    [allowExpandDownstream, board, task.id]
  );

  // 事项颜色跟随文件夹颜色
  const folderColorHex =
    snapshot.prefs.task_colors !== false ? resolveFolderHex(board.effectiveFolderColor(task.folder_id)) : null;
  const checkColor = folderColorHex ?? 'var(--primary)';
  const isPaper = snapshot.prefs.theme === 'paper';

  // 判断是否启用倒数日显示
  const countdownPluginOn = isPluginEnabled('countdown');
  const tagHasCountdown = (task.tags ?? []).some((tg) =>
    snapshot.prefs.tag_styles?.find((s) => s.name === tg)?.countdown
  );
  const useCountdown = countdownPluginOn && (Boolean(snapshot.prefs.countdown_all) || tagHasCountdown);

  const attCount = snapshot.attachments.filter((a) => a.task_id === task.id).length;
  const badges = snapshot.plugin_badges.filter((b) => b.task_id === task.id);
  const showDescLine = Boolean(snapshot.prefs.show_description && task.description.trim());
  const folderObj = board.folder(task.folder_id);

  const handleCheckClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (batchMode) {
      toggleBatchId(task.id);
      return;
    }
    if (status === 'paused') {
      await mutate([{ op: 'task.update', id: task.id, paused: false }], { toastMessage: `已恢复“${task.title}”` });
      return;
    }
    if (status === 'done' || status === 'dropped') {
      await mutate([{ op: 'task.update', id: task.id, done: false }], { toastMessage: `已重新打开“${task.title}”` });
      return;
    }
    if (status === 'waiting') {
      setConfirmAction('forceDone');
      return;
    }
    await mutate([{ op: 'task.update', id: task.id, done: true }], {
      delayCompleteTaskId: task.due?.repeat ? undefined : task.id,
    });
  };

  const handleRowClick = (e: React.MouseEvent) => {
    if (batchMode) {
      toggleBatchId(task.id);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      enterBatchMode(task.id);
      return;
    }
    setSelectedTaskId(isSelected ? null : task.id);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (batchMode) return;
    e.preventDefault();
    const x = Math.min(e.clientX, window.innerWidth - 230);
    const y = Math.min(e.clientY, window.innerHeight - 320);
    setMenuPos({ x, y, page: 'main' });
  };

  const rescheduleTo = async (targetDate: string) => {
    const nextDue = task.due
      ? {
          ...task.due,
          date: targetDate,
          from: task.due.from
            ? { ...task.due.from, date: shiftDate(task.due.from.date, daysBetween(task.due.date, targetDate)) }
            : undefined,
          repeat: task.due.repeat
            ? { ...task.due.repeat, moved_from: task.due.repeat.moved_from ?? task.due.date }
            : undefined,
        }
      : { date: targetDate };
    await mutate([{ op: 'task.update', id: task.id, due: nextDue }], {
      toastMessage: `已改期至 ${targetDate}`,
    });
    setMenuPos(null);
  };

  const copyTask = async () => {
    const copyId = newId();
    await mutate(
      [
        {
          op: 'task.create',
          id: copyId,
          folder_id: task.folder_id,
          title: task.title,
          description: task.description,
          due: task.due_after ? { date: shiftDate(board.today, task.due_after.days), time: task.due_after.time } : task.due,
          start: task.start,
          start_time: task.start_time,
          tags: task.tags,
        },
      ],
      { toastMessage: `已复制“${task.title}”` }
    );
    setSelectedTaskId(copyId);
    setMenuPos(null);
  };

  const isDoneVisual = status === 'done' || isCompleting;
  const isDroppedVisual = status === 'dropped';
  const isMutedTitle =
    status === 'waiting' ||
    status === 'paused' ||
    isDoneVisual ||
    isDroppedVisual ||
    Boolean(task.due?.repeat && task.completions?.last === board.today && task.due.date > board.today);

  // 截止显示颜色
  const ownOverdue = board.isOverdue(task);
  const effOverdue = board.isEffectiveOverdue(task);
  const dueIsToday = task.due?.date === board.today;

  const circleNode = (
    <button
      type="button"
      onClick={handleCheckClick}
      aria-label={isDoneVisual ? '重新打开' : '标为完成'}
      className={`relative flex items-center justify-center shrink-0 w-7 h-7 cursor-pointer group ${
        isCompleting ? 'nub-check-pop' : ''
      }`}
    >
      {isDoneVisual ? (
        <span
          className={`w-[20px] h-[20px] flex items-center justify-center text-white transition-all ${
            isPaper ? 'rounded-[4px]' : 'rounded-full'
          }`}
          style={{ background: checkColor }}
        >
          <Check size={13} strokeWidth={2.8} />
        </span>
      ) : isDroppedVisual ? (
        <span
          className={`w-[20px] h-[20px] flex items-center justify-center text-white ${
            isPaper ? 'rounded-[4px]' : 'rounded-full'
          }`}
          style={{ background: 'var(--outline)' }}
        >
          <X size={13} strokeWidth={2.5} />
        </span>
      ) : status === 'paused' ? (
        <span
          className={`w-[20px] h-[20px] flex items-center justify-center border-[1.8px] ${
            isPaper ? 'rounded-[4px]' : 'rounded-full'
          }`}
          style={{ borderColor: 'var(--rail)', color: 'var(--outline)' }}
        >
          <Pause size={10} strokeWidth={2.5} />
        </span>
      ) : status === 'waiting' ? (
        <span
          className={`w-[20px] h-[20px] border-[1.8px] border-dashed transition-colors ${
            isPaper ? 'rounded-[4px]' : 'rounded-full'
          }`}
          style={{ borderColor: 'var(--rail)', background: 'var(--group-bg)' }}
        />
      ) : (
        <span
          className={`w-[20px] h-[20px] border-[2px] transition-all group-hover:scale-105 ${
            isPaper ? 'rounded-[4px]' : 'rounded-full'
          }`}
          style={{
            borderColor: snapshot.prefs.theme === 'plain' ? 'var(--outline)' : checkColor,
            background: 'var(--group-bg)',
          }}
        />
      )}
    </button>
  );

  const nextMonday = (() => {
    const wd = isoWeekday(board.today);
    return shiftDate(board.today, 8 - wd);
  })();

  return (
    <div className="relative">
      <div
        draggable={draggable && !batchMode}
        onDragStart={(e) => onDragStart?.(e, task)}
        onDragOver={(e) => onDragOver?.(e, task)}
        onDrop={(e) => onDrop?.(e, task)}
        onClick={handleRowClick}
        onContextMenu={handleContextMenu}
        className={`relative flex items-center pr-3.5 transition-colors cursor-pointer nub-no-select ${
          isFlashing ? 'nub-flash-unlock' : ''
        } ${isCompleting ? 'opacity-55' : ''}`}
        style={{
          minHeight: fixedHeight ?? (showDescLine ? 76 : 56),
          height: fixedHeight,
          paddingLeft: gutterPx ?? 14,
          background: isBatchChecked || isSelected ? 'var(--secondary-container)' : undefined,
        }}
      >
        {/* 如果由外部轨道控制坐标，将圆圈精准定位在轨道中心 */}
        {circleX !== undefined ? (
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10"
            style={{ left: circleX }}
          >
            {circleNode}
          </div>
        ) : (
          <div className="mr-2.5">{circleNode}</div>
        )}

        {/* 主文本区 */}
        <div
          className={`flex-1 min-w-0 py-2.5 ${isPaper ? 'nub-paper-margin pl-3' : ''}`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`text-[15px] leading-snug truncate ${
                isDoneVisual || isDroppedVisual ? 'line-through' : ''
              }`}
              style={{
                color: isMutedTitle ? 'var(--on-surface-variant)' : 'var(--on-surface)',
                fontWeight: isMutedTitle ? 400 : 500,
              }}
            >
              {task.title}
            </span>
            {step && status === 'ready' && (
              <span
                className="text-[12px] shrink-0 tabular-nums font-medium"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                {step[0]}/{step[1]}
              </span>
            )}
            {badges
              .filter((b) => b.place === 'title')
              .map((b) => (
                <span
                  key={b.plugin_id}
                  className="text-[11px] px-1.5 py-0.5 rounded font-medium shrink-0"
                  style={{
                    background: b.color === 'error' ? 'var(--error-container)' : 'var(--primary-container)',
                    color: b.color === 'error' ? 'var(--error)' : 'var(--on-primary-container)',
                  }}
                >
                  {b.text}
                </span>
              ))}
          </div>

          {showDescLine && (
            <div className="text-[13px] truncate mt-0.5" style={{ color: 'var(--on-surface-variant)' }}>
              {stripMarkdownFirstLine(task.description)}
            </div>
          )}

          {/* 次要信息行 */}
          <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 mt-0.5 text-[12px] tabular-nums">
            {status === 'dropped' && <span style={{ color: 'var(--outline)' }}>已放弃</span>}
            {status === 'paused' && <span style={{ color: 'var(--outline)' }}>已暂停</span>}

            {showFolderPath && (
              <span className="inline-flex items-center gap-1" style={{ color: 'var(--on-surface-variant)' }}>
                {(folderObj?.icon || folderObj?.color) && (
                  <FolderIcon icon={folderObj.icon} color={folderObj.color} size={13} />
                )}
                <span>{board.folderPath(task.folder_id)}</span>
              </span>
            )}

            {task.due?.repeat && task.completions?.last === board.today && task.due.date > board.today && (
              <span style={{ color: 'var(--primary)' }}>今天已完成</span>
            )}

            {/* 截止 / 时段 / 前置完成后 / 后续倒逼截止 */}
            {status !== 'paused' && task.due ? (
              <span
                className="inline-flex items-center gap-1"
                style={{
                  color: ownOverdue
                    ? 'var(--error)'
                    : dueIsToday && status !== 'done' && status !== 'dropped'
                      ? 'var(--warn)'
                      : 'var(--on-surface-variant)',
                }}
              >
                {task.due.repeat ? <Repeat size={12} /> : <Clock size={12} />}
                <span>
                  {formatShortDue(task.due.date, task.due.time, board.today, {
                    fromDate: task.due.from?.date,
                    fromTime: task.due.from?.time,
                    countdown: useCountdown && status !== 'done' && status !== 'dropped',
                  })}
                </span>
                {effDue?.laterThanDownstream && (
                  <span className="font-medium ml-1" style={{ color: 'var(--warn)' }}>
                    晚于后续
                  </span>
                )}
              </span>
            ) : status !== 'paused' && task.due_after ? (
              <span className="inline-flex items-center gap-1" style={{ color: 'var(--on-surface-variant)' }}>
                <Clock size={12} />
                <span>
                  {task.due_after.days === 0
                    ? '前置完成当天'
                    : `前置完成后 ${task.due_after.days} 天内`}
                  {task.due_after.time ? ` ${task.due_after.time}` : ''}
                </span>
              </span>
            ) : status !== 'paused' && effDue?.fromTask ? (
              <span
                className="inline-flex items-center gap-1"
                style={{
                  color: effOverdue
                    ? 'var(--error)'
                    : effDue.date === board.today
                      ? 'var(--warn)'
                      : 'var(--on-surface-variant)',
                }}
              >
                <Clock size={12} />
                <span>
                  后续{' '}
                  {formatShortDue(effDue.date, effDue.fromPeriodStart ? effDue.time : null, board.today, {
                    countdown: useCountdown,
                  })}
                </span>
              </span>
            ) : null}

            {status === 'waiting' && waitingCount > 0 && (
              <span style={{ color: 'var(--on-surface-variant)' }}>等 {waitingCount} 项</span>
            )}

            {status === 'waiting' && task.start && board.isBeforeStart(task) && (
              <span className="inline-flex items-center gap-1" style={{ color: 'var(--on-surface-variant)' }}>
                <Hourglass size={11} />
                <span>{formatShortDue(task.start, task.start_time, board.today)}起可做</span>
              </span>
            )}

            {status === 'ready' && unlocksCount > 0 && (
              <span className="font-medium" style={{ color: 'var(--primary)' }}>
                解锁 {unlocksCount} 项
              </span>
            )}

            {attCount > 0 && (
              <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--on-surface-variant)' }}>
                <Paperclip size={11} />
                <span>{attCount}</span>
              </span>
            )}

            {(task.tags ?? []).map((tg) => {
              const styleObj = snapshot.prefs.tag_styles?.find((s) => s.name === tg);
              const tgHex = resolveFolderHex(styleObj?.color);
              return (
                <span
                  key={tg}
                  className="px-1.5 py-[1px] rounded-[5px] text-[11px] leading-4"
                  style={{
                    background: tgHex ? `${tgHex}1c` : 'var(--surface-highest)',
                    color: tgHex ?? 'var(--on-surface-variant)',
                  }}
                >
                  {tg}
                </span>
              );
            })}
          </div>
        </div>

        {/* 右侧：负责人头像 / 展开后续按钮 / 批量复选框 */}
        <div className="flex items-center gap-1.5 ml-2 shrink-0">
          {!batchMode && (task.assignees?.length ?? 0) > 0 && (
            <div className="flex -space-x-1.5">
              {task.assignees!.slice(0, 3).map((uid) => {
                const p = snapshot.people.find((x) => x.id === uid);
                return (
                  <span
                    key={uid}
                    title={p?.display_name ?? uid}
                    className="w-5 h-5 rounded-full text-[10px] font-semibold flex items-center justify-center border"
                    style={{
                      background: 'var(--primary-container)',
                      color: 'var(--on-primary-container)',
                      borderColor: 'var(--group-bg)',
                    }}
                  >
                    {(p?.display_name || 'U').slice(0, 1).toUpperCase()}
                  </span>
                );
              })}
            </div>
          )}

          {!batchMode && allowExpandDownstream && downstream.length > 0 && (
            <button
              type="button"
              title={expandedDownstream ? '收起后续' : '展开后续'}
              onClick={(e) => {
                e.stopPropagation();
                setExpandedDownstream((v) => !v);
              }}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--hover-tint)]"
              style={{
                background: expandedDownstream ? 'var(--secondary-container)' : 'transparent',
                color: 'var(--on-surface-variant)',
              }}
            >
              {expandedDownstream ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
          )}

          {batchMode && (
            <span
              className="w-5 h-5 rounded-[5px] border flex items-center justify-center transition-colors"
              style={{
                background: isBatchChecked ? 'var(--primary)' : 'transparent',
                borderColor: isBatchChecked ? 'var(--primary)' : 'var(--outline)',
                color: 'var(--on-primary)',
              }}
            >
              {isBatchChecked && <Check size={13} strokeWidth={2.6} />}
            </span>
          )}
        </div>
      </div>

      {/* 「接下来」中就地展开后续链 */}
      {allowExpandDownstream && expandedDownstream && downstream.length > 0 && (
        <div className="pl-11 pr-4 pb-2.5 space-y-1">
          {downstream.slice(0, 8).map((dt) => {
            const directUnlocked = board.unlockedIfDone(task.id).some((x) => x.id === dt.id);
            const dtStatus = board.status(dt);
            const extraPrereqs = (board.beforeMap.get(dt.id) ?? []).filter((pid) => {
              if (pid === task.id || downstream.some((x) => x.id === pid)) return false;
              const p = board.task(pid);
              return p ? board.isBlocking(p) : false;
            });
            return (
              <div
                key={dt.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedTaskId(dt.id);
                }}
                className="flex items-center gap-2.5 h-9 px-2.5 rounded-lg cursor-pointer hover:bg-[var(--hover-tint)]"
                style={{
                  background: selectedTaskId === dt.id ? 'var(--secondary-container)' : undefined,
                }}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full shrink-0 border-[1.6px] ${
                    dtStatus === 'ready' ? '' : 'border-dashed'
                  }`}
                  style={{ borderColor: dtStatus === 'ready' ? 'var(--primary)' : 'var(--rail)' }}
                />
                <span
                  className="text-[13.5px] truncate flex-1"
                  style={{ color: dtStatus === 'ready' ? 'var(--on-surface)' : 'var(--on-surface-variant)' }}
                >
                  {dt.title}
                </span>
                <span className="text-[12px] shrink-0" style={{ color: directUnlocked ? 'var(--primary)' : 'var(--on-surface-variant)' }}>
                  {directUnlocked
                    ? '完成后可做'
                    : extraPrereqs.length === 1
                      ? `另需“${board.task(extraPrereqs[0])?.title.slice(0, 10)}”`
                      : extraPrereqs.length > 1
                        ? `另需 ${extraPrereqs.length} 项`
                        : dt.due
                          ? formatShortDue(dt.due.date, dt.due.time, board.today)
                          : dt.due_after
                            ? `前置完成后 ${dt.due_after.days} 天内`
                            : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* 右键多页上下文菜单 */}
      {menuPos && (
        <div className="fixed inset-0 z-50" onClick={() => setMenuPos(null)} onContextMenu={(e) => { e.preventDefault(); setMenuPos(null); }}>
          <div
            className="fixed w-[224px] py-1.5 rounded-2xl nub-animate-in overflow-hidden"
            style={{
              left: menuPos.x,
              top: menuPos.y,
              background: 'var(--group-bg)',
              boxShadow: 'var(--shadow-3)',
              border: '1px solid var(--outline-variant)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuPos.page === 'main' ? (
              <>
                <div className="grid grid-cols-4 gap-1 px-2 py-1.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
                  <button
                    className="flex flex-col items-center gap-1 py-1.5 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer text-[11px]"
                    onClick={(e) => {
                      setMenuPos(null);
                      handleCheckClick(e);
                    }}
                  >
                    {status === 'done' || status === 'dropped' ? <RotateCcw size={16} /> : status === 'paused' ? <Play size={16} /> : <Check size={16} />}
                    <span>{status === 'done' || status === 'dropped' ? '重开' : status === 'paused' ? '恢复' : '完成'}</span>
                  </button>
                  <button
                    disabled={status === 'done' || status === 'dropped'}
                    className="flex flex-col items-center gap-1 py-1.5 rounded-xl hover:bg-[var(--hover-tint)] disabled:opacity-40 cursor-pointer text-[11px]"
                    onClick={() => setMenuPos({ ...menuPos, page: 'reschedule' })}
                  >
                    <CalendarClock size={16} />
                    <span>改期</span>
                  </button>
                  <button
                    className="flex flex-col items-center gap-1 py-1.5 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer text-[11px]"
                    onClick={() => {
                      setMenuPos(null);
                      setSelectedTaskId(task.id);
                    }}
                  >
                    <FolderInput size={16} />
                    <span>详情</span>
                  </button>
                  <button
                    className="flex flex-col items-center gap-1 py-1.5 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer text-[11px]"
                    style={{ color: 'var(--error)' }}
                    onClick={async () => {
                      setMenuPos(null);
                      await mutate([{ op: 'task.delete', id: task.id }]);
                    }}
                  >
                    <Trash2 size={16} />
                    <span>删除</span>
                  </button>
                </div>

                <div className="py-1 text-[13.5px]">
                  {showFolderPath && (
                    <button
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      onClick={() => {
                        setMenuPos(null);
                        openFolder(task.folder_id, { highlightTaskId: task.id });
                      }}
                    >
                      <ArrowUpRight size={15} />
                      <span>在文件夹中显示</span>
                    </button>
                  )}
                  {task.due?.repeat && status !== 'done' && status !== 'dropped' && (
                    <>
                      {!task.paused && (
                        <button
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                          onClick={async () => {
                            setMenuPos(null);
                            await mutate([{ op: 'task.update', id: task.id, skip: true }], { toastMessage: '已跳过这一次' });
                          }}
                        >
                          <SkipForward size={15} />
                          <span>跳过这一次</span>
                        </button>
                      )}
                      <button
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                        onClick={async () => {
                          setMenuPos(null);
                          await mutate([{ op: 'task.update', id: task.id, paused: !task.paused }]);
                        }}
                      >
                        {task.paused ? <Play size={15} /> : <Pause size={15} />}
                        <span>{task.paused ? '恢复重复' : '暂停重复'}</span>
                      </button>
                      <button
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                        onClick={async () => {
                          setMenuPos(null);
                          await mutate([{ op: 'task.update', id: task.id, end_repeat: true }]);
                        }}
                      >
                        <CheckCheck size={15} />
                        <span>结束重复并完成</span>
                      </button>
                    </>
                  )}
                  {status !== 'done' && status !== 'dropped' && (
                    <button
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      onClick={() => {
                        setMenuPos(null);
                        if (board.downstreamChain(task.id).length > 0) setConfirmAction('dropWithAfter');
                        else mutate([{ op: 'task.drop', id: task.id }], { toastMessage: `已放弃“${task.title}”` });
                      }}
                    >
                      <Ban size={15} />
                      <span>放弃事项</span>
                    </button>
                  )}
                  <button
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                    onClick={() => {
                      setMenuPos(null);
                      pinToSticky({ kind: 'task', targetId: task.id, title: task.title, openDesktopWindow: true });
                    }}
                  >
                    <Pin size={15} />
                    <span>悬浮到 Windows 桌面</span>
                  </button>
                  <button
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                    onClick={copyTask}
                  >
                    <Copy size={15} />
                    <span>复制一份</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="py-1 text-[13.5px]">
                <button
                  className="w-full flex items-center gap-1.5 px-3 py-2 font-medium border-b hover:bg-[var(--hover-tint)] cursor-pointer"
                  style={{ borderColor: 'var(--outline-variant)' }}
                  onClick={() => setMenuPos({ ...menuPos, page: 'main' })}
                >
                  <ChevronLeft size={15} />
                  <span>改期</span>
                </button>
                <button
                  className="w-full flex items-center justify-between px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                  onClick={() => rescheduleTo(board.today)}
                >
                  <span>今天</span>
                  <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>{board.today.slice(5)}</span>
                </button>
                <button
                  className="w-full flex items-center justify-between px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                  onClick={() => rescheduleTo(shiftDate(board.today, 1))}
                >
                  <span>明天</span>
                  <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                    {shiftDate(board.today, 1).slice(5)}
                  </span>
                </button>
                <button
                  className="w-full flex items-center justify-between px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                  onClick={() => rescheduleTo(nextMonday)}
                >
                  <span>下周一</span>
                  <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>{nextMonday.slice(5)}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 强行完成（前置未完）或连带放弃后续二次确认对话框 */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => setConfirmAction(null)}
        >
          <div
            className="w-full max-w-[360px] p-6 nub-animate-in"
            style={{
              background: 'var(--group-bg)',
              borderRadius: 'var(--radius-dialog)',
              boxShadow: 'var(--shadow-3)',
              border: '1px solid var(--outline-variant)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {confirmAction === 'forceDone' ? (
              <>
                <h4 className="text-base font-semibold mb-2">仍要标为完成？</h4>
                <p className="text-sm leading-relaxed mb-5" style={{ color: 'var(--on-surface-variant)' }}>
                  {waitingCount > 0 ? `该事项尚有 ${waitingCount} 项前置未完成。` : ''}
                  {task.start && board.isBeforeStart(task) ? `尚未到达可做时间（${task.start}）。` : ''}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    className="px-4 py-2 text-sm rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                    onClick={() => setConfirmAction(null)}
                  >
                    取消
                  </button>
                  <button
                    className="px-4 py-2 text-sm font-medium rounded-full cursor-pointer"
                    style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    onClick={async () => {
                      setConfirmAction(null);
                      await mutate([{ op: 'task.update', id: task.id, done: true }], {
                        delayCompleteTaskId: task.due?.repeat ? undefined : task.id,
                      });
                    }}
                  >
                    标为完成
                  </button>
                </div>
              </>
            ) : (
              <>
                <h4 className="text-base font-semibold mb-2">放弃“{task.title}”？</h4>
                <p className="text-sm leading-relaxed mb-5" style={{ color: 'var(--on-surface-variant)' }}>
                  该事项尚有 {board.downstreamChain(task.id).length} 项后续未结束。
                </p>
                <div className="flex flex-col gap-2">
                  <button
                    className="w-full py-2.5 text-sm font-medium rounded-full cursor-pointer"
                    style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    onClick={async () => {
                      setConfirmAction(null);
                      await mutate([{ op: 'task.drop', id: task.id }], { toastMessage: `已放弃“${task.title}”` });
                    }}
                  >
                    仅放弃此项
                  </button>
                  <button
                    className="w-full py-2.5 text-sm font-medium rounded-full cursor-pointer"
                    style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
                    onClick={async () => {
                      const ds = board.downstreamChain(task.id);
                      setConfirmAction(null);
                      await mutate(
                        [{ op: 'task.drop', id: task.id }, ...ds.map((x) => ({ op: 'task.drop' as const, id: x.id }))],
                        { toastMessage: `已放弃 ${ds.length + 1} 项` }
                      );
                    }}
                  >
                    连同 {board.downstreamChain(task.id).length} 项后续一并放弃
                  </button>
                  <button
                    className="w-full py-2 text-sm rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                    onClick={() => setConfirmAction(null)}
                  >
                    取消
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
