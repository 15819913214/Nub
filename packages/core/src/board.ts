/**
 * Board 领域状态与视图计算引擎
 * 负责 5 态派生、关联进度 (step/total)、解锁数、后续要赶截止 (due_by)、
 * 文件夹内链式拓扑排序、“接下来”分组筛选与日历四视图数据投影
 */
import type {
  DateStr,
  Folder,
  FolderSortBy,
  NubSnapshot,
  Task,
  TaskStatus,
  TimeStr,
} from './model';
import { todayStr, nowTimeStr } from './model';
import { collectDescendants, transitiveReduction, type Edge } from './dag';
import { daysBetween, projectFutureOccurrences, shiftDate } from './repeat';

export interface EffectiveDueInfo {
  date: DateStr;
  time: TimeStr | null;
  /** 若由后续事项倒逼产生，记录来源事项 */
  fromTask?: Task;
  fromPeriodStart?: boolean;
  /** 自身截止是否晚于后续要求的截止/开始 */
  laterThanDownstream?: {
    task: Task;
    date: DateStr;
    time: TimeStr | null;
    fromPeriodStart: boolean;
  };
}

export interface NextGroup {
  key: string;
  label: string;
  urgent?: boolean;
  tasks: Task[];
}

export interface CalendarOccurrence {
  task: Task;
  date: DateStr;
  time: TimeStr | null;
  fromDate?: DateStr | null;
  fromTime?: TimeStr | null;
  isFutureRepeat?: boolean;
  isCompletionRecord?: boolean;
  doneOn?: DateStr;
  mine: boolean;
  editable: boolean;
}

/** 比较两个时间点（用于排序：仅日期截止算 23:59:59，仅日期开始算 00:00:00） */
function deadlineSortTuple(date: DateStr, time: TimeStr | null | undefined, isStart = false): string {
  return `${date}T${time ?? (isStart ? '00:00' : '23:59')}`;
}

export class Board {
  readonly snapshot: NubSnapshot;
  readonly today: DateStr;
  readonly nowTime: TimeStr;
  readonly folderMap: Map<string, Folder>;
  readonly taskMap: Map<string, Task>;
  readonly beforeMap: Map<string, string[]>; // taskId -> 前置列表
  readonly afterMap: Map<string, string[]>; // taskId -> 后续列表
  readonly allEdges: Edge[];

  private statusCache = new Map<string, TaskStatus>();
  private stepCache = new Map<string, [number, number] | null>();
  private effectiveDueCache = new Map<string, EffectiveDueInfo | null>();

  constructor(snapshot: NubSnapshot, today?: DateStr, nowTime?: TimeStr) {
    this.snapshot = snapshot;
    this.today = today ?? todayStr();
    this.nowTime = nowTime ?? nowTimeStr();

    this.folderMap = new Map(snapshot.folders.map((f) => [f.id, f]));
    this.taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
    this.beforeMap = new Map();
    this.afterMap = new Map();
    this.allEdges = [];

    for (const dep of snapshot.dependencies) {
      if (!this.taskMap.has(dep.before) || !this.taskMap.has(dep.after)) continue;
      this.allEdges.push([dep.before, dep.after]);
      let a = this.afterMap.get(dep.before);
      if (!a) {
        a = [];
        this.afterMap.set(dep.before, a);
      }
      a.push(dep.after);

      let b = this.beforeMap.get(dep.after);
      if (!b) {
        b = [];
        this.beforeMap.set(dep.after, b);
      }
      b.push(dep.before);
    }
  }

  task(id: string): Task | undefined {
    return this.taskMap.get(id);
  }

  folder(id: string | null | undefined): Folder | undefined {
    return id ? this.folderMap.get(id) : undefined;
  }

  /** 获取文件夹完整路径文本（如 "工作 / 网站改版"） */
  folderPath(folderId: string | null | undefined): string {
    if (!folderId) return '根目录';
    const parts: string[] = [];
    let cur = this.folderMap.get(folderId);
    let guard = 0;
    while (cur && guard++ < 64) {
      parts.push(cur.name);
      cur = cur.parent_id ? this.folderMap.get(cur.parent_id) : undefined;
    }
    return parts.reverse().join(' / ') || '根目录';
  }

