/**
 * 便签底部常驻极速新增行 + 自然语言实时解析高亮（支持撤销回退为纯文本）
 * - 输入如「明天下午3点 提交报告 高优先级 #工作」实时在输入框内高亮时间、优先级、标签
 * - 提供一键「撤销解析」按钮回退纯文本（不拆解时间/优先级/标签）
 * - 回车即在当前便签上下文中建事项，无需切回主窗口
 */
import React, { useMemo, useRef, useState } from 'react';
import { Clock, Flag, Plus, RotateCcw, Tag } from 'lucide-react';
import { newId, parseQuickAddInput, type HighlightSpan, type TaskPriority } from '@nub/core';
import { useNub, type StickyTab } from '../store/NubContext';

interface StickyQuickAddRowProps {
  tab: StickyTab;
  /** 若当前是智能筛选清单便签，创建新事项时自动带入的默认条件 */
  smartDefaults?: {
    folderId?: string | null;
    priority?: TaskPriority | null;
    tags?: string[];
  };
}

const SPAN_STYLE: Record<HighlightSpan['kind'], { bg: string; color: string }> = {
  time: { bg: 'rgba(245, 196, 81, 0.28)', color: '#fde68a' },
  priority: { bg: 'rgba(244, 63, 94, 0.28)', color: '#fecdd3' },
  tag: { bg: 'rgba(110, 240, 189, 0.24)', color: '#a7f3d0' },
  folder: { bg: 'rgba(56, 189, 248, 0.24)', color: '#bae6fd' },
};

const PRIO_LABEL: Record<TaskPriority, string> = {
  high: '高优先',
  medium: '中优先',
  low: '低优先',
};

