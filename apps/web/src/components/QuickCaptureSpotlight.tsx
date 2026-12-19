/**
 * Alt + Space 全局极简多模态快记浮窗（Quick Capture Spotlight）
 * 特性：
 * 1. 全局 Alt + Space 快速呼出，只显示极致简约的多行输入框，支持自由换行与自动增高
 * 2. 支持 Ctrl+V 自由粘贴截图/图片、拖拽文件或选择文件，多模态缩略图即时预览
 * 3. 输入框后方配备 2 个核心开关/按钮：
 *    - ✦ AI 润色与多模态拆解开关（自动分析文字/图片/文件，理清先后顺序与逻辑依赖）
 *    - 📁 目录文件夹选择按钮（自由决定新事项存入哪个文件夹）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  FileText,
  Folder as FolderIconLucide,
  GitBranch,
  Loader2,
  Paperclip,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  newId,
  parseQuickAddInput,
  type Folder,
  type MutationOp,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { FolderIcon } from './FolderIcon';
import {
  organizeMultimodalWithAi,
  readMultimodalFile,
  type AiParsedTaskDraft,
  type MultimodalAttachmentInput,
} from '../services/aiClient';

export const QuickCaptureSpotlight: React.FC = () => {
  const {
    quickCaptureOpen,
    setQuickCaptureOpen,
    snapshot,
    board,
    activeFolderId,
    activeView,
    mutate,
    aiConfigs,
    recordAiUsage,
    showToast,
    setActiveView,
  } = useNub();

  const [text, setText] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);
  const [targetFolderId, setTargetFolderId] = useState<string | null>(null);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<MultimodalAttachmentInput[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // AI 润色拆解后的可视化确认草稿
  const [aiPreview, setAiPreview] = useState<{
    summary?: string;
    modelUsed: string;
    tasks: AiParsedTaskDraft[];
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeAiConfig = useMemo(
    () => aiConfigs.find((c) => c.active) ?? aiConfigs[0] ?? null,
    [aiConfigs]
  );

  // 每次打开浮窗时同步默认文件夹并自动聚焦
  useEffect(() => {
    if (quickCaptureOpen) {
      setTargetFolderId(activeView === 'folder' ? activeFolderId : null);
      setFolderMenuOpen(false);
      setErrorMsg(null);
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
  }, [quickCaptureOpen, activeView, activeFolderId]);

  // 多行文本框自动增高
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, Math.max(44, el.scrollHeight))}px`;
  }, [text, quickCaptureOpen]);

  // 构造扁平化带缩进的文件夹列表
  const flatFolders = useMemo(() => {
    const list: Array<{ folder: Folder; depth: number }> = [];
    const walk = (parentId: string | null, depth: number) => {
      const children = snapshot.folders
        .filter((f) => f.parent_id === parentId)
        .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1));
      for (const f of children) {
        list.push({ folder: f, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return list;
  }, [snapshot.folders]);

  const currentFolder = useMemo(
    () => (targetFolderId ? snapshot.folders.find((f) => f.id === targetFolderId) ?? null : null),
    [snapshot.folders, targetFolderId]
  );

  const { mounted, state: animState } = useAnimatedPresence(quickCaptureOpen, 195);

  if (!mounted) return null;

  const ingestFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const loaded: MultimodalAttachmentInput[] = [];
    for (const f of arr) {
      try {
        loaded.push(await readMultimodalFile(f));
      } catch {
        // 忽略损坏文件
      }
    }
    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded]);
      // 当用户粘贴了截图或上传了文件时，如果已配置 AI，自动贴心提示可开启 AI 分析
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items ?? []);
    const fileList: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) fileList.push(f);
      }
    }
    if (fileList.length > 0) {
      e.preventDefault();
      await ingestFiles(fileList);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) {
      await ingestFiles(e.dataTransfer.files);
    }
  };

  const buildAttachmentOps = (taskId: string): MutationOp[] =>
    attachments.map((a) => ({
      op: 'attachment.add' as const,
      id: newId(),
      task_id: taskId,
      name: a.name,
      type: a.mime,
      size: a.size,
      data_url: a.dataUrl,
    }));

  /** 确认将 AI 拆解的有序任务链写入目标文件夹 */
  const commitAiDrafts = async () => {
    if (!aiPreview || aiPreview.tasks.length === 0) return;
    const refToId = new Map<string, string>();
    const numToId = new Map<number, string>();
    for (const t of snapshot.tasks) numToId.set(t.number, t.id);
    for (const draft of aiPreview.tasks) {
      refToId.set(draft.ref, newId());
    }

    const ops: MutationOp[] = [];
    aiPreview.tasks.forEach((draft, idx) => {
      const id = refToId.get(draft.ref)!;
      ops.push({
        op: 'task.create',
        id,
        folder_id: targetFolderId,
        title: draft.title,
        description: draft.description,
        due: draft.due ?? null,
        start: draft.start ?? null,
        due_after: draft.due_after ?? null,
        tags: draft.tags ?? [],
      });
      if (idx === 0 && attachments.length > 0) {
        ops.push(...buildAttachmentOps(id));
      }
    });

    // 建立前后置逻辑依赖连线
    for (const draft of aiPreview.tasks) {
      const toId = refToId.get(draft.ref)!;
      for (const depRef of draft.after ?? []) {
        let fromId: string | undefined;
        if (refToId.has(depRef)) {
          fromId = refToId.get(depRef);
        } else if (depRef.startsWith('#')) {
          fromId = numToId.get(Number(depRef.slice(1)));
        }
        if (fromId && fromId !== toId) {
          ops.push({ op: 'dep.add', before: fromId, after: toId });
        }
      }
    }

    await mutate(ops, {
      actor: `AI (${aiPreview.modelUsed})`,
      toastMessage: `AI 已创建 ${aiPreview.tasks.length} 项有序待办并建立逻辑依赖`,
    });

    setText('');
    setAttachments([]);
    setAiPreview(null);
    setQuickCaptureOpen(false);
  };

  /** 执行提交：普通快速添加 或 AI 多模态润色拆解 */
  const handleSubmit = async () => {
    if (loading) return;
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;
    setErrorMsg(null);

    if (aiEnabled) {
      if (!activeAiConfig || !activeAiConfig.api_key) {
        setErrorMsg('尚未配置可用的 AI API 密钥，请前往「设置 → AI 整理」填写密钥。');
        return;
      }
      setLoading(true);
      try {
        const res = await organizeMultimodalWithAi({
          config: activeAiConfig,
          snapshot,
          folderId: targetFolderId,
          text: trimmed,
          attachments,
        });
        recordAiUsage({
          id: newId(),
          at: Date.now(),
          kind: 'organize',
          model: res.modelUsed,
          input_tokens: res.inputTokens,
          output_tokens: res.outputTokens,
          total_ms: res.totalMs,
        });
        setAiPreview({
          summary: res.summary,
          modelUsed: res.modelUsed,
          tasks: res.tasks,
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'AI 拆解失败，请稍后重试');
      } finally {
        setLoading(false);
      }
      return;
    }

    // 非 AI 模式：直接解析自然语言时间/标签，支持多行（首行标题 + 余行描述）
    const lines = trimmed.split('\n');
    const firstLine = lines[0]?.trim() || attachments[0]?.name || '未命名待办';
    const restDesc = lines.slice(1).join('\n').trim();
    const parsed = parseQuickAddInput(firstLine, {
      folders: snapshot.folders,
      today: board.today,
      nowTime: board.nowTime,
      weekStart: snapshot.prefs.week_start ?? 'monday',
    });
    const finalFolderId = parsed.folderId ?? targetFolderId;
    const newTaskId = newId();
    await mutate(
      [
        {
          op: 'task.create',
          id: newTaskId,
          folder_id: finalFolderId,
          title: parsed.cleanTitle || firstLine,
          description: restDesc || undefined,
          due: parsed.due,
          tags: parsed.tags,
        },
        ...buildAttachmentOps(newTaskId),
      ],
      {
        toastMessage: `已添加到「${board.folderPath(finalFolderId)}」`,
      }
    );
    setText('');
    setAttachments([]);
    setQuickCaptureOpen(false);
  };

  return (
    <div
      className={`fixed inset-0 z-[120] flex items-start justify-center pt-[14vh] px-4 nub-spotlight-backdrop ${
        animState === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
      }`}
      onClick={() => setQuickCaptureOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`w-full max-w-[680px] nub-dialog-frame transition-all overflow-visible ${
          animState === 'enter' ? 'nub-spotlight-card' : 'nub-spotlight-card-out'
        }`}
        style={{
          border: dragOver
            ? '1.5px dashed var(--primary)'
            : aiEnabled
              ? '1.5px solid color-mix(in srgb, var(--primary) 58%, transparent)'
              : undefined,
          boxShadow: aiEnabled
            ? '0 28px 72px -16px color-mix(in srgb, var(--primary) 30%, rgba(0,0,0,0.24)), 0 0 0 1px color-mix(in srgb, var(--primary) 20%, transparent)'
            : undefined,
        }}
      >
        {/* 隐藏文件选择器 */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) ingestFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* ==================== 极简主输入区 ==================== */}
        <div className="p-3.5 sm:p-4">
          {/* 粘贴/拖入的图片与文件预览条 */}
          {attachments.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap mb-2.5 pb-2 border-b" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="group relative inline-flex items-center gap-2 pr-2 pl-1.5 py-1 rounded-xl text-xs max-w-[220px]"
                  style={{ background: 'var(--surface-container)', color: 'var(--on-surface)' }}
                >
                  {att.isImage && att.dataUrl ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="w-8 h-8 rounded-lg object-cover shrink-0 border"
                      style={{ borderColor: 'var(--outline-variant)' }}
                    />
                  ) : (
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                      style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                    >
                      <FileText size={14} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[11.5px]">{att.name}</div>
                    <div className="text-[10px]" style={{ color: 'var(--on-surface-variant)' }}>
                      {att.isImage ? '图片' : `${Math.max(1, Math.round(att.size / 1024))} KB`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="p-0.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
                    style={{ color: 'var(--on-surface-variant)' }}
                    title="移除"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 极简多行输入框 + 后置 2 大核心按钮 */}
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (aiPreview) setAiPreview(null);
              }}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                // 普通 Enter 直接换行；Ctrl+Enter / Cmd+Enter 快捷提交（若单行且非 AI 模式也可 Enter 提交）
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmit();
                } else if (e.key === 'Enter' && !e.shiftKey && !aiEnabled && !text.includes('\n')) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                aiEnabled
                  ? '输入想法、粘贴截图或拖入文件，AI 自动分析并拆解先后依赖清单…（Shift+Enter 换行，Ctrl+Enter 执行）'
                  : '快速记下待办事项…（支持 Shift+Enter 换行、Ctrl+V 粘贴图片/文件）'
              }
              className="flex-1 bg-transparent resize-none outline-none text-[15px] leading-relaxed py-2 px-1.5 placeholder:opacity-55"
              style={{ color: 'var(--on-surface)', minHeight: 44 }}
            />

            {/* 右侧简约按钮区：隐蔽附件触发 + 核心按钮1(AI润色) + 核心按钮2(目录选择) + 提交 */}
            <div className="flex items-center gap-1.5 pb-1 shrink-0">
              {/* 添加文件/图片小图标 */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="添加图片或文件（也可直接 Ctrl+V 粘贴或拖入）"
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer transition-colors"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                <Paperclip size={15} />
              </button>

              {/* 按钮 1：自由打开/关闭 AI 润色拆解 */}
              <button
                type="button"
                onClick={() => {
                  setAiEnabled((v) => !v);
                  setErrorMsg(null);
                }}
                title={aiEnabled ? '已开启 AI 多模态润色拆解（点击关闭）' : '开启 AI 润色与逻辑拆解（自动分析图文生成依赖清单）'}
                className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-all"
                style={{
                  background: aiEnabled ? 'var(--primary)' : 'var(--surface-container)',
                  color: aiEnabled ? 'var(--on-primary)' : 'var(--on-surface-variant)',
                  boxShadow: aiEnabled ? '0 4px 14px color-mix(in srgb, var(--primary) 35%, transparent)' : undefined,
                }}
              >
                <Sparkles size={13} />
                <span>AI 润色</span>
              </button>

              {/* 按钮 2：选择目标目录文件夹 */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFolderMenuOpen((v) => !v)}
                  title="选择新事项存放的目录文件夹"
                  className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors hover:brightness-95 max-w-[138px]"
                  style={{
                    background: 'var(--surface-container)',
                    color: 'var(--on-surface)',
                  }}
                >
                  {currentFolder ? (
                    <FolderIcon
                      icon={currentFolder.icon}
                      size={13}
                      color={currentFolder.color}
                    />
                  ) : (
                    <FolderIconLucide size={13} style={{ color: 'var(--on-surface-variant)' }} />
                  )}
                  <span className="truncate">{currentFolder ? currentFolder.name : '根目录'}</span>
                  <ChevronDown size={12} style={{ color: 'var(--on-surface-variant)' }} />
                </button>

                {folderMenuOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 rounded-2xl p-1.5 z-30 max-h-64 overflow-y-auto nub-scroll"
                    style={{
                      background: 'var(--group-bg)',
                      border: '1px solid var(--outline-variant)',
                      boxShadow: '0 16px 40px rgba(0,0,0,0.18)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTargetFolderId(null);
                        setFolderMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer hover:bg-[var(--hover-tint)]"
                      style={{
                        background: targetFolderId === null ? 'var(--nav-active-bg)' : undefined,
                        color: targetFolderId === null ? 'var(--primary)' : 'var(--on-surface)',
                      }}
                    >
                      <span className="inline-flex items-center gap-2">
                        <FolderIconLucide size={13} />
                        根目录
                      </span>
                      {targetFolderId === null && <Check size={13} />}
                    </button>
                    {flatFolders.map(({ folder, depth }) => (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          setTargetFolderId(folder.id);
                          setFolderMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer hover:bg-[var(--hover-tint)]"
                        style={{
                          paddingLeft: 10 + depth * 14,
                          background: targetFolderId === folder.id ? 'var(--nav-active-bg)' : undefined,
                          color: targetFolderId === folder.id ? 'var(--primary)' : 'var(--on-surface)',
                        }}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <FolderIcon
                            icon={folder.icon}
                            size={13}
                            color={folder.color}
                          />
                          <span className="truncate">{folder.name}</span>
                        </span>
                        {targetFolderId === folder.id && <Check size={13} className="shrink-0" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 发送提交按钮 */}
              <button
                type="button"
                disabled={loading || (!text.trim() && attachments.length === 0)}
                onClick={handleSubmit}
                title={aiEnabled ? 'AI 分析并生成清单 (Ctrl+Enter)' : '添加到待办 (Enter / Ctrl+Enter)'}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform active:scale-95 disabled:opacity-35"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                {loading ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
              </button>
            </div>
          </div>

          {/* 极简底部状态微提示 */}
          <div className="flex items-center justify-between px-1.5 pt-1 text-[11px]" style={{ color: 'var(--outline)' }}>
            <span>
              {aiEnabled
                ? activeAiConfig
                  ? `✦ 将使用 ${activeAiConfig.name}（${activeAiConfig.model}${attachments.some((a) => a.isImage) && activeAiConfig.provider === 'zhipu' ? ' → glm-4v-flash 识图' : ''}）拆解顺序与依赖`
                  : '✦ 尚未配置 AI 密钥'
                : 'Shift+Enter 换行 · Ctrl+V 粘贴截图/文件 · Alt+Space 关闭'}
            </span>
            {aiEnabled && !activeAiConfig && (
              <button
                type="button"
                onClick={() => {
                  setQuickCaptureOpen(false);
                  setActiveView('settings');
                }}
                className="underline cursor-pointer"
                style={{ color: 'var(--primary)' }}
              >
                去设置填写 API Key
              </button>
            )}
          </div>

          {/* 错误提示 */}
          {errorMsg && (
            <div
              className="mt-2.5 px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2"
              style={{ background: 'var(--error-container)', color: 'var(--error)' }}
            >
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
                <X size={13} />
              </button>
            </div>
          )}
        </div>

        {/* ==================== AI 润色拆解预览面板 ==================== */}
        {aiPreview && (
          <div
            className="border-t px-4 py-3.5 space-y-3 rounded-b-[24px]"
            style={{
              borderColor: 'color-mix(in srgb, var(--outline-variant) 55%, transparent)',
              background: 'color-mix(in srgb, var(--surface-low) 92%, transparent)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles size={14} style={{ color: 'var(--primary)' }} className="shrink-0" />
                <span className="text-xs font-semibold truncate">
                  {aiPreview.summary || `AI 已整理为 ${aiPreview.tasks.length} 项有序待办`}
                </span>
              </div>
              <span className="text-[11px] shrink-0" style={{ color: 'var(--on-surface-variant)' }}>
                {aiPreview.modelUsed}
              </span>
            </div>

            <div className="space-y-1.5 max-h-[260px] overflow-y-auto nub-scroll pr-1">
              {aiPreview.tasks.map((item, idx) => (
                <div
                  key={item.ref}
                  className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl border"
                  style={{
                    background: 'var(--group-bg)',
                    borderColor: 'color-mix(in srgb, var(--outline-variant) 50%, transparent)',
                  }}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span
                      className="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                      style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{item.title}</div>
                      {item.description && (
                        <div className="text-xs mt-0.5 line-clamp-2" style={{ color: 'var(--on-surface-variant)' }}>
                          {item.description}
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        {item.after && item.after.length > 0 && (
                          <span
                            className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md"
                            style={{ background: 'var(--surface-container)', color: 'var(--primary)' }}
                          >
                            <GitBranch size={10} />
                            前置：{item.after.join(', ')}
                          </span>
                        )}
                        {item.due?.date && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}>
                            {item.due.date}{item.due.time ? ` ${item.due.time}` : ''}
                          </span>
                        )}
                        {(item.tags ?? []).map((tg) => (
                          <span key={tg} className="text-[10.5px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
                            #{tg}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAiPreview((prev) =>
                        prev ? { ...prev, tasks: prev.tasks.filter((x) => x.ref !== item.ref) } : null
                      )
                    }
                    className="p-1 rounded-lg hover:bg-[var(--hover-tint)] cursor-pointer shrink-0"
                    style={{ color: 'var(--on-surface-variant)' }}
                    title="移除该步骤"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAiPreview(null)}
                className="px-3.5 py-1.5 rounded-full text-xs cursor-pointer hover:bg-[var(--hover-tint)]"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                重新编辑
              </button>
              <button
                type="button"
                disabled={aiPreview.tasks.length === 0}
                onClick={commitAiDrafts}
                className="px-4 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                <Check size={13} />
                确认写入「{currentFolder ? currentFolder.name : '根目录'}」（{aiPreview.tasks.length} 项）
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
