/**
 * 统一 Agent 工具执行引擎
 * 同时服务 HTTP `/api/v1/tools`、MCP `/mcp`（Streamable HTTP）与 `nub` CLI
 */
import {
  Board,
  buildRecap,
  formatRecapPlainText,
  getDayCalendarInfo,
  newId,
  shiftDate,
  todayStr,
  type Due,
  type Folder,
  type MutationOp,
  type NubSnapshot,
  type Task,
} from '@nub/core';
import type { NubDatabase } from './db';

export interface ToolContext {
  db: NubDatabase;
  userId: string;
  actor: string;
  scope: 'read' | 'write';
  notify: (userIds: string[], seq: number) => void;
}

export interface ToolSpec {
  name: string;
  description: string;
  write?: boolean;
  inputSchema: Record<string, unknown>;
}

export const TOOL_SPECS: ToolSpec[] = [
  { name: 'tree', description: '列出文件夹树及待办与可做数量', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'list',
    description: '列出指定文件夹的子文件夹与事项',
    inputSchema: {
      type: 'object',
      properties: { folder: { type: 'string' }, all: { type: 'boolean' }, limit: { type: 'number' } },
    },
  },
  {
    name: 'next',
    description: '列出当前立即可做的事项（接下来）',
    inputSchema: {
      type: 'object',
      properties: {
        folders: { type: 'array', items: { type: 'string' } },
        tags: { type: 'array', items: { type: 'string' } },
        within: { type: 'number' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'agenda',
    description: '查看未来若干天的日程安排与法定节假日',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, days: { type: 'number' }, done: { type: 'boolean' } },
    },
  },
  {
    name: 'recap',
    description: '汇总指定时间段内已完成与逾期的事项（日报/周报）',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' } },
    },
  },
  {
    name: 'show',
    description: '查看单个事项详情（传入编号如 12 或 #12 或 UUID）',
    inputSchema: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
  },
  {
    name: 'search',
    description: '按关键词与 #标签 搜索事项',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
  },
  {
    name: 'graph',
    description: '导出文件夹内事项依赖关系图（支持 Mermaid 格式）',
    inputSchema: { type: 'object', properties: { folder: { type: 'string' }, mermaid: { type: 'boolean' } } },
  },
  {
    name: 'log',
    description: '查看最近的改动批次记录',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'add',
    description: '新增一条事项（支持设置文件夹、截止时间、可做时间、标签与前后置依赖）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        folder: { type: 'string' },
        description: { type: 'string' },
        due: { type: 'string' },
        start: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        after: { type: 'array', items: { type: 'string' } },
        before: { type: 'array', items: { type: 'string' } },
      },
      required: ['title'],
    },
  },
  {
    name: 'done',
    description: '标为完成（返回新解锁的后续事项）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { tasks: { type: 'array', items: { type: 'string' } }, end_repeat: { type: 'boolean' } },
      required: ['tasks'],
    },
  },
  {
    name: 'drop',
    description: '放弃事项（可选连带放弃未结束后续）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { tasks: { type: 'array', items: { type: 'string' } }, with_after: { type: 'boolean' } },
      required: ['tasks'],
    },
  },
  {
    name: 'reopen',
    description: '重新打开已完成或已放弃的事项',
    write: true,
    inputSchema: { type: 'object', properties: { tasks: { type: 'array', items: { type: 'string' } } }, required: ['tasks'] },
  },
  {
    name: 'dep_add',
    description: '添加先后依赖（before -> after）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { before: { type: 'string' }, after: { type: 'string' } },
      required: ['before', 'after'],
    },
  },
  {
    name: 'dep_remove',
    description: '移除先后依赖',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { before: { type: 'string' }, after: { type: 'string' } },
      required: ['before', 'after'],
    },
  },
  {
    name: 'mkdir',
    description: '按路径新建文件夹（自动补建缺失层级）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, description: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'apply',
    description: '按计划批量创建文件夹、事项与先后依赖（支持临时 ref 引用与 dry_run 预览）',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        plan: { type: 'object' },
        dry_run: { type: 'boolean' },
      },
      required: ['plan'],
    },
  },
  {
    name: 'undo',
    description: '撤销指定序号的改动批次',
    write: true,
    inputSchema: { type: 'object', properties: { batch: { type: 'number' } }, required: ['batch'] },
  },
];

function parseSimpleDue(raw?: string | null): Due | null {
  if (!raw) return null;
  const s = raw.trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?$/);
  if (!m) throw new Error(`无效的截止时间格式：${raw}（应为 YYYY-MM-DD 或 YYYY-MM-DD HH:MM）`);
  return { date: m[1], time: m[2] ?? null };
}

