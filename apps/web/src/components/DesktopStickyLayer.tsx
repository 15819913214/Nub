/**
 * 3A 游戏任务 HUD 桌面便签层（支持拖拽合并多标头、悬停秒切、贴边隐藏、弹出到 Windows 独立桌面窗）
 * 特性：
 * 1. 多个便签存在时，每个便签专注展示各自项目的当前主线任务
 * 2. 拖拽一个便签方块叠到另一个便签方块上松手 → 自动合并为多标头集合便签！
 * 3. 鼠标滑过合并便签顶部的各个清单标头（onMouseEnter）→ 瞬间切换看到对应清单的内容
 * 4. 点击标题栏「弹出到 Windows 桌面」按钮 → 打开真正脱离软件主界面的独立桌面便签窗口（实时双向同步）
 * 5. 支持贴边隐藏（左/右/顶边缘磨砂耳朵，悬停或点击丝滑展开）、自由缩放与多便签磁吸对齐
 */
import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  LayoutGrid,
  PanelLeftClose,
  PanelRightClose,
  Split,
  X,
} from 'lucide-react';
import { useNub, type CalendarWidgetMode, type StickyNoteItem, type StickyTab } from '../store/NubContext';
import { QuestHudBody } from './QuestHudBody';

interface AlignGuide {
  axis: 'x' | 'y';
  pos: number;
}

function normalizeTabs(note: StickyNoteItem): StickyTab[] {
  if (note.tabs && note.tabs.length > 0) return note.tabs;
  return [
    {
      id: note.id,
      kind: note.kind,
      targetId: note.targetId,
      title: note.title,
      accent: note.accent,
      calendarMode: note.calendarMode,
    },
  ];
}

