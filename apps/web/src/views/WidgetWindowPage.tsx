/**
 * Windows 原生独立桌面便签 / 桌面日历小窗视图（路由：/widget/sticky/:id）
 * 真正独立运行于 Windows 桌面上（不限制在软件主页面内）：
 * - 支持自由拖动至 Windows 桌面任意位置，关闭软件后重启自动恢复位置与状态
 * - 支持贴 Windows 屏幕左/右/顶边缘自动隐藏成 28px 发光窄条，鼠标移入瞬间展开
 * - 支持透明度滑块调节（45%–100%）与「点击穿透只读锁定模式」（Alt+Shift+L 或托盘一键解锁）
 * - 支持多个独立便签窗口相互拖拽重叠时播放柔和磁吸提示音并自动合并为多标头 3A 任务组
 */
import React, { useEffect, useRef, useState } from 'react';
import { useRoute } from 'wouter';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  Pin,
  PinOff,
  Split,
  X,
} from 'lucide-react';
import { NubProvider, useNub, type CalendarWidgetMode, type StickyTab } from '../store/NubContext';
import { QuestHudBody } from '../components/QuestHudBody';

interface DesktopBridge {
  isNative?: boolean;
  dockStickyWindow?: (noteId: string, edge: 'left' | 'right' | 'top' | null) => void;
  setStickyPeek?: (noteId: string, expanded: boolean) => void;
  setStickyOpacity?: (noteId: string, opacity: number) => void;
  setStickyClickThrough?: (noteId: string, locked: boolean) => void;
  closeStickyWindow?: (noteId: string) => void;
  onStickyState?: (
    cb: (payload: {
      dockedEdge?: 'left' | 'right' | 'top' | null;
      collapsed?: boolean;
      mergeHover?: boolean;
      opacity?: number;
      clickThrough?: boolean;
    }) => void
  ) => () => void;
}

/** 柔和磁吸提示音（两便签重叠触发磁吸合并预览时播放） */
function playMagneticSnapTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    // 忽略音频上下文未解锁
  }
}