function resolveFolderByPath(snap: NubSnapshot, folderPath?: string | null): Folder | null {
  if (!folderPath || folderPath.trim() === '/' || folderPath.trim() === '') return null;
  const segs = folderPath
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  let parentId: string | null = null;
  let cur: Folder | undefined;
  for (const seg of segs) {
    cur = snap.folders.find((f) => f.parent_id === parentId && f.name === seg);
    if (!cur) return null;
    parentId = cur.id;
  }
  return cur ?? null;
}

function resolveTaskRef(snap: NubSnapshot, ref: string): Task {
  const s = String(ref).trim();
  const numMatch = s.match(/^#?(\d+)$/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const t = snap.tasks.find((x) => x.number === num);
    if (t) return t;
  }
  const byId = snap.tasks.find((x) => x.id === s);
  if (byId) return byId;
  throw new Error(`未找到事项：${ref}`);
}

function ensureFolderPathOps(
  snap: NubSnapshot,
  folderPath: string,
  ops: MutationOp[],
  createdMap: Map<string, string>
): string | null {
  const segs = folderPath
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  if (segs.length === 0) return null;

  let parentId: string | null = null;
  let acc = '';
  for (const seg of segs) {
    acc = acc ? `${acc}/${seg}` : seg;
    if (createdMap.has(acc)) {
      parentId = createdMap.get(acc)!;
      continue;
    }
    const existing = snap.folders.find((f) => f.parent_id === parentId && f.name === seg);
    if (existing) {
      parentId = existing.id;
      createdMap.set(acc, existing.id);
    } else {
      const fid = newId();
      ops.push({ op: 'folder.create', id: fid, name: seg, parent_id: parentId });
      parentId = fid;
      createdMap.set(acc, fid);
    }
  }
  return parentId;
}