export const DesktopStickyLayer: React.FC = () => {
  const {
    stickyNotes,
    updateStickyNote,
    removeStickyNote,
    bringStickyToFront,
    mergeStickyNotes,
    splitStickyTab,
    openNativeDesktopWidget,
    alignStickyNotes,
    setSelectedTaskId,
  } = useNub();

  const [guides, setGuides] = useState<AlignGuide[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  const dragRef = useRef<{
    id: string;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  if (stickyNotes.length === 0) return null;

  const scheduleHidePeek = (id: string) => {
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      setHoveredId((curr) => (curr === id ? null : curr));
    }, 260);
  };

  const cancelHidePeek = (id: string) => {
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    setHoveredId(id);
  };

  const startDrag = (e: React.PointerEvent, note: StickyNoteItem, mode: 'move' | 'resize') => {
    e.preventDefault();
    e.stopPropagation();
    bringStickyToFront(note.id);
    dragRef.current = {
      id: note.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origX: note.x,
      origY: note.y,
      origW: note.width,
      origH: note.height,
    };

    let currentMergeTarget: string | null = null;

    const onMove = (ev: PointerEvent) => {
      const ctx = dragRef.current;
      if (!ctx) return;
      const dx = ev.clientX - ctx.startX;
      const dy = ev.clientY - ctx.startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (ctx.mode === 'resize') {
        const nextW = Math.max(260, Math.min(580, ctx.origW + dx));
        const nextH = Math.max(176, Math.min(680, ctx.origH + dy));
        updateStickyNote(ctx.id, { width: nextW, height: nextH });
        return;
      }

      let nextX = Math.max(4, Math.min(vw - ctx.origW - 4, ctx.origX + dx));
      let nextY = Math.max(4, Math.min(vh - 60, ctx.origY + dy));

      // 检测是否拖到另一个便签方块中心区域（触发合并光晕）
      const centerX = nextX + ctx.origW / 2;
      const centerY = nextY + Math.min(ctx.origH, 160) / 2;
      let hitTarget: string | null = null;
      const activeGuides: AlignGuide[] = [];
      const SNAP = 10;

      for (const other of stickyNotes) {
        if (other.id === ctx.id || other.dockedEdge) continue;
        // 中心落入对方区域 -> 准备拖拽合并
        if (
          centerX >= other.x + 12 &&
          centerX <= other.x + other.width - 12 &&
          centerY >= other.y + 8 &&
          centerY <= other.y + (other.collapsed ? 48 : other.height) - 8
        ) {
          hitTarget = other.id;
        }
        // 边线智能磁吸对齐
        if (Math.abs(nextX - other.x) <= SNAP) {
          nextX = other.x;
          activeGuides.push({ axis: 'x', pos: other.x });
        } else if (Math.abs(nextX - (other.x + other.width + 12)) <= SNAP) {
          nextX = other.x + other.width + 12;
          activeGuides.push({ axis: 'x', pos: other.x + other.width });
        }
        if (Math.abs(nextY - other.y) <= SNAP) {
          nextY = other.y;
          activeGuides.push({ axis: 'y', pos: other.y });
        }
      }

      currentMergeTarget = hitTarget;
      setMergeTargetId(hitTarget);
      setGuides(activeGuides);
      updateStickyNote(ctx.id, { x: nextX, y: nextY, dockedEdge: null });
    };

    const onUp = (ev: PointerEvent) => {
      const ctx = dragRef.current;
      dragRef.current = null;
      setGuides([]);
      setMergeTargetId(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);

      if (!ctx || ctx.mode !== 'move') return;

      // 松手落在目标便签上 -> 合并两个便签方块为多标头任务组！
      if (currentMergeTarget) {
        mergeStickyNotes(ctx.id, currentMergeTarget);
        return;
      }

      // 拖至屏幕边缘自动贴边隐藏
      const vw = window.innerWidth;
      const finalX = ctx.origX + (ev.clientX - ctx.startX);
      const finalY = ctx.origY + (ev.clientY - ctx.startY);
      if (finalX <= 16) {
        updateStickyNote(ctx.id, { dockedEdge: 'left', x: 0 });
      } else if (finalX + ctx.origW >= vw - 16) {
        updateStickyNote(ctx.id, { dockedEdge: 'right', x: vw - ctx.origW });
      } else if (finalY <= 12) {
        updateStickyNote(ctx.id, { dockedEdge: 'top', y: 0 });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <>
      {/* 磁吸对齐参考虚线 */}
      {guides.map((g, idx) => (
        <div
          key={`${g.axis}-${idx}`}
          className="fixed pointer-events-none z-[115]"
          style={
            g.axis === 'x'
              ? { left: g.pos, top: 0, bottom: 0, width: 1, borderLeft: '1.5px dashed #f5c451', opacity: 0.8 }
              : { top: g.pos, left: 0, right: 0, height: 1, borderTop: '1.5px dashed #f5c451', opacity: 0.8 }
          }
        />
      ))}

      {/* 多便签存在时的右下角极简控制条 */}
      {stickyNotes.length >= 2 && (
        <div
          className="fixed bottom-4 right-4 z-[95] flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium text-slate-100"
          style={{
            background: 'rgba(17, 22, 26, 0.88)',
            backdropFilter: 'blur(18px)',
            border: '1px solid rgba(245, 196, 81, 0.3)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.34)',
          }}
        >
          <span className="px-1.5 text-amber-300/90">便签组（{stickyNotes.length} · 互拖可合并）</span>
          <button
            type="button"
            onClick={() => alignStickyNotes('tile-right')}
            className="px-2 py-1 rounded-full hover:bg-white/10 cursor-pointer inline-flex items-center gap-1"
          >
            <LayoutGrid size={11.5} />
            右列
          </button>
          <button
            type="button"
            onClick={() => alignStickyNotes('tile-left')}
            className="px-2 py-1 rounded-full hover:bg-white/10 cursor-pointer"
          >
            左列
          </button>
          <button
            type="button"
            onClick={() => alignStickyNotes('cascade')}
            className="px-2 py-1 rounded-full hover:bg-white/10 cursor-pointer inline-flex items-center gap-1"
          >
            <Layers size={11.5} />
            层叠
          </button>
        </div>
      )}

      {/* 所有 3A 任务便签与桌面日历便签实例 */}
      {stickyNotes.map((note) => {
        const tabs = normalizeTabs(note);
        const activeTab = tabs.find((t) => t.id === note.activeTabId) ?? tabs[0];
        const isDocked = note.dockedEdge !== null;
        const isPeeking = hoveredId === note.id;
        const isMergeTarget = mergeTargetId === note.id;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 820;

        // 贴边隐藏且未展开：在视口安全内侧显示 3A 暗金磨砂边缘标签耳朵
        if (isDocked && !isPeeking) {
          const isTop = note.dockedEdge === 'top';
          const isRight = note.dockedEdge === 'right';
          return (
            <button
              key={note.id}
              type="button"
              onMouseEnter={() => cancelHidePeek(note.id)}
              onClick={() => cancelHidePeek(note.id)}
              title={`悬停或点击展开贴边便签：${activeTab.title}`}
              aria-label={`展开贴边便签：${activeTab.title}`}
              className="fixed z-[96] flex items-center justify-center gap-1 cursor-pointer transition-all duration-200 hover:brightness-110"
              style={
                isTop
                  ? {
                      top: 0,
                      left: Math.max(40, Math.min(vw - 168, note.x + note.width / 2 - 72)),
                      width: 144,
                      height: 26,
                      borderRadius: '0 0 12px 12px',
                      background: 'linear-gradient(135deg, #1b2228, #0f1419)',
                      border: '1px solid rgba(245, 196, 81, 0.5)',
                      borderTop: 'none',
                      color: '#f8d57e',
                      boxShadow: '0 8px 22px rgba(0,0,0,0.32)',
                    }
                  : {
                      top: Math.max(64, Math.min(vh - 140, note.y + 18)),
                      ...(isRight ? { right: 0, borderRadius: '12px 0 0 12px' } : { left: 0, borderRadius: '0 12px 12px 0' }),
                      width: 28,
                      minHeight: 104,
                      padding: '10px 4px',
                      writingMode: 'vertical-rl',
                      background: 'linear-gradient(180deg, #1d242a, #10151a)',
                      border: '1px solid rgba(245, 196, 81, 0.5)',
                      ...(isRight ? { borderRight: 'none' } : { borderLeft: 'none' }),
                      color: '#f8d57e',
                      boxShadow: isRight ? '-4px 6px 24px rgba(0,0,0,0.34)' : '4px 6px 24px rgba(0,0,0,0.34)',
                    }
              }
            >
              <span className="text-[11px] font-bold tracking-wider truncate max-h-[86px]">
                ◆ {activeTab.title}
              </span>
            </button>
          );
        }

        const safeLeft =
          note.dockedEdge === 'right'
            ? Math.max(8, vw - note.width - 8)
            : note.dockedEdge === 'left'
              ? 8
              : Math.max(8, Math.min(vw - note.width - 8, note.x));
        const safeTop =
          note.dockedEdge === 'top' ? 8 : Math.max(8, Math.min(vh - 80, note.y));

        const dynamicHeight = note.collapsed
          ? 42
          : activeTab.kind === 'calendar'
            ? Math.max(360, note.height)
            : note.expandedQueue
              ? Math.max(340, note.height)
              : Math.max(216, note.height);

        return (
          <div
            key={note.id}
            onMouseEnter={() => {
              if (isDocked) cancelHidePeek(note.id);
            }}
            onMouseLeave={() => {
              if (isDocked) scheduleHidePeek(note.id);
            }}
            onMouseDown={() => bringStickyToFront(note.id)}
            className="fixed flex flex-col rounded-[16px] overflow-hidden select-none nub-animate-in"
            style={{
              left: safeLeft,
              top: safeTop,
              width: note.width,
              height: dynamicHeight,
              zIndex: note.zIndex,
              opacity: note.opacity,
              transition: dragRef.current?.id === note.id ? 'none' : 'height 0.24s ease, box-shadow 0.2s ease',
              background: 'linear-gradient(165deg, rgba(20, 25, 31, 0.92), rgba(11, 15, 19, 0.95))',
              backdropFilter: 'blur(26px) saturate(160%)',
              WebkitBackdropFilter: 'blur(26px) saturate(160%)',
              border: isMergeTarget
                ? '2px solid #f5c451'
                : '1px solid rgba(245, 196, 81, 0.34)',
              boxShadow: isMergeTarget
                ? '0 0 0 4px rgba(245, 196, 81, 0.22), 0 22px 54px rgba(0,0,0,0.55)'
                : '0 22px 52px -12px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
            }}
          >
            {/* 合并提示遮罩 */}
            {isMergeTarget && (
              <div className="absolute inset-0 z-40 flex items-center justify-center bg-amber-500/18 backdrop-blur-[2px] pointer-events-none">
                <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-400 text-slate-950 shadow-lg">
                  ◆ 松手合并为多标头任务便签
                </span>
              </div>
            )}

            {/* 顶部 3A 多标头栏（拖拽移动 + 鼠标滑过标头即刻秒切清单内容！） */}
            <div
              onPointerDown={(e) => startDrag(e, note, 'move')}
              className="min-h-[40px] px-2.5 py-1.5 flex items-center justify-between gap-1.5 shrink-0 cursor-grab active:cursor-grabbing border-b border-white/10"
              style={{
                background: 'linear-gradient(90deg, rgba(245, 196, 81, 0.12), rgba(255,255,255,0.02))',
              }}
            >
              {/* 多清单标头胶囊（鼠标移入即秒切！） */}
              <div
                className="flex items-center gap-1 overflow-x-auto nub-scroll flex-1 min-w-0"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {tabs.map((tb) => {
                  const isActive = tb.id === activeTab.id;
                  return (
                    <div
                      key={tb.id}
                      onMouseEnter={() => {
                        if (!isActive) {
                          updateStickyNote(note.id, { activeTabId: tb.id });
                        }
                      }}
                      onClick={() => updateStickyNote(note.id, { activeTabId: tb.id })}
                      title={tabs.length > 1 ? `鼠标滑过即可切换至「${tb.title}」` : tb.title}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-bold cursor-pointer shrink-0 transition-all"
                      style={{
                        background: isActive ? 'rgba(245, 196, 81, 0.22)' : 'rgba(255,255,255,0.05)',
                        color: isActive ? '#f8d57e' : 'rgba(203, 213, 225, 0.72)',
                        border: isActive ? '1px solid rgba(245, 196, 81, 0.48)' : '1px solid transparent',
                      }}
                    >
                      <span className="truncate max-w-[100px]">{tb.title}</span>
                      {tabs.length > 1 && isActive && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            splitStickyTab(note.id, tb.id);
                          }}
                          title="将此标头拆分为独立便签"
                          className="ml-0.5 hover:text-white cursor-pointer"
                        >
                          <Split size={10} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 右侧桌面控制按钮 */}
              <div
                className="flex items-center gap-0.5 shrink-0 text-slate-300"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {/* 弹出真正脱离主界面的 Windows 桌面独立窗 */}
                <button
                  type="button"
                  onClick={() => openNativeDesktopWidget(note.id)}
                  title="弹出到 Windows 桌面独立窗口（可脱离软件自由放置任意桌面位置）"
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-amber-400/20 hover:text-amber-300 cursor-pointer"
                >
                  <ExternalLink size={12.5} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (note.dockedEdge === 'right') {
                      updateStickyNote(note.id, { dockedEdge: null, x: Math.max(24, vw - note.width - 24) });
                      setHoveredId(null);
                    } else {
                      setHoveredId(null);
                      updateStickyNote(note.id, { dockedEdge: 'right' });
                    }
                  }}
                  title={note.dockedEdge === 'right' ? '取消贴边隐藏' : '贴右侧边缘自动隐藏'}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 cursor-pointer"
                  style={{ color: note.dockedEdge === 'right' ? '#f8d57e' : undefined }}
                >
                  <PanelRightClose size={12.5} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (note.dockedEdge === 'left') {
                      updateStickyNote(note.id, { dockedEdge: null, x: 24 });
                      setHoveredId(null);
                    } else {
                      setHoveredId(null);
                      updateStickyNote(note.id, { dockedEdge: 'left' });
                    }
                  }}
                  title={note.dockedEdge === 'left' ? '取消贴边隐藏' : '贴左侧边缘自动隐藏'}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 cursor-pointer"
                  style={{ color: note.dockedEdge === 'left' ? '#f8d57e' : undefined }}
                >
                  <PanelLeftClose size={12.5} />
                </button>

                <button
                  type="button"
                  onClick={() => updateStickyNote(note.id, { collapsed: !note.collapsed })}
                  title={note.collapsed ? '展开' : '收起'}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 cursor-pointer"
                >
                  {note.collapsed ? <ChevronDown size={12.5} /> : <ChevronUp size={12.5} />}
                </button>

                <button
                  type="button"
                  onClick={() => removeStickyNote(note.id)}
                  title="关闭便签"
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                >
                  <X size={12.5} />
                </button>
              </div>
            </div>

            {/* 3A 任务追踪 HUD 正文 / 桌面日历正文 */}
            {!note.collapsed && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 min-h-0">
                  <QuestHudBody
                    tab={activeTab}
                    expandedQueue={Boolean(note.expandedQueue)}
                    onToggleExpand={() => updateStickyNote(note.id, { expandedQueue: !note.expandedQueue })}
                    onCalendarModeChange={(nextMode: CalendarWidgetMode) => {
                      const nextTabs = tabs.map((tb) =>
                        tb.id === activeTab.id ? { ...tb, calendarMode: nextMode } : tb
                      );
                      updateStickyNote(note.id, { tabs: nextTabs, calendarMode: nextMode });
                    }}
                    onTaskSelect={(tid) => setSelectedTaskId(tid)}
                  />
                </div>

                {/* 极简底条：透明度微调 + 弹出独立桌面窗提示 + 缩放手柄 */}
                <div className="px-3 py-1.5 border-t border-white/10 flex items-center justify-between gap-2 text-[10px] text-slate-400 shrink-0">
                  <span>{tabs.length > 1 ? `悬停标头秒切 · ${tabs.length} 个清单已合并` : '拖到其他便签可合并 · 右上角弹桌面窗'}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="range"
                      min={0.55}
                      max={1}
                      step={0.05}
                      value={note.opacity}
                      onChange={(e) => updateStickyNote(note.id, { opacity: Number(e.target.value) })}
                      title={`透明度 ${Math.round(note.opacity * 100)}%`}
                      className="w-11 accent-amber-400 cursor-pointer"
                    />
                    <div
                      onPointerDown={(e) => startDrag(e, note, 'resize')}
                      title="拖拽自由缩放"
                      className="w-3.5 h-3.5 cursor-nwse-resize flex items-end justify-end opacity-55 hover:opacity-100"
                    >
                      <svg width="9" height="9" viewBox="0 0 10 10">
                        <path d="M9 1L1 9M9 5L5 9" stroke="#f8d57e" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
};
