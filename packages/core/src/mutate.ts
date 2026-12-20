/**
 * 事务级 Mutation 应用引擎与按字段级安全撤销（Undo）算法
 * 保证全系统（浏览器离线、服务端同步、AI 整理、Agent CLI/MCP、插件）遵循同一套原子不变量校验
 */
import type {
  Attachment,
  CompletionRecord,
  DateStr,
  Dependency,
  Folder,
  MutationBatch,
  MutationEffect,
  MutationOp,
  NubSnapshot,
  Task,
  TimeStr,
} from './model';
import { newId, sortKeyBetween, todayStr, nowTimeStr } from './model';
import { Board } from './board';
import { detectCycleOnAdd, type Edge } from './dag';
import { computeNextRepeatDate, daysBetween, shiftDate } from './repeat';

export class MutationError extends Error {
  readonly code: string;
  readonly field?: string;
  readonly cycle?: string[];

  constructor(code: string, message: string, options?: { field?: string; cycle?: string[] }) {
    super(message);
    this.name = 'MutationError';
    this.code = code;
    this.field = options?.field;
    this.cycle = options?.cycle;
  }
}

export interface ApplyMutationInput {
  id?: string;
  actor?: string;
  plugin?: string | null;
  today?: DateStr;
  time?: TimeStr;
  undoes_seq?: number | null;
  ops: MutationOp[];
}

export interface ApplyMutationResult {
  snapshot: NubSnapshot;
  batch: MutationBatch;
  unlockedTasks: Task[];
  duplicate?: boolean;
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

/** 校验时段、可做时间与截止日期的合法性 */
function validateTaskTiming(t: Task): void {
  if (t.title.trim().length === 0 || t.title.length > 200) {
    throw new MutationError('invalid', '标题长度须在 1 至 200 字之间', { field: 'title' });
  }
  if (t.description.length > 20000) {
    throw new MutationError('invalid', '描述不能超过 20000 字', { field: 'description' });
  }
  if (t.tags && t.tags.length > 10) {
    throw new MutationError('invalid', '标签最多 10 个', { field: 'tags' });
  }
  if (t.start_time && !t.start) {
    throw new MutationError('invalid', '设置可做时刻须先设置可做日期', { field: 'start_time' });
  }
  if (t.due) {
    if (t.due.from) {
      if (t.due_after) {
        throw new MutationError('invalid', '前置完成后截止的事项不能设置时段开始', { field: 'due.from' });
      }
      const hasDueTime = Boolean(t.due.time);
      const hasFromTime = Boolean(t.due.from.time);
      if (hasDueTime !== hasFromTime) {
        throw new MutationError('invalid', '时段开始与截止须同有具体时间或同仅含日期', { field: 'due.from' });
      }
      const fromTuple = `${t.due.from.date}T${t.due.from.time ?? '00:00'}`;
      const dueTuple = `${t.due.date}T${t.due.time ?? '00:00'}`;
      if (fromTuple >= dueTuple) {
        throw new MutationError('invalid', '开始时间须早于截止时间', { field: 'due.from' });
      }
    }
    if (t.start) {
      if (t.start > t.due.date) {
        throw new MutationError('invalid', '可做时间不能晚于截止时间', { field: 'start' });
      }
      if (t.start === t.due.date && t.start_time && t.due.time && t.start_time > t.due.time) {
        throw new MutationError('invalid', '可做时间不能晚于截止时间', { field: 'start_time' });
      }
    }
    if (t.due.repeat?.until && t.due.date > t.due.repeat.until) {
      throw new MutationError('invalid', '重复到不能早于截止日期', { field: 'repeat_until' });
    }
  }
}

/** 同步更新因前置完成或重新打开而受影响的 due_after 事项 */
function reconcileDueAfter(
  snap: NubSnapshot,
  today: DateStr,
  nowTime: TimeStr,
  effects: MutationEffect[]
): void {
  const board = new Board(snap, today, nowTime);
  for (const t of snap.tasks) {
    if (!t.due_after || t.done_at !== null) continue;
    const waitingPrereqs = board.waitingOnCount(t.id);
    if (waitingPrereqs === 0 && !t.unlocked_on) {
      const before = clone(t);
      const baseDay = t.start && t.start > today ? t.start : today;
      const targetDate = shiftDate(baseDay, t.due_after.days);
      t.unlocked_on = today;
      t.due = {
        date: targetDate,
        time: t.due_after.time ?? null,
        reminders: t.due_after.reminders ? clone(t.due_after.reminders) : undefined,
      };
      t.updated_at = Date.now();
      effects.push({ entity: 'task', action: 'update', id: t.id, before, after: clone(t) });
    } else if (waitingPrereqs > 0 && t.unlocked_on) {
      const before = clone(t);
      t.unlocked_on = null;
      t.due = null;
      t.updated_at = Date.now();
      effects.push({ entity: 'task', action: 'update', id: t.id, before, after: clone(t) });
    }
  }
}

/** 为批次生成简明书面中文摘要 */
function summarizeBatch(ops: MutationOp[], effects: MutationEffect[], undoesSeq?: number | null): string {
  if (undoesSeq != null) return `撤销批次 #${undoesSeq}`;
  const createdTasks = effects.filter((e) => e.entity === 'task' && e.action === 'create');
  const deletedTasks = effects.filter((e) => e.entity === 'task' && e.action === 'delete');
  const createdFolders = effects.filter((e) => e.entity === 'folder' && e.action === 'create');
  const deletedFolders = effects.filter((e) => e.entity === 'folder' && e.action === 'delete');
  const addedDeps = effects.filter((e) => e.entity === 'dep' && e.action === 'create');

  if (createdTasks.length === 1 && ops.length <= 2) {
    return `添加“${(createdTasks[0].after as Task).title}”`;
  }
  if (createdTasks.length > 1) return `添加 ${createdTasks.length} 项事项`;
  if (deletedFolders.length > 0) return `删除文件夹（含 ${deletedTasks.length} 项事项）`;
  if (deletedTasks.length === 1) return `删除“${(deletedTasks[0].before as Task).title}”`;
  if (deletedTasks.length > 1) return `删除 ${deletedTasks.length} 项事项`;
  if (createdFolders.length === 1) return `新建文件夹“${(createdFolders[0].after as Folder).name}”`;
  if (ops.some((o) => o.op === 'task.drop')) {
    const cnt = ops.filter((o) => o.op === 'task.drop').length;
    return cnt > 1 ? `放弃 ${cnt} 项事项` : '放弃事项';
  }
  if (ops.some((o) => o.op === 'task.update' && o.done === true)) {
    const cnt = ops.filter((o) => o.op === 'task.update' && o.done === true).length;
    return cnt > 1 ? `完成 ${cnt} 项事项` : '完成事项';
  }
  if (ops.some((o) => o.op === 'task.update' && o.done === false)) return '重新打开事项';
  if (ops.some((o) => o.op === 'task.update' && o.skip)) return '跳过这一次重复';
  if (ops.some((o) => o.op === 'task.update' && o.paused !== undefined)) {
    return ops.some((o) => o.op === 'task.update' && o.paused) ? '暂停重复事项' : '恢复重复事项';
  }
  if (addedDeps.length > 0) return `添加 ${addedDeps.length} 条先后依赖`;
  if (ops.some((o) => o.op === 'dep.remove')) return '移除先后依赖';
  if (ops.some((o) => o.op === 'tag.rename')) return '重命名标签';
  if (ops.some((o) => o.op === 'tag.delete')) return '删除标签';
  if (ops.some((o) => o.op === 'prefs.set')) return '更新偏好设置';
  return '更新数据';
}

/**
 * 在纯内存快照副本上原子应用一批操作（要么全成功，要么抛 MutationError 全回滚）
 */
export function applyMutation(prevSnapshot: NubSnapshot, input: ApplyMutationInput): ApplyMutationResult {
  const batchId = input.id ?? newId();
  // 幂等去重：相同改动 ID 直接返回既有结果
  const existingBatch = prevSnapshot.history.find((h) => h.id === batchId);
  if (existingBatch) {
    return { snapshot: prevSnapshot, batch: existingBatch, unlockedTasks: [], duplicate: true };
  }

  const today = input.today ?? todayStr();
  const nowTime = input.time ?? nowTimeStr();
  const nowMs = Date.now();
  const actor = input.actor ?? '';

  // 在修改前记录原本已可做的事项，用于事后精确检测本次新解锁了哪些事项
  const prevBoard = new Board(prevSnapshot, today, nowTime);
  const wasReadyIds = new Set(
    prevSnapshot.tasks.filter((t) => prevBoard.status(t) === 'ready').map((t) => t.id)
  );
  const prevTaskIds = new Set(prevSnapshot.tasks.map((t) => t.id));

  const snap = clone(prevSnapshot);
  const effects: MutationEffect[] = [];

  const getFolder = (id: string) => {
    const f = snap.folders.find((x) => x.id === id);
    if (!f) throw new MutationError('not_found', '文件夹不存在');
    return f;
  };
  const getTask = (id: string) => {
    const t = snap.tasks.find((x) => x.id === id);
    if (!t) throw new MutationError('not_found', '事项不存在');
    return t;
  };
  const assertFolderNameUnique = (parentId: string | null, name: string, excludeId?: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100 || trimmed.includes('/')) {
      throw new MutationError('invalid', '文件夹名称须为 1 至 100 字且不能包含 /', { field: 'name' });
    }
    const dup = snap.folders.find(
      (f) => f.id !== excludeId && f.parent_id === parentId && f.name === trimmed
    );
    if (dup) {
      throw new MutationError('conflict', `同一层级已存在名为“${trimmed}”的文件夹`, { field: 'name' });
    }
  };

