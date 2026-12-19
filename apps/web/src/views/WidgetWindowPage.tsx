/**
 * Windows 原生独立桌面便签 / 桌面日历小窗视图（路由：/widget/sticky/:id）
 * 本轮深度重构特性：
 * 1. 采用主进程 screen.getCursorScreenPoint() 精准位移拖拽：顶栏任意空白与拖拽手柄均可 60fps 自由流畅挪动，不吞双击事件
 * 2. 彻底根治闪屏抽搐：渲染层不再擅自触发窗口伸缩，统一由主进程防抖迟滞引擎驱动上下左右四边自动吸附隐藏与展开
 * 3. 支持双击标题栏原地修改标题并跨窗同步
 * 4. 标题栏旁支持自由切换「鼠标经过自动展开/隐藏」vs「常开固定」，以及自由开关「边缘自动吸附隐藏」
 * 5. 支持透明度滑块调节、点击穿透只读锁定（Alt+Shift+L 解锁）、多便签拖拽磁吸合并与悬停秒切标头
 */
import React, { useEffect, useRef, useState } from 'react';
import { useRoute } from 'wouter';
import {
  Eye,
  GripVertical,
  Lock,
  Magnet,
  PanelTopClose,
  PanelTopOpen,
  Pin,
  Split,
  X,
} from 'lucide-react';
import { NubProvider, useNub, type CalendarWidgetMode, type StickyTab } from '../store/NubContext';
import { QuestHudBody } from '../components/QuestHudBody';

type DockEdge = 'left' | 'right' | 'top' | 'bottom' | null;
type HoverMode = 'always-open' | 'hover-expand';

interface DesktopBridge {
  isNative?: boolean;
  startStickyDrag?: (noteId: string) => void;
  moveStickyDrag?: (noteId: string) => void;
  endStickyDrag?: (noteId: string) => void;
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
  const [showOpacitySlider, setShowOpacitySlider] = useState<boolean>(false);
  const [clickThrough, setClickThrough] = useState<boolean>(false);

  // 双击修改标题栏内联编辑状态
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string>('');

  const prevMergeHoverRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const rafMoveRef = useRef<number | null>(null);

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

  // 订阅主进程权威状态同步（彻底避免渲染层竞态导致闪屏抽搐）
  useEffect(() => {
    if (!bridge?.onStickyState) return;
    return bridge.onStickyState((st) => {
      if (st.dockedEdge !== undefined) setDockedEdge(st.dockedEdge);
      if (st.autoDock !== undefined) setAutoDock(st.autoDock);
      if (st.hoverMode !== undefined) setHoverMode(st.hoverMode);
      if (st.collapsed !== undefined) setCollapsed(st.collapsed);
      if (st.opacity !== undefined) setOpacity(st.opacity);
      if (st.clickThrough !== undefined) setClickThrough(st.clickThrough);
      if (st.mergeHover !== undefined) {
        if (st.mergeHover && !prevMergeHoverRef.current) playMagneticSnapTone();
        prevMergeHoverRef.current = st.mergeHover;
        setMergeHover(st.mergeHover);
      }
    });
  }, [bridge]);