  /** 查找某文件夹向上最近一层设置了颜色的颜色值 */
  effectiveFolderColor(folderId: string | null | undefined): string | null {
    let cur = folderId ? this.folderMap.get(folderId) : undefined;
    let guard = 0;
    while (cur && guard++ < 64) {
      if (cur.color) return cur.color;
      cur = cur.parent_id ? this.folderMap.get(cur.parent_id) : undefined;
    }
    return null;
  }

  /** 判断某文件夹及其祖先中是否属于共享文件夹，返回根共享记录 */
  shareOfFolder(folderId: string | null | undefined) {
    let cur = folderId ? this.folderMap.get(folderId) : undefined;
    let guard = 0;
    while (cur && guard++ < 64) {
      const s = this.snapshot.shares.find((sh) => sh.folder_id === cur!.id);
      if (s) return s;
      cur = cur.parent_id ? this.folderMap.get(cur.parent_id) : undefined;
    }
    return null;
  }

  /** 判断当前用户对文件夹是否有编辑权 */
  canEditFolder(folderId: string | null | undefined): boolean {
    const share = this.shareOfFolder(folderId);
    if (!share) return true;
    const uid = this.snapshot.user.id;
    if (share.owner === uid) return true;
    return !share.viewers.includes(uid);
  }

  /** 判断事项是否属于“我的事项”（私有事项，或可编辑共享文件夹中未指派/指派给我的事项） */
  isMyTask(t: Task): boolean {
    const share = this.shareOfFolder(t.folder_id);
    if (!share) return true;
    const uid = this.snapshot.user.id;
    if (share.viewers.includes(uid)) return false;
    if (!t.assignees || t.assignees.length === 0) return true;
    return t.assignees.includes(uid);
  }

  /** 获取某文件夹的全部子孙文件夹 ID 集合（含自身） */
  folderSubtreeIds(folderId: string): Set<string> {
    const result = new Set<string>([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of this.snapshot.folders) {
        if (f.parent_id && result.has(f.parent_id) && !result.has(f.id)) {
          result.add(f.id);
          changed = true;
        }
      }
    }
    return result;
  }

  /** 判断重复事项在当前时刻是否对后续算“已完成本轮”（不阻塞后续） */
  isRepeatSatisfiedForDownstream(t: Task): boolean {
    if (!t.due?.repeat || !t.completions || t.completions.count <= 0) return false;
    // 确定当前这一轮开始的时间点：可做时间 > 时段开始 > 截止日 00:00
    let cycleStartDate: DateStr;
    let cycleStartTime: TimeStr;
    if (t.start) {
      cycleStartDate = t.start;
      cycleStartTime = t.start_time ?? '00:00';
    } else if (t.due.from) {
      cycleStartDate = t.due.from.date;
      cycleStartTime = t.due.from.time ?? '00:00';
    } else {
      cycleStartDate = t.due.date;
      cycleStartTime = '00:00';
    }
    const nowTuple = `${this.today}T${this.nowTime}`;
    const startTuple = `${cycleStartDate}T${cycleStartTime}`;
    return nowTuple < startTuple;
  }

  /** 判断前置事项是否仍在阻塞后续 */
  isBlocking(prereq: Task): boolean {
    if (prereq.done_at !== null) return false; // 已完成或已放弃不再阻塞
    if (prereq.paused) return false; // 已暂停不再阻塞
    if (this.isRepeatSatisfiedForDownstream(prereq)) return false;
    return true;
  }

  /** 判断是否尚未到达可做时间 */
  isBeforeStart(t: Task): boolean {
    if (!t.start) return false;
    if (this.today < t.start) return true;
    if (this.today > t.start) return false;
    if (t.start_time && this.nowTime < t.start_time) return true;
    return false;
  }

