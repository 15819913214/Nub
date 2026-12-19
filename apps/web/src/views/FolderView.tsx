/**
 * 文件夹视图（含根目录）
 * 完整还原：列表/关系图切换、左侧 SVG 地铁式依赖轨道连线、子文件夹就地展开、
 * 文件夹 Markdown 描述、4 种排序方式、文件夹颜色与 40 图标定制、模板深拷贝、AI 整理事项建议弹窗与批量串联
 */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  ArrowDownUp, ArrowRight, Check, ChevronDown, ChevronRight, Copy, EyeOff, FolderPlus,
  GitBranch, Layers, Link2, ListChecks, MoreHorizontal, Palette, Pencil, Sparkles, Trash2, WandSparkles, X,
} from 'lucide-react';
import {
  buildCopyFolderOps,
  newId,
  sortKeyBetween,
  type AiSuggestion,
  type Folder,
  type FolderSortBy,
  type MutationOp,
  type Task,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { FolderIcon, FolderLookDialog } from '../components/FolderIcon';
import { QuickAddBar } from '../components/QuickAddBar';
import { TaskRow } from '../components/TaskRow';
const GraphView = lazy(() => import('./GraphView').then((m) => ({ default: m.GraphView })));

export const FolderView: React.FC = () => {
  const {
    board,
    snapshot,
    activeFolderId,
    openFolder,
    folderDisplayMode,
    setFolderDisplayMode,
    mutate,
    batchMode,
    enterBatchMode,
    exitBatchMode,
    selectedBatchIds,
    setBatchIds,
    showToast,
    aiConfigs,
    connection,
    isPluginEnabled,
    setSelectedTaskId,
  } = useNub();

  const [expandedSubfolders, setExpandedSubfolders] = useState<Record<string, boolean>>({});
  const [showDoneSection, setShowDoneSection] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [lookDialogOpen, setLookDialogOpen] = useState(false);
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [stageGrouped, setStageGrouped] = useState(true);

  // AI 整理文件夹建议状态
  const [tidyOpen, setTidyOpen] = useState(false);
  const [tidyPrompt, setTidyPrompt] = useState('');
  const [tidyLoading, setTidyLoading] = useState(false);
  const [tidySuggestions, setTidySuggestions] = useState<AiSuggestion[] | null>(null);
  const [tidySelected, setTidySelected] = useState<Set<number>>(new Set());

  const folder = board.folder(activeFolderId);
  const sortBy: FolderSortBy = (activeFolderId ? folder?.sort_by : snapshot.prefs.root_sort_by) ?? 'manual';

  // 面包屑链路
  const breadcrumbs = useMemo(() => {
    const chain: Array<{ id: string | null; name: string }> = [];
    let cur = folder;
    while (cur) {
      chain.push({ id: cur.id, name: cur.name });
      cur = cur.parent_id ? board.folder(cur.parent_id) : undefined;
    }
    chain.reverse();
    return [{ id: null, name: '根目录' }, ...chain];
  }, [folder, board]);

  const childFolders = useMemo(
    () =>
      snapshot.folders
        .filter((f) => f.parent_id === activeFolderId)
        .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1)),
    [snapshot.folders, activeFolderId]
  );

  const pendingTasks = useMemo(() => {
    const raw = snapshot.tasks.filter((t) => t.folder_id === activeFolderId && t.done_at === null);
    return board.sortFolderTasks(raw, sortBy);
  }, [snapshot.tasks, activeFolderId, board, sortBy]);

  const doneTasks = useMemo(
    () =>
      snapshot.tasks
        .filter((t) => t.folder_id === activeFolderId && t.done_at !== null)
        .sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0)),
    [snapshot.tasks, activeFolderId]
  );

  // 全新直观流程阶梯与依赖关系映射（取代晦涩的旧地铁轨道）
  const flowInfo = useMemo(() => {
    const idSet = new Set(pendingTasks.map((t) => t.id));
    const taskMap = new Map(pendingTasks.map((t) => [t.id, t]));
    const predsMap = new Map<string, Task[]>();
    const succsMap = new Map<string, Task[]>();
    let hasAnyDep = false;

    for (const t of pendingTasks) {
      const preds = (board.beforeMap.get(t.id) ?? [])
        .filter((id) => idSet.has(id))
        .map((id) => taskMap.get(id)!)
        .filter(Boolean);
      const succs = (board.afterMap.get(t.id) ?? [])
        .filter((id) => idSet.has(id))
        .map((id) => taskMap.get(id)!)
        .filter(Boolean);
      predsMap.set(t.id, preds);
      succsMap.set(t.id, succs);
      if (preds.length > 0 || succs.length > 0) hasAnyDep = true;
    }

    // 计算每个任务在依赖 DAG 中的拓扑阶段深度（0 = 独立或首步，1 = 第 2 步，依此类推）
    const depthCache = new Map<string, number>();
    const getDepth = (id: string, visiting = new Set<string>()): number => {
      if (depthCache.has(id)) return depthCache.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const preds = predsMap.get(id) ?? [];
      const d = preds.length === 0 ? 0 : Math.max(...preds.map((p) => getDepth(p.id, visiting))) + 1;
      depthCache.set(id, d);
      return d;
    };

    const standalone: Task[] = [];
    const stages = new Map<number, Task[]>();
    for (const t of pendingTasks) {
      const preds = predsMap.get(t.id) ?? [];
      const succs = succsMap.get(t.id) ?? [];
      if (preds.length === 0 && succs.length === 0) {
        standalone.push(t);
      } else {
        const d = getDepth(t.id);
        const arr = stages.get(d) ?? [];
        arr.push(t);
        stages.set(d, arr);
      }
    }

    const orderedStages = [...stages.entries()].sort((a, b) => a[0] - b[0]);
    return { predsMap, succsMap, depthCache, hasAnyDep, standalone, orderedStages };
  }, [pendingTasks, board]);

  const hoveredPredecessors = useMemo(() => {
    if (!hoveredTaskId) return new Set<string>();
    return new Set((flowInfo.predsMap.get(hoveredTaskId) ?? []).map((t) => t.id));
  }, [hoveredTaskId, flowInfo]);

  const hoveredSuccessors = useMemo(() => {
    if (!hoveredTaskId) return new Set<string>();
    return new Set((flowInfo.succsMap.get(hoveredTaskId) ?? []).map((t) => t.id));
  }, [hoveredTaskId, flowInfo]);

  const readyCount = useMemo(() => pendingTasks.filter((t) => board.status(t) === 'ready').length, [pendingTasks, board]);

  const isHiddenFromNext = Boolean(activeFolderId && snapshot.prefs.hidden_from_next?.includes(activeFolderId));

  const setSortBy = async (next: FolderSortBy) => {
    setSortMenuOpen(false);
    if (activeFolderId) {
      await mutate([{ op: 'folder.update', id: activeFolderId, sort_by: next === 'manual' ? null : next }], {
        silent: true,
      });
    } else {
      await mutate([{ op: 'prefs.set', prefs: { root_sort_by: next === 'manual' ? null : next } }], { silent: true });
    }
  };

  const handleCreateSubfolder = async () => {
    const name = newSubName.trim();
    if (!name) return;
    const res = await mutate(
      [{ op: 'folder.create', id: newId(), name, parent_id: activeFolderId }],
      { toastMessage: `已新建文件夹“${name}”` }
    );
    if (res) {
      setNewSubName('');
      setNewSubOpen(false);
    }
  };

  const handleTaskDrop = async (targetTask: Task) => {
    if (!draggingTaskId || draggingTaskId === targetTask.id) return;
    const idx = pendingTasks.findIndex((t) => t.id === targetTask.id);
    const prevKey = idx > 0 ? pendingTasks[idx - 1].sort_key : null;
    const nextKey = targetTask.sort_key;
    const newKey = sortKeyBetween(prevKey, nextKey);
    const ops: MutationOp[] = [{ op: 'task.update', id: draggingTaskId, sort_key: newKey }];
    if (sortBy !== 'manual') {
      if (activeFolderId) ops.push({ op: 'folder.update', id: activeFolderId, sort_by: null });
      else ops.push({ op: 'prefs.set', prefs: { root_sort_by: null } });
    }
    await mutate(ops, { toastMessage: sortBy !== 'manual' ? '已改为自定义顺序' : undefined, silent: sortBy === 'manual' });
    setDraggingTaskId(null);
  };

  const handleBatchChain = async () => {
    const ordered = pendingTasks.filter((t) => selectedBatchIds.has(t.id));
    if (ordered.length < 2) {
      showToast({ message: '请至少选择 2 项事项进行串联', error: true });
      return;
    }
    const ops: MutationOp[] = [];
    for (let i = 0; i < ordered.length - 1; i++) {
      ops.push({ op: 'dep.add', before: ordered[i].id, after: ordered[i + 1].id });
    }
    const res = await mutate(ops, { toastMessage: `已将 ${ordered.length} 项按顺序串联` });
    if (res) exitBatchMode();
  };

  const handleRunTidy = async () => {
    const activeConfig = aiConfigs.find((c) => c.active);
    if (!activeConfig) {
      showToast({ message: '请先在“设置 → AI 整理”中配置模型 API', error: true });
      return;
    }
    if (!tidyPrompt.trim()) return;
    setTidyLoading(true);
    try {
      let list: AiSuggestion[] = [];
      if (connection.mode === 'server' && connection.url && connection.token) {
        const res = await fetch(`${connection.url.replace(/\/+$/, '')}/api/v1/ai/tidy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${connection.token}` },
          body: JSON.stringify({
            config: activeConfig,
            folder_id: activeFolderId,
            instruction: tidyPrompt,
            local_time: `${board.today} ${board.nowTime}`,
          }),
        });
        const data = (await res.json()) as { suggestions?: AiSuggestion[]; error?: string };
        if (!res.ok) throw new Error(data.error || '整理失败');
        list = data.suggestions ?? [];
      } else {
        const res = await fetch(`${activeConfig.base_url.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeConfig.api_key}` },
          body: JSON.stringify({
            model: activeConfig.model,
            messages: [
              {
                role: 'system',
                content:
                  '根据用户要求整理事项并仅输出 JSON：{"suggestions":[{"kind":"update","task":"<id>","title":"...","reason":"..."},{"kind":"create","title":"...","reason":"..."},{"kind":"delete","delete":"<id>","reason":"..."}]}',
              },
              {
                role: 'user',
                content: `现有事项：\n${pendingTasks.map((t) => `id=${t.id} #${t.number} ${t.title}`).join('\n')}\n\n要求：${tidyPrompt}`,
              },
            ],
          }),
        });
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const txt = (data.choices?.[0]?.message?.content ?? '').replace(/```json|```/gi, '').trim();
        list = (JSON.parse(txt) as { suggestions?: AiSuggestion[] }).suggestions ?? [];
      }
      setTidySuggestions(list);
      setTidySelected(new Set(list.map((_, i) => i)));
    } catch (err) {
      showToast({ message: `AI 整理失败：${err instanceof Error ? err.message : String(err)}`, error: true });
    } finally {
      setTidyLoading(false);
    }
  };

  const applyTidySuggestions = async () => {
    if (!tidySuggestions) return;
    const ops: MutationOp[] = [];
    for (let i = 0; i < tidySuggestions.length; i++) {
      if (!tidySelected.has(i)) continue;
      const s = tidySuggestions[i];
      if (s.kind === 'create') {
        ops.push({ op: 'task.create', id: s.create || newId(), folder_id: activeFolderId, title: s.title, description: s.description, due: s.due, tags: s.tags });
      } else if (s.kind === 'update') {
        ops.push({ op: 'task.update', id: s.task, title: s.title, description: s.description, due: s.due });
      } else if (s.kind === 'delete') {
        ops.push({ op: 'task.delete', id: s.delete });
      }
    }
    if (ops.length > 0) {
      await mutate(ops, { actor: 'AI 整理', toastMessage: `已应用 ${ops.length} 条整理建议` });
    }
    setTidyOpen(false);
    setTidySuggestions(null);
  };

  // 子文件夹就地展开递归渲染
  const renderSubfolderTree = (f: Folder, depth: number) => {
    const subFolders = snapshot.folders
      .filter((x) => x.parent_id === f.id)
      .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1));
    const subTasks = board.sortFolderTasks(
      snapshot.tasks.filter((t) => t.folder_id === f.id && t.done_at === null),
      f.sort_by ?? 'manual'
    );
    const hasInner = subFolders.length > 0 || subTasks.length > 0;
    const isOpen = Boolean(expandedSubfolders[f.id]);

    return (
      <div key={f.id}>
        <div
          className="flex items-center justify-between px-3.5 h-13 hover:bg-[var(--hover-tint)] cursor-pointer transition-colors"
          style={{ paddingLeft: 14 + depth * 18 }}
          onClick={() => openFolder(f.id)}
        >
          <div className="flex items-center gap-2 min-w-0">
            {hasInner ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedSubfolders((prev) => ({ ...prev, [f.id]: !prev[f.id] }));
                }}
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
            ) : (
              <span className="w-6" />
            )}
            <FolderIcon icon={f.icon} color={f.color} size={20} />
            <span className="text-[15px] font-medium truncate">{f.name}</span>
          </div>
          <div className="flex items-center gap-2 text-xs shrink-0" style={{ color: 'var(--on-surface-variant)' }}>
            {subTasks.length > 0 && <span className="tabular-nums">{subTasks.length} 项待办</span>}
            <ChevronRight size={15} />
          </div>
        </div>

        {isOpen && hasInner && (
          <div className="border-t" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 35%, transparent)' }}>
            {subFolders.map((sf) => renderSubfolderTree(sf, depth + 1))}
            {subTasks.map((st) => (
              <div key={st.id} style={{ paddingLeft: (depth + 1) * 18 }}>
                <TaskRow task={st} />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  // 关系图视图分支
  if (folderDisplayMode === 'graph') {
    return (
      <div className="h-full flex flex-col">
        <div className="px-4 md:px-7 pt-4 pb-3 flex items-center justify-between gap-3 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
          <div className="flex items-center gap-2.5 min-w-0">
            {folder && <FolderIcon icon={folder.icon} color={folder.color} size={22} />}
            <h1 className="text-xl font-bold truncate">{folder ? folder.name : '根目录'}</h1>
            <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}>
              {pendingTasks.length} 项待办
            </span>
          </div>
          <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
            <button
              type="button"
              onClick={() => setFolderDisplayMode('list')}
              className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              列表
            </button>
            <button
              type="button"
              onClick={() => setFolderDisplayMode('graph')}
              className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
              style={{ background: 'var(--seg-on)', boxShadow: 'var(--shadow-1)' }}
            >
              关系图
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0">
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                正在加载自由关系图画布…
              </div>
            }
          >
            <GraphView folderId={activeFolderId} />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[780px] mx-auto px-4 md:px-7 py-5 space-y-4">
      {/* 面包屑 */}
      {activeFolderId && (
        <div className="flex items-center gap-1 text-xs flex-wrap" style={{ color: 'var(--on-surface-variant)' }}>
          {breadcrumbs.map((b, idx) => (
            <React.Fragment key={b.id ?? 'root'}>
              {idx > 0 && <span>/</span>}
              <button
                type="button"
                onClick={() => openFolder(b.id)}
                className="hover:underline cursor-pointer"
                style={{ color: idx === breadcrumbs.length - 1 ? 'var(--on-surface)' : 'var(--on-surface-variant)' }}
              >
                {b.name}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* 顶栏或批量栏 */}
      {batchMode ? (
        <div
          className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl nub-animate-in"
          style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
        >
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold">
              {selectedBatchIds.size > 0 ? `已选 ${selectedBatchIds.size} 项` : '选择事项'}
            </span>
            <button
              type="button"
              onClick={() =>
                selectedBatchIds.size === pendingTasks.length
                  ? setBatchIds([])
                  : setBatchIds(pendingTasks.map((t) => t.id))
              }
              className="text-xs px-2.5 py-1 rounded-full hover:bg-black/10 cursor-pointer"
            >
              {selectedBatchIds.size === pendingTasks.length ? '全不选' : '全选'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={selectedBatchIds.size === 0}
              onClick={async () => {
                const ids = [...selectedBatchIds];
                await mutate(ids.map((id) => ({ op: 'task.update', id, done: true })), { toastMessage: `已完成 ${ids.length} 项` });
                exitBatchMode();
              }}
              className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full disabled:opacity-40 cursor-pointer"
              style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
            >
              <Check size={13} />
              完成
            </button>
            <button
              type="button"
              disabled={selectedBatchIds.size < 2}
              onClick={handleBatchChain}
              className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full disabled:opacity-40 hover:bg-black/10 cursor-pointer"
            >
              <Link2 size={13} />
              串联
            </button>
            <button
              type="button"
              disabled={selectedBatchIds.size === 0}
              onClick={async () => {
                const ids = [...selectedBatchIds];
                await mutate(ids.map((id) => ({ op: 'task.delete', id })), { toastMessage: `已删除 ${ids.length} 项` });
                exitBatchMode();
              }}
              className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full disabled:opacity-40 hover:bg-black/10 cursor-pointer"
              style={{ color: 'var(--error)' }}
            >
              <Trash2 size={13} />
              删除
            </button>
            <button
              type="button"
              onClick={exitBatchMode}
              className="text-xs px-2.5 py-1.5 rounded-full hover:bg-black/10 cursor-pointer"
            >
              退出
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            {folder && <FolderIcon icon={folder.icon} color={folder.color} size={26} />}
            {renaming && folder ? (
              <input
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={async () => {
                  setRenaming(false);
                  if (renameDraft.trim() && renameDraft.trim() !== folder.name) {
                    await mutate([{ op: 'folder.update', id: folder.id, name: renameDraft.trim() }]);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setRenaming(false);
                }}
                className="text-2xl font-bold bg-transparent border-b-2 outline-none"
                style={{ borderColor: 'var(--primary)' }}
              />
            ) : (
              <h1 className="text-[28px] font-bold leading-tight truncate">{folder ? folder.name : '根目录'}</h1>
            )}
            <span className="text-xs px-2.5 py-0.5 rounded-full tabular-nums shrink-0" style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}>
              {readyCount} 项可做
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* 列表 / 关系图 分段切换 */}
            <div className="flex p-0.5 rounded-xl text-xs mr-1" style={{ background: 'var(--surface-container)' }}>
              <button
                type="button"
                onClick={() => setFolderDisplayMode('list')}
                className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                style={{ background: 'var(--seg-on)', boxShadow: 'var(--shadow-1)' }}
              >
                列表
              </button>
              <button
                type="button"
                onClick={() => setFolderDisplayMode('graph')}
                className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                关系图
              </button>
            </div>

            {/* 排序菜单 */}
            <div className="relative">
              <button
                type="button"
                title="排序方式"
                onClick={() => setSortMenuOpen((v) => !v)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{
                  background: sortBy !== 'manual' ? 'var(--secondary-container)' : 'transparent',
                  color: sortBy !== 'manual' ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
                }}
              >
                <ArrowDownUp size={16} />
              </button>
              {sortMenuOpen && (
                <div
                  className="absolute right-0 mt-1 w-40 py-1 rounded-xl z-30 nub-animate-in"
                  style={{ background: 'var(--group-bg)', boxShadow: 'var(--shadow-3)', border: '1px solid var(--outline-variant)' }}
                >
                  {[
                    { id: 'manual' as const, label: '自定义顺序' },
                    { id: 'due' as const, label: '按截止时间' },
                    { id: 'start' as const, label: '按可做时间' },
                    { id: 'created' as const, label: '按创建时间' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSortBy(s.id)}
                      className="w-full flex items-center justify-between px-3.5 py-2 text-sm hover:bg-[var(--hover-tint)] cursor-pointer"
                    >
                      <span>{s.label}</span>
                      {sortBy === s.id && <Check size={14} style={{ color: 'var(--primary)' }} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* AI 整理事项 */}
            {isPluginEnabled('ai') && (
              <button
                type="button"
                title="AI 整理事项"
                onClick={() => setTidyOpen(true)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                <WandSparkles size={16} />
              </button>
            )}

            {/* 文件夹操作菜单 */}
            <div className="relative">
              <button
                type="button"
                title="文件夹操作"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                <MoreHorizontal size={17} />
              </button>
              {moreMenuOpen && (
                <div
                  className="absolute right-0 mt-1 w-52 py-1.5 rounded-2xl z-30 nub-animate-in text-sm"
                  style={{ background: 'var(--group-bg)', boxShadow: 'var(--shadow-3)', border: '1px solid var(--outline-variant)' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setNewSubOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                  >
                    <FolderPlus size={15} />
                    <span>新建子文件夹</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      enterBatchMode();
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                  >
                    <ListChecks size={15} />
                    <span>批量操作</span>
                  </button>

                  {folder && (
                    <>
                      <div className="my-1 border-t" style={{ borderColor: 'var(--outline-variant)' }} />
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setRenameDraft(folder.name);
                          setRenaming(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      >
                        <Pencil size={15} />
                        <span>重命名</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setLookDialogOpen(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      >
                        <Palette size={15} />
                        <span>颜色和图标…</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setDescDraft(folder.description ?? '');
                          setEditingDesc(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      >
                        <Pencil size={15} />
                        <span>{folder.description ? '编辑描述' : '添加描述'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setMoreMenuOpen(false);
                          const ops = buildCopyFolderOps(snapshot, folder.id);
                          await mutate(ops, { toastMessage: `已复制文件夹“${folder.name}”为模板副本` });
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      >
                        <Copy size={15} />
                        <span>复制为流程模板</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setMoreMenuOpen(false);
                          const cur = snapshot.prefs.hidden_from_next ?? [];
                          const next = isHiddenFromNext ? cur.filter((x) => x !== folder.id) : [...cur, folder.id];
                          await mutate([{ op: 'prefs.set', prefs: { hidden_from_next: next } }], {
                            toastMessage: isHiddenFromNext
                              ? `“${folder.name}”已在“待办清单”中显示`
                              : `“${folder.name}”已不在“待办清单”中显示`,
                          });
                        }}
                        className="w-full flex items-center justify-between px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <EyeOff size={15} />
                          <span>不在“待办清单”显示</span>
                        </span>
                        {isHiddenFromNext && <Check size={14} style={{ color: 'var(--primary)' }} />}
                      </button>
                      <div className="my-1 border-t" style={{ borderColor: 'var(--outline-variant)' }} />
                      <button
                        type="button"
                        onClick={async () => {
                          setMoreMenuOpen(false);
                          const parent = folder.parent_id;
                          await mutate([{ op: 'folder.delete', id: folder.id }]);
                          openFolder(parent);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[var(--hover-tint)] cursor-pointer"
                        style={{ color: 'var(--error)' }}
                      >
                        <Trash2 size={15} />
                        <span>删除文件夹</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 文件夹描述（非根目录） */}
      {folder && (editingDesc || folder.description) && (
        <div>
          {editingDesc ? (
            <div className="space-y-2">
              <textarea
                autoFocus
                rows={3}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                placeholder="添加文件夹背景说明，支持 Markdown..."
                className="w-full px-3.5 py-2.5 rounded-xl text-sm border outline-none"
                style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDesc(false)}
                  className="text-xs px-3 py-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await mutate([{ op: 'folder.update', id: folder.id, description: descDraft.trim() }]);
                    setEditingDesc(false);
                  }}
                  className="text-xs font-medium px-4 py-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                >
                  保存描述
                </button>
              </div>
            </div>
          ) : (
            <p
              onClick={() => {
                setDescDraft(folder.description ?? '');
                setEditingDesc(true);
              }}
              className="text-sm leading-relaxed cursor-pointer hover:opacity-80"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              {folder.description}
            </p>
          )}
        </div>
      )}

      {/* 快速添加栏 */}
      {!batchMode && (
        <QuickAddBar
          defaultFolderId={activeFolderId}
          placeholder={`添加到“${folder ? folder.name : '根目录'}”（支持自然语言时间与 #标签）`}
        />
      )}

      {/* 子文件夹列表（支持就地展开） */}
      {childFolders.length > 0 && (
        <div className="nub-card nub-glass-card overflow-hidden divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
          {childFolders.map((cf) => renderSubfolderTree(cf, 0))}
        </div>
      )}

      {/* 待办事项列表（全新直观流程阶梯 + 悬停聚焦关系胶囊，取代晦涩旧地铁轨） */}
      {pendingTasks.length === 0 && childFolders.length === 0 ? (
        <div className="py-16 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
          此文件夹暂无待办事项。可在上方输入添加，或点击右上角“关系图”自由编排依赖。
        </div>
      ) : pendingTasks.length > 0 ? (
        <div className="space-y-4">
          {/* 存在依赖关系时，展示直观的流程工具微条 */}
          {flowInfo.hasAnyDep && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="inline-flex items-center gap-2 text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                <GitBranch size={13} style={{ color: 'var(--primary)' }} />
                <span>悬停事项可高亮其前后置依赖，点击标签快速跳转</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStageGrouped((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1 rounded-full cursor-pointer transition-colors"
                  style={{
                    background: stageGrouped ? 'var(--secondary-container)' : 'var(--surface-container)',
                    color: stageGrouped ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
                  }}
                >
                  <Layers size={12} />
                  <span>{stageGrouped ? '流程阶梯视图' : '平铺列表视图'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFolderDisplayMode('graph')}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1 rounded-full cursor-pointer hover:brightness-95"
                  style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                >
                  <span>进入自由关系图</span>
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>
          )}

          {(() => {
            const renderTaskWithFlow = (t: Task) => {
              const preds = flowInfo.predsMap.get(t.id) ?? [];
              const succs = flowInfo.succsMap.get(t.id) ?? [];
              const isFocused = hoveredTaskId === t.id;
              const isPred = hoveredPredecessors.has(t.id);
              const isSucc = hoveredSuccessors.has(t.id);
              const dimmed = Boolean(hoveredTaskId && !isFocused && !isPred && !isSucc);
              const st = board.status(t);

              const accentBorder = isPred
                ? 'var(--warn)'
                : isSucc || isFocused
                  ? 'var(--primary)'
                  : preds.length > 0 || succs.length > 0
                    ? st === 'ready'
                      ? 'color-mix(in srgb, var(--primary) 55%, transparent)'
                      : 'var(--outline-variant)'
                    : 'transparent';

              return (
                <div
                  key={t.id}
                  onMouseEnter={() => {
                    if (preds.length > 0 || succs.length > 0) setHoveredTaskId(t.id);
                  }}
                  onMouseLeave={() => setHoveredTaskId((cur) => (cur === t.id ? null : cur))}
                  className="relative transition-all duration-150"
                  style={{
                    opacity: dimmed ? 0.45 : 1,
                    background: isPred
                      ? 'color-mix(in srgb, var(--warn) 7%, transparent)'
                      : isSucc
                        ? 'color-mix(in srgb, var(--primary) 7%, transparent)'
                        : undefined,
                  }}
                >
                  {/* 左侧极简状态发光指示条 */}
                  <span
                    className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full transition-colors"
                    style={{ background: accentBorder }}
                  />

                  <TaskRow
                    task={t}
                    draggable
                    onDragStart={(_, task) => setDraggingTaskId(task.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(_, target) => handleTaskDrop(target)}
                  />

                  {/* 直观可读的前后置关系胶囊（彻底替代晦涩线条） */}
                  {(preds.length > 0 || succs.length > 0) && (
                    <div className="flex items-center flex-wrap gap-1.5 pl-12 pr-4 pb-2.5 -mt-1">
                      {preds.map((p) => (
                        <button
                          key={`p-${p.id}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTaskId(p.id);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full cursor-pointer transition-colors hover:brightness-95"
                          style={{
                            background: 'color-mix(in srgb, var(--warn) 11%, var(--surface-container))',
                            color: 'var(--warn)',
                          }}
                        >
                          <span>需先完成</span>
                          <span className="font-mono opacity-80">#{p.number}</span>
                          <span className="max-w-[140px] truncate font-medium">{p.title}</span>
                        </button>
                      ))}
                      {succs.map((s) => (
                        <button
                          key={`s-${s.id}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTaskId(s.id);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full cursor-pointer transition-colors hover:brightness-95"
                          style={{
                            background: 'color-mix(in srgb, var(--primary) 11%, var(--surface-container))',
                            color: 'var(--primary)',
                          }}
                        >
                          <span>解锁</span>
                          <ArrowRight size={10} />
                          <span className="font-mono opacity-80">#{s.number}</span>
                          <span className="max-w-[140px] truncate font-medium">{s.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            };

            // 若开启流程阶梯视图且存在依赖链，则按执行阶段清晰分层展示
            if (flowInfo.hasAnyDep && stageGrouped) {
              return (
                <div className="space-y-3.5">
                  {flowInfo.orderedStages.map(([stageIdx, stageTasks]) => (
                    <div key={`stage-${stageIdx}`} className="space-y-1.5">
                      <div className="flex items-center gap-2 px-1">
                        <span
                          className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[11px] font-bold tabular-nums"
                          style={{
                            background: stageIdx === 0 ? 'var(--primary)' : 'var(--surface-container)',
                            color: stageIdx === 0 ? 'var(--on-primary)' : 'var(--on-surface-variant)',
                          }}
                        >
                          第 {stageIdx + 1} 阶段
                        </span>
                        <span className="text-xs font-medium" style={{ color: 'var(--on-surface-variant)' }}>
                          {stageIdx === 0
                            ? '当前起点 · 立即可执行'
                            : `等待第 ${stageIdx} 阶段完成后自动解锁`}
                        </span>
                        <span className="flex-1 h-px" style={{ background: 'color-mix(in srgb, var(--outline-variant) 50%, transparent)' }} />
                      </div>
                      <div
                        className="nub-card nub-glass-card overflow-hidden divide-y"
                        style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 35%, transparent)' }}
                      >
                        {stageTasks.map(renderTaskWithFlow)}
                      </div>
                    </div>
                  ))}

                  {flowInfo.standalone.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 px-1">
                        <span
                          className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[11px] font-semibold"
                          style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}
                        >
                          独立事项
                        </span>
                        <span className="flex-1 h-px" style={{ background: 'color-mix(in srgb, var(--outline-variant) 50%, transparent)' }} />
                      </div>
                      <div
                        className="nub-card nub-glass-card overflow-hidden divide-y"
                        style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 35%, transparent)' }}
                      >
                        {flowInfo.standalone.map(renderTaskWithFlow)}
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div
                className="nub-card nub-glass-card overflow-hidden divide-y"
                style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 35%, transparent)' }}
              >
                {pendingTasks.map(renderTaskWithFlow)}
              </div>
            );
          })()}
        </div>
      ) : null}

      {/* 折叠已完成区 */}
      {doneTasks.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowDoneSection((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--on-surface-variant)' }}
          >
            {showDoneSection ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <span>已完成 {doneTasks.length} 项</span>
          </button>
          {showDoneSection && (
            <div className="nub-card nub-glass-card overflow-hidden divide-y mt-1" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 35%, transparent)' }}>
              {doneTasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </div>
          )}
        </section>
      )}

      {/* 颜色与图标弹窗 */}
      {lookDialogOpen && folder && (
        <FolderLookDialog
          name={folder.name}
          initialColor={folder.color}
          initialIcon={folder.icon}
          onSave={(color, icon) => mutate([{ op: 'folder.update', id: folder.id, color, icon }])}
          onClose={() => setLookDialogOpen(false)}
        />
      )}

      {/* 新建子文件夹弹窗 */}
      {newSubOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={() => setNewSubOpen(false)}>
          <div
            className="w-full max-w-[380px] p-5 space-y-4 nub-animate-in"
            style={{ background: 'var(--group-bg)', borderRadius: 'var(--radius-dialog)', boxShadow: 'var(--shadow-3)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold">新建子文件夹</h3>
            <input
              autoFocus
              value={newSubName}
              onChange={(e) => setNewSubName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateSubfolder()}
              placeholder="输入文件夹名称（不能包含 /）"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border outline-none"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setNewSubOpen(false)} className="px-4 py-2 text-sm rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                取消
              </button>
              <button
                onClick={handleCreateSubfolder}
                className="px-5 py-2 text-sm font-medium rounded-full cursor-pointer"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI 整理文件夹建议弹窗 */}
      {tidyOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/35 p-4" onClick={() => setTidyOpen(false)}>
          <div
            className="w-full max-w-[480px] max-h-[80vh] flex flex-col nub-animate-in overflow-hidden"
            style={{ background: 'var(--group-bg)', borderRadius: 'var(--radius-dialog)', boxShadow: 'var(--shadow-3)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
              <div className="flex items-center gap-2 font-semibold">
                <Sparkles size={17} style={{ color: 'var(--primary)' }} />
                <span>AI 整理事项</span>
              </div>
              <button onClick={() => setTidyOpen(false)} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto nub-scroll">
              <div className="flex flex-wrap gap-1.5">
                {(snapshot.prefs.tidy_prompts ?? []).map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setTidyPrompt(p.text)}
                    className="text-xs px-3 py-1 rounded-full cursor-pointer"
                    style={{ background: 'var(--surface-container)', color: 'var(--on-surface)' }}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={tidyPrompt}
                onChange={(e) => setTidyPrompt(e.target.value)}
                placeholder="告诉 AI 如何整理当前文件夹（如：把逾期的改到今天、梳理先后依赖、润色标题）"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border outline-none"
                style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
              />
              {tidySuggestions && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                    建议清单（勾选采纳，共 {tidySuggestions.length} 条）
                  </div>
                  {tidySuggestions.map((s, idx) => (
                    <label
                      key={idx}
                      className="flex items-start gap-2.5 p-3 rounded-xl cursor-pointer text-sm"
                      style={{ background: 'var(--surface-low)' }}
                    >
                      <input
                        type="checkbox"
                        checked={tidySelected.has(idx)}
                        onChange={() =>
                          setTidySelected((prev) => {
                            const n = new Set(prev);
                            if (n.has(idx)) n.delete(idx);
                            else n.add(idx);
                            return n;
                          })
                        }
                        className="mt-1"
                      />
                      <div>
                        <div className="font-medium">
                          {s.kind === 'create'
                            ? `新建：${s.title}`
                            : s.kind === 'delete'
                              ? `删除事项`
                              : s.kind === 'update'
                                ? `修改：${s.title ?? s.task}`
                                : '样式调整'}
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--on-surface-variant)' }}>
                          {s.reason}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
              {tidySuggestions ? (
                <button
                  type="button"
                  onClick={applyTidySuggestions}
                  className="px-5 py-2 text-sm font-medium rounded-full cursor-pointer"
                  style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                >
                  应用选中建议 ({tidySelected.size})
                </button>
              ) : (
                <button
                  type="button"
                  disabled={tidyLoading || !tidyPrompt.trim()}
                  onClick={handleRunTidy}
                  className="px-5 py-2 text-sm font-medium rounded-full cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                >
                  {tidyLoading ? '正在整理…' : '开始整理'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
