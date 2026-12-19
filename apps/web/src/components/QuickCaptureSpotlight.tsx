/**
 * Alt + Space 全局极简多模态快记悬浮搜索框（Quick Capture Spotlight）
 * 特性：
 * 1. 支持独立透明窗口模式（standalone=true，在 Windows 客户端中按 Alt+Space 只呼出此搜索框，绝不带出主软件背景）
 * 2. 搜索框顶缘站立一只灵动的 Nub 字母「N」机器人（支持点击跳跃互动、开启 AI 润色时欢呼亮眼）
 * 3. 支持在「设置 → 快记浮窗」中自由调试风格主题、宽度、圆角、透明度、字体与机器人大小并实时生效
 * 4. 支持多行输入换行、Ctrl+V 粘贴截图/拖入文件、后置「✦ AI 润色」开关与「目标文件夹」选择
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
import {
  CAPTURE_STYLE_PRESETS,
  loadCaptureStyle,
  type QuickCaptureStyleConfig,
} from '../store/captureStyle';
import { FolderIcon } from './FolderIcon';
import { NubMascot } from '../landing/NubMascot';
import {
  organizeMultimodalWithAi,
  readMultimodalFile,
  type AiParsedTaskDraft,
  type MultimodalAttachmentInput,
} from '../services/aiClient';

interface CaptureBridge {
  isNative?: boolean;
  hideCaptureWindow?: () => void;
  resizeCaptureWindow?: (width: number, height: number) => void;
  onCaptureFocus?: (cb: () => void) => () => void;
}

export const QuickCaptureSpotlight: React.FC<{ standalone?: boolean }> = ({ standalone = false }) => {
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
  const [mascotJump, setMascotJump] = useState(0);
  const [styleCfg, setStyleCfg] = useState<QuickCaptureStyleConfig>(() => loadCaptureStyle());

  // AI 润色拆解后的可视化确认草稿
  const [aiPreview, setAiPreview] = useState<{
    summary?: string;
    modelUsed: string;
    tasks: AiParsedTaskDraft[];
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rootWrapRef = useRef<HTMLDivElement>(null);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: CaptureBridge }).nubDesktop
      : undefined;

  const activeAiConfig = useMemo(
    () => aiConfigs.find((c) => c.active) ?? aiConfigs[0] ?? null,
    [aiConfigs]
  );

  // 实时同步「设置 → 快记浮窗」中的样式调试结果
  useEffect(() => {
    const syncStyle = () => setStyleCfg(loadCaptureStyle());
    window.addEventListener('nub-capture-style-changed', syncStyle);
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel('nub-desktop-sync');
      ch.onmessage = (ev) => {
        if ((ev.data as { type?: string })?.type === 'capture-style-updated') {
          syncStyle();
        }
      };
    }
    return () => {
      window.removeEventListener('nub-capture-style-changed', syncStyle);
      ch?.close();
    };
  }, []);

  // 独立窗口模式：监听主进程呼出聚焦信号 & 按 Esc 隐藏
  useEffect(() => {
    if (!standalone) return;
    const unsub = bridge?.onCaptureFocus?.(() => {
      setErrorMsg(null);
      setFolderMenuOpen(false);
      setMascotJump((j) => j + 1);
      window.setTimeout(() => textareaRef.current?.focus(), 30);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFolderMenuOpen(false);
        bridge?.hideCaptureWindow?.();
      }
    };
    window.addEventListener('keydown', onKey);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
    return () => {
      unsub?.();
      window.removeEventListener('keydown', onKey);
    };
  }, [standalone, bridge]);

  // 独立窗口模式：根据内容动态自适应 Electron 窗口尺寸，避免裁切下拉菜单或 AI 预览
  useEffect(() => {
    if (!standalone || !bridge?.resizeCaptureWindow) return;
    const el = rootWrapRef.current;
    if (!el) return;
    const reportSize = () => {
      const targetW = Math.min(880, Math.max(540, styleCfg.width + 40));
      const measuredH = Math.ceil(el.scrollHeight) + (folderMenuOpen ? 210 : 28);
      const targetH = Math.min(720, Math.max(210, measuredH));
      bridge.resizeCaptureWindow?.(targetW, targetH);
    };
    reportSize();
    const ro = new ResizeObserver(reportSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [standalone, bridge, styleCfg.width, styleCfg.mascotSize, styleCfg.showMascot, folderMenuOpen, aiPreview, attachments.length, text]);

  // 每次打开内嵌浮窗时同步默认文件夹并自动聚焦
  useEffect(() => {
    if (!standalone && quickCaptureOpen) {
      setTargetFolderId(activeView === 'folder' ? activeFolderId : null);
      setFolderMenuOpen(false);
      setErrorMsg(null);
      setMascotJump((j) => j + 1);
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
  }, [standalone, quickCaptureOpen, activeView, activeFolderId]);

  // 多行文本框自动增高
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(200, Math.max(44, el.scrollHeight))}px`;
  }, [text, quickCaptureOpen, standalone]);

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

  const { mounted, state: animState } = useAnimatedPresence(standalone || quickCaptureOpen, 195);

  if (!standalone && !mounted) return null;

  const presetTheme = CAPTURE_STYLE_PRESETS[styleCfg.preset] ?? CAPTURE_STYLE_PRESETS['aurora-glass'];

  const closeSelf = () => {
    setFolderMenuOpen(false);
    if (standalone) {
      bridge?.hideCaptureWindow?.();
    } else {
      setQuickCaptureOpen(false);
    }
  };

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
      setMascotJump((j) => j + 1);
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
    closeSelf();
  };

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
      setMascotJump((j) => j + 1);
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
    closeSelf();
  };

  const cardBody = (
    <div
      ref={rootWrapRef}
      onClick={(e) => e.stopPropagation()}
      className={`relative mx-auto w-full ${
        standalone ? '' : animState === 'enter' ? 'nub-spotlight-card' : 'nub-spotlight-card-out'
      }`}
      style={{
        maxWidth: styleCfg.width,
        paddingTop: styleCfg.showMascot ? Math.round(styleCfg.mascotSize * 0.94) : 8,
      }}
    >
      {/* 站在搜索框顶缘上的 Nub 字母 N 机器人（可点击跳跃互动） */}
      {styleCfg.showMascot && (
        <div
          className="absolute left-8 z-20 pointer-events-auto"
          style={{
            top: 2,
          }}
        >
          <NubMascot
            size={styleCfg.mascotSize}
            mood={aiEnabled ? 'excited' : 'happy'}
            jumpSignal={mascotJump}
            bubblePlacement="none"
            onClick={() => setMascotJump((j) => j + 1)}
          />
        </div>
      )}

      {/* 极简搜索框主体 */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className="w-full transition-all overflow-visible relative z-10"
        style={{
          background: presetTheme.bg(styleCfg.opacity),
          color: presetTheme.text,
          borderRadius: styleCfg.radius,
          backdropFilter: 'blur(26px) saturate(160%)',
          WebkitBackdropFilter: 'blur(26px) saturate(160%)',
          border: dragOver
            ? '1.8px dashed var(--primary)'
            : aiEnabled
              ? presetTheme.aiBorder
              : presetTheme.border,
          boxShadow: presetTheme.shadow,
        }}
      >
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

        <div className="p-3.5 sm:p-4">
          {/* 粘贴/拖入的图片与文件预览条 */}
          {attachments.length > 0 && (
            <div
              className="flex items-center gap-2 flex-wrap mb-2.5 pb-2 border-b"
              style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}
            >
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="group relative inline-flex items-center gap-2 pr-2 pl-1.5 py-1 rounded-xl text-xs max-w-[220px]"
                  style={{ background: presetTheme.chipBg, color: presetTheme.text }}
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
                    <div className="text-[10px]" style={{ color: presetTheme.muted }}>
                      {att.isImage ? '图片' : `${Math.max(1, Math.round(att.size / 1024))} KB`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="p-0.5 rounded-full hover:bg-black/10 cursor-pointer shrink-0"
                    style={{ color: presetTheme.muted }}
                    title="移除"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 多行输入框 + 后置 2 大核心按钮 */}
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
                  ? '输入想法、粘贴截图或拖入文件，AI 自动拆解先后顺序…（Ctrl+Enter 执行）'
                  : '快速记下待办事项…（Shift+Enter 换行 · Ctrl+V 贴图/文件 · Esc 关闭）'
              }
              className="flex-1 bg-transparent resize-none outline-none leading-relaxed py-2 px-1.5 placeholder:opacity-55"
              style={{ color: presetTheme.text, fontSize: styleCfg.fontSize, minHeight: 44 }}
            />

            <div className="flex items-center gap-1.5 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="添加图片或文件"
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/10 cursor-pointer transition-colors"
                style={{ color: presetTheme.muted }}
              >
                <Paperclip size={15} />
              </button>

              {/* 按钮 1：AI 润色拆解 */}
              <button
                type="button"
                onClick={() => {
                  setAiEnabled((v) => !v);
                  setMascotJump((j) => j + 1);
                  setErrorMsg(null);
                }}
                title={aiEnabled ? '已开启 AI 多模态润色拆解' : '开启 AI 润色与逻辑拆解'}
                className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-all"
                style={{
                  background: aiEnabled ? 'var(--primary)' : presetTheme.chipBg,
                  color: aiEnabled ? 'var(--on-primary)' : presetTheme.muted,
                  boxShadow: aiEnabled ? '0 4px 14px color-mix(in srgb, var(--primary) 40%, transparent)' : undefined,
                }}
              >
                <Sparkles size={13} />
                <span>AI 润色</span>
              </button>

              {/* 按钮 2：选择目录文件夹 */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFolderMenuOpen((v) => !v)}
                  title="选择新事项存放目录"
                  className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors hover:brightness-95 max-w-[138px]"
                  style={{
                    background: presetTheme.chipBg,
                    color: presetTheme.text,
                  }}
                >
                  {currentFolder ? (
                    <FolderIcon icon={currentFolder.icon} size={13} color={currentFolder.color} />
                  ) : (
                    <FolderIconLucide size={13} style={{ color: presetTheme.muted }} />
                  )}
                  <span className="truncate">{currentFolder ? currentFolder.name : '根目录'}</span>
                  <ChevronDown size={12} style={{ color: presetTheme.muted }} />
                </button>

                {folderMenuOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 rounded-2xl p-1.5 z-30 max-h-56 overflow-y-auto nub-scroll"
                    style={{
                      background: 'var(--group-bg)',
                      color: 'var(--on-surface)',
                      border: '1px solid var(--outline-variant)',
                      boxShadow: '0 16px 40px rgba(0,0,0,0.24)',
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
                          <FolderIcon icon={folder.icon} size={13} color={folder.color} />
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

              {standalone && (
                <button
                  type="button"
                  onClick={closeSelf}
                  title="隐藏搜索框 (Esc)"
                  className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/10 cursor-pointer"
                  style={{ color: presetTheme.muted }}
                >
                  <X size={13.5} />
                </button>
              )}
            </div>
          </div>

          {/* 极简底部状态微提示 */}
          <div className="flex items-center justify-between px-1.5 pt-1 text-[11px]" style={{ color: presetTheme.muted }}>
            <span>
              {aiEnabled
                ? activeAiConfig
                  ? `✦ ${activeAiConfig.name}（${activeAiConfig.model}）已就绪`
                  : '✦ 尚未配置 AI 密钥'
                : 'Shift+Enter 换行 · Ctrl+V 贴图/文件 · Alt+Space / Esc 隐藏'}
            </span>
            {aiEnabled && !activeAiConfig && !standalone && (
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

        {/* AI 润色拆解预览面板 */}
        {aiPreview && (
          <div
            className="border-t px-4 py-3.5 space-y-3"
            style={{
              borderColor: 'color-mix(in srgb, var(--outline-variant) 55%, transparent)',
              borderBottomLeftRadius: styleCfg.radius,
              borderBottomRightRadius: styleCfg.radius,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles size={14} style={{ color: 'var(--primary)' }} className="shrink-0" />
                <span className="text-xs font-semibold truncate">
                  {aiPreview.summary || `AI 已整理为 ${aiPreview.tasks.length} 项有序待办`}
                </span>
              </div>
              <span className="text-[11px] shrink-0" style={{ color: presetTheme.muted }}>
                {aiPreview.modelUsed}
              </span>
            </div>

            <div className="space-y-1.5 max-h-[240px] overflow-y-auto nub-scroll pr-1">
              {aiPreview.tasks.map((item, idx) => (
                <div
                  key={item.ref}
                  className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl border"
                  style={{
                    background: presetTheme.chipBg,
                    borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)',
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
                        <div className="text-xs mt-0.5 line-clamp-2" style={{ color: presetTheme.muted }}>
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
                    className="p-1 rounded-lg hover:bg-black/10 cursor-pointer shrink-0"
                    style={{ color: presetTheme.muted }}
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
                className="px-3.5 py-1.5 rounded-full text-xs cursor-pointer hover:bg-black/10"
                style={{ color: presetTheme.muted }}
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

  // 独立窗口模式：完全透明背景、无暗色遮罩，只悬浮展示搜索框与机器人
  if (standalone) {
    return (
      <div className="w-screen min-h-screen px-4 pb-4 flex items-start justify-center bg-transparent">
        {cardBody}
      </div>
    );
  }

  // 网页版内嵌模式：轻量透明聚焦层
  return (
    <div
      className={`fixed inset-0 z-[120] flex items-start justify-center pt-[10vh] px-4 nub-spotlight-backdrop ${
        animState === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
      }`}
      onClick={closeSelf}
    >
      {cardBody}
    </div>
  );
};
