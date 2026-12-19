/**
 * 「回顾」周期统计与纯文本日报/周报导出引擎
 * 支持日/周/月/季/年/自定义周期聚合完成项与逾期项
 */
import type { DateStr, Task } from './model';
import { todayStr } from './model';
import type { Board } from './board';

export interface RecapCompletedItem {
  task: Task;
  count: number; // 重复事项在该周期内的完成次数；普通事项为 1
  lastDate: DateStr;
}

export interface RecapFolderGroup {
  folderId: string | null;
  folderPath: string;
  items: RecapCompletedItem[];
}

export interface RecapResult {
  from: DateStr;
  to: DateStr;
  totalCompleted: number;
  groups: RecapFolderGroup[];
  overdue: Task[];
}

export function buildRecap(
  board: Board,
  from: DateStr,
  to: DateStr,
  filter?: { folders?: string[]; tags?: string[] }
): RecapResult {
  let allowedFolders: Set<string | null> | null = null;
  if (filter?.folders && filter.folders.length > 0) {
    allowedFolders = new Set();
    for (const fid of filter.folders) {
      if (fid === '__root__') allowedFolders.add(null);
      else for (const id of board.folderSubtreeIds(fid)) allowedFolders.add(id);
    }
  }

  const passesFilter = (t: Task) => {
    if (!board.isMyTask(t)) return false;
    if (allowedFolders && !allowedFolders.has(t.folder_id)) return false;
    if (filter?.tags && filter.tags.length > 0) {
      const tags = t.tags ?? [];
      if (!filter.tags.some((tg) => tags.includes(tg))) return false;
    }
    return true;
  };

  // 1. 收集周期内完成的事项（普通完成 + 重复完成记录合并计数）
  const completedByTask = new Map<string, RecapCompletedItem>();

  for (const t of board.snapshot.tasks) {
    if (!passesFilter(t)) continue;
    if (t.done_at !== null && !t.dropped && (!t.completions || t.completions.count === 0)) {
      const d = todayStr(new Date(t.done_at));
      if (d >= from && d <= to) {
        completedByTask.set(t.id, { task: t, count: 1, lastDate: d });
      }
    }
  }

  for (const rec of board.snapshot.completions) {
    if (rec.deleted) continue;
    if (rec.done_on < from || rec.done_on > to) continue;
    const t = board.task(rec.task_id);
    if (!t || !passesFilter(t)) continue;
    const existing = completedByTask.get(t.id);
    if (existing) {
      existing.count += 1;
      if (rec.done_on > existing.lastDate) existing.lastDate = rec.done_on;
    } else {
      completedByTask.set(t.id, { task: t, count: 1, lastDate: rec.done_on });
    }
  }

  // 按文件夹分组并按文件夹树顺序排
  const folderOrder = board.folderOrderMap();
  const groupMap = new Map<string | null, RecapCompletedItem[]>();
  for (const item of completedByTask.values()) {
    let arr = groupMap.get(item.task.folder_id);
    if (!arr) {
      arr = [];
      groupMap.set(item.task.folder_id, arr);
    }
    arr.push(item);
  }

  const groups: RecapFolderGroup[] = [...groupMap.entries()]
    .sort(([a], [b]) => (folderOrder.get(a) ?? 99999) - (folderOrder.get(b) ?? 99999))
    .map(([folderId, items]) => ({
      folderId,
      folderPath: board.folderPath(folderId),
      items: items.sort((a, b) => (a.lastDate < b.lastDate ? -1 : a.lastDate > b.lastDate ? 1 : 0)),
    }));

  // 2. 收集周期内已逾期事项
  const overdue = board.snapshot.tasks
    .filter((t) => {
      if (!passesFilter(t)) return false;
      if (t.done_at !== null || t.paused || !t.due) return false;
      if (t.due.date < from || t.due.date > to) return false;
      return board.isOverdue(t);
    })
    .sort((a, b) => (a.due!.date < b.due!.date ? -1 : a.due!.date > b.due!.date ? 1 : 0));

  const totalCompleted = [...completedByTask.values()].reduce((acc, item) => acc + item.count, 0);

  return { from, to, totalCompleted, groups, overdue };
}

/** 格式化为纯文本供剪贴板复制（日报 / 周报 / 月度总结） */
export function formatRecapPlainText(recap: RecapResult, periodTitle: string): string {
  const lines: string[] = [`回顾：${periodTitle}`];

  if (recap.groups.length > 0) {
    lines.push('', `完成 ${recap.totalCompleted} 项`);
    for (const g of recap.groups) {
      lines.push(g.folderPath);
      for (const item of g.items) {
        const suffix = item.count > 1 ? `（${item.count} 次）` : '';
        lines.push(`- ${item.task.title}${suffix}`);
      }
    }
  }

  if (recap.overdue.length > 0) {
    lines.push('', `已逾期 ${recap.overdue.length} 项`);
    for (const t of recap.overdue) {
      lines.push(`- ${t.title}（截止 ${t.due!.date}）`);
    }
  }

  if (recap.groups.length === 0 && recap.overdue.length === 0) {
    lines.push('', '这段时间暂无完成的事项。');
  }

  return lines.join('\n');
}