  // 丝滑自定义桌面窗口拖拽（阈值 3px 后接管主进程 cursor 坐标，绝不卡死也不吞双击改名）
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragStartRef.current || !bridge?.isNative) return;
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

    const onUp = () => {
      if (rafMoveRef.current !== null) {
        cancelAnimationFrame(rafMoveRef.current);
        rafMoveRef.current = null;
      }
      if (draggingRef.current) {
        draggingRef.current = false;
        bridge?.endStickyDrag?.(noteId);
      }
      dragStartRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [bridge, noteId]);

  const beginDragPointer = (e: React.PointerEvent) => {
    if (e.button !== 0 || editingTabId) return;
    if ((e.target as HTMLElement).closest('button, input, textarea')) return;
    if (!bridge?.isNative) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  if (!ready) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#0f1419]/95 text-slate-300 text-xs rounded-2xl">
        正在同步 Nub 桌面任务…
      </div>
    );
  }

  if (!note) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-2 bg-[#0f1419]/95 text-slate-300 text-xs p-4 text-center rounded-2xl border border-amber-300/35">
        <div className="text-amber-300 font-bold">◆ 桌面便签已合并或关闭</div>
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

  // ==================== 视图 A：四边吸附收起态（左/右/上/下 28px 发光边缘耳） ====================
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
        className="h-screen w-screen flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
        style={{
          background: 'linear-gradient(180deg, rgba(19, 27, 32, 0.95), rgba(10, 15, 19, 0.97))',
          border: '1.5px solid rgba(245, 196, 81, 0.72)',
          borderRadius: radiusMap[dockedEdge],
          boxShadow: '0 0 18px rgba(245, 196, 81, 0.28)',
          color: '#f8d57e',
        }}
        title="鼠标移入自动展开 · 按住可直接拖离边缘"
      >
        <div
          className={`flex items-center gap-1 text-[11px] font-bold tracking-wider px-1 ${
            isHorizontal ? 'flex-row' : 'flex-col'
          }`}
        >
          <span>◆</span>
          <span
            className="truncate max-w-[140px] max-h-[120px]"
            style={isHorizontal ? undefined : { writingMode: 'vertical-rl', textOrientation: 'mixed' }}
          >
            {activeTab.title}
          </span>
        </div>
      </div>
    );
  }

  // ==================== 视图 B：非贴边时的「鼠标经过自动展开/隐藏」折叠标题条 ====================
  const isTitleOnlyCollapsed = !dockedEdge && hoverMode === 'hover-expand' && collapsed;

  return (
    <div
      className="h-screen w-screen p-[3px] box-border"
      style={!bridge?.isNative ? { opacity } : undefined}
      onMouseEnter={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(false);
      }}
      onMouseLeave={() => {
        if (!bridge?.isNative && hoverMode === 'hover-expand') setCollapsed(true);
      }}
    >
      <div
        className={`h-full w-full flex flex-col overflow-hidden text-slate-100 select-none rounded-[18px] transition-colors ${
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
        {/* ==================== 自由拖动顶栏（支持双击改标题 + 常开/悬停切换 + 吸附开关） ==================== */}
        <div
          onPointerDown={beginDragPointer}
          className="min-h-[40px] px-2 py-1.5 flex items-center justify-between gap-1 border-b border-white/10 shrink-0 cursor-grab active:cursor-grabbing"
          style={{
            background: 'linear-gradient(90deg, rgba(245, 196, 81, 0.16), rgba(110, 240, 189, 0.04))',
          }}
        >
          {/* 左侧显眼拖拽手柄 + 可双击改名标头组 */}
          <div className="flex items-center gap-1 overflow-x-auto nub-scroll flex-1 min-w-0">
            <span
              className="text-amber-300/65 hover:text-amber-200 shrink-0 px-0.5"
              title="按住顶栏任意处可自由拖移至桌面任意位置"
            >
              <GripVertical size={13} />
            </span>

            {tabs.map((tb) => {
              const isActive = tb.id === activeTab.id;
              const isEditing = editingTabId === tb.id;
              return (
                <div
                  key={tb.id}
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
                  title="双击可修改标题栏名称；按住空白可拖动窗口"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11.5px] font-bold shrink-0 transition-all"
                  style={{
                    background: isActive ? 'rgba(245, 196, 81, 0.24)' : 'rgba(255,255,255,0.06)',
                    color: isActive ? '#f8d57e' : 'rgba(203, 213, 225, 0.72)',
                    border: isActive ? '1px solid rgba(245, 196, 81, 0.5)' : '1px solid transparent',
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
                      className="w-[116px] bg-black/50 text-amber-100 text-[11.5px] font-bold px-1.5 py-0.5 rounded outline-none border border-amber-300/70"
                    />
                  ) : (
                    <span className="truncate max-w-[112px]">◆ {tb.title}</span>
                  )}

                  {tabs.length > 1 && isActive && !isEditing && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        splitStickyTab(note.id, tb.id);
                      }}
                      title="拆分为独立 Windows 桌面便签"
                      className="ml-0.5 hover:text-white cursor-pointer"
                    >
                      <Split size={10} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* 标题栏右侧快捷控制：悬停展开/常开 + 四边自动吸附开关 + 透明度 + 穿透锁 + 关闭 */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={toggleHoverMode}
              title={
                hoverMode === 'hover-expand'
                  ? '当前：鼠标经过标题栏自动展开/隐藏（点击切回常开）'
                  : '当前：常开固定展示（点击切换为鼠标经过自动展开/隐藏）'
              }
              className="h-6 px-1.5 rounded-md inline-flex items-center gap-1 text-[10px] font-semibold cursor-pointer transition-colors"
              style={{
                background: hoverMode === 'hover-expand' ? 'rgba(110, 240, 189, 0.2)' : 'rgba(255,255,255,0.08)',
                color: hoverMode === 'hover-expand' ? '#6ef0bd' : '#cbd5e1',
              }}
            >
              {hoverMode === 'hover-expand' ? <PanelTopClose size={11.5} /> : <PanelTopOpen size={11.5} />}
              <span>{hoverMode === 'hover-expand' ? '悬停' : '常开'}</span>
            </button>

            <button
              type="button"
              onClick={toggleAutoDock}
              title={autoDock ? '边缘自动吸附隐藏：已开启（点击关闭）' : '边缘自动吸附隐藏：已关闭（点击开启）'}
              className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer transition-colors"
              style={{
                background: autoDock ? 'rgba(245, 196, 81, 0.22)' : 'transparent',
                color: autoDock ? '#f8d57e' : '#64748b',
              }}
            >
              <Magnet size={12} />
            </button>

            <button
              type="button"
              title="调节桌面便签透明度"
              onClick={() => setShowOpacitySlider((v) => !v)}
              className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
              style={showOpacitySlider ? { background: 'rgba(245,196,81,0.2)', color: '#f8d57e' } : undefined}
            >
              <Eye size={12} />
            </button>

            {bridge?.isNative && (
              <button
                type="button"
                title="点击穿透只读锁定（防止误触，按 Alt+Shift+L 或右键托盘解锁）"
                onClick={() => {
                  setClickThrough(true);
                  bridge.setStickyClickThrough?.(note.id, true);
                }}
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <Lock size={11.5} />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                removeStickyNote(note.id);
                bridge?.closeStickyWindow?.(note.id);
                window.close();
              }}
              title="关闭桌面便签"
              className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* 若处于非贴边悬停收起态，仅保留精致标题栏 */}
        {!isTitleOnlyCollapsed && (
          <>
            {showOpacitySlider && (
              <div className="px-3 py-1.5 bg-white/5 border-b border-white/10 flex items-center gap-2.5 text-[11px] text-slate-300 shrink-0">
                <span className="shrink-0">透明度</span>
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
            )}

            {clickThrough && (
              <div className="px-3 py-1 bg-emerald-500/20 text-emerald-200 text-[10.5px] font-semibold text-center border-b border-emerald-400/35 shrink-0">
                ✦ 已开启穿透只读锁定 · 按 Alt+Shift+L 或托盘菜单解锁
              </div>
            )}

            {mergeHover && (
              <div className="px-3 py-1 bg-amber-400/25 text-amber-200 text-[11px] font-semibold text-center border-b border-amber-300/35 shrink-0">
                ✦ 磁吸已对齐 · 松手合并为多标头 3A 任务便签组
              </div>
            )}

            {/* 3A 主线任务追踪 HUD 或 桌面日历本体 */}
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

            <div className="px-3 py-1 text-[10px] text-slate-400/80 border-t border-white/5 flex items-center justify-between shrink-0">
              <span className="inline-flex items-center gap-1 truncate">
                <Pin size={9.5} className="text-amber-300/80 shrink-0" />
                {dockedEdge
                  ? `已吸附屏幕${{ left: '左', right: '右', top: '顶', bottom: '底' }[dockedEdge]}边 · 移开自动隐身`
                  : autoDock
                    ? '拖至四边自动吸附 · 双击改标题'
                    : '边缘吸附已关 · 双击改标题'}
              </span>
              <span className="shrink-0 ml-1">{tabs.length} 清单</span>
            </div>
          </>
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