export const StickyQuickAddRow: React.FC<StickyQuickAddRowProps> = ({ tab, smartDefaults }) => {
  const { board, snapshot, mutate } = useNub();
  const [text, setText] = useState('');
  const [parseDisabled, setParseDisabled] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(
    () =>
      parseQuickAddInput(text, {
        folders: snapshot.folders,
        today: board.today,
        nowTime: board.nowTime,
        weekStart: snapshot.prefs.week_start ?? 'monday',
        ignoreAll: parseDisabled,
      }),
    [text, snapshot.folders, board.today, board.nowTime, snapshot.prefs.week_start, parseDisabled]
  );

  // 未禁用时的原始解析（用于判断是否原本有可解析片段，便于撤销后再次恢复）
  const rawParsed = useMemo(
    () =>
      parseDisabled
        ? parseQuickAddInput(text, {
            folders: snapshot.folders,
            today: board.today,
            nowTime: board.nowTime,
            weekStart: snapshot.prefs.week_start ?? 'monday',
          })
        : parsed,
    [parseDisabled, parsed, text, snapshot.folders, board.today, board.nowTime, snapshot.prefs.week_start]
  );

  const hasParsedTokens = parsed.spans.length > 0;
  const couldParseTokens = rawParsed.spans.length > 0;

  // 渲染输入框底层同步高亮片段
  const highlightedParts = useMemo(() => {
    if (!text) return null;
    if (parsed.spans.length === 0) return <span>{text}</span>;
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    parsed.spans.forEach((sp, idx) => {
      if (sp.start > cursor) {
        nodes.push(<span key={`t-${idx}`}>{text.slice(cursor, sp.start)}</span>);
      }
      const st = SPAN_STYLE[sp.kind];
      nodes.push(
        <mark
          key={`h-${idx}`}
          data-parse-highlight={sp.kind}
          className="rounded-[3px] text-transparent"
          style={{ background: st.bg, boxShadow: `0 0 0 1px ${st.bg}` }}
        >
          {text.slice(sp.start, sp.end)}
        </mark>
      );
      cursor = sp.end;
    });
    if (cursor < text.length) {
      nodes.push(<span key="tail">{text.slice(cursor)}</span>);
    }
    return nodes;
  }, [text, parsed.spans]);

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const finalTitle = parseDisabled ? trimmed : parsed.cleanTitle || trimmed;
    const defaultFolder =
      tab.kind === 'folder'
        ? tab.targetId
        : smartDefaults?.folderId !== undefined
          ? smartDefaults.folderId
          : null;
    const folderId = (!parseDisabled && parsed.folderId) ? parsed.folderId : defaultFolder;
    const priority = (!parseDisabled && parsed.priority) ? parsed.priority : (smartDefaults?.priority ?? null);
    const due = !parseDisabled ? parsed.due : null;
    const mergedTags = Array.from(
      new Set([...(smartDefaults?.tags ?? []), ...(!parseDisabled ? parsed.tags : [])])
    );

    await mutate(
      [
        {
          op: 'task.create',
          id: newId(),
          folder_id: folderId,
          title: finalTitle,
          due,
          priority,
          tags: mergedTags.length > 0 ? mergedTags : undefined,
        },
      ],
      { silent: true }
    );
    setText('');
    setParseDisabled(false);
    inputRef.current?.focus();
  };

  return (
    <div
      data-sticky-quickadd="true"
      onPointerDown={(e) => e.stopPropagation()}
      className="relative px-2.5 py-2 border-t border-white/[0.08] shrink-0"
      style={{ background: 'rgba(7, 11, 15, 0.88)' }}
    >
      {/* 识别成分实时预览 + 一键撤销回退纯文本条 */}
      {text.trim().length > 0 && couldParseTokens && (
        <div
          data-quickadd-parse-bar="true"
          className="flex items-center justify-between gap-1.5 mb-1.5 px-2 py-1 rounded-lg text-[10px]"
          style={{
            background: 'rgba(18, 28, 36, 0.96)',
            border: '1px solid rgba(245, 196, 81, 0.26)',
          }}
        >
          <div className="flex items-center flex-wrap gap-1 min-w-0">
            {parseDisabled ? (
              <span data-quickadd-plain-mode="true" className="text-slate-400">
                纯文本模式
              </span>
            ) : (
              <>
                {parsed.due && (
                  <span
                    data-parsed-chip="time"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 font-mono"
                  >
                    <Clock size={9} />
                    {parsed.due.date === board.today ? '今天' : parsed.due.date.slice(5)}
                    {parsed.due.from?.time
                      ? ` ${parsed.due.from.time}-${parsed.due.time}`
                      : parsed.due.time
                        ? ` ${parsed.due.time}`
                        : ''}
                  </span>
                )}
                {parsed.priority && (
                  <span
                    data-parsed-chip="priority"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-200 font-semibold"
                  >
                    <Flag size={9} />
                    {PRIO_LABEL[parsed.priority]}
                  </span>
                )}
                {parsed.tags.map((tg) => (
                  <span
                    key={tg}
                    data-parsed-chip="tag"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-400/20 text-emerald-200"
                  >
                    <Tag size={9} />#{tg}
                  </span>
                ))}
              </>
            )}
          </div>

          <button
            type="button"
            data-quickadd-undo-parse="true"
            onClick={() => setParseDisabled((v) => !v)}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 shrink-0 cursor-pointer"
          >
            <RotateCcw size={9} />
            <span>{parseDisabled ? '恢复解析' : '纯文本'}</span>
          </button>
        </div>
      )}

      {/* 底部输入行（左侧极速输入 + 高亮叠加层，右侧留白给「关系图」胶囊按钮不遮挡） */}
      <div className="flex items-center gap-1.5 pr-[76px]">
        <div className="relative flex-1 min-w-0 h-[30px] rounded-lg bg-white/[0.06] border border-white/12 focus-within:border-amber-300/65 overflow-hidden">
          {/* 同步高亮背景镜像层 */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 px-2.5 flex items-center text-[11.5px] whitespace-pre overflow-hidden text-transparent"
          >
            {highlightedParts}
          </div>
          <input
            ref={inputRef}
            data-sticky-quickadd-input="true"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value.trim()) setParseDisabled(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit();
              } else if (e.key === 'Escape' && hasParsedTokens) {
                e.preventDefault();
                setParseDisabled(true);
              }
            }}
            placeholder="快速新增… 如：明天下午3点 提交报告 高优先级 #工作"
            className="relative z-10 w-full h-full px-2.5 bg-transparent text-[11.5px] text-slate-100 placeholder:text-slate-500 outline-none"
          />
        </div>

        <button
          type="button"
          data-sticky-quickadd-submit="true"
          disabled={!text.trim()}
          onClick={() => void handleSubmit()}
          title="回车新建事项"
          className="w-[30px] h-[30px] rounded-lg flex items-center justify-center bg-amber-400/90 hover:bg-amber-300 text-slate-950 disabled:opacity-35 cursor-pointer shrink-0 transition-colors"
        >
          <Plus size={14} strokeWidth={2.6} />
        </button>
      </div>
    </div>
  );
};
