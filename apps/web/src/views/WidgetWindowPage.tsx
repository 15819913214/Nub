/**
 * Windows 原生独立桌面便签 / 桌面日历小窗视图（路由：/widget/sticky/:id）
 * 1. 主进程坐标驱动拖拽移动 + 八向自由边缘拉伸缩放（含指针捕获与失焦自动释放，彻底杜绝卡死）
 * 2. 便签标题居中对齐（支持双击原地编辑标题），吸附/透明度/固定展示/穿透合并收拢于右上角统一控制
 * 3. 四边隐藏停靠时完整、清晰地显示便签标题（左右侧采用清晰竖排中文标题，上下侧水平居中）
 * 4. 界面极度清爽，无任何多余状态与教学提示文案
 */
import React, { useEffect, useRef, useState } from 'react';
import { useRoute } from 'wouter';
import {
  Eye,
  Lock,
  Magnet,
  PanelTopClose,
  PanelTopOpen,
  SlidersHorizontal,
  Split,
  X,
} from 'lucide-react';
import { NubProvider, useNub, type CalendarWidgetMode, type StickyTab } from '../store/NubContext';
import { QuestHudBody } from '../components/QuestHudBody';

type DockEdge = 'left' | 'right' | 'top' | 'bottom' | null;
type HoverMode = 'always-open' | 'hover-expand';
type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface DesktopBridge {
  isNative?: boolean;
  startStickyDrag?: (noteId: string) => void;
  moveStickyDrag?: (noteId: string) => void;
  endStickyDrag?: (noteId: string) => void;
  startStickyResize?: (noteId: string, edge: ResizeEdge) => void;
  moveStickyResize?: (noteId: string) => void;
  endStickyResize?: (noteId: string) => void;
  setStickyAutoDock?: (noteId: string, enabled: boolean) => void;
  setStickyHoverMode?: (noteId: string, mode: HoverMode) => void;
  dockStickyWindow?: (noteId: string, edge: DockEdge) => void;
  setStickyOpacity?: (noteId: string, opacity: number) => void;
  setStickyClickThrough?: (noteId: string, locked: boolean) => void;
  closeStickyWindow?: (noteId: string) => void;
  onStickyState?: (
    cb: (payload: {
      dockedEdge?: DockEdge;
      autoDock?: boolean;
      hoverMode?: HoverMode;
      collapsed?: boolean;
      mergeHover?: boolean;
      opacity?: number;
      clickThrough?: boolean;
    }) => void
  ) => () => void;
}

function playMagneticSnapTone() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(780, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // 忽略
  }
}

