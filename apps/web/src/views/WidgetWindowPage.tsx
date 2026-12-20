/**
 * Windows 原生独立桌面便签 / 桌面日历小窗视图（路由：/widget/sticky/:id）
 * 1. 彻底无头部后层白框、无四周灰边（零 DWM setOpacity 冲突 + 清除 scrollbar-gutter）
 * 2. 主进程坐标驱动平滑拖拽 + 多便签边缘间距吸附 + 八向（含右侧）畅通自由拉伸缩放
 * 3. 标题绝对居中（双击改名），右上角独立高层设置面板统一收拢吸附/固定/穿透/透明度，100% 可点击不遮挡
 * 4. 屏幕四边停靠耳依据标题长度自适应撑足尺寸，完整展示便签标题绝不截半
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
type StickyMaterial = 'solid' | 'acrylic' | 'mica';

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
  setStickyTitle?: (noteId: string, title: string) => void;
  expandStickyTemporarily?: (noteId: string) => void;
  dockStickyWindow?: (noteId: string, edge: DockEdge) => void;
  setStickyOpacity?: (noteId: string, opacity: number) => void;
  setStickyClickThrough?: (noteId: string, locked: boolean) => void;
  setStickyMaterial?: (material: StickyMaterial) => Promise<{ ok: boolean; stickyMaterial?: StickyMaterial; nativeMaterialSupported?: boolean }>;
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
      material?: StickyMaterial;
      nativeMaterialSupported?: boolean;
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
  const [opacity, setOpacity] = useState<number>(note?.opacity ?? 0.96);
  const [clickThrough, setClickThrough] = useState<boolean>(false);
  const [material, setMaterial] = useState<StickyMaterial>('solid');
  const [nativeMaterialSupported, setNativeMaterialSupported] = useState<boolean>(false);
  const [toolsOpen, setToolsOpen] = useState<boolean>(false);

  // 双击修改标题栏内联编辑状态
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string>('');

  const prevMergeHoverRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const resizingRef = useRef(false);
  const rafMoveRef = useRef<number | null>(null);
  const toolsBtnRef = useRef<HTMLButtonElement | null>(null);
  const toolsPopoverRef = useRef<HTMLDivElement | null>(null);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: DesktopBridge }).nubDesktop
      : undefined;

  // 强制标记为独立桌面小窗，彻底清空 html/body 背景与 scrollbar-gutter
  useEffect(() => {
    document.documentElement.dataset.widgetWindow = 'true';
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.overflow = 'hidden';
    return () => {
      delete document.documentElement.dataset.widgetWindow;
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // 点击设置按钮和设置面板以外的区域时自动关闭面板
  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (toolsBtnRef.current?.contains(target)) return;
      if (toolsPopoverRef.current?.contains(target)) return;
      setToolsOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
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
      if (st.material !== undefined) setMaterial(st.material);
      if (st.nativeMaterialSupported !== undefined) setNativeMaterialSupported(st.nativeMaterialSupported);
      if (st.mergeHover !== undefined) {
        if (st.mergeHover && !prevMergeHoverRef.current) playMagneticSnapTone();
        prevMergeHoverRef.current = st.mergeHover;
        setMergeHover(st.mergeHover);
      }
    });
  }, [bridge]);

  // 同步当前激活标题给主进程，以便屏幕四边停靠耳精准计算完整标题尺寸
  const activeTabTitle = (() => {
    if (!note) return '';
    const tabs = note.tabs && note.tabs.length > 0 ? note.tabs : null;
    const active = tabs ? tabs.find((t) => t.id === note.activeTabId) ?? tabs[0] : null;
    return active?.title ?? note.title ?? '';
  })();

  useEffect(() => {
    if (note && activeTabTitle) {
      bridge?.setStickyTitle?.(note.id, activeTabTitle);
    }
  }, [bridge, note?.id, activeTabTitle]);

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
    if ((e.target as HTMLElement).closest('button, input, textarea, [data-sticky-tools-popover], [data-sticky-tools-area]')) {
      return;
    }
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
    e.preventDefault();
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
    return <div className="h-screen w-screen bg-transparent" />;
  }

  if (!note) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-2 bg-[#0f1419]/95 text-slate-300 text-xs p-4 text-center rounded-[14px]">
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
      bridge?.setStickyTitle?.(note.id, trimmed);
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

  // ==================== 视图 A：四边吸附收起态（完整清晰展示便签标题，绝不截半） ====================
  if (dockedEdge && collapsed) {
    const isHorizontal = dockedEdge === 'top' || dockedEdge === 'bottom';
    const radiusMap: Record<Exclude<DockEdge, null>, string> = {
      right: '12px 0 0 12px',
      left: '0 12px 12px 0',
      top: '0 0 12px 12px',
      bottom: '12px 12px 0 0',
    };
    return (
      <div
        onPointerDown={beginDragPointer}
        className="h-screen w-screen flex items-center justify-center cursor-grab active:cursor-grabbing select-none overflow-hidden"
        style={{
          opacity,
          background: 'linear-gradient(180deg, #131c22, #0b1015)',
          borderRadius: radiusMap[dockedEdge],
          color: '#f8d57e',
        }}
      >
        <div
          data-docked-title="true"
          className={`flex items-center justify-center w-full h-full ${
            isHorizontal ? 'px-3' : 'py-3'
          }`}
        >
          <span
            className="text-[12.5px] font-bold whitespace-nowrap"
            style={
              isHorizontal
                ? { letterSpacing: '0.06em', lineHeight: '1.2' }
                : {
                    writingMode: 'vertical-rl',
                    textOrientation: 'upright',
                    letterSpacing: '0.1em',
                    lineHeight: '1.2',
                  }
            }
          >
            {activeTab.title}
          </span>
        </div>
      </div>
    );
  }

  // ==================== 视图 B：展开态 / 悬停折叠标题条（零灰边、零白框、八向畅通拉伸、独立顶层设置面板） ====================
  const isTitleOnlyCollapsed = !dockedEdge && hoverMode === 'hover-expand' && collapsed;

  return (
    <div
      className="h-screen w-screen p-0 m-0 box-border relative overflow-hidden bg-transparent"
      onMouseEnter={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(false);
      }}
      onMouseLeave={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(true);
      }}
    >
      {/* 八向自由拉伸缩放隐形热区（右侧从顶栏下方贯穿到底部，绝不遮挡右上角按钮，亦不被滚动条槽干扰） */}
      {!isTitleOnlyCollapsed && bridge?.isNative && (
        <>
          <div data-sticky-resize="n" onPointerDown={beginResizePointer('n')} className="fixed top-0 left-3 right-3 h-[6px] cursor-ns-resize z-[60]" />
          <div data-sticky-resize="s" onPointerDown={beginResizePointer('s')} className="fixed bottom-0 left-3 right-3 h-[8px] cursor-ns-resize z-[60]" />
          <div data-sticky-resize="w" onPointerDown={beginResizePointer('w')} className="fixed left-0 top-3 bottom-3 w-[8px] cursor-ew-resize z-[60]" />
          <div data-sticky-resize="e" onPointerDown={beginResizePointer('e')} className="fixed right-0 top-[36px] bottom-3 w-[8px] cursor-ew-resize z-[60]" />
          <div data-sticky-resize="nw" onPointerDown={beginResizePointer('nw')} className="fixed top-0 left-0 w-3 h-3 cursor-nwse-resize z-[70]" />
          <div data-sticky-resize="ne" onPointerDown={beginResizePointer('ne')} className="fixed top-0 right-0 w-2 h-2 cursor-nesw-resize z-[70]" />
          <div data-sticky-resize="sw" onPointerDown={beginResizePointer('sw')} className="fixed bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-[70]" />
          <div
            data-sticky-resize="se"
            data-sticky-resize-se="true"
            onPointerDown={beginResizePointer('se')}
            className="fixed bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize z-[70] flex items-end justify-end p-[3px]"
          >
            <span className="block w-1.5 h-1.5 border-r-[1.5px] border-b-[1.5px] border-amber-300/45 rounded-br-[2px]" />
          </div>
        </>
      )}

      {/* 主便签无边框纯洁卡片：支持纯色棱镜 / Win11 原生亚克力 / Win11 云母材质（非 Win11 自动降级 CSS 磨砂） */}
      <div
        data-sticky-card="true"
        data-sticky-active-material={material}
        className="h-full w-full flex flex-col overflow-hidden text-slate-100 select-none rounded-[14px] relative"
        style={{
          opacity,
          background:
            material === 'acrylic'
              ? nativeMaterialSupported
                ? 'rgba(14, 21, 27, 0.56)'
                : 'rgba(14, 21, 27, 0.78)'
              : material === 'mica'
                ? nativeMaterialSupported
                  ? 'rgba(16, 23, 29, 0.64)'
                  : 'rgba(16, 23, 29, 0.84)'
                : 'linear-gradient(168deg, #121a20, #0a0f14)',
          backdropFilter: material !== 'solid' && !nativeMaterialSupported ? 'blur(22px) saturate(1.4)' : undefined,
          WebkitBackdropFilter: material !== 'solid' && !nativeMaterialSupported ? 'blur(22px) saturate(1.4)' : undefined,
          border: 'none',
          boxShadow: mergeHover
            ? 'inset 0 0 0 2px #f5c451'
            : clickThrough
              ? 'inset 0 0 0 1.5px rgba(110, 240, 189, 0.5)'
              : 'none',
        }}
      >
        {/* ==================== 顶栏：绝对居中标题（双击改名） + 右上角控制按钮（无 transform 堆叠陷阱） ==================== */}
        <div
          onPointerDown={beginDragPointer}
          className="relative z-30 h-[38px] px-14 flex items-center justify-center border-b border-white/[0.08] shrink-0 cursor-grab active:cursor-grabbing"
          style={{
            background: 'linear-gradient(90deg, rgba(245, 196, 81, 0.12), rgba(110, 240, 189, 0.04))',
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
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg text-[12px] font-bold shrink-0 transition-colors"
                  style={{
                    background: isActive ? 'rgba(245, 196, 81, 0.2)' : 'rgba(255,255,255,0.06)',
                    color: isActive ? '#f8d57e' : 'rgba(203, 213, 225, 0.72)',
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
                      className="w-[124px] text-center bg-black/60 text-amber-100 text-[12px] font-bold px-1.5 py-0.5 rounded outline-none border border-amber-300/70"
                    />
                  ) : (
                    <span className="truncate max-w-[164px] text-center">{tb.title}</span>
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

          {/* 右上角功能入口与关闭按钮（使用 inset-y-0 flex items-center，绝不使用 transform 破坏 z-index 堆叠） */}
          <div
            data-sticky-tools-area="true"
            className="absolute right-2 inset-y-0 flex items-center gap-1"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              ref={toolsBtnRef}
              type="button"
              data-sticky-tools-toggle="true"
              onClick={(e) => {
                e.stopPropagation();
                if (isTitleOnlyCollapsed) {
                  bridge?.expandStickyTemporarily?.(note.id);
                  setCollapsed(false);
                }
                setToolsOpen((v) => !v);
              }}
              title="便签设置"
              className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer transition-colors"
              style={{
                background: toolsOpen ? 'rgba(245, 196, 81, 0.28)' : 'rgba(255,255,255,0.07)',
                color: toolsOpen ? '#f8d57e' : '#cbd5e1',
              }}
            >
              <SlidersHorizontal size={12} />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeStickyNote(note.id);
                bridge?.closeStickyWindow?.(note.id);
                window.close();
              }}
              title="关闭"
              className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-rose-500/25 hover:text-rose-300 text-slate-300 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* ==================== 独立提升至根卡片最高层级的右上角设置面板（100% 位于所有任务内容之上可点击） ==================== */}
        {toolsOpen && !isTitleOnlyCollapsed && (
          <div
            ref={toolsPopoverRef}
            data-sticky-tools-popover="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-2 top-[42px] z-[90] w-[212px] p-2.5 rounded-xl space-y-2.5 shadow-2xl"
            style={{
              background: '#0f171d',
              border: '1px solid rgba(245, 196, 81, 0.35)',
              boxShadow: '0 14px 30px rgba(0,0,0,0.65)',
            }}
          >
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-sticky-tool="autodock"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleAutoDock();
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10.5px] font-medium cursor-pointer transition-colors"
                style={{
                  background: autoDock ? 'rgba(245, 196, 81, 0.24)' : 'rgba(255,255,255,0.06)',
                  color: autoDock ? '#f8d57e' : '#94a3b8',
                }}
              >
                <Magnet size={13} />
                <span>吸附</span>
              </button>

              <button
                type="button"
                data-sticky-tool="hovermode"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleHoverMode();
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10.5px] font-medium cursor-pointer transition-colors"
                style={{
                  background: hoverMode === 'always-open' ? 'rgba(110, 240, 189, 0.22)' : 'rgba(255,255,255,0.06)',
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
                onClick={(e) => {
                  e.stopPropagation();
                  setClickThrough(true);
                  setToolsOpen(false);
                  bridge?.setStickyClickThrough?.(note.id, true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10.5px] font-medium cursor-pointer transition-colors disabled:opacity-40"
                style={{
                  background: clickThrough ? 'rgba(110, 240, 189, 0.24)' : 'rgba(255,255,255,0.06)',
                  color: clickThrough ? '#6ef0bd' : '#cbd5e1',
                }}
              >
                <Lock size={13} />
                <span>穿透</span>
              </button>
            </div>

            {/* 透明度滑块统一控制 */}
            <div className="pt-2 border-t border-white/10 flex items-center gap-2 text-[11px] text-slate-300">
              <Eye size={12} className="text-amber-300 shrink-0" />
              <input
                data-sticky-tool="opacity"
                type="range"
                min={45}
                max={100}
                value={Math.round(opacity * 100)}
                onChange={(e) => handleOpacityChange(Number(e.target.value) / 100)}
                className="flex-1 accent-amber-400 cursor-pointer h-1.5"
              />
              <span className="font-mono tabular-nums w-8 text-right text-amber-300">
                {Math.round(opacity * 100)}%
              </span>
            </div>

            {/* Win11 原生云母 / 亚克力毛玻璃材质切换（非 Win11 自动平滑降级） */}
            <div className="pt-2 border-t border-white/10 grid grid-cols-3 gap-1">
              {(
                [
                  ['solid', '纯黑'],
                  ['acrylic', '亚克力'],
                  ['mica', '云母'],
                ] as const
              ).map(([mId, mLabel]) => (
                <button
                  key={mId}
                  type="button"
                  data-sticky-material={mId}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMaterial(mId);
                    void bridge?.setStickyMaterial?.(mId);
                  }}
                  className="py-1 rounded-md text-[10px] font-medium cursor-pointer transition-colors"
                  style={{
                    background: material === mId ? 'rgba(245, 196, 81, 0.24)' : 'rgba(255,255,255,0.06)',
                    color: material === mId ? '#f8d57e' : '#94a3b8',
                  }}
                >
                  {mLabel}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 展开态展示主体内容（含多主线/支线展开收缩、双击编辑、拖拽排序与右下角关系图切换） */}
        {!isTitleOnlyCollapsed && (
          <div className="flex-1 min-h-0 relative z-10">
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