  for (const op of input.ops) {
    switch (op.op) {
      case 'folder.create': {
        const parentId = op.parent_id ?? null;
        if (parentId) getFolder(parentId);
        assertFolderNameUnique(parentId, op.name);
        const siblings = snap.folders
          .filter((f) => f.parent_id === parentId)
          .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1));
        const sortKey = op.sort_key ?? sortKeyBetween(siblings[siblings.length - 1]?.sort_key ?? null, null);
        const folder: Folder = {
          id: op.id,
          owner_id: snap.user.id,
          parent_id: parentId,
          name: op.name.trim(),
          sort_key: sortKey,
          sort_by: op.sort_by ?? null,
          color: op.color ?? null,
          icon: op.icon ?? null,
          description: op.description ?? '',
          created_at: nowMs,
          updated_at: nowMs,
        };
        snap.folders.push(folder);
        effects.push({ entity: 'folder', action: 'create', id: folder.id, after: clone(folder) });
        break;
      }

      case 'folder.update': {
        const folder = getFolder(op.id);
        const before = clone(folder);
        const nextParent = op.parent_id !== undefined ? op.parent_id : folder.parent_id;
        if (nextParent === folder.id) {
          throw new MutationError('invalid', '不能将文件夹移入自身');
        }
        if (nextParent) {
          // 防移入子孙文件夹
          let cur: Folder | undefined = getFolder(nextParent);
          while (cur) {
            if (cur.id === folder.id) throw new MutationError('invalid', '不能将文件夹移入其子文件夹');
            cur = cur.parent_id ? snap.folders.find((f) => f.id === cur!.parent_id) : undefined;
          }
        }
        const nextName = op.name !== undefined ? op.name.trim() : folder.name;
        if (nextName !== folder.name || nextParent !== folder.parent_id) {
          assertFolderNameUnique(nextParent, nextName, folder.id);
        }
        folder.name = nextName;
        folder.parent_id = nextParent;
        if (op.sort_key !== undefined) folder.sort_key = op.sort_key;
        if (op.sort_by !== undefined) folder.sort_by = op.sort_by;
        if (op.color !== undefined) folder.color = op.color;
        if (op.icon !== undefined) folder.icon = op.icon;
        if (op.description !== undefined) folder.description = op.description;
        folder.updated_at = nowMs;
        effects.push({ entity: 'folder', action: 'update', id: folder.id, before, after: clone(folder) });
        break;
      }

