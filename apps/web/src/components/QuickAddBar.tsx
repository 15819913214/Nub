/**
 * 智能快速添加栏
 * 支持自然语言时间/时段、#标签、@文件夹 实时词法识别高亮、悬浮补全、
 * 预设截止弹窗、附件添加与 ✦ AI 添加模式切换
 */
import React, { useMemo, useRef, useState } from 'react';
import { ArrowUp, Clock, Folder, Maximize2, Paperclip, Sparkles, X } from 'lucide-react';
import {
  getAutocompleteContext,
  newId,
  parseQuickAddInput,
  type Due,
  type MutationOp,
  type TimeStr,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { DateRemindDialog, type DateRemindValue } from './DateRemindDialog';
import { formatShortDue } from './TaskRow';

interface QuickAddBarProps {
  defaultFolderId?: string | null;
  showFolderPicker?: boolean;
  defaultDueDate?: string | null;
  defaultDueTime?: TimeStr | null;
  placeholder?: string;
}

export const QuickAddBar: React.FC<QuickAddBarProps> = ({
  defaultFolderId = null,
  showFolderPicker = false,
  defaultDueDate = null,
  defaultDueTime = null,
  placeholder,
}) => {
  const {
    snapshot,
    board,
    mutate,
    showToast,
    setActiveView,
    aiConfigs,
    connection,
    isPluginEnabled,
  } = useNub();

  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [aiMode, setAiMode] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [targetFolderId, setTargetFolderId] = useState<string | null>(defaultFolderId);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [dateDialogOpen, setDateDialogOpen] = useState(false);
  const [manualTiming, setManualTiming] = useState<DateRemindValue>({
    due: null,
    due_after: null,
    start: null,
    start_time: null,
  });
  const [pendingFiles, setPendingFiles] = useState<Array<{ name: string; type: string; size: number; dataUrl: string }>>([]);
  const [expandedOpen, setExpandedOpen] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const effectiveFolderId = showFolderPicker ? targetFolderId : defaultFolderId;
  const aiPluginOn = isPluginEnabled('ai');

  // 实时词法解析（AI 模式下不剥离时间与标签）
  const parsed = useMemo(() => {
    if (aiMode || !text.trim()) return null;
    return parseQuickAddInput(text, {
      folders: snapshot.folders,
      today: board.today,
      nowTime: board.nowTime,
      weekStart: snapshot.prefs.week_start ?? 'monday',
      ignoreTime: Boolean(manualTiming.due || manualTiming.due_after),
    });
  }, [text, aiMode, snapshot.folders, board.today, board.nowTime, snapshot.prefs.week_start, manualTiming]);

  // 自动补全候选（#标签 或 @文件夹）
  const acContext = useMemo(() => (aiMode ? null : getAutocompleteContext(text, caret)), [text, caret, aiMode]);
  const acItems = useMemo<Array<{ label: string; sub?: string; insert: string }>>(() => {
    if (!acContext) return [];
    const q = acContext.query.toLowerCase();
    if (acContext.kind === 'tag') {
      const allTags = new Set<string>();
      for (const s of snapshot.prefs.tag_styles ?? []) allTags.add(s.name);
      for (const t of snapshot.tasks) for (const tg of t.tags ?? []) allTags.add(tg);
      return [...allTags]
        .filter((name) => name.toLowerCase().includes(q) && name.toLowerCase() !== q)
        .slice(0, 6)
        .map((name) => ({ label: `#${name}`, insert: `#${name} ` }));
    }
    return snapshot.folders
      .filter((f) => f.name.toLowerCase().includes(q))
      .slice(0, 6)
      .map((f) => ({ label: `@${f.name}`, sub: board.folderPath(f.id), insert: `@${f.name} ` }));
  }, [acContext, snapshot.prefs.tag_styles, snapshot.tasks, snapshot.folders, board]);

  const applyAutocomplete = (insertText: string) => {
    if (!acContext) return;
    const next = text.slice(0, acContext.start) + insertText + text.slice(acContext.end);
    setText(next);
    const nextCaret = acContext.start + insertText.length;
    setCaret(nextCaret);
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextCaret, nextCaret);
    }, 0);
  };

  const handleFileSelect = async (files: FileList | null) => {
    if (!files) return;
    const loaded: Array<{ name: string; type: string; size: number; dataUrl: string }> = [];
    for (const file of Array.from(files).slice(0, 5)) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      loaded.push({ name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl });
    }
    setPendingFiles((prev) => [...prev, ...loaded]);
  };

  const handleSubmit = async () => {
    const raw = text.trim();
    if (!raw && pendingFiles.length === 0) return;

    if (aiMode) {
      const activeConfig = aiConfigs.find((c) => c.active);
      if (!activeConfig) {
        showToast({ message: '请先在“设置 → AI 整理”中配置大模型 API', error: true });
        setActiveView('settings');
        return;
      }
      setAiLoading(true);
      try {
        const endpoint =
          connection.mode === 'server' && connection.url
            ? `${connection.url.replace(/\/+$/, '')}/api/v1/ai/organize`
            : `${activeConfig.base_url.replace(/\/+$/, '')}/chat/completions`;

        let aiTasks: Array<{ ref?: string; title: string; description?: string; due?: Due | null; tags?: string[]; after?: string[] }> = [];

        if (connection.mode === 'server' && connection.url && connection.token) {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${connection.token}`,
            },
            body: JSON.stringify({
              config: activeConfig,
              folder_id: effectiveFolderId,
              text: raw,
              local_time: `${board.today} ${board.nowTime}`,
              day: defaultDueDate,
              time: defaultDueTime,
              images: pendingFiles.filter((f) => f.type.startsWith('image/')).map((f) => f.dataUrl),
            }),
          });
          const data = (await res.json()) as { tasks?: typeof aiTasks; error?: string };
          if (!res.ok) throw new Error(data.error || 'AI 整理失败');
          aiTasks = data.tasks ?? [];
        } else {
          // 本机模式直连用户自备 OpenAI 兼容接口
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeConfig.api_key}`,
            },
            body: JSON.stringify({
              model: activeConfig.model,
              messages: [
                {
                  role: 'system',
                  content: `将用户备忘整理为 JSON：{"tasks":[{"ref":"a","title":"动作开头短标题","description":"可选细节","due":{"date":"YYYY-MM-DD"},"tags":[],"after":["a"]}]}。当前时间：${board.today} ${board.nowTime}。只输出合法 JSON。`,
                },
                { role: 'user', content: raw },
              ],
            }),
          });
          if (!res.ok) throw new Error(`模型接口返回 HTTP ${res.status}`);
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = (data.choices?.[0]?.message?.content ?? '').replace(/```json|```/gi, '').trim();
          const parsedJson = JSON.parse(content) as { tasks?: typeof aiTasks };
          aiTasks = parsedJson.tasks ?? [];
        }

        if (aiTasks.length === 0) throw new Error('模型未返回有效事项');
        const ops: MutationOp[] = [];
        const refMap = new Map<string, string>();
        for (const item of aiTasks) {
          const id = newId();
          if (item.ref) refMap.set(item.ref, id);
          ops.push({
            op: 'task.create',
            id,
            folder_id: effectiveFolderId,
            title: item.title,
            description: item.description,
            due: item.due ?? (defaultDueDate ? { date: defaultDueDate, time: defaultDueTime } : null),
            tags: item.tags,
          });
        }
        for (const item of aiTasks) {
          const curId = item.ref ? refMap.get(item.ref) : undefined;
          if (!curId) continue;
          for (const a of item.after ?? []) {
            const beforeId = refMap.get(a);
            if (beforeId && beforeId !== curId) {
              ops.push({ op: 'dep.add', before: beforeId, after: curId });
            }
          }
        }
        await mutate(ops, { actor: 'AI 整理', toastMessage: `AI 整理完成，已添加 ${aiTasks.length} 项` });
        setText('');
        setPendingFiles([]);
      } catch (err) {
        showToast({ message: `AI 整理失败：${err instanceof Error ? err.message : String(err)}`, error: true });
      } finally {
        setAiLoading(false);
      }
      return;
    }

    // 普通快速添加
    const finalTitle = parsed?.cleanTitle || raw || (pendingFiles[0]?.name.replace(/\.[^.]+$/, '') ?? '未命名事项');
    const finalFolderId = parsed?.folderId ?? effectiveFolderId;
    const finalDue: Due | null =
      manualTiming.due ??
      parsed?.due ??
      (defaultDueDate ? { date: defaultDueDate, time: defaultDueTime } : null);
    const finalTags = parsed?.tags ?? [];

    const taskId = newId();
    const ops: MutationOp[] = [
      {
        op: 'task.create',
        id: taskId,
        folder_id: finalFolderId,
        title: finalTitle.slice(0, 200),
        description: expandedDesc || (finalTitle.length > 200 ? raw : ''),
        due: manualTiming.due_after ? null : finalDue,
        due_after: manualTiming.due_after,
        start: manualTiming.start,
        start_time: manualTiming.start_time,
        tags: finalTags,
      },
      ...pendingFiles.map((f) => ({
        op: 'attachment.add' as const,
        id: newId(),
        task_id: taskId,
        name: f.name,
        type: f.type,
        size: f.size,
        data_url: f.dataUrl,
      })),
    ];

    await mutate(ops, {
      toastMessage: parsed?.folderName ? `已添加到“${parsed.folderName}”` : `已添加“${finalTitle.slice(0, 24)}”`,
    });

    setText('');
    setExpandedDesc('');
    setExpandedOpen(false);
    setPendingFiles([]);
    setManualTiming({ due: null, due_after: null, start: null, start_time: null });
  };

  const activeDuePreview = manualTiming.due ?? parsed?.due;

  return (
    <div className="relative">
      {/* 悬浮 #标签 / @文件夹 自动补全列表 */}
      {acItems.length > 0 && (
        <div
          className="absolute left-0 right-0 bottom-full mb-1.5 py-1.5 rounded-2xl z-30 nub-animate-in"
          style={{
            background: 'var(--group-bg)',
            boxShadow: 'var(--shadow-3)',
            border: '1px solid var(--outline-variant)',
          }}
        >
          {acItems.map((it) => (
            <button
              key={it.label}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                applyAutocomplete(it.insert);
              }}
              className="w-full flex items-center justify-between px-4 py-2 text-sm hover:bg-[var(--hover-tint)] cursor-pointer"
            >
              <span className="font-medium" style={{ color: 'var(--primary)' }}>
                {it.label}
              </span>
              {'sub' in it && it.sub && (
                <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                  {it.sub}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <div
        className="p-2 transition-all"
        style={{
          background: 'var(--surface-container)',
          borderRadius: 'var(--radius-quick)',
          border: '1px solid color-mix(in srgb, var(--outline-variant) 55%, transparent)',
        }}
      >
        {/* 实时识别标签预览条 */}
        {(activeDuePreview || manualTiming.start || (parsed && (parsed.tags.length > 0 || parsed.folderName)) || pendingFiles.length > 0) && (
          <div className="flex items-center flex-wrap gap-1.5 px-2.5 pt-1 pb-1.5">
            {activeDuePreview && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium"
                style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
              >
                <Clock size={12} />
                <span>
                  {formatShortDue(activeDuePreview.date, activeDuePreview.time, board.today, {
                    fromDate: activeDuePreview.from?.date,
                    fromTime: activeDuePreview.from?.time,
                  })}
                </span>
                {manualTiming.due && (
                  <button
                    type="button"
                    onClick={() => setManualTiming((m) => ({ ...m, due: null }))}
                    className="ml-0.5 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            )}
            {manualTiming.start && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium"
                style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
              >
                <span>{manualTiming.start}起可做</span>
                <button
                  type="button"
                  onClick={() => setManualTiming((m) => ({ ...m, start: null, start_time: null }))}
                  className="cursor-pointer"
                >
                  <X size={11} />
                </button>
              </span>
            )}
            {parsed?.folderName && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium"
                style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
              >
                <Folder size={12} />
                <span>@{parsed.folderName}</span>
              </span>
            )}
            {(parsed?.tags ?? []).map((tg) => (
              <span
                key={tg}
                className="px-2 py-0.5 rounded-lg text-xs font-medium"
                style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}
              >
                #{tg}
              </span>
            ))}
            {pendingFiles.map((f, idx) => (
              <span
                key={`${f.name}-${idx}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs"
                style={{ background: 'var(--group-bg)', color: 'var(--on-surface-variant)' }}
              >
                <Paperclip size={11} />
                <span className="max-w-[120px] truncate">{f.name}</span>
                <button
                  type="button"
                  onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="cursor-pointer"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onClick={(e) => setCaret((e.target as HTMLInputElement).selectionStart ?? text.length)}
            onKeyUp={(e) => setCaret((e.target as HTMLInputElement).selectionStart ?? text.length)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              aiMode
                ? '交给 AI 添加事项（随手输入一段话，自动拆解依赖与时间）'
                : placeholder ?? '添加事项（试试：明天 15:00 评审方案 #核心 @产品发布）'
            }
            className="flex-1 bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-[var(--on-surface-variant)]/65"
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files)}
          />

          <button
            type="button"
            title="添加附件"
            onClick={() => fileInputRef.current?.click()}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
            style={{ color: 'var(--on-surface-variant)' }}
          >
            <Paperclip size={16} />
          </button>

          {aiPluginOn && (
            <button
              type="button"
              title="AI 添加"
              onClick={() => setAiMode((v) => !v)}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors shrink-0"
              style={{
                background: aiMode ? 'var(--primary)' : 'transparent',
                color: aiMode ? 'var(--on-primary)' : 'var(--on-surface-variant)',
              }}
            >
              <Sparkles size={16} />
            </button>
          )}

          {!aiMode && (
            <>
              <button
                type="button"
                title="设置截止时间与提醒"
                onClick={() => setDateDialogOpen(true)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
                style={{
                  background: manualTiming.due ? 'var(--primary-container)' : 'transparent',
                  color: manualTiming.due ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                }}
              >
                <Clock size={16} />
              </button>

              <button
                type="button"
                title="展开新建事项"
                onClick={() => setExpandedOpen(true)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                <Maximize2 size={15} />
              </button>
            </>
          )}

          {showFolderPicker && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setFolderMenuOpen((v) => !v)}
                className="max-w-[110px] truncate text-xs px-2.5 py-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                style={{ background: 'var(--group-bg)', color: 'var(--on-surface-variant)' }}
              >
                {targetFolderId ? board.folder(targetFolderId)?.name ?? '根目录' : '根目录'}
              </button>
              {folderMenuOpen && (
                <div
                  className="absolute right-0 mt-1 w-48 max-h-60 overflow-y-auto nub-scroll py-1 rounded-xl z-30"
                  style={{
                    background: 'var(--group-bg)',
                    boxShadow: 'var(--shadow-3)',
                    border: '1px solid var(--outline-variant)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTargetFolderId(null);
                      setFolderMenuOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-2 text-sm hover:bg-[var(--hover-tint)] cursor-pointer"
                    style={{ color: targetFolderId === null ? 'var(--primary)' : 'var(--on-surface)' }}
                  >
                    根目录
                  </button>
                  {snapshot.folders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setTargetFolderId(f.id);
                        setFolderMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-sm truncate hover:bg-[var(--hover-tint)] cursor-pointer"
                      style={{ color: targetFolderId === f.id ? 'var(--primary)' : 'var(--on-surface)' }}
                    >
                      {board.folderPath(f.id)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={(!text.trim() && pendingFiles.length === 0) || aiLoading}
            onClick={handleSubmit}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-35 transition-transform active:scale-95 shrink-0"
            style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
          >
            {aiLoading ? <Sparkles size={15} className="animate-spin" /> : <ArrowUp size={16} />}
          </button>
        </div>
      </div>

      {dateDialogOpen && (
        <DateRemindDialog
          value={manualTiming}
          onSave={(val) => setManualTiming(val)}
          onClose={() => setDateDialogOpen(false)}
        />
      )}

      {/* 展开完整「新建事项」弹窗 */}
      {expandedOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => setExpandedOpen(false)}
        >
          <div
            className="w-full max-w-[480px] p-5 space-y-4 nub-animate-in"
            style={{
              background: 'var(--group-bg)',
              borderRadius: 'var(--radius-dialog)',
              boxShadow: 'var(--shadow-3)',
              border: '1px solid var(--outline-variant)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">新建事项</h3>
              <button onClick={() => setExpandedOpen(false)} className="p-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="事项标题（支持 #标签、@文件夹 与自然语言时间）"
              className="w-full px-3.5 py-2.5 rounded-xl text-[15px] outline-none border"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            <textarea
              rows={5}
              value={expandedDesc}
              onChange={(e) => setExpandedDesc(e.target.value)}
              placeholder="添加 Markdown 描述（支持 - [ ] 待办清单）..."
              className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none border resize-none"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setDateDialogOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
                style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}
              >
                <Clock size={13} />
                <span>{manualTiming.due ? manualTiming.due.date : '设置日期与重复'}</span>
              </button>
              <button
                type="button"
                disabled={!text.trim()}
                onClick={handleSubmit}
                className="px-5 py-2 rounded-full text-sm font-medium cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                添加事项
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
