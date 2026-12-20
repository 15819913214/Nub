/**
 * Nub Neo-Atelier 响应式三栏工作台外壳
 * - 悬浮磁吸侧栏岛 + 液态光柱导航指示 + 精工顶栏状态微条
 * - 彻底移除页内“桌面便签”按钮与页内浮层，改为右键清单/文件夹直接创建 Windows 独立桌面 3A 便签窗
 * - 完整双程打开/关闭动画（视图景深切换、右侧详情抽屉滑入滑出、弹窗弹性缩放关闭）
 * - 内置首次启动交互式新手教程引导（OnboardingTour）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  ExternalLink,
  Filter,
  Flame,
  FolderPlus,
  History,
  Home,
  Lock,
  Moon,
  PanelLeft,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  BUILTIN_TODAY_FOCUS_ID,
  matchSmartFilter,
  newId,
  type Folder,
} from '@nub/core';
import { useNub } from '../store/NubContext';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { FolderIcon } from '../components/FolderIcon';
import { QuickCaptureSpotlight } from '../components/QuickCaptureSpotlight';
import { OnboardingTour } from '../components/OnboardingTour';
import { NextView } from '../views/NextView';
import { SmartFilterView } from '../views/SmartFilterView';
import { FolderView } from '../views/FolderView';
import { CalendarView } from '../views/CalendarView';
import { DoneRecapView } from '../views/DoneRecapView';
import { SearchView } from '../views/SearchView';
import { SettingsView } from '../views/SettingsView';
import { DetailPanel } from '../views/DetailPanel';
import { LockScreen } from '../views/LockScreen';
import { PluginHost } from '../views/PluginHost';

const VIEW_LABELS: Record<string, string> = {
  next: '待办清单',
  smart: '智能筛选 · 今日焦点',
  folder: '文件夹与关系图',
  calendar: '日历与单日时间轴',
  done: '已完成 · AI 报告',
  search: '全局检索',
  settings: '系统设置',
  plugin: '扩展插件',
};

export const AppShell: React.FC = () => {
  const {
    ready,
    board,
    snapshot,
    activeView,
    setActiveView,
    activeFolderId,
    openFolder,
    activeSmartFilterId,
    openSmartFilter,
    smartFilters,
    selectedTaskId,
    setSelectedTaskId,
    activePluginPage,
    setActivePluginPage,
    searchQuery,
    setSearchQuery,
    toast,
    showToast,
    dismissToast,
    undo,
    mutate,
    lockConfig,
    lockNow,
    isPluginEnabled,
    connection,
    setQuickCaptureOpen,
    setOnboardingOpen,
    pinToSticky,
  } = useNub();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => Number(localStorage.getItem('nub_left_w')) || 268);
  const [detailWidth, setDetailWidth] = useState<number>(() => Number(localStorage.getItem('nub_right_w')) || 400);
  const [collapsedTree, setCollapsedTree] = useState<Record<string, boolean>>({});
  const [newFolderModal, setNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [dragSide, setDragSide] = useState<'left' | 'right' | null>(null);

  /** 左侧栏清单/文件夹/日历/智能清单右键菜单：直接创建 Windows 桌面独立便签 */
  const [listCtxMenu, setListCtxMenu] = useState<{
    x: number;
    y: number;
    kind: 'next' | 'folder' | 'calendar' | 'smart';
    targetId: string | null;
    title: string;
  } | null>(null);

  // 首次点击 × 关闭主窗口时的托盘询问弹窗状态
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closeRemember, setCloseRemember] = useState(true);

  // 客户端版本 & 启动/定时自动检测新版本一键更新 + 悬浮日志预览状态
  const [clientVersion, setClientVersion] = useState('1.2.2');
  const [pendingUpdate, setPendingUpdate] = useState<{
    latestVersion: string;
    downloadUrl: string;
    blockmapUrl?: string;
    sha512?: string;
    fileSize?: number;
    releaseNotes?: string;
  } | null>(null);
  const [updatePreviewOpen, setUpdatePreviewOpen] = useState(false);
  const [topbarUpdating, setTopbarUpdating] = useState(false);
  const [topbarUpdatePct, setTopbarUpdatePct] = useState(0);
  const [topbarUpdatePhase, setTopbarUpdatePhase] = useState('');
  const [topbarUpdateMode, setTopbarUpdateMode] = useState<string>('');

  // 持续强提醒运行时状态追踪（taskId -> { count, nextAt, snoozedUntil }）
  const reminderTrackRef = useRef<Map<string, { count: number; nextAt: number; snoozedUntil?: number }>>(new Map());
  const snapshotLatestRef = useRef(snapshot);
  snapshotLatestRef.current = snapshot;
  const boardLatestRef = useRef(board);
  boardLatestRef.current = board;

  const shellRef = useRef<HTMLDivElement>(null);
  const lastTaskIdRef = useRef<string | null>(null);
  if (selectedTaskId) lastTaskIdRef.current = selectedTaskId;

  // 双程开关动画控制：新建文件夹弹窗 + 右侧详情抽屉 + 首次关闭确认弹窗
  const folderModalAnim = useAnimatedPresence(newFolderModal, 195);
  const detailDrawerAnim = useAnimatedPresence(Boolean(selectedTaskId), 195);
  const closeModalAnim = useAnimatedPresence(closeConfirmOpen, 195);

  // 订阅 Electron 主进程首次关闭询问请求、自动更新通知/进度与强提醒系统 Toast 交互动作
  useEffect(() => {
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          isNative?: boolean;
          getDesktopSettings?: () => Promise<{ appVersion?: string }>;
          onCloseConfirmRequest?: (cb: () => void) => () => void;
          onUpdateAvailable?: (
            cb: (info: {
              latestVersion?: string;
              downloadUrl?: string;
              blockmapUrl?: string;
              sha512?: string;
              fileSize?: number;
              releaseNotes?: string;
              hasUpdate?: boolean;
            }) => void
          ) => () => void;
          onUpdateProgress?: (
            cb: (p: { phase: string; mode?: string; percent?: number; message?: string }) => void
          ) => () => void;
          onReminderAction?: (
            cb: (payload: {
              taskId: string;
              action: 'complete' | 'snooze' | 'open-sticky';
              snoozeMinutes?: number;
            }) => void
          ) => () => void;
        };
      }
    ).nubDesktop;
    if (!bridge) return;

    bridge.getDesktopSettings?.().then((st) => {
      if (st?.appVersion) setClientVersion(st.appVersion);
    }).catch(() => {});

    const unsubClose = bridge.onCloseConfirmRequest?.(() => {
      setCloseRemember(true);
      setCloseConfirmOpen(true);
    });
    const unsubAvail = bridge.onUpdateAvailable?.((info) => {
      if (info?.hasUpdate && info.latestVersion && info.downloadUrl) {
        setPendingUpdate({
          latestVersion: info.latestVersion,
          downloadUrl: info.downloadUrl,
          blockmapUrl: info.blockmapUrl,
          sha512: info.sha512,
          fileSize: info.fileSize,
          releaseNotes: info.releaseNotes,
        });
      }
    });
    const unsubProg = bridge.onUpdateProgress?.((p) => {
      if (typeof p.percent === 'number') setTopbarUpdatePct(p.percent);
      setTopbarUpdatePhase(p.phase || '');
      if (p.mode) setTopbarUpdateMode(p.mode);
      if (p.phase === 'error' || p.phase === 'up-to-date') {
        setTopbarUpdating(false);
      }
    });

    // 响应系统 Toast 通知内「完成 / 延后 / 打开便签」三大按钮操作，实时同步至便签与主窗
    const unsubReminderAct = bridge.onReminderAction?.(async ({ taskId, action, snoozeMinutes }) => {
      const task = snapshotLatestRef.current.tasks.find((t) => t.id === taskId);
      if (action === 'complete' && task) {
        reminderTrackRef.current.delete(taskId);
        await mutate([{ op: 'task.update', id: taskId, done: true }], {
          toastMessage: `已完成「${task.title}」`,
        });
      } else if (action === 'snooze' && task) {
        const mins = Math.max(1, snoozeMinutes ?? 10);
        const targetTime = new Date(Date.now() + mins * 60_000);
        const pad2 = (n: number) => String(n).padStart(2, '0');
        const newDate = `${targetTime.getFullYear()}-${pad2(targetTime.getMonth() + 1)}-${pad2(targetTime.getDate())}`;
        const newClock = `${pad2(targetTime.getHours())}:${pad2(targetTime.getMinutes())}`;
        reminderTrackRef.current.set(taskId, {
          count: 0,
          nextAt: targetTime.getTime(),
          snoozedUntil: targetTime.getTime(),
        });
        await mutate(
          [
            {
              op: 'task.update',
              id: taskId,
              due: {
                date: newDate,
                time: newClock,
                from: null,
                reminders: task.due?.reminders,
                repeat: task.due?.repeat ?? null,
              },
            },
          ],
          { toastMessage: `已延后 ${mins} 分钟至 ${newClock}` }
        );
      } else if (action === 'open-sticky' && task) {
        if (task.folder_id) {
          const folder = boardLatestRef.current.folder(task.folder_id);
          pinToSticky({
            kind: 'folder',
            targetId: task.folder_id,
            title: folder?.name || '文件夹',
            openDesktopWindow: true,
          });
        } else {
          pinToSticky({
            kind: 'next',
            targetId: null,
            title: '待办清单',
            openDesktopWindow: true,
          });
        }
      }
    });

    return () => {
      unsubClose?.();
      unsubAvail?.();
      unsubProg?.();
      unsubReminderAct?.();
    };
  }, [mutate, pinToSticky]);

  // 持续强提醒调度引擎（按设置中的持续提醒开关、重复间隔与最大次数自动轮询触发系统交互 Toast）
  useEffect(() => {
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          isNative?: boolean;
          showReminderToast?: (payload: {
            id: string;
            taskId: string;
            title: string;
            dueLabel?: string;
            folderId?: string | null;
            repeatIndex: number;
            maxRepeats: number;
            persistent: boolean;
          }) => void;
        };
      }
    ).nubDesktop;
    if (!bridge?.showReminderToast) return;

    const tick = () => {
      const snap = snapshotLatestRef.current;
      const cfg = snap.prefs.persistent_reminder ?? { enabled: true, interval_minutes: 5, max_repeats: 3 };
      const now = Date.now();
      const pad2 = (n: number) => String(n).padStart(2, '0');
      const dNow = new Date(now);
      const todayIso = `${dNow.getFullYear()}-${pad2(dNow.getMonth() + 1)}-${pad2(dNow.getDate())}`;
      const timeIso = `${pad2(dNow.getHours())}:${pad2(dNow.getMinutes())}`;

      for (const t of snap.tasks) {
        if (t.done_at !== null || t.dropped) {
          reminderTrackRef.current.delete(t.id);
          continue;
        }
        if (!t.due?.date || !t.due?.time) continue;
        const isDueReached =
          t.due.date < todayIso || (t.due.date === todayIso && t.due.time <= timeIso);
        if (!isDueReached) continue;

        const persistent = Boolean(cfg.enabled && (t.persistent_remind || t.priority === 'high'));
        const maxRepeats = persistent ? Math.max(1, Math.min(10, cfg.max_repeats || 3)) : 1;
        const intervalMs = Math.max(1500, (cfg.interval_minutes || 5) * 60_000);

        const rec = reminderTrackRef.current.get(t.id);
        if (rec?.snoozedUntil && now < rec.snoozedUntil) continue;
        if (rec && rec.count >= maxRepeats) continue;
        if (rec && now < rec.nextAt) continue;

        const nextCount = (rec?.count ?? 0) + 1;
        reminderTrackRef.current.set(t.id, {
          count: nextCount,
          nextAt: now + intervalMs,
        });
        bridge.showReminderToast?.({
          id: `${t.id}_${nextCount}_${now}`,
          taskId: t.id,
          title: t.title,
          dueLabel: `${t.due.date === todayIso ? '今天' : t.due.date} ${t.due.time}`,
          folderId: t.folder_id,
          repeatIndex: nextCount,
          maxRepeats,
          persistent,
        });
        break; // 单次轮询只弹一条避免轰炸
      }
    };

    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const handleTopbarOneClickUpdate = async () => {
    if (!pendingUpdate || topbarUpdating) return;
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          downloadAndInstallUpdate?: (opts?: {
            downloadUrl?: string;
            blockmapUrl?: string;
            sha512?: string;
            latestVersion?: string;
          }) => Promise<{
            ok: boolean;
            error?: string;
            message?: string;
          }>;
        };
      }
    ).nubDesktop;
    if (!bridge?.downloadAndInstallUpdate) return;
    setUpdatePreviewOpen(false);
    setTopbarUpdating(true);
    setTopbarUpdatePct(0);
    setTopbarUpdatePhase('downloading');
    const res = await bridge.downloadAndInstallUpdate(pendingUpdate);
    if (!res.ok) {
      setTopbarUpdating(false);
      showToast({ message: res.error || '自动更新失败', error: true });
    } else if (res.message) {
      setTopbarUpdating(false);
      showToast({ message: res.message });
    }
  };

  const handleResolveClose = (action: 'tray' | 'quit') => {
    setCloseConfirmOpen(false);
    const bridge = (
      window as unknown as {
        nubDesktop?: { resolveCloseAction?: (a: 'tray' | 'quit', remember: boolean) => void };
      }
    ).nubDesktop;
    bridge?.resolveCloseAction?.(action, closeRemember);
  };

  const triggerQuickCapture = () => {
    const bridge = (
      window as unknown as {
        nubDesktop?: { isNative?: boolean; toggleCaptureWindow?: () => void };
      }
    ).nubDesktop;
    if (bridge?.isNative && bridge.toggleCaptureWindow) {
      bridge.toggleCaptureWindow();
    } else {
      setQuickCaptureOpen(true);
    }
  };

  const isDarkActive =
    snapshot.prefs.color_scheme === 'dark' ||
    (snapshot.prefs.color_scheme !== 'light' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleQuickColorScheme = () => {
    const nextScheme = isDarkActive ? 'light' : 'dark';
    mutate([{ op: 'prefs.set', prefs: { color_scheme: nextScheme } }], { silent: true });
  };

  // 左右栏鼠标拖拽调宽
  useEffect(() => {
    if (!dragSide) return;
    const onMove = (e: MouseEvent) => {
      if (dragSide === 'left') {
        const w = Math.max(210, Math.min(380, e.clientX));
        setSidebarWidth(w);
        localStorage.setItem('nub_left_w', String(w));
      } else {
        const w = Math.max(330, Math.min(560, window.innerWidth - e.clientX));
        setDetailWidth(w);
        localStorage.setItem('nub_right_w', String(w));
      }
    };
    const onUp = () => setDragSide(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragSide]);

  // Esc 收起详情
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedTaskId && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setSelectedTaskId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTaskId, setSelectedTaskId]);

  const nextCount = useMemo(() => board.nextTasks().length, [board]);
  const rootPendingCount = useMemo(
    () => snapshot.tasks.filter((t) => t.done_at === null).length,
    [snapshot.tasks]
  );

  const countFolderPending = (fid: string) => {
    const sub = board.folderSubtreeIds(fid);
    return snapshot.tasks.filter((t) => t.done_at === null && t.folder_id && sub.has(t.folder_id)).length;
  };

  const renderFolderTree = (parentId: string | null, depth: number): React.ReactNode => {
    const children = snapshot.folders
      .filter((f) => f.parent_id === parentId)
      .sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1));
    return children.map((f: Folder) => {
      const hasSub = snapshot.folders.some((x) => x.parent_id === f.id);
      const isCol = Boolean(collapsedTree[f.id]);
      const active = activeView === 'folder' && activeFolderId === f.id;
      const cnt = countFolderPending(f.id);
      return (
        <div key={f.id}>
          <div
            onClick={() => openFolder(f.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setListCtxMenu({
                x: Math.min(e.clientX, window.innerWidth - 240),
                y: Math.min(e.clientY, window.innerHeight - 110),
                kind: 'folder',
                targetId: f.id,
                title: f.name,
              });
            }}
            title="右键可创建 Windows 桌面 3A 任务便签"
            className={`nub-nav-item flex items-center justify-between h-9 pr-2.5 cursor-pointer nub-no-select ${
              active ? 'is-active' : ''
            }`}
            style={{
              paddingLeft: 12 + depth * 14,
              color: active ? 'var(--on-secondary-container)' : 'var(--on-surface)',
            }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {hasSub ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsedTree((p) => ({ ...p, [f.id]: !p[f.id] }));
                  }}
                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-black/5 cursor-pointer"
                >
                  {isCol ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : (
                <span className="w-4" />
              )}
              <FolderIcon icon={f.icon} color={f.color} size={16} />
              <span className="text-[13.5px] font-medium truncate">{f.name}</span>
            </div>
            {cnt > 0 && (
              <span className="text-[11.5px] tabular-nums ml-1.5 font-mono" style={{ color: 'var(--on-surface-variant)' }}>
                {cnt}
              </span>
            )}
          </div>
          {hasSub && !isCol && renderFolderTree(f.id, depth + 1)}
        </div>
      );
    });
  };

  const installedPluginPages = snapshot.plugins
    .filter((p) => !p.builtin && p.enabled && p.manifest?.pages?.length)
    .flatMap((p) => p.manifest!.pages!.map((pg) => ({ pluginId: p.id, pageId: pg.id, title: pg.title })));

  if (!ready) {
    return (
      <div className="h-screen flex items-center justify-center text-sm" style={{ background: 'var(--surface)', color: 'var(--on-surface-variant)' }}>
        正在初始化 Nub 工作台…
      </div>
    );
  }

  return (
    <div ref={shellRef} className="nub-app-root h-screen w-screen flex overflow-hidden relative">
      {/* ==================== 左侧悬浮磁吸导航舱（桌面端） ==================== */}
      {sidebarOpen && (
        <>
          <div className="hidden md:flex shrink-0 h-full py-3 pl-3 pr-0.5" style={{ width: sidebarWidth + 14 }}>
            <aside className="nub-sidebar-island flex flex-col w-full h-full overflow-hidden">
              {/* 品牌、极简快记与搜索 */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <a
                    href={window.location.hostname.endsWith('github.io') ? '#/' : '/'}
                    className="flex items-center gap-2.5 font-bold text-[15px] tracking-tight"
                    style={{ color: 'var(--on-surface)' }}
                  >
                    <span
                      className="w-7 h-7 rounded-xl flex items-center justify-center text-white text-xs font-black shadow-sm"
                      style={{
                        background: 'linear-gradient(135deg, var(--primary), color-mix(in srgb, var(--primary) 68%, #000))',
                        boxShadow: '0 4px 12px color-mix(in srgb, var(--primary) 40%, transparent)',
                      }}
                    >
                      N
                    </span>
                    <span>Nub</span>
                    <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface-container)', color: 'var(--primary)' }}>
                      v{clientVersion}
                    </span>
                  </a>
                  <button
                    type="button"
                    title="返回产品介绍页"
                    onClick={() => {
                      if (window.location.hostname.endsWith('github.io')) {
                        window.location.hash = '#/';
                      } else {
                        window.location.href = '/';
                      }
                    }}
                    className="nub-btn-glass w-7 h-7 rounded-xl"
                    style={{ color: 'var(--on-surface-variant)' }}
                  >
                    <Home size={13} />
                  </button>
                </div>

                {/* Alt+Space 极简快速呼出入口（光棱按钮：桌面端呼出独立透明搜索窗） */}
                <button
                  type="button"
                  data-tour="quick-capture"
                  onClick={triggerQuickCapture}
                  className="nub-btn-prism w-full justify-between px-3 py-2 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles size={13} />
                    <span>极速记录 / AI 拆解</span>
                  </span>
                  <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-white/15 text-white">
                    Alt+Space
                  </kbd>
                </button>

                <div
                  onClick={() => setActiveView('search')}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-sm cursor-text border transition-colors focus-within:border-[var(--primary)]"
                  style={{
                    background: 'var(--surface-low)',
                    borderColor: 'color-mix(in srgb, var(--outline-variant) 65%, transparent)',
                    color: 'var(--on-surface-variant)',
                  }}
                >
                  <Search size={13.5} />
                  <input
                    value={searchQuery}
                    onFocus={() => setActiveView('search')}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setActiveView('search');
                    }}
                    placeholder="搜索事项、附件、#标签"
                    className="flex-1 bg-transparent text-xs outline-none"
                  />
                </div>
              </div>

              {/* 核心导航与文件夹树（已彻底移除软件页内“桌面便签”按钮） */}
              <div className="flex-1 overflow-y-auto nub-scroll px-2.5 space-y-4 pb-4">
                <div className="space-y-1">
                  <button
                    type="button"
                    data-tour="nav-next"
                    onClick={() => setActiveView('next')}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setListCtxMenu({
                        x: Math.min(e.clientX, window.innerWidth - 240),
                        y: Math.min(e.clientY, window.innerHeight - 110),
                        kind: 'next',
                        targetId: null,
                        title: '待办清单',
                      });
                    }}
                    title="右键可在 Windows 桌面上创建 3A 任务便签"
                    className={`nub-nav-item w-full flex items-center justify-between px-3.5 h-9.5 text-[13.5px] font-medium cursor-pointer ${
                      activeView === 'next' ? 'is-active' : ''
                    }`}
                    style={{
                      color: activeView === 'next' ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                    }}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <CheckCircle2 size={16} style={{ color: 'var(--primary)' }} />
                      <span>待办清单</span>
                    </span>
                    {nextCount > 0 && (
                      <span className="text-xs font-mono font-bold tabular-nums" style={{ color: 'var(--primary)' }}>
                        {nextCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    data-tour="nav-done"
                    onClick={() => setActiveView('done')}
                    className={`nub-nav-item w-full flex items-center gap-2.5 px-3.5 h-9.5 text-[13.5px] font-medium cursor-pointer ${
                      activeView === 'done' ? 'is-active' : ''
                    }`}
                    style={{
                      color: activeView === 'done' ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                    }}
                  >
                    <History size={16} style={{ color: 'var(--on-surface-variant)' }} />
                    <span>已完成</span>
                  </button>

                  {isPluginEnabled('calendar') && (
                    <button
                      type="button"
                      data-tour="nav-calendar"
                      onClick={() => setActiveView('calendar')}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setListCtxMenu({
                          x: Math.min(e.clientX, window.innerWidth - 240),
                          y: Math.min(e.clientY, window.innerHeight - 110),
                          kind: 'calendar',
                          targetId: 'cal-day',
                          title: '桌面单日时间轴与日历',
                        });
                      }}
                      title="右键可在 Windows 桌面上创建悬浮日历与时间轴"
                      className={`nub-nav-item w-full flex items-center gap-2.5 px-3.5 h-9.5 text-[13.5px] font-medium cursor-pointer ${
                        activeView === 'calendar' ? 'is-active' : ''
                      }`}
                      style={{
                        color: activeView === 'calendar' ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                      }}
                    >
                      <CalendarDays size={16} style={{ color: 'var(--on-surface-variant)' }} />
                      <span>日历</span>
                    </button>
                  )}
                </div>

                {/* 自定义智能筛选清单与“今日焦点”聚合便签入口 */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between px-3 py-1">
                    <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--on-surface-variant)' }}>
                      智能清单
                    </span>
                  </div>
                  {smartFilters.map((sf) => {
                    const sfId = sf.id || BUILTIN_TODAY_FOCUS_ID;
                    const active = activeView === 'smart' && activeSmartFilterId === sfId;
                    const cnt = snapshot.tasks.filter(
                      (t) => t.done_at === null && matchSmartFilter(t, sf, board)
                    ).length;
                    return (
                      <button
                        key={sfId}
                        type="button"
                        data-nav-smart={sfId}
                        onClick={() => openSmartFilter(sfId)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setListCtxMenu({
                            x: Math.min(e.clientX, window.innerWidth - 240),
                            y: Math.min(e.clientY, window.innerHeight - 110),
                            kind: 'smart',
                            targetId: sfId,
                            title: sf.name,
                          });
                        }}
                        title="右键可创建 Windows 桌面智能聚合便签"
                        className={`nub-nav-item w-full flex items-center justify-between px-3.5 h-9 text-[13px] font-medium cursor-pointer ${
                          active ? 'is-active' : ''
                        }`}
                        style={{
                          color: active ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                        }}
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          {sfId === BUILTIN_TODAY_FOCUS_ID ? (
                            <Flame size={15} className="text-amber-500 shrink-0" />
                          ) : (
                            <Filter size={14} style={{ color: 'var(--primary)' }} className="shrink-0" />
                          )}
                          <span className="truncate">{sf.name}</span>
                        </span>
                        {cnt > 0 && (
                          <span className="text-[11.5px] font-mono tabular-nums" style={{ color: 'var(--primary)' }}>
                            {cnt}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 文件夹树（右键直接创建 Windows 桌面独立 3A 便签） */}
                <div data-tour="sidebar-folders" className="space-y-0.5">
                  <div className="flex items-center justify-between px-3 py-1">
                    <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--on-surface-variant)' }}>
                      文件夹
                    </span>
                    <button
                      type="button"
                      title="新建文件夹"
                      onClick={() => setNewFolderModal(true)}
                      className="p-1 rounded-lg hover:bg-[var(--hover-tint)] cursor-pointer"
                      style={{ color: 'var(--on-surface-variant)' }}
                    >
                      <FolderPlus size={14} />
                    </button>
                  </div>

                  <div
                    onClick={() => openFolder(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setListCtxMenu({
                        x: Math.min(e.clientX, window.innerWidth - 240),
                        y: Math.min(e.clientY, window.innerHeight - 110),
                        kind: 'folder',
                        targetId: null,
                        title: '根目录',
                      });
                    }}
                    className={`nub-nav-item flex items-center justify-between px-3.5 h-9 cursor-pointer ${
                      activeView === 'folder' && activeFolderId === null ? 'is-active' : ''
                    }`}
                    style={{
                      color: activeView === 'folder' && activeFolderId === null ? 'var(--on-secondary-container)' : 'var(--on-surface)',
                    }}
                  >
                    <span className="text-[13.5px] font-medium">根目录</span>
                    {rootPendingCount > 0 && (
                      <span className="text-[11.5px] font-mono tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                        {rootPendingCount}
                      </span>
                    )}
                  </div>

                  {renderFolderTree(null, 0)}
                </div>

                {/* 第三方已安装插件页面 */}
                {installedPluginPages.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-3 py-1 text-[11px] font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                      插件
                    </div>
                    {installedPluginPages.map((pg) => (
                      <button
                        key={`${pg.pluginId}:${pg.pageId}`}
                        type="button"
                        onClick={() => {
                          setActivePluginPage({ pluginId: pg.pluginId, pageId: pg.pageId });
                          setActiveView('plugin');
                        }}
                        className={`nub-nav-item w-full flex items-center gap-2.5 px-3.5 h-9 text-sm font-medium cursor-pointer ${
                          activeView === 'plugin' && activePluginPage?.pluginId === pg.pluginId ? 'is-active' : ''
                        }`}
                      >
                        <Puzzle size={16} style={{ color: 'var(--primary)' }} />
                        <span className="truncate">{pg.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 左下角：账号/本机状态 + 锁屏 + 设置 */}
              <div className="p-2.5 border-t flex items-center justify-between gap-1" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 55%, transparent)' }}>
                <button
                  type="button"
                  onClick={() => setActiveView('settings')}
                  className={`nub-nav-item flex-1 flex items-center gap-2.5 px-2.5 py-2 cursor-pointer min-w-0 ${
                    activeView === 'settings' ? 'is-active' : ''
                  }`}
                >
                  <span
                    className="w-7 h-7 rounded-xl flex items-center justify-center text-xs font-bold shrink-0"
                    style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                  >
                    {(snapshot.user.display_name || '我').slice(0, 1)}
                  </span>
                  <div className="text-left min-w-0">
                    <div className="text-xs font-semibold truncate">{snapshot.user.display_name}</div>
                    <div className="text-[10.5px] truncate" style={{ color: 'var(--on-surface-variant)' }}>
                      {connection.mode === 'server' ? (connection.connected ? '实时同步中' : '离线缓存') : '本机模式 · 设置'}
                    </div>
                  </div>
                </button>
                {lockConfig.enabled && (
                  <button
                    type="button"
                    title="立即锁定"
                    onClick={() => lockNow('已手动锁定')}
                    className="nub-btn-glass w-8 h-8 rounded-xl shrink-0"
                    style={{ color: 'var(--on-surface-variant)' }}
                  >
                    <Lock size={14} />
                  </button>
                )}
              </div>
            </aside>
          </div>

          {/* 左侧拖拽调宽分隔柄 */}
          <div
            onMouseDown={() => setDragSide('left')}
            onDoubleClick={() => setSidebarWidth(268)}
            className="hidden md:block w-1 cursor-col-resize hover:bg-[var(--primary)]/35 transition-colors shrink-0"
          />
        </>
      )}

      {/* ==================== 中间主工作区 ==================== */}
      <main className="flex-1 min-w-0 h-full flex flex-col relative overflow-hidden">
        {/* 顶栏精工状态微栏（收起侧栏 + 当前工作区指示 + 新手教程 + 明暗快切） */}
        <div className="hidden md:flex items-center justify-between px-4 pt-3 pb-1 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
              onClick={() => setSidebarOpen((v) => !v)}
              className="nub-btn-glass w-8 h-8 rounded-xl"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              <PanelLeft size={15} />
            </button>
            <div className="nub-topbar-chip h-8 px-3 rounded-xl flex items-center gap-2 text-xs">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--primary)' }} />
              <span className="font-semibold">{VIEW_LABELS[activeView] ?? 'Nub'}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {pendingUpdate && (
              <div
                className="relative"
                onMouseEnter={() => {
                  if (!topbarUpdating) setUpdatePreviewOpen(true);
                }}
                onMouseLeave={() => setUpdatePreviewOpen(false)}
              >
                <button
                  type="button"
                  data-topbar-auto-update="true"
                  disabled={topbarUpdating}
                  onClick={() => void handleTopbarOneClickUpdate()}
                  className="nub-btn-prism h-8 px-3 rounded-xl text-xs font-semibold disabled:opacity-75"
                >
                  <Download size={13} />
                  <span>
                    {topbarUpdating
                      ? topbarUpdatePhase === 'installing'
                        ? '安装重启中…'
                        : topbarUpdateMode === 'differential'
                          ? `差分更新 ${topbarUpdatePct}%`
                          : `更新中 ${topbarUpdatePct}%`
                      : `更新 v${pendingUpdate.latestVersion}`}
                  </span>
                </button>

                {/* 点击更新前悬浮预览本版更新日志摘要卡片 */}
                {updatePreviewOpen && !topbarUpdating && (
                  <div
                    data-update-notes-preview="true"
                    className="absolute right-0 top-9 z-50 w-[300px] p-3.5 rounded-2xl nub-dialog-frame space-y-2 text-xs shadow-2xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm" style={{ color: 'var(--primary)' }}>
                        发现新版本 v{pendingUpdate.latestVersion}
                      </span>
                      {pendingUpdate.blockmapUrl && (
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded-md"
                          style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                        >
                          支持差分
                        </span>
                      )}
                    </div>
                    <div
                      className="text-[11.5px] leading-relaxed whitespace-pre-line max-h-[160px] overflow-y-auto nub-scroll"
                      style={{ color: 'var(--on-surface-variant)' }}
                    >
                      {pendingUpdate.releaseNotes?.trim() || '包含桌面便签体验优化与稳定性修复，点击即可自动差分更新并重启。'}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTopbarOneClickUpdate()}
                      className="nub-btn-prism w-full h-8 text-xs font-semibold"
                    >
                      一键增量更新并重启
                    </button>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              title="查看新手引导教程"
              className="nub-btn-glass h-8 px-3 rounded-xl text-xs font-medium"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              <Compass size={13.5} style={{ color: 'var(--primary)' }} />
              <span>新手教程</span>
            </button>
            <button
              type="button"
              onClick={toggleQuickColorScheme}
              title={isDarkActive ? '切换为浅色模式' : '切换为深色模式'}
              className="nub-btn-glass w-8 h-8 rounded-xl"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              {isDarkActive ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>

        {/* 主视图内容区（带视图切换景深动画） */}
        <div className="flex-1 min-h-0 overflow-y-auto nub-scroll pb-20 md:pb-6">
          <div key={`${activeView}-${activeFolderId ?? 'root'}`} className="nub-view-enter h-full">
            {activeView === 'next' && <NextView />}
            {activeView === 'smart' && <SmartFilterView />}
            {activeView === 'folder' && <FolderView />}
            {activeView === 'calendar' && <CalendarView />}
            {activeView === 'done' && <DoneRecapView />}
            {activeView === 'search' && <SearchView />}
            {activeView === 'settings' && <SettingsView />}
            {activeView === 'plugin' && activePluginPage && (
              <PluginHost pluginId={activePluginPage.pluginId} pageId={activePluginPage.pageId} />
            )}
          </div>
        </div>

        {/* 移动端底部 4 项导航栏 */}
        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 h-16 px-4 flex items-center justify-around border-t z-30 backdrop-blur-lg"
          style={{
            background: 'color-mix(in srgb, var(--surface-low) 92%, transparent)',
            borderColor: 'var(--outline-variant)',
          }}
        >
          {[
            { id: 'next' as const, label: '待办清单', icon: <CheckCircle2 size={20} /> },
            { id: 'calendar' as const, label: '日历', icon: <CalendarDays size={20} /> },
            { id: 'folder' as const, label: '文件夹', icon: <FolderPlus size={20} /> },
            { id: 'settings' as const, label: '设置', icon: <Settings size={20} /> },
          ].map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => {
                if (nav.id === 'folder') openFolder(null);
                else setActiveView(nav.id);
              }}
              className="flex flex-col items-center gap-0.5 text-[11px] font-medium cursor-pointer"
              style={{ color: activeView === nav.id ? 'var(--primary)' : 'var(--on-surface-variant)' }}
            >
              {nav.icon}
              <span>{nav.label}</span>
            </button>
          ))}
        </nav>

        {/* 底部反色撤销提示条（Toast） */}
        {toast && (
          <div
            className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-2xl max-w-[92vw] nub-animate-in"
            style={{
              background: toast.error ? 'var(--error)' : 'var(--inverse-surface)',
              color: toast.error ? '#FFFFFF' : 'var(--on-inverse-surface)',
              boxShadow: 'var(--shadow-3)',
            }}
          >
            <div className="text-sm leading-snug">
              <div className="font-medium">{toast.message}</div>
              {toast.subMessage && <div className="text-xs opacity-85 mt-0.5">{toast.subMessage}</div>}
            </div>
            {toast.undoSeq !== undefined && (
              <button
                type="button"
                onClick={() => {
                  const seq = toast.undoSeq!;
                  dismissToast();
                  undo(seq);
                }}
                className="text-sm font-semibold px-2.5 py-1 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
                style={{ color: toast.error ? '#fff' : 'var(--inverse-primary)' }}
              >
                撤销
              </button>
            )}
            <button type="button" onClick={dismissToast} className="p-1 opacity-70 hover:opacity-100 cursor-pointer shrink-0">
              <X size={15} />
            </button>
          </div>
        )}
      </main>

      {/* ==================== 右侧事项详情栏（带打开滑入 + 关闭滑出双程动画） ==================== */}
      {detailDrawerAnim.mounted && (
        <>
          <div
            onMouseDown={() => setDragSide('right')}
            onDoubleClick={() => setDetailWidth(400)}
            className="hidden lg:block w-1 cursor-col-resize hover:bg-[var(--primary)]/35 transition-colors shrink-0"
          />
          <div
            className={`fixed lg:static inset-y-0 right-0 z-40 w-full max-w-[440px] lg:max-w-none shrink-0 shadow-2xl lg:shadow-none ${
              detailDrawerAnim.state === 'enter' ? 'nub-drawer-in' : 'nub-drawer-out'
            }`}
            style={{ width: typeof window !== 'undefined' && window.innerWidth >= 1024 ? detailWidth : undefined }}
          >
            <DetailPanel taskId={selectedTaskId ?? lastTaskIdRef.current} />
          </div>
        </>
      )}

      {/* ==================== 新建顶层文件夹弹窗（带双程打开/关闭动画） ==================== */}
      {folderModalAnim.mounted && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 ${
            folderModalAnim.state === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
          }`}
          onClick={() => setNewFolderModal(false)}
        >
          <div
            className={`w-full max-w-[390px] p-6 space-y-4 nub-dialog-frame ${
              folderModalAnim.state === 'enter' ? 'nub-modal-in' : 'nub-modal-out'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">新建文件夹</h3>
              <button
                type="button"
                onClick={() => setNewFolderModal(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && newFolderName.trim()) {
                  const id = newId();
                  const res = await mutate([{ op: 'folder.create', id, name: newFolderName.trim() }]);
                  if (res) {
                    setNewFolderName('');
                    setNewFolderModal(false);
                    openFolder(id);
                  }
                }
              }}
              placeholder="输入文件夹名称（如 工作日常、周末出游）"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border outline-none focus:border-[var(--primary)]"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewFolderModal(false)} className="nub-btn-glass h-9 px-4 text-xs font-medium">
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!newFolderName.trim()) return;
                  const id = newId();
                  const res = await mutate([{ op: 'folder.create', id, name: newFolderName.trim() }]);
                  if (res) {
                    setNewFolderName('');
                    setNewFolderModal(false);
                    openFolder(id);
                  }
                }}
                className="nub-btn-prism h-9 px-5 text-xs"
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 左侧清单/文件夹右键菜单：直接弹出 Windows 桌面独立 3A 便签 ==================== */}
      {listCtxMenu && (
        <div
          className="fixed inset-0 z-[110]"
          onClick={() => setListCtxMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setListCtxMenu(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed w-60 p-1.5 nub-dialog-frame text-xs nub-animate-in"
            style={{
              left: listCtxMenu.x,
              top: listCtxMenu.y,
            }}
          >
            <div className="px-3 py-1.5 text-[11px] font-semibold truncate border-b mb-1" style={{ color: 'var(--on-surface-variant)', borderColor: 'var(--outline-variant)' }}>
              {listCtxMenu.title}
            </div>
            <button
              type="button"
              onClick={() => {
                pinToSticky({
                  kind: listCtxMenu.kind,
                  targetId: listCtxMenu.targetId,
                  title: listCtxMenu.title,
                  calendarMode: listCtxMenu.kind === 'calendar' ? 'day' : undefined,
                  openDesktopWindow: true,
                });
                setListCtxMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--hover-tint)] cursor-pointer text-left font-semibold"
            >
              <ExternalLink size={14} style={{ color: 'var(--primary)' }} />
              <span>{listCtxMenu.kind === 'calendar' ? '创建 Windows 桌面悬浮日历' : '创建 Windows 桌面 3A 便签'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================== 首次关闭主窗口确认弹窗（隐藏到系统托盘 vs 退出） ==================== */}
      {closeModalAnim.mounted && (
        <div
          className={`fixed inset-0 z-[150] flex items-center justify-center bg-black/45 p-4 ${
            closeModalAnim.state === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
          }`}
          onClick={() => setCloseConfirmOpen(false)}
        >
          <div
            className={`w-full max-w-[420px] p-6 space-y-4 nub-dialog-frame ${
              closeModalAnim.state === 'enter' ? 'nub-modal-in' : 'nub-modal-out'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">关闭 Nub 主窗口</h3>
              <button
                type="button"
                onClick={() => setCloseConfirmOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--hover-tint)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => handleResolveClose('tray')}
                className="w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer hover:border-[var(--primary)]"
                style={{
                  background: 'color-mix(in srgb, var(--primary) 8%, var(--surface-low))',
                  borderColor: 'color-mix(in srgb, var(--primary) 40%, transparent)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold" style={{ color: 'var(--primary)' }}>
                    隐藏到任务栏托盘（推荐）
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleResolveClose('quit')}
                className="w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer hover:border-[var(--error)]"
                style={{
                  background: 'var(--surface-low)',
                  borderColor: 'var(--outline-variant)',
                }}
              >
                <div className="text-sm font-semibold">直接退出软件</div>
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer pt-1" style={{ color: 'var(--on-surface-variant)' }}>
              <input
                type="checkbox"
                checked={closeRemember}
                onChange={(e) => setCloseRemember(e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--primary)] cursor-pointer"
              />
              <span>记住我的选择</span>
            </label>
          </div>
        </div>
      )}

      {/* 全局 Alt+Space 极简多模态快记浮窗 */}
      <QuickCaptureSpotlight />

      {/* 首次安装启动交互式新手教程引导 */}
      <OnboardingTour />

      {/* 隐私锁全屏遮罩 */}
      <LockScreen />
    </div>
  );
};