      case 'folder.delete': {
        const root = getFolder(op.id);
        const delFolderIds = new Set<string>([root.id]);
        let added = true;
        while (added) {
          added = false;
          for (const f of snap.folders) {
            if (f.parent_id && delFolderIds.has(f.parent_id) && !delFolderIds.has(f.id)) {
              delFolderIds.add(f.id);
              added = true;
            }
          }
        }
        const delTaskIds = new Set(
          snap.tasks.filter((t) => t.folder_id && delFolderIds.has(t.folder_id)).map((t) => t.id)
        );
        // 级联删除依赖
        snap.dependencies = snap.dependencies.filter((d) => {
          if (delTaskIds.has(d.before) || delTaskIds.has(d.after)) {
            effects.push({ entity: 'dep', action: 'delete', id: `${d.before}>${d.after}`, before: clone(d) });
            return false;
          }
          return true;
        });
        // 级联删除附件
        snap.attachments = snap.attachments.filter((a) => {
          if (a.task_id && delTaskIds.has(a.task_id)) {
            effects.push({ entity: 'attachment', action: 'delete', id: a.id, before: clone(a) });
            return false;
          }
          return true;
        });
        // 级联删除事项
        snap.tasks = snap.tasks.filter((t) => {
          if (delTaskIds.has(t.id)) {
            effects.push({ entity: 'task', action: 'delete', id: t.id, before: clone(t) });
            return false;
          }
          return true;
        });
        // 删除子孙及自身文件夹
        snap.folders = snap.folders.filter((f) => {
          if (delFolderIds.has(f.id)) {
            effects.push({ entity: 'folder', action: 'delete', id: f.id, before: clone(f) });
            return false;
          }
          return true;
        });
        break;
      }