const WidgetWindowInner: React.FC<{ noteId: string }> = ({ noteId }) => {
  const { ready, stickyNotes, updateStickyNote, splitStickyTab, removeStickyNote } = useNub();
  const note = stickyNotes.find((n) => n.id === noteId);

  const [dockedEdge, setDockedEdge] = useState<DockEdge>(null);
  const [autoDock, setAutoDock] = useState<boolean>(true);
  const [hoverMode, setHoverMode] = useState<HoverMode>('always-open');
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [mergeHover, setMergeHover] = useState<boolean>(false);
  const [opacity, setOpacity] = useState<number>(0.96);
  const [clickThrough, setClickThrough] = useState<boolean>(false);
  const [toolsOpen, setToolsOpen] = useState<boolean>(false);

  // 双击修改标题栏内联编辑状态
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string>('');

  const prevMergeHoverRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const resizingRef = useRef(false);
  const rafMoveRef = useRef<number | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: DesktopBridge }).nubDesktop
      : undefined;

  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // 点击右上角收纳面板外部自动关闭
  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: PointerEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [toolsOpen]);

  // 订阅主进程权威状态同步
  useEffect(() => {
    if (!bridge?.onStickyState) return;
    return bridge.onStickyState((st) => {
      if (st.dockedEdge !== undefined) setDockedEdge(st.dockedEdge);
      if (st.autoDock !== undefined) setAutoDock(st.autoDock);
      if (st.hoverMode !== undefined) setHoverMode(st.hoverMode);
      if (st.collapsed !== undefined) {
        setCollapsed(st.collapsed);
        if (st.collapsed) setToolsOpen(false);
      }
      if (st.opacity !== undefined) setOpacity(st.opacity);
      if (st.clickThrough !== undefined) setClickThrough(st.clickThrough);
      if (st.mergeHover !== undefined) {
        if (st.mergeHover && !prevMergeHoverRef.current) playMagneticSnapTone();
        prevMergeHoverRef.current = st.mergeHover;
        setMergeHover(st.mergeHover);
      }
    });
  }, [bridge]);

  // 丝滑自定义桌面窗口拖拽移动 + 八向自由拉伸缩放（带失焦/松键双保险，彻底防卡死）
  useEffect(() => {
    const finishInteraction = () => {
      if (rafMoveRef.current !== null) {
        cancelAnimationFrame(rafMoveRef.current);
        rafMoveRef.current = null;
      }
      if (draggingRef.current) {
        draggingRef.current = false;
        bridge?.endStickyDrag?.(noteId);
      }
      if (resizingRef.current) {
        resizingRef.current = false;
        bridge?.endStickyResize?.(noteId);
      }
      dragStartRef.current = null;
    };

    const onMove = (e: PointerEvent) => {
      if (!bridge?.isNative) return;
      // 鼠标主键已松开但漏收 pointerup 时立即自动结束，防止卡死
      if ((draggingRef.current || resizingRef.current || dragStartRef.current) && e.buttons === 0) {
        finishInteraction();
        return;
      }

      if (resizingRef.current) {
        if (rafMoveRef.current === null) {
          rafMoveRef.current = window.requestAnimationFrame(() => {
            rafMoveRef.current = null;
            if (resizingRef.current) bridge.moveStickyResize?.(noteId);
          });
        }
        return;
      }

      if (!dragStartRef.current) return;
      if (!draggingRef.current) {
        const dist = Math.hypot(e.clientX - dragStartRef.current.x, e.clientY - dragStartRef.current.y);
        if (dist < 3) return;
        draggingRef.current = true;
        bridge.startStickyDrag?.(noteId);
      }
      if (rafMoveRef.current === null) {
        rafMoveRef.current = window.requestAnimationFrame(() => {
          rafMoveRef.current = null;
          if (draggingRef.current) bridge.moveStickyDrag?.(noteId);
        });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finishInteraction);
    window.addEventListener('pointercancel', finishInteraction);
    window.addEventListener('blur', finishInteraction);
    return () => {
      finishInteraction();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finishInteraction);
      window.removeEventListener('pointercancel', finishInteraction);
      window.removeEventListener('blur', finishInteraction);
    };
  }, [bridge, noteId]);

  const beginDragPointer = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || editingTabId || resizingRef.current) return;
    if ((e.target as HTMLElement).closest('button, input, textarea, [data-sticky-tools-popover]')) return;
    if (!bridge?.isNative) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略
    }
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const beginResizePointer = (edge: ResizeEdge) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !bridge?.isNative || collapsed) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略
    }
    resizingRef.current = true;
    setToolsOpen(false);
    bridge.startStickyResize?.(noteId, edge);
  };

  if (!ready) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#0f1419]/95 text-slate-300 text-xs rounded-2xl">
        加载中…
      </div>
    );
  }

  if (!note) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-2 bg-[#0f1419]/95 text-slate-300 text-xs p-4 text-center rounded-2xl border border-amber-300/35">
        <div className="text-amber-300 font-bold">便签已关闭</div>
        <button
          type="button"
          onClick={() => {
            bridge?.closeStickyWindow?.(noteId);
            window.close();
          }}
          className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 cursor-pointer"
        >
          关闭窗口
        </button>
      </div>
    );
  }

  const tabs: StickyTab[] =
    note.tabs && note.tabs.length > 0
      ? note.tabs
      : [
          {
            id: note.id,
            kind: note.kind,
            targetId: note.targetId,
            title: note.title,
            accent: note.accent,
            calendarMode: note.calendarMode,
          },
        ];

  const activeTab = tabs.find((t) => t.id === note.activeTabId) ?? tabs[0];

  const handleOpacityChange = (val: number) => {
    setOpacity(val);
    updateStickyNote(note.id, { opacity: val });
    bridge?.setStickyOpacity?.(note.id, val);
  };

  const commitTitleRename = (tabId: string) => {
    const trimmed = titleDraft.trim();
    setEditingTabId(null);
    if (!trimmed) return;
    const nextTabs = tabs.map((tb) => (tb.id === tabId ? { ...tb, title: trimmed } : tb));
    const patch: Partial<typeof note> = { tabs: nextTabs };
    if (tabId === activeTab.id || tabs.length === 1) {
      patch.title = trimmed;
    }
    updateStickyNote(note.id, patch);
  };

  const toggleHoverMode = () => {
    const next: HoverMode = hoverMode === 'always-open' ? 'hover-expand' : 'always-open';
    setHoverMode(next);
    if (!bridge?.isNative && next === 'always-open') {
      setCollapsed(false);
    }
    bridge?.setStickyHoverMode?.(note.id, next);
  };

  const toggleAutoDock = () => {
    const next = !autoDock;
    setAutoDock(next);
    if (!next && dockedEdge) {
      setDockedEdge(null);
      setCollapsed(false);
    }
    bridge?.setStickyAutoDock?.(note.id, next);
  };

  // ==================== 视图 A：四边吸附收起态（停靠屏幕侧面时始终清晰显示便签标题） ====================
  if (dockedEdge && collapsed) {
    const isHorizontal = dockedEdge === 'top' || dockedEdge === 'bottom';
    const radiusMap: Record<Exclude<DockEdge, null>, string> = {
      right: '14px 0 0 14px',
      left: '0 14px 14px 0',
      top: '0 0 14px 14px',
      bottom: '14px 14px 0 0',
    };
    return (
      <div
        onPointerDown={beginDragPointer}
        className="h-screen w-screen flex items-center justify-center cursor-grab active:cursor-grabbing select-none overflow-hidden px-1 py-2"
        style={{
          background: 'linear-gradient(180deg, rgba(19, 27, 32, 0.96), rgba(10, 15, 19, 0.98))',
          border: '1.5px solid rgba(245, 196, 81, 0.78)',
          borderRadius: radiusMap[dockedEdge],
          boxShadow: '0 0 18px rgba(245, 196, 81, 0.28)',
          color: '#f8d57e',
        }}
      >
        <div
          data-docked-title="true"
          className={`flex items-center justify-center gap-1 text-[12px] font-bold tracking-wider ${
            isHorizontal ? 'flex-row max-w-full px-2' : 'flex-col max-h-full py-1'
          }`}
        >
          <span
            className={isHorizontal ? 'truncate max-w-[200px]' : 'overflow-hidden text-ellipsis max-h-[196px] leading-tight'}
            style={isHorizontal ? undefined : { writingMode: 'vertical-rl', textOrientation: 'upright' }}
          >
            {activeTab.title}
          </span>
        </div>
      </div>
    );
  }

  // ==================== 视图 B：非贴边时的「悬停自动展开/隐藏」折叠标题条 ====================
  const isTitleOnlyCollapsed = !dockedEdge && hoverMode === 'hover-expand' && collapsed;

  return (
    <div
      className="h-screen w-screen p-[4px] box-border relative"
      style={!bridge?.isNative ? { opacity } : undefined}
      onMouseEnter={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(false);
      }}
      onMouseLeave={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(true);
      }}
    >
      {/* 八向自由拉伸缩放隐形热区（仅展开态生效，支持四边+四角任意自由拖拽调整尺寸） */}
      {!isTitleOnlyCollapsed && bridge?.isNative && (
        <>
          <div onPointerDown={beginResizePointer('n')} className="fixed top-0 left-3 right-3 h-[6px] cursor-ns-resize z-40" />
          <div onPointerDown={beginResizePointer('s')} className="fixed bottom-0 left-3 right-3 h-[6px] cursor-ns-resize z-40" />
          <div onPointerDown={beginResizePointer('w')} className="fixed left-0 top-3 bottom-3 w-[6px] cursor-ew-resize z-40" />
          <div onPointerDown={beginResizePointer('e')} className="fixed right-0 top-3 bottom-3 w-[6px] cursor-ew-resize z-40" />
          <div onPointerDown={beginResizePointer('nw')} className="fixed top-0 left-0 w-3 h-3 cursor-nwse-resize z-50" />
          <div onPointerDown={beginResizePointer('ne')} className="fixed top-0 right-0 w-3 h-3 cursor-nesw-resize z-50" />
          <div onPointerDown={beginResizePointer('sw')} className="fixed bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-50" />
          <div
            data-sticky-resize-se="true"
            onPointerDown={beginResizePointer('se')}
            className="fixed bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-50 flex items-end justify-end p-1"
          >
            <span className="block w-2 h-2 border-r-2 border-b-2 border-amber-300/45 rounded-br-[2px]" />
          </div>
        </>
      )}

      <div
        className={`h-full w-full flex flex-col overflow-hidden text-slate-100 select-none rounded-[18px] relative transition-colors ${
          mergeHover ? 'ring-2 ring-amber-400' : ''
        }`}
        style={{
          background: 'linear-gradient(165deg, rgba(16, 22, 27, 0.95), rgba(9, 13, 17, 0.97))',
          border: mergeHover
            ? '2px solid #f5c451'
            : clickThrough
              ? '1.5px dashed rgba(110, 240, 189, 0.55)'
              : '1px solid rgba(245, 196, 81, 0.44)',
          boxShadow: mergeHover
            ? '0 0 28px rgba(245, 196, 81, 0.52), inset 0 1px 0 rgba(255,255,255,0.28)'
            : '0 14px 36px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.16)',
        }}
      >
        {/* ==================== 顶栏：居中对齐标题（双击改名） + 右上角统一收拢功能区 ==================== */}
        <div
          onPointerDown={beginDragPointer}
          className="relative min-h-[38px] px-14 py-1.5 flex items-center justify-center border-b border-white/10 shrink-0 cursor-grab active:cursor-grabbing"
          style={{
            background: 'linear-gradient(90deg, rgba(245, 196, 81, 0.14), rgba(110, 240, 189, 0.04))',
          }}
        >
          {/* 居中标题 / 多标头切换区 */}
          <div className="flex items-center justify-center gap-1 max-w-full overflow-x-auto nub-scroll">
            {tabs.map((tb) => {
              const isActive = tb.id === activeTab.id;
              const isEditing = editingTabId === tb.id;
              return (
                <div
                  key={tb.id}
                  data-sticky-title="true"
                  onMouseEnter={() => {
                    if (!isActive && !editingTabId) updateStickyNote(note.id, { activeTabId: tb.id });
                  }}
                  onClick={() => {
                    if (!isEditing) updateStickyNote(note.id, { activeTabId: tb.id });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingTabId(tb.id);
                    setTitleDraft(tb.title);
                  }}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg text-[12px] font-bold shrink-0 transition-all"
                  style={{
                    background: isActive ? 'rgba(245, 196, 81, 0.22)' : 'rgba(255,255,255,0.06)',
                    color: isActive ? '#f8d57e' : 'rgba(203, 213, 225, 0.72)',
                    border: isActive ? '1px solid rgba(245, 196, 81, 0.45)' : '1px solid transparent',
                  }}
                >
                  {isEditing ? (
                    <input
                      autoFocus
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={() => commitTitleRename(tb.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTitleRename(tb.id);
                        if (e.key === 'Escape') setEditingTabId(null);
                      }}
                      className="w-[124px] text-center bg-black/55 text-amber-100 text-[12px] font-bold px-1.5 py-0.5 rounded outline-none border border-amber-300/70"
                    />
                  ) : (
                    <span className="truncate max-w-[148px] text-center">{tb.title}</span>
                  )}

                  {tabs.length > 1 && isActive && !isEditing && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        splitStickyTab(note.id, tb.id);
                      }}
                      title="拆分"
                      className="ml-0.5 hover:text-white cursor-pointer"
                    >
                      <Split size={10} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* 右上角统一收拢区：合并控制菜单按钮（吸附 / 透明度 / 固定 / 穿透）+ 关闭 */}
          <div
            ref={toolsMenuRef}
            data-sticky-tools-area="true"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5"
          >
            <button
              type="button"
              data-sticky-tools-toggle="true"
              onClick={() => setToolsOpen((v) => !v)}
              title="便签设置"
              className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer transition-colors"
              style={{
                background: toolsOpen ? 'rgba(245, 196, 81, 0.24)' : 'rgba(255,255,255,0.06)',
                color: toolsOpen ? '#f8d57e' : '#cbd5e1',
              }}
            >
              <SlidersHorizontal size={12} />
            </button>

            <button
              type="button"
              onClick={() => {
                removeStickyNote(note.id);
                bridge?.closeStickyWindow?.(note.id);
                window.close();
              }}
              title="关闭"
              className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-300 text-slate-300 cursor-pointer"
            >
              <X size={13} />
            </button>

            {/* 右上角收拢弹出面板：吸附 / 固定展示 / 穿透 / 透明度 全部统一放置 */}
            {toolsOpen && (
              <div
                data-sticky-tools-popover="true"
                className="absolute right-0 top-8 z-50 w-[204px] p-2 rounded-xl border space-y-2 shadow-2xl nub-animate-in"
                style={{
                  background: 'rgba(13, 19, 24, 0.98)',
                  borderColor: 'rgba(245, 196, 81, 0.42)',
                }}
              >
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    data-sticky-tool="autodock"
                    onClick={toggleAutoDock}
                    className="flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[10px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: autoDock ? 'rgba(245, 196, 81, 0.22)' : 'rgba(255,255,255,0.05)',
                      color: autoDock ? '#f8d57e' : '#94a3b8',
                    }}
                  >
                    <Magnet size={13} />
                    <span>吸附</span>
                  </button>

                  <button
                    type="button"
                    data-sticky-tool="hovermode"
                    onClick={toggleHoverMode}
                    className="flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[10px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: hoverMode === 'always-open' ? 'rgba(110, 240, 189, 0.2)' : 'rgba(255,255,255,0.05)',
                      color: hoverMode === 'always-open' ? '#6ef0bd' : '#cbd5e1',
                    }}
                  >
                    {hoverMode === 'hover-expand' ? <PanelTopClose size={13} /> : <PanelTopOpen size={13} />}
                    <span>{hoverMode === 'hover-expand' ? '悬停' : '固定'}</span>
                  </button>

                  <button
                    type="button"
                    data-sticky-tool="clickthrough"
                    disabled={!bridge?.isNative}
                    onClick={() => {
                      setClickThrough(true);
                      setToolsOpen(false);
                      bridge?.setStickyClickThrough?.(note.id, true);
                    }}
                    className="flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[10px] font-medium cursor-pointer transition-colors disabled:opacity-40"
                    style={{
                      background: clickThrough ? 'rgba(110, 240, 189, 0.22)' : 'rgba(255,255,255,0.05)',
                      color: clickThrough ? '#6ef0bd' : '#cbd5e1',
                    }}
                  >
                    <Lock size={13} />
                    <span>穿透</span>
                  </button>
                </div>

                {/* 透明度统一收拢控制 */}
                <div className="pt-1.5 border-t border-white/10 flex items-center gap-2 text-[10.5px] text-slate-300">
                  <Eye size={12} className="text-amber-300 shrink-0" />
                  <input
                    type="range"
                    min={45}
                    max={100}
                    value={Math.round(opacity * 100)}
                    onChange={(e) => handleOpacityChange(Number(e.target.value) / 100)}
                    className="flex-1 accent-amber-400 cursor-pointer h-1"
                  />
                  <span className="font-mono tabular-nums w-8 text-right text-amber-300">
                    {Math.round(opacity * 100)}%
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 展开态展示主体内容（无任何多余底部状态条或穿透提示横幅） */}
        {!isTitleOnlyCollapsed && (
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
            />
          </div>
        )}
      </div>
    </div>
  );
};

export const WidgetWindowPage: React.FC = () => {
  const [, params] = useRoute('/widget/sticky/:id');
  const noteId = params?.id ? decodeURIComponent(params.id) : '';
  return (
    <NubProvider>
      <WidgetWindowInner noteId={noteId} />
    </NubProvider>
  );
};
