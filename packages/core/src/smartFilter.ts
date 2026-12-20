/**
 * 自定义智能筛选清单与“今日焦点”动态匹配引擎
 * 供主工作台与桌面智能聚合便签实时同构计算
 */
import type { SavedFilter, Task } from './model';
import type { Board } from './board';
import { shiftDate } from './repeat';

export const BUILTIN_TODAY_FOCUS_ID = '__today_focus__';

export const DEFAULT_TODAY_FOCUS_FILTER: SavedFilter = {
  id: BUILTIN_TODAY_FOCUS_ID,
  name: '今日焦点',
  priorities: ['high'],
  dueWithinDays: 3,
  includeOverdue: true,
  isFocusPreset: true,
};

/** 兼容为旧 SavedFilter 生成稳定 ID */
export function resolveFilterId(filter: SavedFilter, fallbackIdx = 0): string {
  return filter.id || `filter_${filter.name}_${fallbackIdx}`;
}

/**
 * 判断单个任务是否匹配某智能筛选清单（保留已完成任务以支持便签内完成保留与取消完成，排除已放弃）
 */
export function matchSmartFilter(task: Task, filter: SavedFilter, board: Board): boolean {
  if (task.dropped) return false;

  // 若开启“今日焦点”内置模式且没有手动配置文件夹/标签，采用高价值聚合：高优先 或 N天内截止（含逾期）
  const hasExplicitNarrowing =
    (filter.folders && filter.folders.length > 0) ||
    (filter.tags && filter.tags.length > 0) ||
    Boolean(filter.onlyReady);

  if (filter.isFocusPreset && !hasExplicitNarrowing) {
    const horizon = shiftDate(board.today, filter.dueWithinDays ?? 0);
    const isHigh = task.priority === 'high';
    const hasDue = Boolean(task.due?.date);
    const inDateWindow =
      hasDue &&
      (filter.includeOverdue !== false
        ? task.due!.date <= horizon
        : task.due!.date >= board.today && task.due!.date <= horizon);
    return isHigh || inDateWindow;
  }

  // 1. 文件夹筛选（自动包含所选文件夹的子文件夹）
  if (filter.folders && filter.folders.length > 0) {
    const allowed = new Set<string>();
    for (const fid of filter.folders) {
      for (const sub of board.folderSubtreeIds(fid)) allowed.add(sub);
    }
    if (!task.folder_id || !allowed.has(task.folder_id)) return false;
  }

  // 2. 标签筛选（满足所选全部标签，精确支持组合条件如“高优先 且 3天内截止 且 #工作”）
  if (filter.tags && filter.tags.length > 0) {
    const tTags = new Set(task.tags ?? []);
    for (const reqTag of filter.tags) {
      if (!tTags.has(reqTag)) return false;
    }
  }

  // 3. 重要程度筛选
  if (filter.priorities && filter.priorities.length > 0) {
    if (!task.priority || !filter.priorities.includes(task.priority)) return false;
  }

  // 4. 截止天数窗口筛选（0=今天, 3=3天内, 7=7天内）
  if (filter.dueWithinDays !== undefined && filter.dueWithinDays !== null) {
    if (!task.due?.date) return false;
    const limitDate = shiftDate(board.today, filter.dueWithinDays);
    if (filter.includeOverdue !== false) {
      if (task.due.date > limitDate) return false;
    } else {
      if (task.due.date < board.today || task.due.date > limitDate) return false;
    }
  }

  // 5. 仅当前可做（未被前置阻塞；已完成项保留在便签内便于反选）
  if (filter.onlyReady && task.done_at === null && board.status(task) !== 'ready') {
    return false;
  }

  return true;
}