const WidgetWindowInner: React.FC<{ noteId: string }> = ({ noteId }) => {
  const { ready, stickyNotes, updateStickyNote, splitStickyTab, removeStickyNote } = useNub();
  const note = stickyNotes.find((n) => n.id === noteId);

  const [dockedEdge, setDockedEdge] = useState<'left' | 'right' | 'top' | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mergeHover, setMergeHover] = useState(false);
  const [opacity, setOpacity] = useState<number>(0.96);
  const [showOpacitySlider, setShowOpacitySlider] = useState(false);
  const [clickThrough, setClickThrough] = useState(false);
  const prevMergeHoverRef = useRef(false);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: DesktopBridge }).nubDesktop
      : undefined;

  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  useEffect(() => {
    if (!bridge?.onStickyState) return;
    return bridge.onStickyState((st) => {
      if (st.dockedEdge !== undefined) setDockedEdge(st.dockedEdge);
      if (st.collapsed !== undefined) setCollapsed(st.collapsed);
      if (st.opacity !== undefined) setOpacity(st.opacity);
      if (st.clickThrough !== undefined) setClickThrough(st.clickThrough);
      if (st.mergeHover !== undefined) {
        if (st.mergeHover && !prevMergeHoverRef.current) {
          playMagneticSnapTone();
        }
        prevMergeHoverRef.current = st.mergeHover;
        setMergeHover(st.mergeHover);
      }
    });
  }, [bridge]);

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

  // 贴 Windows 屏幕边缘收起态：28px 发光侧边标签耳，鼠标移入立即展开
  if (dockedEdge && collapsed) {
    const isTop = dockedEdge === 'top';
    return (
      <div
        onMouseEnter={() => {
          setCollapsed(false);
          bridge?.setStickyPeek?.(note.id, true);
        }}
        onClick={() => {
          setCollapsed(false);
          bridge?.setStickyPeek?.(note.id, true);
        }}
        className="h-screen w-screen flex items-center justify-center cursor-pointer select-none"
        style={{
          background: 'linear-gradient(180deg, rgba(19, 27, 32, 0.94), rgba(10, 15, 19, 0.96))',
          border: '1.5px solid rgba(245, 196, 81, 0.7)',
          borderRadius:
            dockedEdge === 'right'
              ? '14px 0 0 14px'
              : dockedEdge === 'left'
                ? '0 14px 14px 0'
                : '0 0 14px 14px',
          boxShadow: '0 0 22px rgba(245, 196, 81, 0.3)',
          color: '#f8d57e',
        }}
        title="移入或点击展开桌面便签"
      >
        <div
          className={`flex items-center gap-1 text-[11px] font-bold tracking-wider ${isTop ? 'flex-row' : 'flex-col'}`}
        >
          <span>◆</span>
          <span
            className="truncate max-h-[120px]"
            style={isTop ? undefined : { writingMode: 'vertical-rl', textOrientation: 'mixed' }}
          >
            {activeTab.title}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseLeave={() => {
        if (dockedEdge) {
          setCollapsed(true);
          bridge?.setStickyPeek?.(note.id, false);
        }
      }}
      className="h-screen w-screen p-[3px] box-border"
      style={!bridge?.isNative ? { opacity } : undefined}
    >
      <div
        className={`h-full w-full flex flex-col overflow-hidden text-slate-100 select-none rounded-[18px] transition-all ${
          mergeHover ? 'scale-[1.015]' : ''
        }`}
        style={{
          background: 'linear-gradient(165deg, rgba(16, 22, 27, 0.94), rgba(9, 13, 17, 0.96))',
          border: mergeHover
            ? '2px solid #f5c451'
            : clickThrough
              ? '1.5px dashed rgba(110, 240, 189, 0.55)'
              : '1px solid rgba(245, 196, 81, 0.44)',
          boxShadow: mergeHover
            ? '0 0 32px rgba(245, 196, 81, 0.55), inset 0 1px 0 rgba(255,255,255,0.28)'
            : '0 16px 40px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.16)',
        }}
      >
        {/* 顶栏（支持 Windows 桌面直接拖拽移动窗口；多标头鼠标悬停秒切） */}
        <div
          className="min-h-[40px] px-2.5 py-1.5 flex items-center justify-between gap-1.5 border-b border-white/10 shrink-0"
          style={
            {
              background: 'linear-gradient(90deg, rgba(245, 196, 81, 0.16), rgba(110, 240, 189, 0.04))',
              WebkitAppRegion: 'drag',
            } as React.CSSProperties
          }
        >
          <div
            className="flex items-center gap-1 overflow-x-auto nub-scroll flex-1 min-w-0"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {tabs.map((tb) => {
              const isActive = tb.id === activeTab.id;
              return (
                <div
                  key={tb.id}
                  onMouseEnter={() => {
                    if (!isActive) updateStickyNote(note.id, { activeTabId: tb.id });
                  }}
                  onClick={() => updateStickyNote(note.id, { activeTabId: tb.id })}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-bold cursor-pointer shrink-0 transition-all"
                  style={{
                    background: isActive ? 'rgba(245, 196, 81, 0.24)' : 'rgba(255,255,255,0.06)',
                    color: isActive ? '#f8d57e' : 'rgba(203, 213, 225, 0.72)',
                    border: isActive ? '1px solid rgba(245, 196, 81, 0.5)' : '1px solid transparent',
                  }}
                >
                  <span className="truncate max-w-[100px]">◆ {tb.title}</span>
                  {tabs.length > 1 && isActive && (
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

          {/* 透明度 + 穿透锁定 + 贴边隐藏 + 关闭 */}
          <div
            className="flex items-center gap-0.5 shrink-0"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <button
              type="button"
              title="调节桌面便签透明度"
              onClick={() => setShowOpacitySlider((v) => !v)}
              className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
              style={showOpacitySlider ? { background: 'rgba(245,196,81,0.2)', color: '#f8d57e' } : undefined}
            >
              <Eye size={12.5} />
            </button>

            {bridge?.isNative && (
              <>
                <button
                  type="button"
                  title="点击穿透只读锁定（防止误触，按 Alt+Shift+L 或右键托盘解锁）"
                  onClick={() => {
                    setClickThrough(true);
                    bridge.setStickyClickThrough?.(note.id, true);
                  }}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  <Lock size={12} />
                </button>
                <button
                  type="button"
                  title="贴 Windows 屏幕左侧自动隐藏"
                  onClick={() => {
                    setDockedEdge('left');
                    setCollapsed(true);
                    bridge.dockStickyWindow?.(note.id, 'left');
                  }}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  title="贴 Windows 屏幕右侧自动隐藏"
                  onClick={() => {
                    setDockedEdge('right');
                    setCollapsed(true);
                    bridge.dockStickyWindow?.(note.id, 'right');
                  }}
                  className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  <ChevronRight size={13} />
                </button>
                {dockedEdge && (
                  <button
                    type="button"
                    title="解除贴边隐藏，固定在桌面"
                    onClick={() => {
                      setDockedEdge(null);
                      setCollapsed(false);
                      bridge.dockStickyWindow?.(note.id, null);
                    }}
                    className="w-6 h-6 rounded-md flex items-center justify-center bg-amber-400/20 text-amber-200 cursor-pointer"
                  >
                    <PinOff size={12} />
                  </button>
                )}
              </>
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

        {/* 透明度滑动微调条 */}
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
            <span className="font-mono tabular-nums w-8 text-right text-amber-300">{Math.round(opacity * 100)}%</span>
          </div>
        )}

        {/* 穿透只读锁定状态条 */}
        {clickThrough && (
          <div className="px-3 py-1 bg-emerald-500/20 text-emerald-200 text-[10.5px] font-semibold text-center border-b border-emerald-400/35 shrink-0">
            ✦ 已开启穿透只读锁定 · 按 Alt+Shift+L 或托盘菜单解锁
          </div>
        )}

        {/* 磁吸合并重叠提示条 */}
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

        {/* 底部极简提示条 */}
        <div className="px-3 py-1 text-[10px] text-slate-400/80 border-t border-white/5 flex items-center justify-between shrink-0">
          <span className="inline-flex items-center gap-1">
            <Pin size={9.5} className="text-amber-300/80" />
            {bridge?.isNative ? 'Windows 置顶 · 贴边隐身 · 拖入合并 · Alt+Shift+L 解锁' : '独立桌面小窗 · 勾选实时同步'}
          </span>
          <span>{tabs.length} 清单</span>
        </div>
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
