/**
 * 多便签屏幕边缘「胶囊聚合停靠条」独立透明置顶窗口（路由：/widget/dock-bar/:edge）
 * - 当同一屏幕边缘停靠 >= 2 张便签时，自动聚合为一条清爽精致的胶囊停靠条
 * - 完整展示每一张便签的完整标题（竖排中文端正不截半 / 横排水平居中）
 * - 悬停或点击任意胶囊立即平滑展开对应便签；底部提供一键展开全部按钮
 */
import React, { useEffect, useState } from 'react';
import { useRoute } from 'wouter';
import { Maximize2 } from 'lucide-react';

type Edge = 'left' | 'right' | 'top' | 'bottom';

interface DockBarItem {
  noteId: string;
  title: string;
  active?: boolean;
}

interface DockBarBridge {
  peekDockedSticky?: (noteId: string) => void;
  restoreAllStickies?: () => void;
  getDockBarItems?: (edge: Edge) => Promise<DockBarItem[]>;
  onDockBarItems?: (cb: (payload: { edge: Edge; items: DockBarItem[] }) => void) => () => void;
}

export const DockBarWindowPage: React.FC = () => {
  const [, params] = useRoute('/widget/dock-bar/:edge');
  const edge = ((params?.edge as Edge) || 'right') as Edge;
  const [items, setItems] = useState<DockBarItem[]>([]);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: DockBarBridge }).nubDesktop
      : undefined;

  useEffect(() => {
    document.documentElement.dataset.widgetWindow = 'true';
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.overflow = 'hidden';
    return () => {
      delete document.documentElement.dataset.widgetWindow;
    };
  }, []);

  useEffect(() => {
    bridge?.getDockBarItems?.(edge).then((list) => {
      if (Array.isArray(list)) setItems(list);
    }).catch(() => {});
    if (!bridge?.onDockBarItems) return;
    return bridge.onDockBarItems((payload) => {
      if (payload.edge === edge) {
        setItems(payload.items || []);
      }
    });
  }, [bridge, edge]);

  const isHorizontal = edge === 'top' || edge === 'bottom';
  const radiusMap: Record<Edge, string> = {
    right: '14px 0 0 14px',
    left: '0 14px 14px 0',
    top: '0 0 14px 14px',
    bottom: '14px 14px 0 0',
  };

  return (
    <div
      data-dock-bar={edge}
      className={`h-screen w-screen flex items-center justify-center gap-1.5 select-none overflow-hidden ${
        isHorizontal ? 'flex-row px-2 py-1' : 'flex-col py-2 px-1'
      }`}
      style={{
        background: 'linear-gradient(180deg, rgba(16, 24, 30, 0.96), rgba(9, 14, 19, 0.98))',
        borderRadius: radiusMap[edge],
      }}
    >
      {items.map((it) => (
        <button
          key={it.noteId}
          type="button"
          data-dock-capsule={it.noteId}
          onMouseEnter={() => bridge?.peekDockedSticky?.(it.noteId)}
          onClick={() => bridge?.peekDockedSticky?.(it.noteId)}
          className={`flex items-center justify-center rounded-xl cursor-pointer transition-all shrink-0 ${
            isHorizontal ? 'px-2.5 py-1' : 'py-2.5 px-1.5 w-[32px]'
          }`}
          style={{
            background: it.active ? 'rgba(245, 196, 81, 0.28)' : 'rgba(255, 255, 255, 0.07)',
            color: it.active ? '#fde68a' : '#f8d57e',
          }}
        >
          <span
            className="text-[12px] font-bold whitespace-nowrap"
            style={
              isHorizontal
                ? { letterSpacing: '0.05em', lineHeight: '1.2' }
                : {
                    writingMode: 'vertical-rl',
                    textOrientation: 'upright',
                    letterSpacing: '0.09em',
                    lineHeight: '1.2',
                  }
            }
          >
            {it.title || '便签'}
          </span>
        </button>
      ))}

      {/* 一键恢复展开该侧全部停靠便签 */}
      {items.length > 0 && (
        <button
          type="button"
          data-dock-bar-expand-all="true"
          onClick={() => bridge?.restoreAllStickies?.()}
          title="展开全部便签"
          className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-amber-200 hover:bg-white/10 cursor-pointer shrink-0"
        >
          <Maximize2 size={11} />
        </button>
      )}
    </div>
  );
};