  /** 派生事项 5 种状态之一 */
  status(t: Task): TaskStatus {
    const cached = this.statusCache.get(t.id);
    if (cached) return cached;

    let res: TaskStatus;
    if (t.done_at !== null) {
      res = t.dropped ? 'dropped' : 'done';
    } else if (t.paused) {
      res = 'paused';
    } else if (this.isBeforeStart(t) || this.waitingOnCount(t.id) > 0) {
      res = 'waiting';
    } else {
      res = 'ready';
    }
    this.statusCache.set(t.id, res);
    return res;
  }

  /** 当前仍在阻塞该事项的前置数量 */
  waitingOnCount(taskId: string): number {
    const prereqs = this.beforeMap.get(taskId);
    if (!prereqs) return 0;
    let count = 0;
    for (const pid of prereqs) {
      const pt = this.taskMap.get(pid);
      if (pt && this.isBlocking(pt)) count++;
    }
    return count;
  }

  /** 完成该事项后将立刻变为“可做”的直接后续列表 */
  unlockedIfDone(taskId: string): Task[] {
    const t = this.taskMap.get(taskId);
    if (!t || t.done_at !== null) return [];
    const afters = this.afterMap.get(taskId);
    if (!afters || afters.length === 0) return [];
    const unlocked: Task[] = [];

    for (const aid of afters) {
      const at = this.taskMap.get(aid);
      if (!at || at.done_at !== null || at.paused || this.isBeforeStart(at)) continue;
      // 检查除 taskId 外是否还有其他阻塞前置
      const prereqs = this.beforeMap.get(aid) ?? [];
      const otherBlocking = prereqs.some((pid) => {
        if (pid === taskId) return false;
        const pt = this.taskMap.get(pid);
        return pt ? this.isBlocking(pt) : false;
      });
      if (!otherBlocking) unlocked.push(at);
    }
    return unlocked;
  }

  /** 关联进度（第几步 / 共几步），无前后置依赖时返回 null */
  stepOf(taskId: string): [number, number] | null {
    if (this.stepCache.has(taskId)) return this.stepCache.get(taskId)!;
    const hasBefore = (this.beforeMap.get(taskId)?.length ?? 0) > 0;
    const hasAfter = (this.afterMap.get(taskId)?.length ?? 0) > 0;
    if (!hasBefore && !hasAfter) {
      this.stepCache.set(taskId, null);
      return null;
    }

    const memoBefore = new Map<string, number>();
    const longestBefore = (id: string, visiting = new Set<string>()): number => {
      if (memoBefore.has(id)) return memoBefore.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let best = 0;
      for (const p of this.beforeMap.get(id) ?? []) {
        best = Math.max(best, 1 + longestBefore(p, visiting));
      }
      visiting.delete(id);
      memoBefore.set(id, best);
      return best;
    };

    const memoAfter = new Map<string, number>();
    const longestAfter = (id: string, visiting = new Set<string>()): number => {
      if (memoAfter.has(id)) return memoAfter.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let best = 0;
      for (const n of this.afterMap.get(id) ?? []) {
        best = Math.max(best, 1 + longestAfter(n, visiting));
      }
      visiting.delete(id);
      memoAfter.set(id, best);
      return best;
    };

    const step = longestBefore(taskId) + 1;
    const total = step + longestAfter(taskId);
    const pair: [number, number] = [step, total];
    this.stepCache.set(taskId, pair);
    return pair;
  }