      case 'task.create': {
        const folderId = op.folder_id ?? null;
        if (folderId) getFolder(folderId);
        const siblings = snap.tasks
          .filter((t) => t.folder_id === folderId && t.done_at === null)
          .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1));
        const atTop = (snap.prefs.new_tasks ?? 'top') === 'top';
        const sortKey =
          op.sort_key ??
          (atTop
            ? sortKeyBetween(null, siblings[0]?.sort_key ?? null)
            : sortKeyBetween(siblings[siblings.length - 1]?.sort_key ?? null, null));

        const num = snap.next_task_number++;
        const task: Task = {
          id: op.id,
          owner_id: snap.user.id,
          number: num,
          folder_id: folderId,
          title: op.title.trim(),
          description: op.description ?? '',
          done_at: op.done ? (op.done_at ?? nowMs) : null,
          dropped: false,
          priority: op.priority ?? null,
          timeline_order: op.timeline_order ?? null,
          focus_seconds: op.focus_seconds ?? 0,
          focus_sessions: op.focus_sessions ?? 0,
          persistent_remind: op.persistent_remind ?? false,
          start: op.start ?? null,
          start_time: op.start_time ?? null,
          start_reminders: op.start_reminders,
          remind_at: op.remind_at,
          due: op.due ? clone(op.due) : null,
          due_after: op.due_after ? clone(op.due_after) : null,
          unlocked_on: null,
          tags: op.tags && op.tags.length > 0 ? [...new Set(op.tags)] : undefined,
          assignees: op.assignees && op.assignees.length > 0 ? [...new Set(op.assignees)] : undefined,
          sort_key: sortKey,
          created_at: nowMs,
          updated_at: nowMs,
          created_by: snap.user.id,
          updated_by: snap.user.id,
          created_via: actor || null,
          updated_via: actor || null,
        };
        validateTaskTiming(task);
        snap.tasks.push(task);
        effects.push({ entity: 'task', action: 'create', id: task.id, after: clone(task) });
        break;
      }

      case 'task.update': {
        const task = getTask(op.id);
        const before = clone(task);
        const opToday = op.today ?? today;

        if (op.folder_id !== undefined) {
          if (op.folder_id) getFolder(op.folder_id);
          task.folder_id = op.folder_id;
        }
        if (op.title !== undefined) task.title = op.title.trim();
        if (op.description !== undefined) task.description = op.description;
        if (op.priority !== undefined) task.priority = op.priority;
        if (op.timeline_order !== undefined) task.timeline_order = op.timeline_order;
        if (op.focus_seconds !== undefined) task.focus_seconds = Math.max(0, Math.round(op.focus_seconds));
        if (op.focus_sessions !== undefined) task.focus_sessions = Math.max(0, Math.round(op.focus_sessions));
        if (op.persistent_remind !== undefined) task.persistent_remind = Boolean(op.persistent_remind);
        if (op.sort_key !== undefined) task.sort_key = op.sort_key;
        if (op.start !== undefined) {
          task.start = op.start;
          if (!op.start) {
            task.start_time = null;
            task.start_reminders = undefined;
          }
        }
        if (op.start_time !== undefined) task.start_time = op.start_time;
        if (op.start_reminders !== undefined) task.start_reminders = op.start_reminders;
        if (op.remind_at !== undefined) task.remind_at = op.remind_at;
        if (op.due !== undefined) {
          task.due = op.due ? clone(op.due) : null;
          if (op.due) {
            task.due_after = null;
            task.unlocked_on = null;
          }
        }
        if (op.due_after !== undefined) {
          task.due_after = op.due_after ? clone(op.due_after) : null;
          if (!op.due_after) {
            task.unlocked_on = null;
          } else {
            task.due = null;
            task.unlocked_on = null;
          }
        }

        // 标签增减
        if (op.tag || op.untag) {
          const cur = [...(task.tags ?? [])];
          if (op.untag) {
            for (const u of op.untag) {
              const i = cur.indexOf(u);
              if (i >= 0) cur.splice(i, 1);
            }
          }
          if (op.tag) {
            for (const tg of op.tag) {
              if (!cur.includes(tg)) cur.push(tg);
            }
          }
          task.tags = cur.length > 0 ? cur : undefined;
        }

        // 负责人增减
        if (op.assign || op.unassign) {
          const cur = [...(task.assignees ?? [])];
          if (op.unassign) {
            for (const u of op.unassign) {
              const i = cur.indexOf(u);
              if (i >= 0) cur.splice(i, 1);
            }
          }
          if (op.assign) {
            for (const a of op.assign) {
              if (!cur.includes(a)) cur.push(a);
            }
          }
          task.assignees = cur.length > 0 ? cur : undefined;
        }

        // 暂停 / 恢复
        if (op.paused !== undefined) {
          if (op.paused) {
            if (!task.due?.repeat || task.done_at !== null) {
              throw new MutationError('invalid', '仅待办的重复事项可暂停');
            }
            task.paused = true;
          } else if (task.paused) {
            task.paused = false;
            if (task.due?.repeat) {
              const nextDate = computeNextRepeatDate(task.due.date, task.due.repeat, opToday, 'resume');
              if (nextDate && nextDate !== task.due.date) {
                const delta = daysBetween(task.due.date, nextDate);
                task.due.date = nextDate;
                if (task.due.from) task.due.from.date = shiftDate(task.due.from.date, delta);
                if (task.start) task.start = shiftDate(task.start, delta);
                delete task.due.repeat.moved_from;
              }
            }
          }
        }

        // 跳过这一次重复
        if (op.skip) {
          if (!task.due?.repeat || task.done_at !== null || task.paused) {
            throw new MutationError('invalid', '当前事项无法跳过');
          }
          const nextDate = computeNextRepeatDate(task.due.date, task.due.repeat, opToday, 'skip');
          if (!nextDate) {
            throw new MutationError('invalid', '当前已是最后一次重复，请使用“结束重复并完成”');
          }
          const delta = daysBetween(task.due.date, nextDate);
          task.due.date = nextDate;
          if (task.due.from) task.due.from.date = shiftDate(task.due.from.date, delta);
          if (task.start) task.start = shiftDate(task.start, delta);
          delete task.due.repeat.moved_from;
        }

        // 结束重复并完成
        if (op.end_repeat) {
          if (task.due) delete task.due.repeat;
          task.paused = false;
          task.done_at = op.done_at ?? nowMs;
          task.dropped = false;
        } else if (op.done === true) {
          if (task.due?.repeat && task.done_at === null) {
            // 重复事项完成：记录 completion 并顺延
            const dueDate = task.due.date;
            const prevSame = snap.completions.filter((c) => c.task_id === task.id && c.due_date === dueDate);
            const again = prevSame.length;
            const doneOn = op.done_at ? todayStr(new Date(op.done_at)) : opToday;
            const rec: CompletionRecord = { task_id: task.id, due_date: dueDate, again, done_on: doneOn };
            snap.completions.push(rec);
            effects.push({
              entity: 'completion',
              action: 'create',
              id: `${rec.task_id}:${rec.due_date}:${rec.again}`,
              after: clone(rec),
            });
            task.completions = {
              count: (task.completions?.count ?? 0) + 1,
              last: !task.completions || doneOn >= task.completions.last ? doneOn : task.completions.last,
            };

            const nextDate = computeNextRepeatDate(task.due.date, task.due.repeat, doneOn, 'complete');
            if (!nextDate) {
              // 已完成重复到的最后一次
              delete task.due.repeat;
              task.paused = false;
              task.done_at = op.done_at ?? nowMs;
              task.dropped = false;
            } else {
              const delta = daysBetween(task.due.repeat.moved_from ?? task.due.date, nextDate);
              task.due.date = nextDate;
              if (task.due.from) task.due.from.date = shiftDate(task.due.from.date, delta);
              if (task.start) task.start = shiftDate(task.start, delta);
              delete task.due.repeat.moved_from;
            }
          } else {
            task.done_at = op.done_at ?? nowMs;
            task.dropped = false;
            task.paused = false;
          }
        } else if (op.done === false) {
          task.done_at = null;
          task.dropped = false;
        } else if (op.done_at !== undefined && task.done_at !== null) {
          task.done_at = op.done_at;
        }

        task.updated_at = nowMs;
        task.updated_by = snap.user.id;
        task.updated_via = actor || null;
        validateTaskTiming(task);
        effects.push({ entity: 'task', action: 'update', id: task.id, before, after: clone(task) });
        break;
      }

      case 'task.drop': {
        const task = getTask(op.id);
        const before = clone(task);
        if (task.due?.repeat) delete task.due.repeat;
        task.paused = false;
        task.done_at = task.done_at ?? nowMs;
        task.dropped = true;
        task.updated_at = nowMs;
        task.updated_by = snap.user.id;
        task.updated_via = actor || null;
        effects.push({ entity: 'task', action: 'update', id: task.id, before, after: clone(task) });
        break;
      }

      case 'task.delete': {
        const task = getTask(op.id);
        snap.dependencies = snap.dependencies.filter((d) => {
          if (d.before === task.id || d.after === task.id) {
            effects.push({ entity: 'dep', action: 'delete', id: `${d.before}>${d.after}`, before: clone(d) });
            return false;
          }
          return true;
        });
        snap.attachments = snap.attachments.filter((a) => {
          if (a.task_id === task.id) {
            effects.push({ entity: 'attachment', action: 'delete', id: a.id, before: clone(a) });
            return false;
          }
          return true;
        });
        snap.tasks = snap.tasks.filter((t) => t.id !== task.id);
        effects.push({ entity: 'task', action: 'delete', id: task.id, before: clone(task) });
        break;
      }

      case 'dep.add': {
        const tb = getTask(op.before);
        const ta = getTask(op.after);
        if (tb.id === ta.id) throw new MutationError('cycle', '事项不能依赖自身', { cycle: [tb.id] });
        const exists = snap.dependencies.some((d) => d.before === tb.id && d.after === ta.id);
        if (!exists) {
          const edges: Edge[] = snap.dependencies.map((d) => [d.before, d.after]);
          const cycle = detectCycleOnAdd(edges, tb.id, ta.id);
          if (cycle) {
            const titles = cycle.map((cid) => snap.tasks.find((x) => x.id === cid)?.title ?? cid).join(' → ');
            throw new MutationError('cycle', `依赖不能成环：${titles}`, { cycle });
          }
          const dep: Dependency = { before: tb.id, after: ta.id, owner_id: snap.user.id, created_at: nowMs };
          snap.dependencies.push(dep);
          effects.push({ entity: 'dep', action: 'create', id: `${dep.before}>${dep.after}`, after: clone(dep) });
        }
        break;
      }

      case 'dep.remove': {
        const idx = snap.dependencies.findIndex((d) => d.before === op.before && d.after === op.after);
        if (idx >= 0) {
          const [removed] = snap.dependencies.splice(idx, 1);
          effects.push({ entity: 'dep', action: 'delete', id: `${removed.before}>${removed.after}`, before: clone(removed) });
        }
        break;
      }

      case 'completion.update': {
        const rec = snap.completions.find(
          (c) => c.task_id === op.task_id && c.due_date === op.due && c.again === op.again && !c.deleted
        );
        if (!rec) throw new MutationError('not_found', '完成记录不存在');
        const before = clone(rec);
        rec.done_on = op.done;
        effects.push({
          entity: 'completion',
          action: 'update',
          id: `${rec.task_id}:${rec.due_date}:${rec.again}`,
          before,
          after: clone(rec),
        });
        break;
      }

      case 'completion.delete': {
        const rec = snap.completions.find(
          (c) => c.task_id === op.task_id && c.due_date === op.due && c.again === op.again
        );
        if (rec && !rec.deleted) {
          const before = clone(rec);
          rec.deleted = true;
          effects.push({
            entity: 'completion',
            action: 'update',
            id: `${rec.task_id}:${rec.due_date}:${rec.again}`,
            before,
            after: clone(rec),
          });
        }
        break;
      }

      case 'completion.restore': {
        const rec = snap.completions.find(
          (c) => c.task_id === op.task_id && c.due_date === op.due && c.again === op.again
        );
        if (rec && rec.deleted) {
          const before = clone(rec);
          rec.deleted = false;
          effects.push({
            entity: 'completion',
            action: 'update',
            id: `${rec.task_id}:${rec.due_date}:${rec.again}`,
            before,
            after: clone(rec),
          });
        }
        break;
      }

      case 'attachment.add': {
        const att: Attachment = {
          id: op.id,
          file_id: op.file_id ?? op.id,
          task_id: op.task_id ?? null,
          job_id: op.job_id ?? null,
          name: op.name.trim(),
          type: op.type || 'application/octet-stream',
          size: op.size,
          created_at: nowMs,
          data_url: op.data_url,
        };
        snap.attachments.push(att);
        effects.push({ entity: 'attachment', action: 'create', id: att.id, after: clone(att) });
        break;
      }

      case 'attachment.update': {
        const att = snap.attachments.find((a) => a.id === op.id);
        if (!att) throw new MutationError('not_found', '附件不存在');
        const before = clone(att);
        if (op.name !== undefined) att.name = op.name.trim();
        if (op.task_id !== undefined) {
          att.task_id = op.task_id;
          if (op.task_id) att.job_id = null;
        }
        if (op.job_id !== undefined) {
          att.job_id = op.job_id;
          if (op.job_id) att.task_id = null;
        }
        effects.push({ entity: 'attachment', action: 'update', id: att.id, before, after: clone(att) });
        break;
      }

      case 'attachment.delete': {
        const idx = snap.attachments.findIndex((a) => a.id === op.id);
        if (idx >= 0) {
          const [removed] = snap.attachments.splice(idx, 1);
          effects.push({ entity: 'attachment', action: 'delete', id: removed.id, before: clone(removed) });
        }
        break;
      }

      case 'tag.rename': {
        const from = op.from.trim();
        const to = op.to.trim();
        if (!to || to.length > 20) throw new MutationError('invalid', '标签名称须为 1 至 20 字');
        for (const t of snap.tasks) {
          if (t.tags?.includes(from)) {
            const before = clone(t);
            const nextTags: string[] = [];
            for (const tg of t.tags) {
              const mapped = tg === from ? to : tg;
              if (!nextTags.includes(mapped)) nextTags.push(mapped);
            }
            t.tags = nextTags;
            t.updated_at = nowMs;
            effects.push({ entity: 'task', action: 'update', id: t.id, before, after: clone(t) });
          }
        }
        const prevPrefs = clone(snap.prefs);
        const styles = [...(snap.prefs.tag_styles ?? [])];
        const existingTo = styles.find((s) => s.name === to);
        snap.prefs.tag_styles = styles
          .filter((s) => !(s.name === from && existingTo))
          .map((s) => (s.name === from ? { ...s, name: to } : s));
        snap.prefs.filters = (snap.prefs.filters ?? []).map((f) =>
          f.tags ? { ...f, tags: [...new Set(f.tags.map((tg) => (tg === from ? to : tg)))] } : f
        );
        effects.push({ entity: 'prefs', action: 'update', id: 'prefs', before: prevPrefs, after: clone(snap.prefs) });
        break;
      }

      case 'tag.delete': {
        const target = op.name;
        for (const t of snap.tasks) {
          if (t.tags?.includes(target)) {
            const before = clone(t);
            const next = t.tags.filter((tg) => tg !== target);
            t.tags = next.length > 0 ? next : undefined;
            t.updated_at = nowMs;
            effects.push({ entity: 'task', action: 'update', id: t.id, before, after: clone(t) });
          }
        }
        const prevPrefs = clone(snap.prefs);
        snap.prefs.tag_styles = (snap.prefs.tag_styles ?? []).filter((s) => s.name !== target);
        effects.push({ entity: 'prefs', action: 'update', id: 'prefs', before: prevPrefs, after: clone(snap.prefs) });
        break;
      }

      case 'prefs.set': {
        const prevPrefs = clone(snap.prefs);
        snap.prefs = { ...snap.prefs, ...op.prefs };
        effects.push({ entity: 'prefs', action: 'update', id: 'prefs', before: prevPrefs, after: clone(snap.prefs) });
        break;
      }

      case 'ai_job.create': {
        snap.ai_jobs.unshift(clone(op.job));
        effects.push({ entity: 'ai_job', action: 'create', id: op.job.id, after: clone(op.job) });
        break;
      }

      case 'ai_job.update': {
        const job = snap.ai_jobs.find((j) => j.id === op.id);
        if (job) {
          const before = clone(job);
          Object.assign(job, op.patch, { updated_at: nowMs });
          effects.push({ entity: 'ai_job', action: 'update', id: job.id, before, after: clone(job) });
        }
        break;
      }

      case 'ai_job.delete': {
        const idx = snap.ai_jobs.findIndex((j) => j.id === op.id);
        if (idx >= 0) {
          const [removed] = snap.ai_jobs.splice(idx, 1);
          effects.push({ entity: 'ai_job', action: 'delete', id: removed.id, before: clone(removed) });
        }
        break;
      }

      case 'plugin.enable': {
        const p = snap.plugins.find((x) => x.id === op.id);
        if (p) {
          const before = clone(p);
          p.enabled = op.enabled;
          effects.push({ entity: 'plugin', action: 'update', id: p.id, before, after: clone(p) });
        } else {
          const rec = { id: op.id, enabled: op.enabled };
          snap.plugins.push(rec);
          effects.push({ entity: 'plugin', action: 'create', id: rec.id, after: clone(rec) });
        }
        break;
      }

      case 'plugin.install': {
        snap.plugins = snap.plugins.filter((x) => x.id !== op.record.id);
        snap.plugins.push(clone(op.record));
        effects.push({ entity: 'plugin', action: 'create', id: op.record.id, after: clone(op.record) });
        break;
      }

      case 'plugin.uninstall': {
        const idx = snap.plugins.findIndex((x) => x.id === op.id && !x.builtin);
        if (idx >= 0) {
          const [removed] = snap.plugins.splice(idx, 1);
          snap.plugin_badges = snap.plugin_badges.filter((b) => b.plugin_id !== op.id);
          snap.plugin_marks = snap.plugin_marks.filter((m) => m.plugin_id !== op.id);
          effects.push({ entity: 'plugin', action: 'delete', id: removed.id, before: clone(removed) });
        }
        break;
      }

      case 'plugin.badge': {
        if ('remove' in op.badge) {
          snap.plugin_badges = snap.plugin_badges.filter(
            (b) => !(b.plugin_id === op.badge.plugin_id && b.task_id === op.badge.task_id)
          );
        } else {
          snap.plugin_badges = snap.plugin_badges.filter(
            (b) => !(b.plugin_id === op.badge.plugin_id && b.task_id === op.badge.task_id)
          );
          snap.plugin_badges.push(clone(op.badge));
        }
        break;
      }

      case 'plugin.mark': {
        if ('remove' in op.mark) {
          snap.plugin_marks = snap.plugin_marks.filter(
            (m) => !(m.plugin_id === op.mark.plugin_id && m.day === op.mark.day)
          );
        } else {
          snap.plugin_marks = snap.plugin_marks.filter(
            (m) => !(m.plugin_id === op.mark.plugin_id && m.day === op.mark.day)
          );
          snap.plugin_marks.push(clone(op.mark));
        }
        break;
      }

      case 'reminder.handle': {
        snap.reminder_handles = snap.reminder_handles.filter((h) => h.task_id !== op.task_id);
        snap.reminder_handles.push({ task_id: op.task_id, at: op.at, until: op.until ?? null });
        break;
      }

      case 'share.add': {
        let share = snap.shares.find((s) => s.folder_id === op.folder_id);
        const member = snap.people.find((p) => p.username.toLowerCase() === op.username.toLowerCase());
        if (!member) throw new MutationError('not_found', `未找到用户 ${op.username}`);
        if (!share) {
          share = { folder_id: op.folder_id, owner: snap.user.id, members: [], viewers: [] };
          snap.shares.push(share);
        }
        if (!share.members.includes(member.id)) share.members.push(member.id);
        if (op.role === 'view') {
          if (!share.viewers.includes(member.id)) share.viewers.push(member.id);
        } else {
          share.viewers = share.viewers.filter((id) => id !== member.id);
        }
        effects.push({ entity: 'share', action: 'update', id: op.folder_id, after: clone(share) });
        break;
      }

      case 'share.remove': {
        const share = snap.shares.find((s) => s.folder_id === op.folder_id);
        if (share) {
          share.members = share.members.filter((id) => id !== op.user_id);
          share.viewers = share.viewers.filter((id) => id !== op.user_id);
          if (share.members.length === 0) {
            snap.shares = snap.shares.filter((s) => s.folder_id !== op.folder_id);
          }
          effects.push({ entity: 'share', action: 'update', id: op.folder_id, after: clone(share) });
        }
        break;
      }

      case 'share.role': {
        const share = snap.shares.find((s) => s.folder_id === op.folder_id);
        if (share) {
          if (op.role === 'view') {
            if (!share.viewers.includes(op.user_id)) share.viewers.push(op.user_id);
          } else {
            share.viewers = share.viewers.filter((id) => id !== op.user_id);
          }
          effects.push({ entity: 'share', action: 'update', id: op.folder_id, after: clone(share) });
        }
        break;
      }
    }
  }

  // 统一重算前置完成后的 due_after 定日
  reconcileDueAfter(snap, today, nowTime, effects);

  snap.seq += 1;
  const batch: MutationBatch = {
    seq: snap.seq,
    id: batchId,
    owner_id: snap.user.id,
    actor,
    plugin: input.plugin ?? null,
    ops: clone(input.ops),
    effects,
    undoes_seq: input.undoes_seq ?? null,
    summary: summarizeBatch(input.ops, effects, input.undoes_seq),
    created_at: nowMs,
  };

  // 保留最近 90 天内最多 1000 条批次记录
  const cutoff = nowMs - 90 * 86400 * 1000;
  snap.history = [batch, ...snap.history.filter((h) => h.created_at >= cutoff)].slice(0, 1000);

  // 计算本次新解锁的原有事项（此前存在且不是 ready，如今变为 ready）
  const nextBoard = new Board(snap, today, nowTime);
  const unlockedTasks = snap.tasks.filter(
    (t) => prevTaskIds.has(t.id) && !wasReadyIds.has(t.id) && nextBoard.status(t) === 'ready'
  );

  return { snapshot: snap, batch, unlockedTasks };
}