export function executeTool(
  ctx: ToolContext,
  name: string,
  args: Record<string, unknown> = {}
): { text: string; data: unknown } {
  const spec = TOOL_SPECS.find((t) => t.name === name);
  if (!spec) throw new Error(`未知工具：${name}`);
  if (spec.write && ctx.scope !== 'write') {
    throw new Error('当前令牌为只读权限，无法执行写入操作');
  }

  const snap = ctx.db.getVisibleSnapshot(ctx.userId);
  const board = new Board(snap);

  switch (name) {
    case 'tree': {
      const rows: Array<{ path: string; pending: number; ready: number }> = [];
      const countIn = (fid: string | null) => {
        const sub = fid ? board.folderSubtreeIds(fid) : null;
        const ts = snap.tasks.filter((t) => t.done_at === null && (!sub || (t.folder_id && sub.has(t.folder_id))));
        return {
          pending: ts.length,
          ready: ts.filter((t) => board.status(t) === 'ready').length,
        };
      };
      const rootCounts = countIn(null);
      rows.push({ path: '/', ...rootCounts });
      for (const f of snap.folders) {
        rows.push({ path: `/${board.folderPath(f.id).replace(/ \/ /g, '/')}`, ...countIn(f.id) });
      }
      const text = rows.map((r) => `${r.path}（待办 ${r.pending}，可做 ${r.ready}）`).join('\n');
      return { text, data: rows };
    }

    case 'list': {
      const folderStr = typeof args.folder === 'string' ? args.folder : '/';
      const folder = resolveFolderByPath(snap, folderStr);
      const fid = folder ? folder.id : null;
      const includeAll = Boolean(args.all);
      const tasks = board.sortFolderTasks(
        snap.tasks.filter((t) => t.folder_id === fid && (includeAll || t.done_at === null)),
        folder?.sort_by ?? 'manual'
      );
      const limit = Math.min(500, Number(args.limit || 50));
      const sliced = tasks.slice(0, limit);
      const lines = [`/${folder ? board.folderPath(folder.id).replace(/ \/ /g, '/') : ''}`];
      for (const t of sliced) {
        const st = board.status(t);
        const stLabel =
          st === 'ready'
            ? '[可做]'
            : st === 'waiting'
              ? `[等 ${board.waitingOnCount(t.id)} 项]`
              : st === 'done'
                ? '[已完成]'
                : st === 'dropped'
                  ? '[已放弃]'
                  : '[已暂停]';
        lines.push(`  #${t.number} ${stLabel} ${t.title}${t.due ? ` · 截止 ${t.due.date}` : ''}`);
      }
      return { text: lines.join('\n'), data: { folder: folderStr, tasks: sliced, total: tasks.length } };
    }

    case 'next': {
      const limit = Math.min(500, Number(args.limit || 50));
      const tags = Array.isArray(args.tags) ? (args.tags as string[]) : undefined;
      const tasks = board.nextTasks({ tags }).slice(0, limit);
      const lines = tasks.map((t) => {
        const step = board.stepOf(t.id);
        const eff = board.effectiveDue(t.id);
        const unlocks = board.unlockedIfDone(t.id).length;
        const parts = [`#${t.number} ${t.title}`, board.folderPath(t.folder_id)];
        if (eff) parts.push(`截止 ${eff.date}${eff.time ? ` ${eff.time}` : ''}`);
        if (step) parts.push(`第 ${step[0]}/${step[1]} 步`);
        if (unlocks > 0) parts.push(`解锁 ${unlocks} 项`);
        return parts.join(' · ');
      });
      return { text: lines.join('\n') || '当前暂无可做事项。', data: { tasks, total: tasks.length } };
    }

    case 'agenda': {
      const from = typeof args.from === 'string' ? args.from : todayStr();
      const days = Math.min(140, Math.max(1, Number(args.days || 7)));
      const end = shiftDate(from, days - 1);
      const cal = board.calendarRange(from, end, { showDone: Boolean(args.done) });
      const lines: string[] = [];
      for (let i = 0; i < days; i++) {
        const d = shiftDate(from, i);
        const info = getDayCalendarInfo(d);
        const occs = cal.byDate.get(d) ?? [];
        const badge = [info.festival, info.holiday === 'off' ? '放假' : info.holiday === 'work' ? '补班' : null]
          .filter(Boolean)
          .join('，');
        lines.push(`${d}${badge ? `（${badge}）` : ''}：`);
        for (const o of occs) {
          lines.push(`  #${o.task.number} ${o.task.title}${o.time ? ` ${o.time}` : ''}`);
        }
      }
      return { text: lines.join('\n'), data: { from, end } };
    }

    case 'recap': {
      const to = typeof args.to === 'string' ? args.to : todayStr();
      const from = typeof args.from === 'string' ? args.from : shiftDate(to, -6);
      const res = buildRecap(board, from, to);
      return { text: formatRecapPlainText(res, `${from} – ${to}`), data: res };
    }

    case 'show': {
      const t = resolveTaskRef(snap, String(args.task));
      const prereqs = (board.beforeMap.get(t.id) ?? []).map((id) => board.task(id)).filter(Boolean) as Task[];
      const afters = (board.afterMap.get(t.id) ?? []).map((id) => board.task(id)).filter(Boolean) as Task[];
      const text = [
        `#${t.number} ${t.title} [${board.status(t)}]`,
        `文件夹：${board.folderPath(t.folder_id)}`,
        t.due ? `截止：${t.due.date}${t.due.time ? ` ${t.due.time}` : ''}` : null,
        t.tags?.length ? `标签：${t.tags.map((x) => `#${x}`).join(' ')}` : null,
        prereqs.length ? `前置：${prereqs.map((x) => `#${x.number} ${x.title}`).join('、')}` : null,
        afters.length ? `后续：${afters.map((x) => `#${x.number} ${x.title}`).join('、')}` : null,
        t.description ? `\n${t.description}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      return { text, data: t };
    }

    case 'search': {
      const hits = board.search(String(args.query || ''));
      const text =
        hits.map((h) => `#${h.task.number} ${h.task.title} · ${board.folderPath(h.task.folder_id)}`).join('\n') ||
        '未找到匹配事项。';
      return { text, data: hits };
    }

    case 'graph': {
      const folder = typeof args.folder === 'string' ? resolveFolderByPath(snap, args.folder) : null;
      const sub = folder ? board.folderSubtreeIds(folder.id) : null;
      const tasks = snap.tasks.filter((t) => t.done_at === null && (!sub || (t.folder_id && sub.has(t.folder_id))));
      const tIds = new Set(tasks.map((t) => t.id));
      const edges = snap.dependencies.filter((d) => tIds.has(d.before) && tIds.has(d.after));
      if (args.mermaid) {
        const lines = ['flowchart LR'];
        for (const t of tasks) lines.push(`  T${t.number}["#${t.number} ${t.title.replace(/"/g, "'")}"]`);
        for (const e of edges) {
          const a = board.task(e.before);
          const b = board.task(e.after);
          if (a && b) lines.push(`  T${a.number} --> T${b.number}`);
        }
        return { text: lines.join('\n'), data: { tasks, edges } };
      }
      const lines = tasks.map((t) => {
        const pres = (board.beforeMap.get(t.id) ?? []).map((pid) => `#${board.task(pid)?.number}`).join(', ');
        return `#${t.number} [${board.status(t)}] ${t.title}${pres ? ` ← ${pres}` : ''}`;
      });
      return { text: lines.join('\n') || '暂无待办事项。', data: { tasks, edges } };
    }

    case 'log': {
      const limit = Math.min(100, Number(args.limit || 10));
      const list = snap.history.slice(0, limit);
      const text =
        list.map((h) => `批次 #${h.seq} · ${h.summary}${h.actor ? `（${h.actor}）` : ''}`).join('\n') || '暂无改动记录。';
      return { text, data: list };
    }

    case 'add': {
      const ops: MutationOp[] = [];
      const createdFolders = new Map<string, string>();
      const folderId =
        typeof args.folder === 'string' && args.folder.trim()
          ? ensureFolderPathOps(snap, args.folder, ops, createdFolders)
          : null;
      const tid = newId();
      ops.push({
        op: 'task.create',
        id: tid,
        title: String(args.title),
        folder_id: folderId,
        description: typeof args.description === 'string' ? args.description : undefined,
        due: parseSimpleDue(args.due as string | undefined),
        start: typeof args.start === 'string' ? args.start : null,
        tags: Array.isArray(args.tags) ? (args.tags as string[]) : undefined,
      });
      for (const ref of (args.after as string[]) ?? []) {
        const prereq = resolveTaskRef(snap, ref);
        ops.push({ op: 'dep.add', before: prereq.id, after: tid });
      }
      for (const ref of (args.before as string[]) ?? []) {
        const afterTask = resolveTaskRef(snap, ref);
        ops.push({ op: 'dep.add', before: tid, after: afterTask.id });
      }
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      const created = result.snapshot.tasks.find((t) => t.id === tid)!;
      return {
        text: `已添加 #${created.number} ${created.title}\n批次 ${result.batch.seq}，可撤销`,
        data: { task: created, batch: result.batch.seq },
      };
    }

    case 'done': {
      const refs = (args.tasks as string[]) ?? [];
      const ops: MutationOp[] = refs.map((r) => ({
        op: 'task.update',
        id: resolveTaskRef(snap, r).id,
        done: true,
        end_repeat: Boolean(args.end_repeat),
      }));
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      const unlockedText =
        result.unlockedTasks.length > 0
          ? `\n解锁 ${result.unlockedTasks.length} 项：${result.unlockedTasks.map((t) => `#${t.number} ${t.title}`).join('、')}`
          : '';
      return {
        text: `已完成 ${refs.length} 项${unlockedText}\n批次 ${result.batch.seq}，可撤销`,
        data: { unlocked: result.unlockedTasks, batch: result.batch.seq },
      };
    }

    case 'drop': {
      const refs = (args.tasks as string[]) ?? [];
      const ids = new Set<string>();
      for (const r of refs) {
        const t = resolveTaskRef(snap, r);
        ids.add(t.id);
        if (args.with_after) {
          for (const d of board.downstreamChain(t.id)) ids.add(d.id);
        }
      }
      const ops: MutationOp[] = [...ids].map((id) => ({ op: 'task.drop', id }));
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      return { text: `已放弃 ${ids.size} 项\n批次 ${result.batch.seq}，可撤销`, data: { batch: result.batch.seq } };
    }

    case 'reopen': {
      const refs = (args.tasks as string[]) ?? [];
      const ops: MutationOp[] = refs.map((r) => ({
        op: 'task.update',
        id: resolveTaskRef(snap, r).id,
        done: false,
      }));
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      return { text: `已重新打开 ${refs.length} 项\n批次 ${result.batch.seq}，可撤销`, data: { batch: result.batch.seq } };
    }

    case 'dep_add': {
      const b = resolveTaskRef(snap, String(args.before));
      const a = resolveTaskRef(snap, String(args.after));
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, {
        actor: ctx.actor,
        ops: [{ op: 'dep.add', before: b.id, after: a.id }],
      });
      ctx.notify(notifyUsers, result.batch.seq);
      return {
        text: `已添加依赖：#${b.number} ${b.title} → #${a.number} ${a.title}\n批次 ${result.batch.seq}，可撤销`,
        data: { batch: result.batch.seq },
      };
    }

    case 'dep_remove': {
      const b = resolveTaskRef(snap, String(args.before));
      const a = resolveTaskRef(snap, String(args.after));
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, {
        actor: ctx.actor,
        ops: [{ op: 'dep.remove', before: b.id, after: a.id }],
      });
      ctx.notify(notifyUsers, result.batch.seq);
      return { text: `已移除依赖\n批次 ${result.batch.seq}，可撤销`, data: { batch: result.batch.seq } };
    }

    case 'mkdir': {
      const ops: MutationOp[] = [];
      ensureFolderPathOps(snap, String(args.path), ops, new Map());
      if (ops.length === 0) throw new Error('该文件夹已存在');
      if (typeof args.description === 'string') {
        const last = ops[ops.length - 1];
        if (last.op === 'folder.create') last.description = args.description;
      }
      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      return { text: `已新建文件夹 ${args.path}\n批次 ${result.batch.seq}，可撤销`, data: { batch: result.batch.seq } };
    }

    case 'apply': {
      const plan = args.plan as {
        folder?: string;
        tasks?: Array<{
          ref?: string;
          title: string;
          folder?: string;
          description?: string;
          due?: string;
          start?: string;
          tags?: string[];
          after?: string[];
          before?: string[];
        }>;
      };
      if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length === 0) {
        throw new Error('计划必须包含非空的 tasks 列表');
      }

      const ops: MutationOp[] = [];
      const createdFolders = new Map<string, string>();
      const baseFolder = plan.folder ? ensureFolderPathOps(snap, plan.folder, ops, createdFolders) : null;
      const refToId = new Map<string, string>();

      // 第一遍分配新事项 ID
      const entries = plan.tasks.map((item) => {
        const id = newId();
        if (item.ref) {
          if (refToId.has(item.ref)) throw new Error(`计划内存在重复的 ref：${item.ref}`);
          refToId.set(item.ref, id);
        }
        return { item, id };
      });

      // 创建事项
      for (const { item, id } of entries) {
        let fid = baseFolder;
        if (item.folder) {
          const full = item.folder.startsWith('/')
            ? item.folder
            : plan.folder
              ? `${plan.folder.replace(/\/+$/, '')}/${item.folder}`
              : item.folder;
          fid = ensureFolderPathOps(snap, full, ops, createdFolders);
        }
        ops.push({
          op: 'task.create',
          id,
          folder_id: fid,
          title: item.title,
          description: item.description,
          due: parseSimpleDue(item.due),
          start: item.start ?? null,
          tags: item.tags,
        });
      }

      // 建立依赖
      const resolveAny = (ref: string) => refToId.get(ref) ?? resolveTaskRef(snap, ref).id;
      for (const { item, id } of entries) {
        for (const a of item.after ?? []) {
          ops.push({ op: 'dep.add', before: resolveAny(String(a)), after: id });
        }
        for (const b of item.before ?? []) {
          ops.push({ op: 'dep.add', before: id, after: resolveAny(String(b)) });
        }
      }

      if (args.dry_run) {
        return {
          text: `[预览] 将执行 ${ops.length} 项操作（含 ${entries.length} 个新事项）`,
          data: { dry_run: true, ops_count: ops.length, tasks_count: entries.length },
        };
      }

      const { result, notifyUsers } = ctx.db.mutateUser(ctx.userId, { actor: ctx.actor, ops });
      ctx.notify(notifyUsers, result.batch.seq);
      return {
        text: `计划已应用：添加 ${entries.length} 项事项，共 ${ops.length} 项操作\n批次 ${result.batch.seq}，可撤销`,
        data: { batch: result.batch.seq, tasks_count: entries.length },
      };
    }

    case 'undo': {
      const batchNum = Number(args.batch);
      const { result, notifyUsers } = ctx.db.undoUserBatch(ctx.userId, batchNum);
      ctx.notify(notifyUsers, result.batch.seq);
      return {
        text: `已撤销批次 #${batchNum}（生成新批次 #${result.batch.seq}）`,
        data: { batch: result.batch.seq, undoes: batchNum },
      };
    }

    default:
      throw new Error(`未实现的工具：${name}`);
  }
}

/** 处理 MCP Streamable HTTP (JSON-RPC 2.0) 请求 */
export function handleMcpRpc(ctx: ToolContext, payload: Record<string, unknown>): Record<string, unknown> {
  const id = payload.id ?? null;
  const method = String(payload.method ?? '');

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'nub-mcp', version: '1.0.0' },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: TOOL_SPECS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      },
    };
  }

  if (method === 'tools/call') {
    const params = (payload.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
    try {
      const out = executeTool(ctx, String(params.name ?? ''), params.arguments ?? {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: out.text }],
          structuredContent: out.data,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported MCP method: ${method}` },
  };
}