  /**
   * 计算事项的“要赶的截止时间”（自身截止与所有受它阻塞的未结束后续最早截止/开始）
   */
  effectiveDue(taskId: string): EffectiveDueInfo | null {
    if (this.effectiveDueCache.has(taskId)) return this.effectiveDueCache.get(taskId)!;
    const t = this.taskMap.get(taskId);
    if (!t) return null;

    // 收集沿着“仍在阻塞”的链路能触达的下游未结束、未暂停事项
    let earliestDownstream: {
      task: Task;
      date: DateStr;
      time: TimeStr | null;
      fromPeriodStart: boolean;
      tuple: string;
    } | null = null;

    if (this.isBlocking(t)) {
      const visited = new Set<string>([taskId]);
      const stack = [...(this.afterMap.get(taskId) ?? [])];
      while (stack.length > 0) {
        const curId = stack.pop()!;
        if (visited.has(curId)) continue;
        visited.add(curId);
        const cur = this.taskMap.get(curId);
        if (!cur || cur.done_at !== null || cur.paused) continue;

        if (cur.due) {
          const useFrom = Boolean(cur.due.from);
          const date = useFrom ? cur.due.from!.date : cur.due.date;
          const time = useFrom ? (cur.due.from!.time ?? null) : (cur.due.time ?? null);
          const tuple = deadlineSortTuple(date, time, useFrom);
          if (!earliestDownstream || tuple < earliestDownstream.tuple) {
            earliestDownstream = { task: cur, date, time, fromPeriodStart: useFrom, tuple };
          }
        }
        if (this.isBlocking(cur)) {
          for (const nxt of this.afterMap.get(curId) ?? []) {
            if (!visited.has(nxt)) stack.push(nxt);
          }
        }
      }
    }

    let info: EffectiveDueInfo | null = null;
    if (t.due) {
      const ownTuple = deadlineSortTuple(t.due.date, t.due.time, false);
      if (earliestDownstream && earliestDownstream.tuple < ownTuple) {
        info = {
          date: earliestDownstream.date,
          time: earliestDownstream.time,
          fromTask: earliestDownstream.task,
          fromPeriodStart: earliestDownstream.fromPeriodStart,
          laterThanDownstream: {
            task: earliestDownstream.task,
            date: earliestDownstream.date,
            time: earliestDownstream.time,
            fromPeriodStart: earliestDownstream.fromPeriodStart,
          },
        };
      } else {
        info = { date: t.due.date, time: t.due.time ?? null };
      }
    } else if (earliestDownstream) {
      info = {
        date: earliestDownstream.date,
        time: earliestDownstream.time,
        fromTask: earliestDownstream.task,
        fromPeriodStart: earliestDownstream.fromPeriodStart,
      };
    }

    this.effectiveDueCache.set(taskId, info);
    return info;
  }

  /** 判断事项是否已逾期（仅看自身截止） */
  isOverdue(t: Task): boolean {
    if (t.done_at !== null || t.paused || !t.due) return false;
    if (t.due.date < this.today) return true;
    if (t.due.date === this.today && t.due.time && t.due.time < this.nowTime) return true;
    return false;
  }

  /** 判断事项的要赶截止是否已逾期 */
  isEffectiveOverdue(t: Task): boolean {
    if (t.done_at !== null || t.paused) return false;
    const eff = this.effectiveDue(t.id);
    if (!eff) return false;
    if (eff.date < this.today) return true;
    if (eff.date === this.today && eff.time && eff.time < this.nowTime) return true;
    return false;
  }