/**
 * 撤销指定序号的历史批次：生成字段级精确反向新批次（可再次反撤销）
 */
export function undoBatch(snapshot: NubSnapshot, targetSeq: number, today?: DateStr, time?: TimeStr): ApplyMutationResult {
  const target = snapshot.history.find((h) => h.seq === targetSeq);
  if (!target) {
    throw new MutationError('not_found', `未找到批次 #${targetSeq}`);
  }

  const snap = clone(snapshot);
  const reverseEffects: MutationEffect[] = [];

  // 逆序回放 effects
  const rev = [...target.effects].reverse();
  for (const eff of rev) {
    if (eff.entity === 'folder') {
      if (eff.action === 'create') {
        snap.folders = snap.folders.filter((f) => f.id !== eff.id);
        reverseEffects.push({ entity: 'folder', action: 'delete', id: eff.id, before: eff.after });
      } else if (eff.action === 'delete' && eff.before) {
        if (!snap.folders.some((f) => f.id === eff.id)) {
          snap.folders.push(clone(eff.before as Folder));
          reverseEffects.push({ entity: 'folder', action: 'create', id: eff.id, after: eff.before });
        }
      } else if (eff.action === 'update' && eff.before && eff.after) {
        const cur = snap.folders.find((f) => f.id === eff.id);
        if (cur) {
          const prev = clone(cur);
          const b = eff.before as Folder;
          const a = eff.after as Folder;
          // 按字段比对：仅恢复当时被改动且之后未被覆盖的字段
          for (const key of ['name', 'parent_id', 'sort_key', 'sort_by', 'color', 'icon', 'description'] as const) {
            if (JSON.stringify(a[key]) !== JSON.stringify(b[key]) && JSON.stringify(cur[key]) === JSON.stringify(a[key])) {
              (cur as unknown as Record<string, unknown>)[key] = clone(b[key]);
            }
          }
          reverseEffects.push({ entity: 'folder', action: 'update', id: cur.id, before: prev, after: clone(cur) });
        }
      }
    } else if (eff.entity === 'task') {
      if (eff.action === 'create') {
        snap.tasks = snap.tasks.filter((t) => t.id !== eff.id);
        reverseEffects.push({ entity: 'task', action: 'delete', id: eff.id, before: eff.after });
      } else if (eff.action === 'delete' && eff.before) {
        if (!snap.tasks.some((t) => t.id === eff.id)) {
          snap.tasks.push(clone(eff.before as Task));
          reverseEffects.push({ entity: 'task', action: 'create', id: eff.id, after: eff.before });
        }
      } else if (eff.action === 'update' && eff.before && eff.after) {
        const cur = snap.tasks.find((t) => t.id === eff.id);
        if (cur) {
          const prev = clone(cur);
          const b = eff.before as Task;
          const a = eff.after as Task;
          const fields = [
            'folder_id', 'title', 'description', 'done_at', 'dropped', 'paused',
            'start', 'start_time', 'start_reminders', 'remind_at',
            'due', 'due_after', 'unlocked_on', 'completions', 'tags', 'assignees', 'sort_key',
          ] as const;
          for (const key of fields) {
            if (JSON.stringify(a[key]) !== JSON.stringify(b[key]) && JSON.stringify(cur[key]) === JSON.stringify(a[key])) {
              (cur as unknown as Record<string, unknown>)[key] = clone(b[key]);
            }
          }
          try {
            validateTaskTiming(cur);
          } catch {
            throw new MutationError('conflict', '之后又修改了时间，无法撤销该批次');
          }
          reverseEffects.push({ entity: 'task', action: 'update', id: cur.id, before: prev, after: clone(cur) });
        }
      }
    } else if (eff.entity === 'dep') {
      if (eff.action === 'create' && eff.after) {
        const d = eff.after as Dependency;
        snap.dependencies = snap.dependencies.filter((x) => !(x.before === d.before && x.after === d.after));
        reverseEffects.push({ entity: 'dep', action: 'delete', id: eff.id, before: eff.after });
      } else if (eff.action === 'delete' && eff.before) {
        const d = eff.before as Dependency;
        if (
          snap.tasks.some((t) => t.id === d.before) &&
          snap.tasks.some((t) => t.id === d.after) &&
          !snap.dependencies.some((x) => x.before === d.before && x.after === d.after)
        ) {
          snap.dependencies.push(clone(d));
          reverseEffects.push({ entity: 'dep', action: 'create', id: eff.id, after: eff.before });
        }
      }
    } else if (eff.entity === 'completion') {
      if (eff.action === 'create' && eff.after) {
        const c = eff.after as CompletionRecord;
        snap.completions = snap.completions.filter(
          (x) => !(x.task_id === c.task_id && x.due_date === c.due_date && x.again === c.again)
        );
        reverseEffects.push({ entity: 'completion', action: 'delete', id: eff.id, before: eff.after });
      } else if (eff.action === 'delete' && eff.before) {
        snap.completions.push(clone(eff.before as CompletionRecord));
        reverseEffects.push({ entity: 'completion', action: 'create', id: eff.id, after: eff.before });
      }
    } else if (eff.entity === 'attachment') {
      if (eff.action === 'create') {
        snap.attachments = snap.attachments.filter((a) => a.id !== eff.id);
        reverseEffects.push({ entity: 'attachment', action: 'delete', id: eff.id, before: eff.after });
      } else if (eff.action === 'delete' && eff.before) {
        snap.attachments.push(clone(eff.before as Attachment));
        reverseEffects.push({ entity: 'attachment', action: 'create', id: eff.id, after: eff.before });
      }
    } else if (eff.entity === 'prefs' && eff.before) {
      const prev = clone(snap.prefs);
      snap.prefs = clone(eff.before as NubSnapshot['prefs']);
      reverseEffects.push({ entity: 'prefs', action: 'update', id: 'prefs', before: prev, after: clone(snap.prefs) });
    }
  }

  snap.seq += 1;
  const nowMs = Date.now();
  const batch: MutationBatch = {
    seq: snap.seq,
    id: newId(),
    owner_id: snap.user.id,
    actor: '',
    ops: [],
    effects: reverseEffects,
    undoes_seq: targetSeq,
    summary: `撤销：${target.summary}`,
    created_at: nowMs,
  };
  snap.history = [batch, ...snap.history].slice(0, 1000);

  return { snapshot: snap, batch, unlockedTasks: [] };
}

