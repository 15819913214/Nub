/**
 * 「接下来」工作台视图
 * 只展示前置已完且到达可做时间的立即可做事项；支持按要赶截止 5 组折叠或按文件夹分组、
 * 多维筛选（保存的筛选/标签/文件夹）、批量操作（含一键串联）与就地展开后续链
 */
import React, { useMemo, useState } from 'react';
import {
  Check, ChevronDown, ChevronRight, FolderTree, Link2, ListChecks,
  ListFilter, Plus, Sparkles, Trash2, X,
} from 'lucide-react';
import { type MutationOp } from '@nub/core';
import { useNub } from '../store/NubContext';
import { QuickAddBar } from '../components/QuickAddBar';
import { TaskRow } from '../components/TaskRow';

export const NextView: React.FC = () => {
  const {
    board,
    snapshot,
    nextFilter,
    setNextFilter,
    nextByFolder,
    setNextByFolder,
    batchMode,
    enterBatchMode,
    exitBatchMode,
    selectedBatchIds,
    setBatchIds,
    mutate,
    showToast,
    setQuickCaptureOpen,
  } = useNub();

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [saveFilterName, setSaveFilterName] = useState('');
  const [showSaveFilterInput, setShowSaveFilterInput] = useState(false);

  const tasks = useMemo(
    () =>
      board.nextTasks({
        folders: nextFilter.folders,
        tags: nextFilter.tags,
        badges: nextFilter.badges,
      }),
    [board, nextFilter]
  );

  const groups = useMemo(() => board.groupNextTasks(tasks, nextByFolder), [board, tasks, nextByFolder]);

  const activeFilterCount = nextFilter.folders.length + nextFilter.tags.length;

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const st of snapshot.prefs.tag_styles ?? []) s.add(st.name);
    for (const t of snapshot.tasks) for (const tg of t.tags ?? []) s.add(tg);
    return [...s];
  }, [snapshot.prefs.tag_styles, snapshot.tasks]);

  const handleBatchDone = async () => {
    const ids = [...selectedBatchIds];
    if (ids.length === 0) return;
    await mutate(
      ids.map((id) => ({ op: 'task.update', id, done: true })),
      { toastMessage: `已完成 ${ids.length} 项` }
    );
    exitBatchMode();
  };

  const handleBatchChain = async () => {
    const ordered = tasks.filter((t) => selectedBatchIds.has(t.id));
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

  const handleBatchDelete = async () => {
    const ids = [...selectedBatchIds];
    if (ids.length === 0) return;
    await mutate(
      ids.map((id) => ({ op: 'task.delete', id })),
      { toastMessage: `已删除 ${ids.length} 项` }
    );
    exitBatchMode();
  };

  const todayFormatted = (() => {
    const d = new Date();
    const wds = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return `${d.getMonth() + 1}月${d.getDate()}日 ${wds[d.getDay()]}`;
  })();

  const filterBadgeLabel = (() => {
    if (activeFilterCount === 0) return '';
    const matchedSaved = (snapshot.prefs.filters ?? []).find(
      (f) =>
        JSON.stringify(f.folders ?? []) === JSON.stringify(nextFilter.folders) &&
        JSON.stringify(f.tags ?? []) === JSON.stringify(nextFilter.tags)
    );
    if (matchedSaved) return matchedSaved.name;
    const parts = [
      ...nextFilter.folders.map((fid) => (fid === '__root__' ? '根目录' : board.folder(fid)?.name ?? '')),
      ...nextFilter.tags.map((tg) => `#${tg}`),
    ].filter(Boolean);
    return parts.length <= 2 ? parts.join('、') : `${parts.length} 项筛选`;
  })();

  return (
    <div className="max-w-[780px] mx-auto px-4 md:px-7 py-5 space-y-4">
      {/* 顶栏或批量操作栏 */}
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
                selectedBatchIds.size === tasks.length ? setBatchIds([]) : setBatchIds(tasks.map((t) => t.id))
              }
              className="text-xs px-2.5 py-1 rounded-full hover:bg-black/10 cursor-pointer"
            >
              {selectedBatchIds.size === tasks.length ? '全不选' : '全选'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={selectedBatchIds.size === 0}
              onClick={handleBatchDone}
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
              onClick={handleBatchDelete}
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
        <div className="flex items-end justify-between gap-3 pt-1">
          <div>
            <div className="inline-flex items-center gap-2 mb-1.5">
              <span
                className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full tabular-nums tracking-wide"
                style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}
              >
                {todayFormatted}
              </span>
              <span className="text-[11px] font-medium tabular-nums" style={{ color: 'var(--primary)' }}>
                {tasks.length} 项当下可做
              </span>
            </div>
            <h1 className="text-[32px] font-extrabold leading-none tracking-[-0.03em]">待办清单</h1>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title="Alt + Space 极速记录与 AI 拆解"
              onClick={() => setQuickCaptureOpen(true)}
              className="nub-btn-glass w-9 h-9 rounded-xl"
              style={{ color: 'var(--primary)' }}
            >
              <Sparkles size={15} />
            </button>

            <button
              type="button"
              title="筛选"
              onClick={() => setFilterOpen(true)}
              className="nub-btn-glass h-9 px-3 rounded-xl text-xs font-medium"
              style={{
                background: activeFilterCount > 0 ? 'var(--secondary-container)' : undefined,
                color: activeFilterCount > 0 ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
              }}
            >
              <ListFilter size={15} />
              {activeFilterCount > 0 && <span className="max-w-[120px] truncate">{filterBadgeLabel}</span>}
            </button>

            <button
              type="button"
              title="按文件夹分组"
              onClick={() => setNextByFolder(!nextByFolder)}
              className="nub-btn-glass w-9 h-9 rounded-xl"
              style={{
                background: nextByFolder ? 'var(--secondary-container)' : undefined,
                color: nextByFolder ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
              }}
            >
              <FolderTree size={15} />
            </button>

            <button
              type="button"
              title="批量操作"
              onClick={() => enterBatchMode()}
              className="nub-btn-glass w-9 h-9 rounded-xl"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              <ListChecks size={15} />
            </button>
          </div>
        </div>
      )}

      {/* 快速添加栏 */}
      {!batchMode && <QuickAddBar showFolderPicker />}

      {/* 分组列表 */}
      {groups.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <p className="text-sm" style={{ color: 'var(--on-surface-variant)' }}>
            {activeFilterCount > 0
              ? '暂无符合当前筛选的可做事项。'
              : '暂无可做事项。可在上方输入添加，或在文件夹中解除前置依赖。'}
          </p>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => setNextFilter({ folders: [], tags: [], badges: {} })}
              className="text-sm font-medium px-4 py-1.5 rounded-full cursor-pointer"
              style={{ color: 'var(--primary)', background: 'var(--primary-container)' }}
            >
              查看全部
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const isCollapsed = Boolean(collapsed[g.key]);
            return (
              <section key={g.key}>
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [g.key]: !prev[g.key] }))}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-[13px] font-semibold cursor-pointer rounded-lg hover:bg-[var(--hover-tint)]"
                  style={{ color: g.urgent ? 'var(--error)' : 'var(--on-surface-variant)' }}
                >
                  <span className="flex items-center gap-1.5">
                    <span>{g.label}</span>
                    {isCollapsed && <span className="font-normal opacity-80">{g.tasks.length} 项</span>}
                  </span>
                  {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                </button>

                {!isCollapsed && (
                  <div className="nub-card nub-glass-card overflow-hidden divide-y mt-1" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 40%, transparent)' }}>
                    {g.tasks.map((t) => (
                      <TaskRow
                        key={t.id}
                        task={t}
                        showFolderPath={!nextByFolder}
                        showProgress
                        allowExpandDownstream
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* 多维筛选弹窗 */}
      {filterOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => setFilterOpen(false)}
        >
          <div
            className="w-full max-w-[420px] max-h-[80vh] flex flex-col nub-animate-in overflow-hidden"
            style={{
              background: 'var(--group-bg)',
              borderRadius: 'var(--radius-dialog)',
              boxShadow: 'var(--shadow-3)',
              border: '1px solid var(--outline-variant)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
              <h3 className="text-base font-semibold">筛选“待办清单”</h3>
              <button onClick={() => setFilterOpen(false)} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto nub-scroll">
              {/* 保存的筛选胶囊 */}
              <div>
                <div className="text-xs font-semibold mb-2" style={{ color: 'var(--on-surface-variant)' }}>
                  快捷筛选
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNextFilter({ folders: [], tags: [], badges: {} })}
                    className="text-xs px-3 py-1.5 rounded-full cursor-pointer font-medium"
                    style={{
                      background: activeFilterCount === 0 ? 'var(--primary)' : 'var(--surface-container)',
                      color: activeFilterCount === 0 ? 'var(--on-primary)' : 'var(--on-surface)',
                    }}
                  >
                    全部
                  </button>
                  {(snapshot.prefs.filters ?? []).map((sf) => (
                    <button
                      key={sf.name}
                      type="button"
                      onClick={() =>
                        setNextFilter({
                          folders: sf.folders ?? [],
                          tags: sf.tags ?? [],
                          badges: sf.badges ?? {},
                        })
                      }
                      className="text-xs px-3 py-1.5 rounded-full cursor-pointer"
                      style={{ background: 'var(--surface-container)', color: 'var(--on-surface)' }}
                    >
                      {sf.name}
                    </button>
                  ))}
                  {activeFilterCount > 0 && !showSaveFilterInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setSaveFilterName(filterBadgeLabel);
                        setShowSaveFilterInput(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full cursor-pointer"
                      style={{ color: 'var(--primary)', background: 'var(--primary-container)' }}
                    >
                      <Plus size={12} />
                      保存当前筛选
                    </button>
                  )}
                </div>
                {showSaveFilterInput && (
                  <div className="flex items-center gap-2 mt-2">
                    <input
                      type="text"
                      value={saveFilterName}
                      onChange={(e) => setSaveFilterName(e.target.value)}
                      placeholder="筛选名称"
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border outline-none"
                      style={{ borderColor: 'var(--outline-variant)', background: 'var(--surface-low)' }}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const name = saveFilterName.trim();
                        if (!name) return;
                        const existing = (snapshot.prefs.filters ?? []).filter((f) => f.name !== name);
                        await mutate(
                          [
                            {
                              op: 'prefs.set',
                              prefs: {
                                filters: [...existing, { name, folders: nextFilter.folders, tags: nextFilter.tags }],
                              },
                            },
                          ],
                          { toastMessage: `已保存筛选“${name}”` }
                        );
                        setShowSaveFilterInput(false);
                      }}
                      className="text-xs px-3 py-1.5 rounded-lg cursor-pointer font-medium"
                      style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    >
                      保存
                    </button>
                  </div>
                )}
              </div>

              {/* 按标签 */}
              {allTags.length > 0 && (
                <div>
                  <div className="text-xs font-semibold mb-2" style={{ color: 'var(--on-surface-variant)' }}>
                    标签
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {allTags.map((tg) => {
                      const active = nextFilter.tags.includes(tg);
                      return (
                        <button
                          key={tg}
                          type="button"
                          onClick={() =>
                            setNextFilter({
                              ...nextFilter,
                              tags: active ? nextFilter.tags.filter((x) => x !== tg) : [...nextFilter.tags, tg],
                            })
                          }
                          className="text-xs px-3 py-1.5 rounded-lg cursor-pointer transition-colors"
                          style={{
                            background: active ? 'var(--secondary-container)' : 'var(--surface-container)',
                            color: active ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                          }}
                        >
                          #{tg}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 按文件夹 */}
              <div>
                <div className="text-xs font-semibold mb-2" style={{ color: 'var(--on-surface-variant)' }}>
                  文件夹
                </div>
                <div className="space-y-1">
                  {[{ id: '__root__', label: '根目录' }, ...snapshot.folders.map((f) => ({ id: f.id, label: board.folderPath(f.id) }))].map(
                    (f) => {
                      const active = nextFilter.folders.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            setNextFilter({
                              ...nextFilter,
                              folders: active ? nextFilter.folders.filter((x) => x !== f.id) : [...nextFilter.folders, f.id],
                            })
                          }
                          className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm hover:bg-[var(--hover-tint)] cursor-pointer"
                        >
                          <span className="truncate">{f.label}</span>
                          <span
                            className="w-4 h-4 rounded border flex items-center justify-center"
                            style={{
                              background: active ? 'var(--primary)' : 'transparent',
                              borderColor: active ? 'var(--primary)' : 'var(--outline)',
                              color: 'var(--on-primary)',
                            }}
                          >
                            {active && <Check size={11} strokeWidth={3} />}
                          </span>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
