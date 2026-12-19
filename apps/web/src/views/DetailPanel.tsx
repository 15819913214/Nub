/**
 * 事项详情抽屉（宽屏右侧栏 / 窄屏抽屉）
 * 完整实现：面包屑移动与定位、状态与剩余/逾期/耗时提示、属性小标签行、
 * GFM Markdown 清单实时勾选与格式工具栏、附件预览、前置/后续依赖搜索与新建连线、完成记录弹窗与全部底部操作
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRight, Ban, Bell, CalendarCheck, Check, CheckCheck, Clock, Copy,
  FileText, GitMerge, Hourglass, List, ListOrdered, ListTodo, Paperclip,
  Pause, Play, Plus, Repeat, RotateCcw, SkipForward, Tag, Trash2, Users, X,
} from 'lucide-react';
import { formatRepeatRule, newId, type Task } from '@nub/core';
import { useNub } from '../store/NubContext';
import { FolderIcon } from '../components/FolderIcon';
import { DateRemindDialog } from '../components/DateRemindDialog';
import { formatShortDue } from '../components/TaskRow';

export const DetailPanel: React.FC<{ taskId?: string | null }> = ({ taskId }) => {
  const {
    board,
    snapshot,
    selectedTaskId,
    setSelectedTaskId,
    mutate,
    openFolder,
    showToast,
  } = useNub();

  const effectiveTaskId = taskId ?? selectedTaskId;
  const task = effectiveTaskId ? board.task(effectiveTaskId) : undefined;
  const [titleDraft, setTitleDraft] = useState('');
  const [descEditing, setDescEditing] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [dateDialogTab, setDateDialogTab] = useState<'due' | 'from' | 'start' | null>(null);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [depPickerMode, setDepPickerMode] = useState<'before' | 'after' | null>(null);
  const [depSearch, setDepSearch] = useState('');
  const [recordsOpen, setRecordsOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (task) {
      setTitleDraft(task.title);
      setDescDraft(task.description);
      setDescEditing(false);
    }
  }, [task?.id]);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const st of snapshot.prefs.tag_styles ?? []) s.add(st.name);
    for (const t of snapshot.tasks) for (const tg of t.tags ?? []) s.add(tg);
    return [...s];
  }, [snapshot.prefs.tag_styles, snapshot.tasks]);

  const depCandidates = useMemo(() => {
    if (!depPickerMode || !task) return [];
    const existing = new Set([task.id, ...(board.beforeMap.get(task.id) ?? []), ...(board.afterMap.get(task.id) ?? [])]);
    const kw = depSearch.trim().toLowerCase();
    return snapshot.tasks
      .filter((t) => !existing.has(t.id) && (!kw || t.title.toLowerCase().includes(kw) || `#${t.number}` === kw))
      .slice(0, 30);
  }, [depPickerMode, depSearch, snapshot.tasks, task, board]);

  if (!task) return null;

  const status = board.status(task);
  const prereqs = (board.beforeMap.get(task.id) ?? []).map((id) => board.task(id)).filter((x): x is Task => Boolean(x));
  const afters = (board.afterMap.get(task.id) ?? []).map((id) => board.task(id)).filter((x): x is Task => Boolean(x));
  const attachments = snapshot.attachments.filter((a) => a.task_id === task.id);
  const completions = snapshot.completions
    .filter((c) => c.task_id === task.id && !c.deleted)
    .sort((a, b) => (b.done_on > a.done_on ? 1 : -1));
  const folderObj = board.folder(task.folder_id);
  const effDue = board.effectiveDue(task.id);

  const statusBadge = {
    ready: { label: '可做', bg: 'var(--primary-container)', color: 'var(--on-primary-container)' },
    waiting: { label: '等待中', bg: 'var(--surface-highest)', color: 'var(--on-surface-variant)' },
    paused: { label: '已暂停', bg: 'var(--surface-highest)', color: 'var(--outline)' },
    done: { label: '已完成', bg: 'var(--surface-highest)', color: 'var(--primary)' },
    dropped: { label: '已放弃', bg: 'var(--surface-highest)', color: 'var(--outline)' },
  }[status];

  const saveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(task.title);
      return;
    }
    if (trimmed !== task.title) {
      await mutate([{ op: 'task.update', id: task.id, title: trimmed }], { silent: true });
    }
  };

  const saveDescription = async () => {
    setDescEditing(false);
    if (descDraft !== task.description) {
      await mutate([{ op: 'task.update', id: task.id, description: descDraft }], { silent: true });
    }
  };

  const insertMarkdownPrefix = (prefix: string) => {
    setDescDraft((prev) => (prev ? `${prev}\n${prefix}` : prefix));
  };

  const toggleChecklistLine = async (lineIdx: number) => {
    const lines = task.description.split('\n');
    let curCheck = 0;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*[-*+]\s+\[[ xX]\]/.test(lines[i])) {
        if (curCheck === lineIdx) {
          lines[i] = lines[i].includes('[x]') || lines[i].includes('[X]')
            ? lines[i].replace(/\[[xX]\]/, '[ ]')
            : lines[i].replace('[ ]', '[x]');
          await mutate([{ op: 'task.update', id: task.id, description: lines.join('\n') }], { silent: true });
          return;
        }
        curCheck++;
      }
    }
  };

  const handleUploadAttachments = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      if (f.size > 20 * 1024 * 1024) {
        showToast({ message: `“${f.name}”超过 20 MB 限制`, error: true });
        continue;
      }
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(f);
      });
      await mutate(
        [{ op: 'attachment.add', id: newId(), task_id: task.id, name: f.name, type: f.type, size: f.size, data_url: dataUrl }],
        { toastMessage: `已添加附件“${f.name}”` }
      );
    }
  };

  let checkboxCounter = 0;

  return (
    <aside
      className="h-full flex flex-col border-l overflow-hidden"
      style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
    >
      {/* 路径与编号顶栏 */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => setFolderPickerOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-lg hover:bg-[var(--hover-tint)] truncate cursor-pointer"
            style={{ color: 'var(--on-surface-variant)' }}
          >
            <FolderIcon icon={folderObj?.icon} color={folderObj?.color} size={14} />
            <span className="truncate">{board.folderPath(task.folder_id)}</span>
          </button>
          <button
            type="button"
            title="在文件夹中显示"
            onClick={() => openFolder(task.folder_id, { highlightTaskId: task.id })}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
            style={{ color: 'var(--on-surface-variant)' }}
          >
            <ArrowUpRight size={15} />
          </button>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--outline)' }}>
            #{task.number}
          </span>
          <button
            type="button"
            onClick={() => setSelectedTaskId(null)}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* 移动文件夹下拉 */}
      {folderPickerOpen && (
        <div className="px-4 py-2 border-b space-y-1 max-h-48 overflow-y-auto nub-scroll" style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}>
          <div className="text-[11px] font-semibold mb-1" style={{ color: 'var(--on-surface-variant)' }}>
            移动到文件夹
          </div>
          {[{ id: null, label: '根目录' }, ...snapshot.folders.map((f) => ({ id: f.id, label: board.folderPath(f.id) }))].map(
            (opt) => (
              <button
                key={opt.id ?? 'root'}
                type="button"
                onClick={async () => {
                  setFolderPickerOpen(false);
                  if (opt.id !== task.folder_id) {
                    await mutate([{ op: 'task.update', id: task.id, folder_id: opt.id }], {
                      toastMessage: `已移至“${opt.label}”`,
                    });
                  }
                }}
                className="w-full text-left px-2.5 py-1.5 text-xs rounded-lg hover:bg-[var(--hover-tint)] flex items-center justify-between cursor-pointer"
              >
                <span>{opt.label}</span>
                {opt.id === task.folder_id && <Check size={13} style={{ color: 'var(--primary)' }} />}
              </button>
            )
          )}
        </div>
      )}

      {/* 主体滚动区 */}
      <div className="flex-1 overflow-y-auto nub-scroll p-5 space-y-5">
        {/* 标题与状态 */}
        <div className="space-y-2.5">
          <div className="flex items-start gap-2.5">
            <button
              type="button"
              onClick={() =>
                mutate([{ op: 'task.update', id: task.id, done: status !== 'done' && status !== 'dropped' }])
              }
              className="mt-1 w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer"
              style={{
                borderColor: status === 'waiting' ? 'var(--rail)' : 'var(--primary)',
                borderStyle: status === 'waiting' ? 'dashed' : 'solid',
                background: status === 'done' ? 'var(--primary)' : status === 'dropped' ? 'var(--outline)' : 'transparent',
                color: '#fff',
              }}
            >
              {status === 'done' && <Check size={13} strokeWidth={2.8} />}
              {status === 'dropped' && <X size={13} />}
            </button>
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setTitleDraft(task.title);
              }}
              className={`flex-1 bg-transparent text-[20px] font-semibold leading-snug outline-none ${
                status === 'done' || status === 'dropped' ? 'line-through opacity-60' : ''
              }`}
            />
          </div>

          <div className="flex items-center flex-wrap gap-2 text-xs pl-8">
            <span
              className="px-2 py-0.5 rounded-md font-medium"
              style={{ background: statusBadge.bg, color: statusBadge.color }}
            >
              {statusBadge.label}
            </span>
            {/* 重要程度标记（供单日时间轴智能排序使用） */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg" style={{ background: 'var(--surface-container)' }}>
              {[
                { id: null, label: '无标记', color: 'var(--on-surface-variant)' },
                { id: 'high' as const, label: '高重要', color: 'var(--error)' },
                { id: 'medium' as const, label: '中重要', color: 'var(--warn)' },
                { id: 'low' as const, label: '低', color: 'var(--primary)' },
              ].map((p) => {
                const active = (task.priority ?? null) === p.id;
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => mutate([{ op: 'task.update', id: task.id, priority: p.id }], { silent: true })}
                    className="px-1.5 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--seg-on)' : 'transparent',
                      color: active ? p.color : 'var(--on-surface-variant)',
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            {status === 'waiting' && board.waitingOnCount(task.id) > 0 && (
              <span style={{ color: 'var(--on-surface-variant)' }}>
                尚有 {board.waitingOnCount(task.id)} 项前置未完成
              </span>
            )}
            {status === 'waiting' && task.start && board.isBeforeStart(task) && (
              <span style={{ color: 'var(--on-surface-variant)' }}>
                {task.start} {task.start_time ?? ''} 起可做
              </span>
            )}
            {effDue?.laterThanDownstream && (
              <span style={{ color: 'var(--warn)' }}>
                晚于后续“{effDue.laterThanDownstream.task.title}”（{effDue.laterThanDownstream.date}）
              </span>
            )}
          </div>
        </div>

        {/* 属性小标签行 */}
        <div className="flex items-center flex-wrap gap-1.5">
          {task.due ? (
            <button
              type="button"
              onClick={() => setDateDialogTab('due')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
              style={{
                background: board.isOverdue(task) ? 'var(--error-container)' : 'var(--primary-container)',
                color: board.isOverdue(task) ? 'var(--error)' : 'var(--on-primary-container)',
              }}
            >
              {task.due.repeat ? <Repeat size={13} /> : <Clock size={13} />}
              <span>
                {formatShortDue(task.due.date, task.due.time, board.today, {
                  fromDate: task.due.from?.date,
                  fromTime: task.due.from?.time,
                })}
                {task.due.repeat ? ` · ${formatRepeatRule(task.due.repeat, task.due.date)}` : ''}
              </span>
            </button>
          ) : task.due_after ? (
            <button
              type="button"
              onClick={() => setDateDialogTab('due')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
            >
              <Clock size={13} />
              <span>前置完成后 {task.due_after.days} 天内</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDateDialogTab('due')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border cursor-pointer hover:bg-[var(--hover-tint)]"
              style={{ borderColor: 'var(--outline-variant)', color: 'var(--on-surface-variant)' }}
            >
              <Clock size={13} />
              <span>截止时间</span>
            </button>
          )}

          {task.start && (
            <button
              type="button"
              onClick={() => setDateDialogTab('start')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
            >
              <Hourglass size={12} />
              <span>{task.start}起可做</span>
            </button>
          )}

          {(task.due?.reminders?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setDateDialogTab('due')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
              style={{ background: 'var(--surface-highest)', color: 'var(--on-surface-variant)' }}
            >
              <Bell size={12} />
              <span>{task.due!.reminders!.length} 个提醒</span>
            </button>
          )}

          {(task.tags ?? []).map((tg) => (
            <button
              key={tg}
              type="button"
              onClick={() => setTagPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
              style={{ background: 'var(--surface-highest)', color: 'var(--on-surface)' }}
            >
              <span>#{tg}</span>
            </button>
          ))}

          <button
            type="button"
            title="添加标签"
            onClick={() => setTagPickerOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border cursor-pointer hover:bg-[var(--hover-tint)]"
            style={{ borderColor: 'var(--outline-variant)', color: 'var(--on-surface-variant)' }}
          >
            <Tag size={12} />
            <Plus size={12} />
          </button>
        </div>

        {/* 标签选择器 */}
        {tagPickerOpen && (
          <div className="p-3 rounded-xl space-y-2 border" style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && tagInput.trim()) {
                    await mutate([{ op: 'task.update', id: task.id, tag: [tagInput.trim()] }], { silent: true });
                    setTagInput('');
                  }
                }}
                placeholder="搜索或回车新建标签"
                className="flex-1 px-2.5 py-1 text-xs rounded-lg border outline-none"
                style={{ borderColor: 'var(--outline-variant)', background: 'var(--surface-low)' }}
              />
              <button type="button" onClick={() => setTagPickerOpen(false)} className="text-xs px-2 cursor-pointer">
                完成
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allTags.map((tg) => {
                const has = task.tags?.includes(tg);
                return (
                  <button
                    key={tg}
                    type="button"
                    onClick={() =>
                      mutate([{ op: 'task.update', id: task.id, ...(has ? { untag: [tg] } : { tag: [tg] }) }], { silent: true })
                    }
                    className="text-xs px-2.5 py-1 rounded-lg cursor-pointer"
                    style={{
                      background: has ? 'var(--primary)' : 'var(--surface-container)',
                      color: has ? 'var(--on-primary)' : 'var(--on-surface)',
                    }}
                  >
                    #{tg}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Markdown 描述与格式工具栏 */}
        <div className="space-y-1.5">
          {descEditing ? (
            <div className="rounded-xl border overflow-hidden" style={{ background: 'var(--group-bg)', borderColor: 'var(--primary)' }}>
              <textarea
                autoFocus
                rows={6}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                placeholder="输入 Markdown 描述（支持 - [ ] 清单）..."
                className="w-full p-3 text-sm bg-transparent outline-none resize-y leading-relaxed"
              />
              <div className="flex items-center justify-between px-2.5 py-1.5 border-t" style={{ borderColor: 'var(--outline-variant)', background: 'var(--surface-low)' }}>
                <div className="flex items-center gap-1">
                  <button type="button" title="待办清单" onClick={() => insertMarkdownPrefix('- [ ] ')} className="p-1.5 rounded hover:bg-[var(--hover-tint)] cursor-pointer">
                    <ListTodo size={15} />
                  </button>
                  <button type="button" title="无序列表" onClick={() => insertMarkdownPrefix('- ')} className="p-1.5 rounded hover:bg-[var(--hover-tint)] cursor-pointer">
                    <List size={15} />
                  </button>
                  <button type="button" title="编号列表" onClick={() => insertMarkdownPrefix('1. ')} className="p-1.5 rounded hover:bg-[var(--hover-tint)] cursor-pointer">
                    <ListOrdered size={15} />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={saveDescription}
                  className="text-xs font-semibold px-3 py-1 rounded-full cursor-pointer"
                  style={{ color: 'var(--primary)' }}
                >
                  完成
                </button>
              </div>
            </div>
          ) : task.description.trim() ? (
            <div
              onClick={() => {
                setDescDraft(task.description);
                setDescEditing(true);
              }}
              className="prose prose-sm max-w-none p-3 rounded-xl cursor-text text-sm leading-relaxed"
              style={{ background: 'var(--group-bg)', color: 'var(--on-surface)' }}
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  input: ({ checked, ...rest }) => {
                    const idx = checkboxCounter++;
                    return (
                      <input
                        {...rest}
                        type="checkbox"
                        checked={Boolean(checked)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleChecklistLine(idx)}
                        className="mr-1.5 accent-[var(--primary)] cursor-pointer"
                      />
                    );
                  },
                }}
              >
                {task.description}
              </ReactMarkdown>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDescDraft('');
                setDescEditing(true);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm flex items-center gap-2 hover:bg-[var(--hover-tint)] cursor-pointer"
              style={{ color: 'var(--outline)' }}
            >
              <FileText size={15} />
              <span>添加描述（支持 Markdown 与待办清单）</span>
            </button>
          )}
        </div>

        {/* 附件区 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
              附件 {attachments.length > 0 ? `(${attachments.length})` : ''}
            </span>
            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => handleUploadAttachments(e.target.files)} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--primary)' }}
            >
              <Paperclip size={13} />
              添加附件
            </button>
          </div>
          {attachments.length > 0 && (
            <div className="space-y-1.5">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs"
                  style={{ background: 'var(--group-bg)' }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {att.type.startsWith('image/') && att.data_url ? (
                      <img src={att.data_url} alt={att.name} className="w-8 h-8 rounded object-cover shrink-0" />
                    ) : (
                      <Paperclip size={14} />
                    )}
                    <span className="truncate font-medium">{att.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => mutate([{ op: 'attachment.delete', id: att.id }], { toastMessage: '已删除附件' })}
                    className="p-1 rounded hover:bg-[var(--hover-tint)] cursor-pointer"
                    style={{ color: 'var(--error)' }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 前置依赖列表 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--on-surface-variant)' }}>
              <GitMerge size={13} />
              前置事项（做完它们才能开始）
            </span>
            <button
              type="button"
              onClick={() => {
                setDepPickerMode('before');
                setDepSearch('');
              }}
              className="text-xs font-medium cursor-pointer"
              style={{ color: 'var(--primary)' }}
            >
              + 添加前置
            </button>
          </div>
          {prereqs.length > 0 && (
            <div className="rounded-xl overflow-hidden divide-y" style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}>
              {prereqs.map((p) => (
                <div key={p.id} className="flex items-center justify-between px-3 py-2 text-sm">
                  <button
                    type="button"
                    onClick={() => setSelectedTaskId(p.id)}
                    className={`truncate text-left flex-1 hover:underline cursor-pointer ${p.done_at ? 'line-through opacity-60' : ''}`}
                  >
                    #{p.number} {p.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => mutate([{ op: 'dep.remove', before: p.id, after: task.id }])}
                    className="p-1 rounded hover:bg-[var(--hover-tint)] cursor-pointer ml-2"
                    style={{ color: 'var(--outline)' }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 后续依赖列表 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--on-surface-variant)' }}>
              <GitMerge size={13} className="rotate-180" />
              后续事项（做完它后将解锁）
            </span>
            <button
              type="button"
              onClick={() => {
                setDepPickerMode('after');
                setDepSearch('');
              }}
              className="text-xs font-medium cursor-pointer"
              style={{ color: 'var(--primary)' }}
            >
              + 添加后续
            </button>
          </div>
          {afters.length > 0 && (
            <div className="rounded-xl overflow-hidden divide-y" style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}>
              {afters.map((a) => (
                <div key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
                  <button
                    type="button"
                    onClick={() => setSelectedTaskId(a.id)}
                    className={`truncate text-left flex-1 hover:underline cursor-pointer ${a.done_at ? 'line-through opacity-60' : ''}`}
                  >
                    #{a.number} {a.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => mutate([{ op: 'dep.remove', before: task.id, after: a.id }])}
                    className="p-1 rounded hover:bg-[var(--hover-tint)] cursor-pointer ml-2"
                    style={{ color: 'var(--outline)' }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部操作列表 */}
        <div className="pt-3 border-t space-y-1 text-sm" style={{ borderColor: 'var(--outline-variant)' }}>
          {(task.due?.repeat || completions.length > 0) && (
            <button
              type="button"
              onClick={() => setRecordsOpen(true)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <CalendarCheck size={15} />
                <span>完成记录</span>
              </span>
              <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                {completions.length > 0 ? `共 ${completions.length} 次` : '暂无记录'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              const id = newId();
              await mutate(
                [{ op: 'task.create', id, folder_id: task.folder_id, title: task.title, description: task.description, due: task.due, start: task.start, tags: task.tags }],
                { toastMessage: `已复制“${task.title}”` }
              );
              setSelectedTaskId(id);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--primary)' }}
          >
            <Copy size={15} />
            <span>复制一份</span>
          </button>

          {task.due?.repeat && status !== 'done' && status !== 'dropped' && (
            <>
              {!task.paused && (
                <button
                  type="button"
                  onClick={() => mutate([{ op: 'task.update', id: task.id, skip: true }], { toastMessage: '已跳过这一次' })}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
                  style={{ color: 'var(--primary)' }}
                >
                  <SkipForward size={15} />
                  <span>跳过这一次</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => mutate([{ op: 'task.update', id: task.id, paused: !task.paused }])}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--primary)' }}
              >
                {task.paused ? <Play size={15} /> : <Pause size={15} />}
                <span>{task.paused ? '恢复重复' : '暂停重复'}</span>
              </button>
              <button
                type="button"
                onClick={() => mutate([{ op: 'task.update', id: task.id, end_repeat: true }])}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ color: 'var(--primary)' }}
              >
                <CheckCheck size={15} />
                <span>结束重复并完成</span>
              </button>
            </>
          )}

          {status !== 'done' && status !== 'dropped' && (
            <button
              type="button"
              onClick={() => mutate([{ op: 'task.drop', id: task.id }], { toastMessage: `已放弃“${task.title}”` })}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              <Ban size={15} />
              <span>放弃事项</span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              const id = task.id;
              setSelectedTaskId(null);
              await mutate([{ op: 'task.delete', id }]);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--error)' }}
          >
            <Trash2 size={15} />
            <span>删除事项</span>
          </button>

          <div className="px-3 pt-2 text-[11px] tabular-nums" style={{ color: 'var(--outline)' }}>
            创建于 {new Date(task.created_at).toLocaleString('zh-CN')}
            {task.created_via ? ` · 来源：${task.created_via}` : ''}
          </div>
        </div>
      </div>

      {/* 日期和提醒三合一弹窗 */}
      {dateDialogTab && (
        <DateRemindDialog
          initialTab={dateDialogTab}
          hasPrereqs={prereqs.length > 0}
          value={{
            due: task.due ?? null,
            due_after: task.due_after ?? null,
            start: task.start ?? null,
            start_time: task.start_time ?? null,
          }}
          onSave={(val) =>
            mutate([
              {
                op: 'task.update',
                id: task.id,
                due: val.due,
                due_after: val.due_after,
                start: val.start,
                start_time: val.start_time,
              },
            ])
          }
          onClose={() => setDateDialogTab(null)}
        />
      )}

      {/* 选择前置/后续弹窗（支持搜索与直接新建并连线） */}
      {depPickerMode && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/35 p-4" onClick={() => setDepPickerMode(null)}>
          <div
            className="w-full max-w-[420px] max-h-[75vh] flex flex-col nub-animate-in overflow-hidden"
            style={{ background: 'var(--group-bg)', borderRadius: 'var(--radius-dialog)', boxShadow: 'var(--shadow-3)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
              <h3 className="text-base font-semibold">{depPickerMode === 'before' ? '添加前置事项' : '添加后续事项'}</h3>
              <button onClick={() => setDepPickerMode(null)} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-4 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
              <input
                autoFocus
                type="text"
                value={depSearch}
                onChange={(e) => setDepSearch(e.target.value)}
                placeholder="搜索已有事项或输入标题直接新建"
                className="w-full px-3 py-2 text-sm rounded-xl border outline-none"
                style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
              />
            </div>
            <div className="flex-1 overflow-y-auto nub-scroll p-2 space-y-1">
              {depSearch.trim() && (
                <button
                  type="button"
                  onClick={async () => {
                    const newTid = newId();
                    const ops = [
                      { op: 'task.create' as const, id: newTid, folder_id: task.folder_id, title: depSearch.trim() },
                      depPickerMode === 'before'
                        ? { op: 'dep.add' as const, before: newTid, after: task.id }
                        : { op: 'dep.add' as const, before: task.id, after: newTid },
                    ];
                    await mutate(ops, { toastMessage: `已新建并关联“${depSearch.trim()}”` });
                    setDepPickerMode(null);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium hover:bg-[var(--hover-tint)] cursor-pointer"
                  style={{ color: 'var(--primary)' }}
                >
                  + 新建“{depSearch.trim()}”并连线
                </button>
              )}
              {depCandidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onClick={async () => {
                    const op =
                      depPickerMode === 'before'
                        ? { op: 'dep.add' as const, before: cand.id, after: task.id }
                        : { op: 'dep.add' as const, before: task.id, after: cand.id };
                    const res = await mutate([op], { toastMessage: '已添加先后依赖' });
                    if (res) setDepPickerMode(null);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer"
                >
                  <div className={`text-sm truncate ${cand.done_at ? 'line-through opacity-60' : ''}`}>
                    #{cand.number} {cand.title}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--on-surface-variant)' }}>
                    {board.folderPath(cand.folder_id)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 重复事项完成记录弹窗 */}
      {recordsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={() => setRecordsOpen(false)}>
          <div
            className="w-full max-w-[400px] max-h-[70vh] flex flex-col nub-animate-in overflow-hidden"
            style={{ background: 'var(--group-bg)', borderRadius: 'var(--radius-dialog)', boxShadow: 'var(--shadow-3)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
              <h3 className="text-base font-semibold">完成记录（共 {completions.length} 次）</h3>
              <button onClick={() => setRecordsOpen(false)} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-4 space-y-2 overflow-y-auto nub-scroll">
              {completions.length === 0 ? (
                <p className="text-sm text-center py-6" style={{ color: 'var(--on-surface-variant)' }}>
                  暂无完成记录
                </p>
              ) : (
                completions.map((rec) => (
                  <div
                    key={`${rec.due_date}-${rec.again}`}
                    className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm tabular-nums"
                    style={{ background: 'var(--surface-low)' }}
                  >
                    <span>完成于 {rec.done_on}</span>
                    <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                      截止 {rec.due_date}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