/**
 * 构造「复制文件夹（流程模板）」原子操作序列：
 * 连同子文件夹、事项（均恢复为待办）、附件与内部依赖一并深拷贝
 */
export function buildCopyFolderOps(
  snapshot: NubSnapshot,
  folderId: string,
  customName?: string
): MutationOp[] {
  const board = new Board(snapshot);
  const src = board.folder(folderId);
  if (!src) throw new MutationError('not_found', '文件夹不存在');

  const subtreeIds = board.folderSubtreeIds(folderId);
  const ops: MutationOp[] = [];
  const folderIdMap = new Map<string, string>();
  const taskIdMap = new Map<string, string>();

  // 计算不重名的副本名称
  const siblings = snapshot.folders.filter((f) => f.parent_id === src.parent_id).map((f) => f.name);
  let baseName = (customName?.trim() || `${src.name} 副本`).slice(0, 100);
  if (siblings.includes(baseName)) {
    let n = 2;
    while (siblings.includes(`${src.name} 副本 ${n}`)) n++;
    baseName = `${src.name} 副本 ${n}`.slice(0, 100);
  }

  // 广度优先保证父文件夹先于子文件夹创建
  const queue: Folder[] = [src];
  while (queue.length > 0) {
    const f = queue.shift()!;
    const newFid = newId();
    folderIdMap.set(f.id, newFid);
    ops.push({
      op: 'folder.create',
      id: newFid,
      name: f.id === src.id ? baseName : f.name,
      parent_id: f.id === src.id ? src.parent_id : folderIdMap.get(f.parent_id!)!,
      sort_by: f.sort_by,
      color: f.color,
      icon: f.icon,
      description: f.description,
    });
    for (const child of snapshot.folders.filter((x) => x.parent_id === f.id)) {
      queue.push(child);
    }
  }

  // 复制内部事项（均重置为待办）
  const innerTasks = snapshot.tasks.filter((t) => t.folder_id && subtreeIds.has(t.folder_id));
  for (const t of innerTasks) {
    const newTid = newId();
    taskIdMap.set(t.id, newTid);
    ops.push({
      op: 'task.create',
      id: newTid,
      folder_id: folderIdMap.get(t.folder_id!)!,
      title: t.title,
      description: t.description,
      start: t.start,
      start_time: t.start_time,
      start_reminders: t.start_reminders,
      remind_at: t.remind_at,
      due: t.due_after ? null : t.due,
      due_after: t.due_after,
      tags: t.tags,
      sort_key: t.sort_key,
    });
  }

  // 复制内部先后依赖
  for (const dep of snapshot.dependencies) {
    const nb = taskIdMap.get(dep.before);
    const na = taskIdMap.get(dep.after);
    if (nb && na) {
      ops.push({ op: 'dep.add', before: nb, after: na });
    }
  }

  return ops;
}