  /** 计算文件夹树的深度优先先序索引（用于“接下来”次级排序） */
  folderOrderMap(): Map<string | null, number> {
    const order = new Map<string | null, number>();
    let idx = 0;
    order.set(null, idx++);

    const byParent = new Map<string | null, Folder[]>();
    for (const f of this.snapshot.folders) {
      const key = f.parent_id;
      let list = byParent.get(key);
      if (!list) {
        list = [];
        byParent.set(key, list);
      }
      list.push(f);
    }
    for (const list of byParent.values()) {
      list.sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0));
    }

    const walk = (parentId: string | null) => {
      for (const f of byParent.get(parentId) ?? []) {
        order.set(f.id, idx++);
        walk(f.id);
      }
    };
    walk(null);
    return order;
  }

  /** 同一层事项按选定 sortBy 比较 */
  compareTasksInLayer(a: Task, b: Task, sortBy: FolderSortBy = 'manual'): number {
    if (sortBy === 'due') {
      const da = this.effectiveDue(a.id);
      const db = this.effectiveDue(b.id);
      if (da && !db) return -1;
      if (!da && db) return 1;
      if (da && db) {
        const ta = deadlineSortTuple(da.date, da.time, Boolean(da.fromPeriodStart));
        const tb = deadlineSortTuple(db.date, db.time, Boolean(db.fromPeriodStart));
        if (ta !== tb) return ta < tb ? -1 : 1;
      }
    } else if (sortBy === 'start') {
      const sa = a.start ? deadlineSortTuple(a.start, a.start_time, true) : null;
      const sb = b.start ? deadlineSortTuple(b.start, b.start_time, true) : null;
      if (sa && !sb) return -1;
      if (!sa && sb) return 1;
      if (sa && sb && sa !== sb) return sa < sb ? -1 : 1;
    } else if (sortBy === 'created') {
      if (a.created_at !== b.created_at) return b.created_at - a.created_at;
    }
    return a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.created_at - b.created_at;
  }

  /**
   * 文件夹内链式拓扑排序：
   * 保证有先后关系的事项紧挨在一起，一串排完再排下一项；
   * 有多个前置的后续排在最后一个前置后面；同层按 sortBy 排序。
   */
  sortFolderTasks(tasks: Task[], sortBy: FolderSortBy = 'manual'): Task[] {
    if (tasks.length <= 1) return [...tasks];
    const idSet = new Set(tasks.map((t) => t.id));
    const localMap = new Map(tasks.map((t) => [t.id, t]));

    // 计算组内直接和经过外部未完成事项的间接依赖
    const inDeps = new Map<string, Set<string>>();
    const outDeps = new Map<string, Set<string>>();
    for (const t of tasks) {
      inDeps.set(t.id, new Set());
      outDeps.set(t.id, new Set());
    }

    for (const t of tasks) {
      // 从 t 沿着未完成/本组节点向下找组内可达项
      const visited = new Set<string>();
      const stack = [...(this.afterMap.get(t.id) ?? [])];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (visited.has(cur)) continue;
        visited.add(cur);
        if (idSet.has(cur) && cur !== t.id) {
          outDeps.get(t.id)!.add(cur);
          inDeps.get(cur)!.add(t.id);
          continue; // 组内传递由本组图自身表达
        }
        const ext = this.taskMap.get(cur);
        if (ext && ext.done_at === null) {
          for (const nxt of this.afterMap.get(cur) ?? []) {
            if (!visited.has(nxt)) stack.push(nxt);
          }
        }
      }
    }

    // 简化成最小边避免冗余干扰
    const localEdges: Edge[] = [];
    for (const [u, outs] of outDeps) {
      for (const v of outs) localEdges.push([u, v]);
    }
    const reduced = transitiveReduction(localEdges);
    for (const s of inDeps.values()) s.clear();
    for (const s of outDeps.values()) s.clear();
    for (const [u, v] of reduced) {
      outDeps.get(u)!.add(v);
      inDeps.get(v)!.add(u);
    }

    const placed = new Set<string>();
    const result: Task[] = [];
    const remainingIn = new Map<string, number>();
    for (const t of tasks) remainingIn.set(t.id, inDeps.get(t.id)!.size);

    const placeChain = (t: Task) => {
      if (placed.has(t.id)) return;
      placed.add(t.id);
      result.push(t);
      const newlyReady: Task[] = [];
      for (const childId of outDeps.get(t.id) ?? []) {
        const nextDeg = (remainingIn.get(childId) ?? 1) - 1;
        remainingIn.set(childId, nextDeg);
        if (nextDeg <= 0 && !placed.has(childId)) {
          newlyReady.push(localMap.get(childId)!);
        }
      }
      newlyReady.sort((a, b) => this.compareTasksInLayer(a, b, sortBy));
      for (const child of newlyReady) {
        placeChain(child);
      }
    };

    const roots = tasks
      .filter((t) => (remainingIn.get(t.id) ?? 0) === 0)
      .sort((a, b) => this.compareTasksInLayer(a, b, sortBy));
    for (const r of roots) placeChain(r);

    // 兜底任何未放置节点（防御性，正常无环不会触发）
    if (result.length < tasks.length) {
      const rest = tasks
        .filter((t) => !placed.has(t.id))
        .sort((a, b) => this.compareTasksInLayer(a, b, sortBy));
      result.push(...rest);
    }
    return result;
  }

  /**
   * 获取“接下来”列表（仅可做、属于我的事项、遵循隐藏文件夹和筛选条件）
   */
  nextTasks(filter?: {
    folders?: string[];
    tags?: string[];
    badges?: Record<string, string[]>;
  }): Task[] {
    const folderOrder = this.folderOrderMap();
    const hiddenSet = new Set<string>();
    for (const hf of this.snapshot.prefs.hidden_from_next ?? []) {
      for (const id of this.folderSubtreeIds(hf)) hiddenSet.add(id);
    }

    let allowedFolders: Set<string | null> | null = null;
    if (filter?.folders && filter.folders.length > 0) {
      allowedFolders = new Set();
      for (const fid of filter.folders) {
        if (fid === '__root__') {
          allowedFolders.add(null);
        } else {
          for (const id of this.folderSubtreeIds(fid)) allowedFolders.add(id);
        }
      }
    }

    const list = this.snapshot.tasks.filter((t) => {
      if (this.status(t) !== 'ready') return false;
      if (!this.isMyTask(t)) return false;
      if (allowedFolders) {
        if (!allowedFolders.has(t.folder_id)) return false;
      } else if (t.folder_id && hiddenSet.has(t.folder_id)) {
        return false;
      }
      if (filter?.tags && filter.tags.length > 0) {
        const tTags = t.tags ?? [];
        if (!filter.tags.some((tg) => tTags.includes(tg))) return false;
      }
      if (filter?.badges) {
        for (const [pluginId, texts] of Object.entries(filter.badges)) {
          if (texts.length === 0) continue;
          const badge = this.snapshot.plugin_badges.find(
            (b) => b.plugin_id === pluginId && b.task_id === t.id
          );
          if (!badge || !texts.includes(badge.text)) return false;
        }
      }
      return true;
    });

    list.sort((a, b) => {
      const da = this.effectiveDue(a.id);
      const db = this.effectiveDue(b.id);
      if (da && !db) return -1;
      if (!da && db) return 1;
      if (da && db) {
        const ta = deadlineSortTuple(da.date, da.time, Boolean(da.fromPeriodStart));
        const tb = deadlineSortTuple(db.date, db.time, Boolean(db.fromPeriodStart));
        if (ta !== tb) return ta < tb ? -1 : 1;
      }
      const fa = folderOrder.get(a.folder_id) ?? 99999;
      const fb = folderOrder.get(b.folder_id) ?? 99999;
      if (fa !== fb) return fa - fb;
      return a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.created_at - b.created_at;
    });

    return list;
  }

  /** 将“接下来”事项按要赶截止分组，或按文件夹分组 */
  groupNextTasks(tasks: Task[], byFolder: boolean): NextGroup[] {
    if (byFolder) {
      const folderOrder = this.folderOrderMap();
      const map = new Map<string | null, Task[]>();
      for (const t of tasks) {
        let arr = map.get(t.folder_id);
        if (!arr) {
          arr = [];
          map.set(t.folder_id, arr);
        }
        arr.push(t);
      }
      return [...map.entries()]
        .sort(([fa], [fb]) => (folderOrder.get(fa) ?? 99999) - (folderOrder.get(fb) ?? 99999))
        .map(([fid, items]) => ({
          key: fid ?? '__root__',
          label: this.folderPath(fid),
          tasks: items,
        }));
    }

    const overdue: Task[] = [];
    const dueToday: Task[] = [];
    const next7: Task[] = [];
    const later: Task[] = [];
    const noDue: Task[] = [];
    const weekLimit = shiftDate(this.today, 7);

    for (const t of tasks) {
      const eff = this.effectiveDue(t.id);
      if (!eff) {
        noDue.push(t);
      } else if (this.isEffectiveOverdue(t)) {
        overdue.push(t);
      } else if (eff.date === this.today) {
        dueToday.push(t);
      } else if (eff.date <= weekLimit) {
        next7.push(t);
      } else {
        later.push(t);
      }
    }

    const groups: NextGroup[] = [];
    if (overdue.length) groups.push({ key: 'overdue', label: '已逾期', urgent: true, tasks: overdue });
    if (dueToday.length) groups.push({ key: 'today', label: '今天', tasks: dueToday });
    if (next7.length) groups.push({ key: 'week', label: '7 天内', tasks: next7 });
    if (later.length) groups.push({ key: 'later', label: '以后', tasks: later });
    if (noDue.length) groups.push({ key: 'nodue', label: '无截止时间', tasks: noDue });
    return groups;
  }

  /** 获取某事项下游全部未结束未暂停的后续链（供“接下来”就地展开） */
  downstreamChain(taskId: string): Task[] {
    const descIds = collectDescendants(this.allEdges, taskId);
    const items: Task[] = [];
    for (const id of descIds) {
      const t = this.taskMap.get(id);
      if (t && t.done_at === null && !t.paused) {
        items.push(t);
      }
    }
    return this.sortFolderTasks(items, 'manual');
  }

  /**
   * 计算给定日期区间 [rangeStart, rangeEnd] 内的全部日历日程项与完成热力计数
   */
  calendarRange(
    rangeStart: DateStr,
    rangeEnd: DateStr,
    options?: {
      showFutureRepeats?: boolean;
      showDone?: boolean;
      folders?: string[];
      tags?: string[];
    }
  ): {
    byDate: Map<DateStr, CalendarOccurrence[]>;
    doneOnDate: Map<DateStr, Task[]>;
    heatmap: Map<DateStr, number>;
  } {
    const showFutureRepeats = options?.showFutureRepeats ?? true;
    const showDone = options?.showDone ?? true;

    let allowedFolders: Set<string | null> | null = null;
    if (options?.folders && options.folders.length > 0) {
      allowedFolders = new Set();
      for (const fid of options.folders) {
        if (fid === '__root__') allowedFolders.add(null);
        else for (const id of this.folderSubtreeIds(fid)) allowedFolders.add(id);
      }
    }

    const onlyMineSet = new Set(this.snapshot.prefs.calendar_only_mine ?? []);
    const byDate = new Map<DateStr, CalendarOccurrence[]>();
    const doneOnDate = new Map<DateStr, Task[]>();
    const heatmap = new Map<DateStr, number>();

    const pushOcc = (d: DateStr, occ: CalendarOccurrence) => {
      if (d < rangeStart || d > rangeEnd) return;
      let arr = byDate.get(d);
      if (!arr) {
        arr = [];
        byDate.set(d, arr);
      }
      arr.push(occ);
    };

    const incHeat = (d: DateStr) => {
      if (d < rangeStart || d > rangeEnd) return;
      heatmap.set(d, (heatmap.get(d) ?? 0) + 1);
    };

    for (const t of this.snapshot.tasks) {
      if (t.paused) continue;
      if (allowedFolders && !allowedFolders.has(t.folder_id)) continue;
      if (options?.tags && options.tags.length > 0) {
        const tTags = t.tags ?? [];
        if (!options.tags.some((tg) => tTags.includes(tg))) continue;
      }

      const mine = this.isMyTask(t);
      const share = this.shareOfFolder(t.folder_id);
      if (!mine && share && onlyMineSet.has(share.folder_id)) continue;
      const editable = this.canEditFolder(t.folder_id);

      // 统计非重复已完成事项热力图与“完成”组
      if (t.done_at !== null && !t.dropped) {
        const doneDate = todayStr(new Date(t.done_at));
        if (!t.completions || t.completions.count === 0) {
          incHeat(doneDate);
          if (showDone && doneDate >= rangeStart && doneDate <= rangeEnd) {
            const coversDoneDate =
              t.due &&
              (t.due.date === doneDate ||
                (t.due.from && t.due.from.date <= doneDate && t.due.date >= doneDate));
            if (!coversDoneDate) {
              let arr = doneOnDate.get(doneDate);
              if (!arr) {
                arr = [];
                doneOnDate.set(doneDate, arr);
              }
              arr.push(t);
            }
          }
        }
      }

      if (!t.due) continue;
      if (t.done_at !== null && !showDone) continue;

      // 当前这一次（覆盖时段内每一天）
      const spanStart = t.due.from?.date ?? t.due.date;
      const spanEnd = t.due.date;
      const clampedStart = spanStart < rangeStart ? rangeStart : spanStart;
      const clampedEnd = spanEnd > rangeEnd ? rangeEnd : spanEnd;
      if (clampedStart <= clampedEnd) {
        let cur = clampedStart;
        let guard = 0;
        while (cur <= clampedEnd && guard++ < 400) {
          pushOcc(cur, {
            task: t,
            date: t.due.date,
            time: t.due.time ?? null,
            fromDate: t.due.from?.date ?? null,
            fromTime: t.due.from?.time ?? null,
            mine,
            editable,
          });
          cur = shiftDate(cur, 1);
        }
      }

      // 重复事项未来的几次投影
      if (showFutureRepeats && t.done_at === null && t.due.repeat) {
        const spanDays = t.due.from ? daysBetween(t.due.from.date, t.due.date) : 0;
        const futureDates = projectFutureOccurrences(t.due, shiftDate(rangeEnd, Math.max(0, spanDays)));
        for (const fd of futureDates) {
          const fStart = spanDays > 0 ? shiftDate(fd, -spanDays) : fd;
          const cs = fStart < rangeStart ? rangeStart : fStart;
          const ce = fd > rangeEnd ? rangeEnd : fd;
          let cur = cs;
          let guard = 0;
          while (cur <= ce && guard++ < 400) {
            pushOcc(cur, {
              task: t,
              date: fd,
              time: t.due.time ?? null,
              fromDate: spanDays > 0 ? fStart : null,
              fromTime: t.due.from?.time ?? null,
              isFutureRepeat: true,
              mine,
              editable,
            });
            cur = shiftDate(cur, 1);
          }
        }
      }
    }

    // 重复事项的完成记录计入热力图与日程
    for (const rec of this.snapshot.completions) {
      if (rec.deleted) continue;
      const t = this.taskMap.get(rec.task_id);
      if (!t) continue;
      if (allowedFolders && !allowedFolders.has(t.folder_id)) continue;
      if (options?.tags && options.tags.length > 0) {
        const tTags = t.tags ?? [];
        if (!options.tags.some((tg) => tTags.includes(tg))) continue;
      }
      incHeat(rec.done_on);
      if (showDone) {
        pushOcc(rec.due_date, {
          task: t,
          date: rec.due_date,
          time: t.due?.time ?? null,
          isCompletionRecord: true,
          doneOn: rec.done_on,
          mine: this.isMyTask(t),
          editable: this.canEditFolder(t.folder_id),
        });
      }
    }

    return { byDate, doneOnDate, heatmap };
  }

  /** 全局搜索（支持 #标签 组合 + 标题、描述、附件名匹配） */
  search(query: string): Array<{ task: Task; matchedAttachments: string[] }> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    // 提取 #标签
    const requiredTags: string[] = [];
    const restParts: string[] = [];
    for (const token of trimmed.split(/\s+/)) {
      if ((token.startsWith('#') || token.startsWith('＃')) && token.length > 1 && !/^[#＃]\d+$/.test(token)) {
        requiredTags.push(token.slice(1));
      } else {
        restParts.push(token);
      }
    }
    const kw = restParts.join(' ').toLowerCase();

    const results: Array<{ task: Task; matchedAttachments: string[] }> = [];
    for (const t of this.snapshot.tasks) {
      if (requiredTags.length > 0) {
        const tags = t.tags ?? [];
        if (!requiredTags.every((rt) => tags.includes(rt))) continue;
      }
      const atts = this.snapshot.attachments.filter((a) => a.task_id === t.id);
      if (!kw) {
        results.push({ task: t, matchedAttachments: [] });
        continue;
      }
      const matchedAttachments = atts.filter((a) => a.name.toLowerCase().includes(kw)).map((a) => a.name);
      const hitText =
        t.title.toLowerCase().includes(kw) ||
        t.description.toLowerCase().includes(kw) ||
        `#${t.number}` === kw;
      if (hitText || matchedAttachments.length > 0) {
        results.push({ task: t, matchedAttachments });
      }
    }

    // 未完成在前，已完成在后
    results.sort((a, b) => {
      const da = a.task.done_at === null ? 0 : 1;
      const db = b.task.done_at === null ? 0 : 1;
      if (da !== db) return da - db;
      return b.task.updated_at - a.task.updated_at;
    });

    return results;
  }
}
