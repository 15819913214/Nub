/**
 * Windows 原生桌面右下角「交互式强提醒系统 Toast」窗口（路由：/widget/reminder）
 * - 解决 Windows 平台 Electron Notification 不支持交互动作按钮的限制
 * - 展示任务标题、到期时间与持续强提醒轮次（如 第 1/3 次）
 * - 提供「完成」「延后 10 分钟」「打开便签」3 个真实可点击按钮，点击立即同步状态至便签与主窗
 */
import React, { useEffect, useState } from 'react';
import { BellRing, Check, Clock, ExternalLink, X } from 'lucide-react';

interface ReminderToastItem {
  id: string;
  taskId: string;
  title: string;
  dueLabel?: string;
  folderId?: string | null;
  repeatIndex?: number;
  maxRepeats?: number;
  persistent?: boolean;
}

interface ReminderBridge {
  actReminderToast?: (payload: {
    toastId: string;
    taskId: string;
    action: 'complete' | 'snooze' | 'open-sticky' | 'dismiss';
    snoozeMinutes?: number;
  }) => void;
  getPendingReminderToast?: () => Promise<ReminderToastItem | null>;
  onReminderToastShow?: (cb: (item: ReminderToastItem) => void) => () => void;
}

export const ReminderToastWindowPage: React.FC = () => {
  const [item, setItem] = useState<ReminderToastItem | null>(null);

  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { nubDesktop?: ReminderBridge }).nubDesktop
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
    bridge?.getPendingReminderToast?.().then((p) => {
      if (p) setItem(p);
    }).catch(() => {});
    if (!bridge?.onReminderToastShow) return;
    return bridge.onReminderToastShow((payload) => {
      setItem(payload);
    });
  }, [bridge]);

  if (!item) {
    return <div className="h-screen w-screen bg-transparent" />;
  }

  const trigger = (action: 'complete' | 'snooze' | 'open-sticky' | 'dismiss') => {
    bridge?.actReminderToast?.({
      toastId: item.id,
      taskId: item.taskId,
      action,
      snoozeMinutes: action === 'snooze' ? 10 : undefined,
    });
  };

  return (
    <div
      data-reminder-toast="true"
      className="h-screen w-screen p-0 m-0 flex items-stretch select-none overflow-hidden bg-transparent"
    >
      <div
        className="w-full h-full rounded-[14px] p-3.5 flex flex-col justify-between text-slate-100"
        style={{
          background: 'linear-gradient(155deg, #162129, #0c1217)',
          border: '1px solid rgba(245, 196, 81, 0.48)',
        }}
      >
        {/* 顶行：强提醒徽标 + 轮次 + 关闭 */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
            <BellRing size={13} className="animate-pulse" />
            <span>
              {item.persistent
                ? `持续强提醒 · 第 ${item.repeatIndex ?? 1}/${item.maxRepeats ?? 3} 次`
                : 'Nub 到期提醒'}
            </span>
          </div>
          <button
            type="button"
            data-toast-action="dismiss"
            onClick={() => trigger('dismiss')}
            className="w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={12} />
          </button>
        </div>

        {/* 中部：事项标题与时间 */}
        <div className="my-1.5 min-w-0">
          <div data-toast-title="true" className="text-[13.5px] font-bold text-white truncate">
            {item.title}
          </div>
          {item.dueLabel && (
            <div className="inline-flex items-center gap-1 text-[11px] text-amber-200/85 mt-0.5 font-mono">
              <Clock size={10.5} />
              <span>{item.dueLabel}</span>
            </div>
          )}
        </div>

        {/* 底部：三大原生交互操作按钮（完成 / 延后 10m / 打开便签） */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            data-toast-action="complete"
            onClick={() => trigger('complete')}
            className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-400 text-slate-950 hover:bg-emerald-300 cursor-pointer transition-colors"
          >
            <Check size={12} strokeWidth={2.8} />
            <span>完成</span>
          </button>
          <button
            type="button"
            data-toast-action="snooze"
            onClick={() => trigger('snooze')}
            className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/20 text-amber-200 hover:bg-amber-400/30 cursor-pointer transition-colors"
          >
            <Clock size={11} />
            <span>延后10分</span>
          </button>
          <button
            type="button"
            data-toast-action="open-sticky"
            onClick={() => trigger('open-sticky')}
            className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold bg-white/10 text-slate-100 hover:bg-white/20 cursor-pointer transition-colors"
          >
            <ExternalLink size={11} />
            <span>打开便签</span>
          </button>
        </div>
      </div>
    </div>
  );
};
