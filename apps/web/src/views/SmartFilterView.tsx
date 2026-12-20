/**
 * 自定义智能筛选清单与“今日焦点”动态视图
 * - 支持按组合条件（重要程度 + 截止天数范围 + 含逾期 + #标签 + 文件夹 + 仅当前可做）动态匹配任务
 * - 支持保存、编辑、删除自定义智能清单
 * - 一键生成桌面“今日焦点”或任意智能筛选聚合便签，内容随任务状态实时动态刷新
 */
import React, { useMemo, useState } from 'react';
import {
  Filter,
  Flame,
  Pin,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  BUILTIN_TODAY_FOCUS_ID,
  matchSmartFilter,
  newId,
  type SavedFilter,
  type TaskPriority,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { TaskRow } from '../components/TaskRow';

const DUE_WINDOW_OPTIONS: Array<{ val: number | null; label: string }> = [
  { val: null, label: '不限时间' },
  { val: 0, label: '今天内' },
  { val: 3, label: '3 天内' },
  { val: 7, label: '7 天内' },
  { val: 14, label: '14 天内' },
];

export const SmartFilterView: React.FC = () => {
  const {
    board,
    snapshot,
    smartFilters,
    activeSmartFilterId,
    openSmartFilter,
    saveSmartFilter,
    deleteSmartFilter,
    pinToSticky,
  } = useNub();

  const currentFilter =
    smartFilters.find((f) => f.id === activeSmartFilterId) ?? smartFilters[0];

  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<SavedFilter>(() => ({
    id: newId(),
    name: '',
    priorities: ['high'],
    dueWithinDays: 3,
    includeOverdue: true,
    tags: [],
    folders: [],
    onlyReady: false,
  }));

  const allTagNames = useMemo(() => {
    const s = new Set<string>();
    for (const st of snapshot.prefs.tag_styles ?? []) s.add(st.name);
    for (const t of snapshot.tasks) {
      for (const tg of t.tags ?? []) s.add(tg);
    }
    return [...s];
  }, [snapshot.prefs.tag_styles, snapshot.tasks]);

  const matchedTasks = useMemo(() => {
    if (!currentFilter) return [];
    return snapshot.tasks
      .filter((t) => t.done_at === null && matchSmartFilter(t, currentFilter, board))
      .sort((a, b) => {
        const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
        const ap = a.priority ? rank[a.priority] : 3;
        const bp = b.priority ? rank[b.priority] : 3;
        if (ap !== bp) return ap - bp;
        const ad = a.due?.date ?? '9999-99-99';
        const bd = b.due?.date ?? '9999-99-99';
        if (ad !== bd) return ad < bd ? -1 : 1;
        return a.created_at - b.created_at;
      });
  }, [snapshot.tasks, currentFilter, board]);

  const openCreateModal = () => {
    setDraft({
      id: newId(),
      name: '',
      priorities: ['high'],
      dueWithinDays: 3,
      includeOverdue: true,
      tags: [],
      folders: [],
      onlyReady: false,
    });
    setEditorOpen(true);
  };

  const openEditCurrent = () => {
    if (!currentFilter) return;
    setDraft({
      ...currentFilter,
      priorities: [...(currentFilter.priorities ?? [])],
      tags: [...(currentFilter.tags ?? [])],
      folders: [...(currentFilter.folders ?? [])],
    });
    setEditorOpen(true);
  };

  const togglePriority = (p: TaskPriority) => {
    setDraft((prev) => {
      const cur = prev.priorities ?? [];
      const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
      return { ...prev, priorities: next };
    });
  };

  const toggleTag = (tg: string) => {
    setDraft((prev) => {
      const cur = prev.tags ?? [];
      const next = cur.includes(tg) ? cur.filter((x) => x !== tg) : [...cur, tg];
      return { ...prev, tags: next };
    });
  };

  const toggleFolder = (fid: string) => {
    setDraft((prev) => {
      const cur = prev.folders ?? [];
      const next = cur.includes(fid) ? cur.filter((x) => x !== fid) : [...cur, fid];
      return { ...prev, folders: next };
    });
  };

  const handleSave = async () => {
    const saved = await saveSmartFilter(draft);
    setEditorOpen(false);
    if (saved.id) openSmartFilter(saved.id);
  };

  const handlePinDesktop = () => {
    if (!currentFilter) return;
    pinToSticky({
      kind: 'smart',
      targetId: currentFilter.id ?? BUILTIN_TODAY_FOCUS_ID,
      title: currentFilter.name,
      openDesktopWindow: true,
    });
  };

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-7 py-5 space-y-4">
      {/* 顶栏：智能清单切换 + 新建 + 一键生成桌面聚合便签 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--primary-container)', color: 'var(--primary)' }}
          >
            {currentFilter?.id === BUILTIN_TODAY_FOCUS_ID ? <Flame size={18} /> : <Filter size={18} />}
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold truncate">{currentFilter?.name ?? '今日焦点'}</h1>
            <div className="flex items-center flex-wrap gap-1.5 mt-0.5 text-[11px]" style={{ color: 'var(--on-surface-variant)' }}>
              {currentFilter?.priorities?.length ? (
                <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--surface-container)' }}>
                  重要度：{currentFilter.priorities.map((p) => (p === 'high' ? '高' : p === 'medium' ? '中' : '低')).join('/')}
                </span>
              ) : null}
              {currentFilter?.dueWithinDays !== undefined && currentFilter?.dueWithinDays !== null && (
                <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--surface-container)' }}>
                  {currentFilter.dueWithinDays === 0 ? '今天内' : `${currentFilter.dueWithinDays} 天内`}
                </span>
              )}
              {currentFilter?.tags?.map((tg) => (
                <span key={tg} className="px-2 py-0.5 rounded-full" style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
                  #{tg}
                </span>
              ))}
              {currentFilter?.folders?.map((fid) => (
                <span key={fid} className="px-2 py-0.5 rounded-full" style={{ background: 'var(--surface-container)' }}>
                  @{board.folder(fid)?.name ?? '文件夹'}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            data-pin-smart-sticky="true"
            onClick={handlePinDesktop}
            className="nub-btn-prism h-9 px-3.5 text-xs font-semibold"
          >
            <Pin size={13} />
            <span>生成桌面便签</span>
          </button>
          <button
            type="button"
            data-smart-edit-btn="true"
            onClick={openEditCurrent}
            className="nub-btn-glass h-9 px-3 text-xs font-medium"
          >
            编辑条件
          </button>
          <button
            type="button"
            data-smart-new-btn="true"
            onClick={openCreateModal}
            className="nub-btn-glass h-9 px-3 text-xs font-medium"
          >
            <Plus size={13} />
            <span>新建筛选</span>
          </button>
          {currentFilter?.id && currentFilter.id !== BUILTIN_TODAY_FOCUS_ID && (
            <button
              type="button"
              onClick={() => void deleteSmartFilter(currentFilter.id!)}
              className="nub-btn-glass w-9 h-9"
              style={{ color: 'var(--error)' }}
              title="删除该智能清单"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 智能清单横向快捷切换条 */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {smartFilters.map((f) => {
          const active = f.id === currentFilter?.id;
          const cnt = snapshot.tasks.filter((t) => t.done_at === null && matchSmartFilter(t, f, board)).length;
          return (
            <button
              key={f.id}
              type="button"
              data-smart-tab={f.id}
              onClick={() => f.id && openSmartFilter(f.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-all border"
              style={{
                background: active ? 'var(--primary-container)' : 'var(--group-bg)',
                color: active ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                borderColor: active ? 'var(--primary)' : 'var(--outline-variant)',
              }}
            >
              {f.id === BUILTIN_TODAY_FOCUS_ID ? <Flame size={12} /> : <Filter size={12} />}
              <span>{f.name}</span>
              <span className="font-mono text-[10.5px] opacity-80">{cnt}</span>
            </button>
          );
        })}
      </div>

      {/* 匹配任务列表 */}
      <div className="nub-card nub-glass-card overflow-hidden">
        {matchedTasks.length === 0 ? (
          <div className="py-12 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
            暂无符合条件的待办事项
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 42%, transparent)' }}>
            {matchedTasks.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </div>
        )}
      </div>

      {/* 新建 / 编辑智能筛选条件弹层 */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(8, 14, 14, 0.36)', backdropFilter: 'blur(6px)' }}
          onClick={() => setEditorOpen(false)}
        >
          <div
            data-smart-filter-modal="true"
            className="nub-dialog-frame w-full max-w-[480px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-base">智能筛选条件</span>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold mb-1">清单名称</div>
                <input
                  data-smart-name-input="true"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="例如：本周高优工作"
                  className="w-full px-3 py-2 rounded-xl border outline-none text-sm"
                  style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                />
              </div>

              <div>
                <div className="font-semibold mb-1.5">重要程度（可多选，不选则不限）</div>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['high', '高重要'],
                      ['medium', '中重要'],
                      ['low', '低重要'],
                    ] as const
                  ).map(([val, label]) => {
                    const on = draft.priorities?.includes(val);
                    return (
                      <button
                        key={val}
                        type="button"
                        data-smart-prio={val}
                        onClick={() => togglePriority(val)}
                        className="px-3 py-1.5 rounded-xl font-medium cursor-pointer border"
                        style={{
                          background: on ? 'var(--primary-container)' : 'var(--surface-low)',
                          color: on ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                          borderColor: on ? 'var(--primary)' : 'var(--outline-variant)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="font-semibold mb-1.5">截止时间窗口</div>
                <div className="flex items-center flex-wrap gap-1.5">
                  {DUE_WINDOW_OPTIONS.map((opt) => {
                    const on = (draft.dueWithinDays ?? null) === opt.val;
                    return (
                      <button
                        key={String(opt.val)}
                        type="button"
                        data-smart-due={opt.val === null ? 'any' : String(opt.val)}
                        onClick={() => setDraft({ ...draft, dueWithinDays: opt.val })}
                        className="px-2.5 py-1.5 rounded-xl font-medium cursor-pointer border"
                        style={{
                          background: on ? 'var(--primary-container)' : 'var(--surface-low)',
                          color: on ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                          borderColor: on ? 'var(--primary)' : 'var(--outline-variant)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {allTagNames.length > 0 && (
                <div>
                  <div className="font-semibold mb-1.5">包含标签（AND 组合）</div>
                  <div className="flex items-center flex-wrap gap-1.5">
                    {allTagNames.map((tg) => {
                      const on = draft.tags?.includes(tg);
                      return (
                        <button
                          key={tg}
                          type="button"
                          data-smart-tag={tg}
                          onClick={() => toggleTag(tg)}
                          className="px-2.5 py-1 rounded-full font-medium cursor-pointer border"
                          style={{
                            background: on ? 'var(--primary-container)' : 'var(--surface-low)',
                            color: on ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                            borderColor: on ? 'var(--primary)' : 'var(--outline-variant)',
                          }}
                        >
                          #{tg}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {snapshot.folders.length > 0 && (
                <div>
                  <div className="font-semibold mb-1.5">限定文件夹</div>
                  <div className="flex items-center flex-wrap gap-1.5">
                    {snapshot.folders.map((f) => {
                      const on = draft.folders?.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => toggleFolder(f.id)}
                          className="px-2.5 py-1 rounded-xl font-medium cursor-pointer border"
                          style={{
                            background: on ? 'var(--primary-container)' : 'var(--surface-low)',
                            color: on ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                            borderColor: on ? 'var(--primary)' : 'var(--outline-variant)',
                          }}
                        >
                          {f.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.includeOverdue !== false}
                    onChange={(e) => setDraft({ ...draft, includeOverdue: e.target.checked })}
                    className="accent-[var(--primary)]"
                  />
                  <span>包含已逾期</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.onlyReady)}
                    onChange={(e) => setDraft({ ...draft, onlyReady: e.target.checked })}
                    className="accent-[var(--primary)]"
                  />
                  <span>仅显示当前可做</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="nub-btn-glass h-9 px-4 text-xs"
              >
                取消
              </button>
              <button
                type="button"
                data-smart-save-btn="true"
                onClick={() => void handleSave()}
                className="nub-btn-prism h-9 px-4 text-xs font-semibold"
              >
                <Save size={13} />
                <span>保存智能清单</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
