/**
 * Nub 全局双模数据引擎与 UI 状态上下文
 * 支持：
 * 1. 纯本机离线模式（IndexedDB 持久化 + JSON 备份恢复）
 * 2. 自建服务端模式（HTTP + WebSocket 实时增量同步 + 断线队列）
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { openDB, type IDBPDatabase } from 'idb';
import {
  BUILTIN_TODAY_FOCUS_ID,
  Board,
  DEFAULT_TODAY_FOCUS_FILTER,
  applyMutation,
  createEmptySnapshot,
  newId,
  resolveFilterId,
  todayStr,
  undoBatch,
  type AiConfig,
  type AiUsageRecord,
  type MutationOp,
  type NubSnapshot,
  type SavedFilter,
  type Task,
} from '@nub/core';
import { createSeedSnapshot } from './seed';
import { applyAppAppearance, playCompleteSound } from '../theme/engine';
import { getLocalSeededAiConfig } from '../services/aiClient';

export type AppView = 'next' | 'smart' | 'folder' | 'calendar' | 'done' | 'search' | 'settings' | 'plugin';

export type CalendarWidgetMode = 'day' | 'week' | 'month' | 'year' | 'timeline';

export interface StickyTab {
  id: string;
  /** 'next' 为待办清单总览，'folder' 为项目/文件夹清单，'task' 为单事项，'calendar' 为桌面日历，'smart' 为智能筛选/今日焦点聚合 */
  kind: 'next' | 'folder' | 'task' | 'calendar' | 'smart';
  targetId: string | null;
  title: string;
  accent?: string;
  calendarMode?: CalendarWidgetMode;
}

export interface StickyNoteItem {
  id: string;
  /** 向后兼容主 tab 字段，同时支持拖拽合并后的多清单标头 tabs */
  kind: StickyTab['kind'];
  targetId: string | null;
  title: string;
  tabs?: StickyTab[];
  activeTabId?: string;
  /** 是否手动下拉展开全部任务顺序（默认 false：3A 游戏任务模式只显示当前主线任务） */
  expandedQueue?: boolean;
  calendarMode?: CalendarWidgetMode;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 贴边吸附方向（上下左右四边自动吸附隐藏） */
  dockedEdge: 'left' | 'right' | 'top' | 'bottom' | null;
  collapsed: boolean;
  opacity: number;
  accent?: string;
  zIndex: number;
}

export interface ToastState {
  id: string;
  message: string;
  subMessage?: string;
  undoSeq?: number;
  viewTaskIds?: string[];
  error?: boolean;
}

export interface ServerConnection {
  mode: 'local' | 'server';
  url: string;
  token: string;
  connected: boolean;
  syncStatus: 'idle' | 'syncing' | 'error';
  syncError?: string;
}

export interface FilterSelection {
  folders: string[];
  tags: string[];
  badges: Record<string, string[]>;
  showFutureRepeats?: boolean;
  showDone?: boolean;
}

export interface LockConfig {
  enabled: boolean;
  pinHash: string;
  recoveryHash: string;
  idleMinutes: number; // 0 表示不自动锁定
}

interface NubContextValue {
  ready: boolean;
  snapshot: NubSnapshot;
  board: Board;
  connection: ServerConnection;
  activeView: AppView;
  setActiveView: (v: AppView) => void;
  activeFolderId: string | null;
  openFolder: (folderId: string | null, opts?: { mode?: 'list' | 'graph'; highlightTaskId?: string }) => void;
  activeSmartFilterId: string;
  openSmartFilter: (filterId: string) => void;
  smartFilters: SavedFilter[];
  saveSmartFilter: (filter: SavedFilter) => Promise<SavedFilter>;
  deleteSmartFilter: (filterId: string) => Promise<void>;
  folderDisplayMode: 'list' | 'graph';
  setFolderDisplayMode: (m: 'list' | 'graph') => void;
  selectedTaskId: string | null;
  setSelectedTaskId: (id: string | null) => void;
  activePluginPage: { pluginId: string; pageId: string } | null;
  setActivePluginPage: (p: { pluginId: string; pageId: string } | null) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  nextFilter: FilterSelection;
  setNextFilter: (f: FilterSelection) => void;
  calFilter: FilterSelection;
  setCalFilter: (f: FilterSelection) => void;
  nextByFolder: boolean;
  setNextByFolder: (v: boolean) => void;
  batchMode: boolean;
  selectedBatchIds: Set<string>;
  enterBatchMode: (initialId?: string) => void;
  exitBatchMode: () => void;
  toggleBatchId: (id: string) => void;
  setBatchIds: (ids: string[]) => void;
  flashingIds: Set<string>;
  completingIds: Set<string>;
  toast: ToastState | null;
  showToast: (t: Omit<ToastState, 'id'>, durationMs?: number) => void;
  dismissToast: () => void;
  mutate: (
    ops: MutationOp[],
    options?: {
      actor?: string;
      plugin?: string | null;
      toastMessage?: string;
      silent?: boolean;
      delayCompleteTaskId?: string;
    }
  ) => Promise<{ seq: number; unlockedTasks: Task[] } | null>;
  undo: (seq: number) => Promise<void>;
  exportBackup: () => void;
  importBackup: (file: File) => Promise<void>;
  resetToDemo: () => Promise<void>;
  clearAllLocal: () => Promise<void>;
  connectServer: (url: string, token: string) => Promise<void>;
  disconnectServer: () => Promise<void>;
  aiConfigs: AiConfig[];
  saveAiConfigs: (configs: AiConfig[]) => Promise<void>;
  aiUsage: AiUsageRecord[];
  recordAiUsage: (rec: AiUsageRecord) => void;
  lockConfig: LockConfig;
  setLockConfig: (cfg: LockConfig) => void;
  isLocked: boolean;
  lockNow: (reason?: string) => void;
  unlockWithPin: (pin: string) => Promise<boolean>;
  unlockWithRecovery: (code: string) => Promise<boolean>;
  lockReason: string | null;
  isPluginEnabled: (id: string) => boolean;
  /** Alt + Space 全局快速呼出极简添加浮窗 */
  quickCaptureOpen: boolean;
  setQuickCaptureOpen: (open: boolean) => void;
  /** 首次启动新手教程指引 */
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  completeOnboarding: () => void;
  /** 3A 任务桌面便签与日历桌面贴边组件集合 */
  stickyNotes: StickyNoteItem[];
  pinToSticky: (opts: {
    kind: StickyTab['kind'];
    targetId?: string | null;
    title: string;
    accent?: string;
    calendarMode?: CalendarWidgetMode;
    openDesktopWindow?: boolean;
  }) => string;
  updateStickyNote: (id: string, patch: Partial<StickyNoteItem>) => void;
  removeStickyNote: (id: string) => void;
  bringStickyToFront: (id: string) => void;
  mergeStickyNotes: (sourceId: string, targetId: string) => void;
  splitStickyTab: (noteId: string, tabId: string) => void;
  openNativeDesktopWidget: (noteId: string) => void;
  alignStickyNotes: (mode: 'tile-right' | 'tile-left' | 'cascade') => void;
}

const NubContext = createContext<NubContextValue | null>(null);

const DB_NAME = 'nub-local-db';
const DB_VERSION = 1;
const SNAP_KEY = 'primary-snapshot';

async function getDb(): Promise<IDBPDatabase> {
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv');
      }
    },
  });
}

export async function sha256Hex(text: string): Promise<string> {
  if (window.crypto?.subtle) {
    const buf = new TextEncoder().encode(text);
    const hash = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // HTTP 非安全上下文兜底简易哈希
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function formatDurationMs(ms: number): string | null {
  if (ms < 60_000) return null;
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 60) return `${totalMin} 分钟`;
  const totalHour = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHour < 24) return remMin > 0 ? `${totalHour} 小时 ${remMin} 分钟` : `${totalHour} 小时`;
  const days = Math.floor(totalHour / 24);
  const remHour = totalHour % 24;
  return remHour > 0 ? `${days} 天 ${remHour} 小时` : `${days} 天`;
}

export const NubProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<NubSnapshot>(() => createEmptySnapshot());
  const [connection, setConnection] = useState<ServerConnection>(() => {
    try {
      const saved = localStorage.getItem('nub_server_conn');
      if (saved) {
        const parsed = JSON.parse(saved) as { url: string; token: string };
        return { mode: 'server', url: parsed.url, token: parsed.token, connected: false, syncStatus: 'idle' };
      }
    } catch {
      // 忽略
    }
    return { mode: 'local', url: '', token: '', connected: false, syncStatus: 'idle' };
  });

  const [activeView, setActiveView] = useState<AppView>('next');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [activeSmartFilterId, setActiveSmartFilterId] = useState<string>(BUILTIN_TODAY_FOCUS_ID);
  const [folderDisplayMode, setFolderDisplayMode] = useState<'list' | 'graph'>('list');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [activePluginPage, setActivePluginPage] = useState<{ pluginId: string; pageId: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [nextByFolder, setNextByFolder] = useState<boolean>(() => localStorage.getItem('nub_next_by_folder') === '1');
  const [nextFilter, setNextFilter] = useState<FilterSelection>({ folders: [], tags: [], badges: {} });
  const [calFilter, setCalFilter] = useState<FilterSelection>({
    folders: [],
    tags: [],
    badges: {},
    showFutureRepeats: true,
    showDone: true,
  });

  const [batchMode, setBatchMode] = useState(false);
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(new Set());
  const [flashingIds, setFlashingIds] = useState<Set<string>>(new Set());
  const [completingIds, setCompletingIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [aiConfigs, setAiConfigs] = useState<AiConfig[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('nub_ai_configs') || '[]') as AiConfig[];
      if (saved.length > 0) return saved;
    } catch {
      // 忽略
    }
    const localSeeded = getLocalSeededAiConfig();
    return localSeeded ? [localSeeded] : [];
  });
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => {
    try {
      // 仅在主工作台路由首次启动时自动开启新手教程（独立桌面便签小窗不弹引导）
      if (
        typeof window !== 'undefined' &&
        (window.location.pathname.startsWith('/widget/') || window.location.hash.startsWith('#/widget/'))
      ) {
        return false;
      }
      return localStorage.getItem('nub_onboarding_v4_done') !== '1';
    } catch {
      return false;
    }
  });
  const completeOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    try {
      localStorage.setItem('nub_onboarding_v4_done', '1');
    } catch {
      // 忽略
    }
  }, []);
  const [stickyNotes, setStickyNotes] = useState<StickyNoteItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nub_sticky_notes') || '[]') as StickyNoteItem[];
    } catch {
      return [];
    }
  });
  const [aiUsage, setAiUsage] = useState<AiUsageRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nub_ai_usage') || '[]') as AiUsageRecord[];
    } catch {
      return [];
    }
  });

  const [lockConfig, setLockConfigState] = useState<LockConfig>(() => {
    try {
      const raw = localStorage.getItem('nub_lock_cfg');
      if (raw) return JSON.parse(raw) as LockConfig;
    } catch {
      // 忽略
    }
    return { enabled: false, pinHash: '', recoveryHash: '', idleMinutes: 5 };
  });
  const [isLocked, setIsLocked] = useState<boolean>(() => localStorage.getItem('nub_is_locked') === '1');
  const [lockReason, setLockReason] = useState<string | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const wsRef = useRef<WebSocket | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const bcRef = useRef<BroadcastChannel | null>(null);
  const windowTabIdRef = useRef<string>(newId());
  const stickyNotesRef = useRef<StickyNoteItem[]>(stickyNotes);
  stickyNotesRef.current = stickyNotes;
  const lastStickiesRawRef = useRef<string>(
    (() => {
      try {
        return localStorage.getItem('nub_sticky_notes') || '[]';
      } catch {
        return '[]';
      }
    })()
  );

  /** 同步写入并广播桌面便签状态（带 senderId 与序列化内容指纹，彻底杜绝多窗口 BroadcastChannel 乒乓死循环卡死！） */
  const commitStickyNotes = useCallback((updater: StickyNoteItem[] | ((prev: StickyNoteItem[]) => StickyNoteItem[])) => {
    const prev = stickyNotesRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    stickyNotesRef.current = next;
    setStickyNotes(next);
    try {
      const serialized = JSON.stringify(next);
      if (serialized !== lastStickiesRawRef.current) {
        lastStickiesRawRef.current = serialized;
        localStorage.setItem('nub_sticky_notes', serialized);
        bcRef.current?.postMessage({ type: 'stickies-updated', sender: windowTabIdRef.current });
      }
    } catch {
      // 忽略
    }
    return next;
  }, []);

  // 持久化本机快照到 IndexedDB，并向所有 Windows 独立桌面便签/日历窗广播同步
  const persistLocal = useCallback(async (snap: NubSnapshot) => {
    try {
      const db = await getDb();
      await db.put('kv', snap, SNAP_KEY);
      bcRef.current?.postMessage({ type: 'snapshot-updated', sender: windowTabIdRef.current });
    } catch {
      // 降级忽略
    }
  }, []);

  // 跨窗口 BroadcastChannel 实时双向同步（严格过滤自身 sender 与相同快照，零风暴卡顿）
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('nub-desktop-sync');
    bcRef.current = ch;
    ch.onmessage = async (ev) => {
      const msg = ev.data as { type?: string; sender?: string };
      if (!msg || msg.sender === windowTabIdRef.current) return;
      if (msg.type === 'snapshot-updated') {
        try {
          const db = await getDb();
          const latest = (await db.get('kv', SNAP_KEY)) as NubSnapshot | undefined;
          if (latest && latest.user) setSnapshot(latest);
        } catch {
          // 忽略
        }
      } else if (msg.type === 'stickies-updated') {
        try {
          const raw = localStorage.getItem('nub_sticky_notes');
          if (raw && raw !== lastStickiesRawRef.current) {
            lastStickiesRawRef.current = raw;
            const parsed = JSON.parse(raw) as StickyNoteItem[];
            stickyNotesRef.current = parsed;
            setStickyNotes(parsed);
          }
        } catch {
          // 忽略
        }
      }
    };
    return () => {
      ch.close();
      bcRef.current = null;
    };
  }, []);

  // 初始化加载：本地 IndexedDB 或远端服务端
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (connection.mode === 'server' && connection.url && connection.token) {
        try {
          const res = await fetch(`${connection.url.replace(/\/+$/, '')}/api/v1/snapshot`, {
            headers: { Authorization: `Bearer ${connection.token}` },
          });
          if (res.ok) {
            const remoteSnap = (await res.json()) as NubSnapshot;
            if (!cancelled) {
              setSnapshot(remoteSnap);
              setConnection((c) => ({ ...c, connected: true, syncStatus: 'idle', syncError: undefined }));
              setReady(true);
            }
            return;
          }
        } catch {
          // 离线降级读本地缓存
        }
      }

      try {
        const db = await getDb();
        const saved = (await db.get('kv', SNAP_KEY)) as NubSnapshot | undefined;
        if (!cancelled) {
          // 自动将旧版研发术语测试数据平滑升级为通俗上班族日常示例数据
          const isLegacyDevSeed =
            saved &&
            saved.tasks.some((t) => t.title.includes('确认 v1.0 核心需求与接口契约')) &&
            saved.tasks.length <= 12;
          if (saved && saved.user && !isLegacyDevSeed) {
            setSnapshot(saved);
          } else {
            const seeded = createSeedSnapshot();
            setSnapshot(seeded);
            await db.put('kv', seeded, SNAP_KEY);
          }
          setReady(true);
        }
      } catch {
        if (!cancelled) {
          setSnapshot(createSeedSnapshot());
          setReady(true);
        }
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, [connection.mode, connection.url, connection.token]);

  // 服务端模式建立 WebSocket 实时增量推送连接
  useEffect(() => {
    if (connection.mode !== 'server' || !connection.url || !connection.token) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }
    const wsUrl =
      connection.url.replace(/^http/, 'ws').replace(/\/+$/, '') +
      `/api/v1/sync?token=${encodeURIComponent(connection.token)}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    ws.onopen = () => setConnection((c) => ({ ...c, connected: true, syncError: undefined }));
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; snapshot?: NubSnapshot };
        if (msg.type === 'sync' && msg.snapshot) {
          setSnapshot(msg.snapshot);
          persistLocal(msg.snapshot);
        }
      } catch {
        // 忽略
      }
    };
    ws.onclose = () => setConnection((c) => ({ ...c, connected: false }));
    return () => {
      ws.close();
    };
  }, [connection.mode, connection.url, connection.token, persistLocal]);

  // 实时响应外观、主题、明暗与主题色变更
  useEffect(() => {
    const prefs = snapshot.prefs;
    const apply = () =>
      applyAppAppearance({
        theme: prefs.theme ?? 'default',
        colorScheme: prefs.color_scheme ?? 'system',
        accent: prefs.accent ?? 'emerald',
        glassBlur: prefs.glass_blur ?? 60,
        glassOpacity: prefs.glass_opacity ?? 56,
      });
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [snapshot.prefs.theme, snapshot.prefs.color_scheme, snapshot.prefs.accent, snapshot.prefs.glass_blur, snapshot.prefs.glass_opacity]);

  // 隐私锁闲置自动锁定监听
  useEffect(() => {
    if (!lockConfig.enabled || lockConfig.idleMinutes <= 0) return;
    const touch = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('keydown', touch, { passive: true });
    const timer = window.setInterval(() => {
      if (!isLocked && Date.now() - lastActivityRef.current >= lockConfig.idleMinutes * 60_000) {
        setIsLocked(true);
        setLockReason('已闲置自动锁定');
        localStorage.setItem('nub_is_locked', '1');
      }
    }, 10_000);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      window.clearInterval(timer);
    };
  }, [lockConfig.enabled, lockConfig.idleMinutes, isLocked]);

  // 实时派生 Board（每分钟刷新一次以响应到达可做时间或逾期）
  const [minuteTick, setMinuteTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setMinuteTick((x) => x + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const board = useMemo(() => new Board(snapshot), [snapshot, minuteTick]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const showToast = useCallback((t: Omit<ToastState, 'id'>, durationMs?: number) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    const id = newId();
    setToast({ ...t, id });
    const ms = durationMs ?? (t.undoSeq || t.viewTaskIds ? 5000 : 3000);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, ms);
  }, []);

  const triggerFlash = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setFlashingIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    window.setTimeout(() => {
      setFlashingIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }, 1650);
  }, []);

  const mutate = useCallback(
    async (
      ops: MutationOp[],
      options?: {
        actor?: string;
        plugin?: string | null;
        toastMessage?: string;
        silent?: boolean;
        delayCompleteTaskId?: string;
      }
    ) => {
      const batchId = newId();
      const prevSnap = snapshotRef.current;

      // 如果是单项勾选完成，先播放音效并在 1.2s 停留期保持视觉划掉
      const singleDoneOp =
        ops.length === 1 && ops[0].op === 'task.update' && ops[0].done === true ? ops[0] : null;
      const completingTask = singleDoneOp ? prevSnap.tasks.find((t) => t.id === singleDoneOp.id) : null;

      if (completingTask && prevSnap.prefs.done_sound !== false) {
        playCompleteSound();
      }

      const executeNow = async () => {
        try {
          const res = applyMutation(snapshotRef.current, {
            id: batchId,
            actor: options?.actor,
            plugin: options?.plugin,
            ops,
          });
          setSnapshot(res.snapshot);
          persistLocal(res.snapshot);

          if (res.unlockedTasks.length > 0) {
            triggerFlash(res.unlockedTasks.map((t) => t.id));
          }

          // 若处于服务端模式，后台提交同步
          if (connection.mode === 'server' && connection.url && connection.token) {
            setConnection((c) => ({ ...c, syncStatus: 'syncing' }));
            fetch(`${connection.url.replace(/\/+$/, '')}/api/v1/mutations`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${connection.token}`,
              },
              body: JSON.stringify({ id: batchId, actor: options?.actor, ops }),
            })
              .then(async (r) => {
                if (r.ok) {
                  const data = (await r.json()) as { snapshot?: NubSnapshot };
                  if (data.snapshot) {
                    setSnapshot(data.snapshot);
                    persistLocal(data.snapshot);
                  }
                  setConnection((c) => ({ ...c, syncStatus: 'idle', connected: true }));
                } else {
                  const err = (await r.json()) as { error?: string };
                  setConnection((c) => ({ ...c, syncStatus: 'error', syncError: err.error }));
                }
              })
              .catch(() => {
                setConnection((c) => ({ ...c, syncStatus: 'error', syncError: '无法连接服务器' }));
              });
          }

          // 构造提示条文案（含耗时与解锁反馈）
          if (!options?.silent && res.snapshot.prefs.show_undo_toast !== false) {
            let msg = options?.toastMessage ?? res.batch.summary;
            let sub: string | undefined;
            if (completingTask && !options?.toastMessage) {
              const afterTask = res.snapshot.tasks.find((t) => t.id === completingTask.id);
              if (completingTask.due?.repeat && afterTask?.done_at === null && afterTask.due) {
                msg = `下一次：${afterTask.due.date}`;
              } else {
                msg = `已完成“${completingTask.title}”`;
                const dur = formatDurationMs(Date.now() - completingTask.created_at);
                if (dur && !completingTask.completions) sub = `用时 ${dur}`;
              }
            }
            if (res.unlockedTasks.length > 0) {
              const unlockStr =
                res.unlockedTasks.length === 1
                  ? `解锁“${res.unlockedTasks[0].title}”`
                  : `解锁 ${res.unlockedTasks.length} 项`;
              sub = sub ? `${sub} · ${unlockStr}` : unlockStr;
            }
            showToast({ message: msg, subMessage: sub, undoSeq: res.batch.seq });
          }

          return { seq: res.batch.seq, unlockedTasks: res.unlockedTasks };
        } catch (err) {
          showToast({
            message: err instanceof Error ? err.message : '操作失败，请稍后重试',
            error: true,
          });
          return null;
        }
      };

      // 非重复事项勾选完成时，保留 1.1s 划掉停留过渡再收起
      if (options?.delayCompleteTaskId && completingTask && !completingTask.due?.repeat) {
        const tid = options.delayCompleteTaskId;
        setCompletingIds((prev) => new Set(prev).add(tid));
        await new Promise((r) => window.setTimeout(r, 900));
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(tid);
          return next;
        });
      }

      return executeNow();
    },
    [connection, persistLocal, showToast, triggerFlash]
  );

  const undo = useCallback(
    async (seq: number) => {
      try {
        const res = undoBatch(snapshotRef.current, seq);
        setSnapshot(res.snapshot);
        persistLocal(res.snapshot);
        if (connection.mode === 'server' && connection.url && connection.token) {
          fetch(`${connection.url.replace(/\/+$/, '')}/api/v1/undo`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${connection.token}`,
            },
            body: JSON.stringify({ seq }),
          }).catch(() => {});
        }
        showToast({ message: '已撤销', undoSeq: res.batch.seq });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : '无法撤销该批次', error: true });
      }
    },
    [connection, persistLocal, showToast]
  );

  const openFolder = useCallback(
    (folderId: string | null, opts?: { mode?: 'list' | 'graph'; highlightTaskId?: string }) => {
      setActiveFolderId(folderId);
      setActiveView('folder');
      if (opts?.mode) setFolderDisplayMode(opts.mode);
      if (opts?.highlightTaskId) triggerFlash([opts.highlightTaskId]);
    },
    [triggerFlash]
  );

  // 合并内置「今日焦点」与用户保存的自定义智能筛选清单
  const smartFilters = useMemo<SavedFilter[]>(() => {
    const custom = (snapshot.prefs.filters ?? []).map((f, idx) => ({
      ...f,
      id: resolveFilterId(f, idx),
    }));
    const hasBuiltin = custom.some((f) => f.id === BUILTIN_TODAY_FOCUS_ID);
    return hasBuiltin ? custom : [DEFAULT_TODAY_FOCUS_FILTER, ...custom];
  }, [snapshot.prefs.filters]);

  const openSmartFilter = useCallback((filterId: string) => {
    setActiveSmartFilterId(filterId);
    setActiveView('smart');
  }, []);

  const saveSmartFilter = useCallback(
    async (filter: SavedFilter): Promise<SavedFilter> => {
      const normalized: SavedFilter = {
        ...filter,
        id: filter.id || newId(),
        name: filter.name.trim() || '未命名筛选',
      };
      const existing = (snapshotRef.current.prefs.filters ?? []).map((f, idx) => ({
        ...f,
        id: resolveFilterId(f, idx),
      }));
      const idx = existing.findIndex((f) => f.id === normalized.id);
      const next = idx >= 0 ? existing.map((f, i) => (i === idx ? normalized : f)) : [...existing, normalized];
      await mutate([{ op: 'prefs.set', prefs: { filters: next } }], {
        toastMessage: `已保存智能清单「${normalized.name}」`,
      });
      return normalized;
    },
    [mutate]
  );

  const deleteSmartFilter = useCallback(
    async (filterId: string) => {
      if (filterId === BUILTIN_TODAY_FOCUS_ID) return;
      const existing = (snapshotRef.current.prefs.filters ?? []).map((f, idx) => ({
        ...f,
        id: resolveFilterId(f, idx),
      }));
      const next = existing.filter((f) => f.id !== filterId);
      await mutate([{ op: 'prefs.set', prefs: { filters: next } }], {
        toastMessage: '已删除智能清单',
      });
      if (activeSmartFilterId === filterId) {
        setActiveSmartFilterId(BUILTIN_TODAY_FOCUS_ID);
      }
    },
    [mutate, activeSmartFilterId]
  );

  const setNextByFolderPersist = useCallback((v: boolean) => {
    setNextByFolder(v);
    localStorage.setItem('nub_next_by_folder', v ? '1' : '0');
  }, []);

  const enterBatchMode = useCallback((initialId?: string) => {
    setBatchMode(true);
    setSelectedTaskId(null);
    setSelectedBatchIds(initialId ? new Set([initialId]) : new Set());
  }, []);

  const exitBatchMode = useCallback(() => {
    setBatchMode(false);
    setSelectedBatchIds(new Set());
  }, []);

  const toggleBatchId = useCallback((id: string) => {
    setSelectedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const setBatchIds = useCallback((ids: string[]) => {
    setSelectedBatchIds(new Set(ids));
  }, []);

  const exportBackup = useCallback(() => {
    const payload = {
      format: 1,
      app: 'Nub',
      exported_at: Date.now(),
      snapshot: snapshotRef.current,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Nub-备份-${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast({ message: '已导出完整备份文件' });
  }, [showToast]);

  const importBackup = useCallback(
    async (file: File) => {
      const text = await file.text();
      const parsed = JSON.parse(text) as { snapshot?: NubSnapshot };
      const nextSnap = parsed.snapshot ?? (parsed as unknown as NubSnapshot);
      if (!nextSnap || !Array.isArray(nextSnap.tasks) || !Array.isArray(nextSnap.folders)) {
        throw new Error('备份文件格式无效');
      }
      setSnapshot(nextSnap);
      await persistLocal(nextSnap);
      showToast({ message: `已恢复备份（${nextSnap.tasks.length} 项事项，${nextSnap.folders.length} 个文件夹）` });
    },
    [persistLocal, showToast]
  );

  const resetToDemo = useCallback(async () => {
    const seeded = createSeedSnapshot();
    setSnapshot(seeded);
    await persistLocal(seeded);
    setSelectedTaskId(null);
    showToast({ message: '已重置为示例数据' });
  }, [persistLocal, showToast]);

  const clearAllLocal = useCallback(async () => {
    const empty = createEmptySnapshot();
    setSnapshot(empty);
    await persistLocal(empty);
    setSelectedTaskId(null);
    showToast({ message: '已清空本机全部数据' });
  }, [persistLocal, showToast]);

  const connectServer = useCallback(
    async (url: string, token: string) => {
      const clean = url.replace(/\/+$/, '');
      const res = await fetch(`${clean}/api/v1/snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('无法验证服务器连接或令牌');
      const snap = (await res.json()) as NubSnapshot;
      localStorage.setItem('nub_server_conn', JSON.stringify({ url: clean, token }));
      setConnection({ mode: 'server', url: clean, token, connected: true, syncStatus: 'idle' });
      setSnapshot(snap);
      await persistLocal(snap);
      showToast({ message: '已连接同步服务器' });
    },
    [persistLocal, showToast]
  );

  const disconnectServer = useCallback(async () => {
    localStorage.removeItem('nub_server_conn');
    wsRef.current?.close();
    setConnection({ mode: 'local', url: '', token: '', connected: false, syncStatus: 'idle' });
    showToast({ message: '已切换回本机离线模式' });
  }, [showToast]);

  const saveAiConfigs = useCallback(
    async (configs: AiConfig[]) => {
      setAiConfigs(configs);
      localStorage.setItem('nub_ai_configs', JSON.stringify(configs));
      if (connection.mode === 'server' && connection.url && connection.token) {
        await fetch(`${connection.url.replace(/\/+$/, '')}/api/v1/ai/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${connection.token}` },
          body: JSON.stringify({ configs }),
        }).catch(() => {});
      }
    },
    [connection]
  );

  const recordAiUsage = useCallback((rec: AiUsageRecord) => {
    setAiUsage((prev) => {
      const next = [rec, ...prev].slice(0, 200);
      localStorage.setItem('nub_ai_usage', JSON.stringify(next));
      return next;
    });
  }, []);

  const setLockConfig = useCallback((cfg: LockConfig) => {
    setLockConfigState(cfg);
    localStorage.setItem('nub_lock_cfg', JSON.stringify(cfg));
    if (!cfg.enabled) {
      setIsLocked(false);
      localStorage.removeItem('nub_is_locked');
    }
  }, []);

  const lockNow = useCallback((reason?: string) => {
    setIsLocked(true);
    setLockReason(reason ?? '已手动锁定');
    localStorage.setItem('nub_is_locked', '1');
  }, []);

  const unlockWithPin = useCallback(
    async (pin: string) => {
      const h = await sha256Hex(pin);
      if (h === lockConfig.pinHash) {
        setIsLocked(false);
        setLockReason(null);
        lastActivityRef.current = Date.now();
        localStorage.removeItem('nub_is_locked');
        return true;
      }
      return false;
    },
    [lockConfig.pinHash]
  );

  const unlockWithRecovery = useCallback(
    async (code: string) => {
      const h = await sha256Hex(code.trim().toUpperCase());
      if (h === lockConfig.recoveryHash) {
        setIsLocked(false);
        setLockReason(null);
        lastActivityRef.current = Date.now();
        localStorage.removeItem('nub_is_locked');
        return true;
      }
      return false;
    },
    [lockConfig.recoveryHash]
  );

  const isPluginEnabled = useCallback(
    (id: string) => {
      const rec = snapshot.plugins.find((p) => p.id === id);
      return rec ? rec.enabled : true;
    },
    [snapshot.plugins]
  );

  const openNativeDesktopWidget = useCallback(
    (noteId: string, overrideOpts?: { width?: number; height?: number; title?: string }) => {
      const currentList = stickyNotesRef.current;
      const targetNote = currentList.find((n) => n.id === noteId);
      const w = Math.round(overrideOpts?.width ?? targetNote?.width ?? 336);
      const h = Math.round(overrideOpts?.height ?? targetNote?.height ?? 268);
      const idxOffset = (currentList.length % 5) * 34;
      const left = Math.max(40, (window.screen?.availWidth ?? 1440) - w - 28 - idxOffset);
      const top = 76 + idxOffset;
      const widgetUrl = window.location.hostname.endsWith('github.io')
        ? `${window.location.origin}${window.location.pathname}#/widget/sticky/${encodeURIComponent(noteId)}`
        : `${window.location.origin}/widget/sticky/${encodeURIComponent(noteId)}`;

      // 若运行在 Nub Windows 原生桌面端（Electron 透明无边框置顶窗），直接调用系统级桌面便签接口
      const desktopBridge = (
        window as unknown as {
          nubDesktop?: {
            isNative?: boolean;
            openStickyWindow: (
              url: string,
              opts: { noteId: string; width: number; height: number; x: number; y: number; title?: string }
            ) => void;
          };
        }
      ).nubDesktop;
      if (desktopBridge?.openStickyWindow) {
        desktopBridge.openStickyWindow(widgetUrl, {
          noteId,
          width: w,
          height: h,
          x: left,
          y: top,
          title: overrideOpts?.title ?? targetNote?.title,
        });
        showToast({ message: '已在桌面创建便签' });
        return;
      }

      // 浏览器端弹出独立脱离主界面的桌面小窗口（可拖至系统桌面任意位置，实时双向同步）
      const win = window.open(
        widgetUrl,
        `nub-desktop-sticky-${noteId}`,
        `popup=yes,width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no`
      );
      if (win) {
        win.focus();
        showToast({ message: '已打开桌面便签窗口' });
      } else {
        showToast({
          message: '浏览器拦截了弹窗，请允许弹窗或使用客户端',
          error: true,
        });
      }
    },
    [showToast]
  );

  const pinToSticky = useCallback(
    (opts: {
      kind: StickyTab['kind'];
      targetId?: string | null;
      title: string;
      accent?: string;
      calendarMode?: CalendarWidgetMode;
      openDesktopWindow?: boolean;
    }): string => {
      const targetId = opts.targetId ?? null;
      const isCal = opts.kind === 'calendar';
      const calMode: CalendarWidgetMode | undefined = isCal ? opts.calendarMode ?? 'day' : undefined;
      const w = isCal ? 396 : 376;
      const h = isCal ? 450 : 390;

      // 先从 localStorage 同步读取最新列表，避免多窗或竞态导致旧缓存覆盖
      let latestList = stickyNotesRef.current;
      try {
        const raw = localStorage.getItem('nub_sticky_notes');
        if (raw) {
          const parsed = JSON.parse(raw) as StickyNoteItem[];
          if (Array.isArray(parsed)) latestList = parsed;
        }
      } catch {
        // 忽略
      }

      // 查找是否已存在于某个独立便签或合并标签组中
      const existingHost = latestList.find((n) => {
        const tabs =
          n.tabs && n.tabs.length > 0
            ? n.tabs
            : [{ id: n.id, kind: n.kind, targetId: n.targetId, title: n.title, calendarMode: n.calendarMode }];
        return tabs.some(
          (tb) =>
            tb.kind === opts.kind &&
            (isCal ? true : tb.targetId === targetId) &&
            (!isCal || (tb.calendarMode ?? 'day') === calMode)
        );
      });

      const maxZ = latestList.reduce((m, n) => Math.max(m, n.zIndex), 60);
      let resolvedId: string;

      if (existingHost) {
        resolvedId = existingHost.id;
        const tabs = existingHost.tabs && existingHost.tabs.length > 0 ? existingHost.tabs : [];
        const hitTab = tabs.find(
          (tb) => tb.kind === opts.kind && (isCal ? (tb.calendarMode ?? 'day') === calMode : tb.targetId === targetId)
        );
        const nextList = latestList.map((n) =>
          n.id === existingHost.id
            ? { ...n, collapsed: false, activeTabId: hitTab?.id ?? n.activeTabId, zIndex: maxZ + 1 }
            : n
        );
        commitStickyNotes(nextList);
      } else {
        resolvedId = newId();
        const offset = latestList.length * 28;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const tabId = newId();
        const firstTab: StickyTab = {
          id: tabId,
          kind: opts.kind,
          targetId,
          title: opts.title,
          accent: opts.accent,
          calendarMode: calMode,
        };
        const item: StickyNoteItem = {
          id: resolvedId,
          kind: opts.kind,
          targetId,
          title: opts.title,
          tabs: [firstTab],
          activeTabId: tabId,
          expandedQueue: false,
          calendarMode: calMode,
          x: Math.max(24, vw - w - offset),
          y: Math.min(360, 72 + offset),
          width: w,
          height: h,
          dockedEdge: null,
          collapsed: false,
          opacity: 0.96,
          accent: opts.accent,
          zIndex: maxZ + 1,
        };
        commitStickyNotes([...latestList, item]);
      }

      // 同步落盘完成后直接打开独立桌面窗口（彻底消除 45ms 竞态与日历便签打不开问题）
      openNativeDesktopWidget(resolvedId, { width: w, height: h, title: opts.title });
      return resolvedId;
    },
    [commitStickyNotes, openNativeDesktopWidget]
  );

  /** 将一个便签方块拖拽合并到另一个便签方块中（形成多标头 3A 任务便签组） */
  const mergeStickyNotes = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      commitStickyNotes((prev) => {
        const src = prev.find((n) => n.id === sourceId);
        const dst = prev.find((n) => n.id === targetId);
        if (!src || !dst) return prev;

        const normTabs = (n: StickyNoteItem): StickyTab[] =>
          n.tabs && n.tabs.length > 0
            ? n.tabs
            : [{ id: n.id, kind: n.kind, targetId: n.targetId, title: n.title, accent: n.accent, calendarMode: n.calendarMode }];

        const dstTabs = normTabs(dst);
        const srcTabs = normTabs(src);
        const mergedTabs = [...dstTabs];
        for (const st of srcTabs) {
          const dup = mergedTabs.some(
            (dt) => dt.kind === st.kind && dt.targetId === st.targetId && dt.calendarMode === st.calendarMode
          );
          if (!dup) mergedTabs.push(st);
        }

        return prev
          .filter((n) => n.id !== sourceId)
          .map((n) =>
            n.id === targetId
              ? {
                  ...n,
                  tabs: mergedTabs,
                  activeTabId: srcTabs[0]?.id ?? n.activeTabId,
                  collapsed: false,
                  dockedEdge: null,
                }
              : n
          );
      });
      showToast({ message: '已合并便签组' });
    },
    [commitStickyNotes, showToast]
  );

  /** 将合并便签组中的某个清单标头拆分为独立便签，并立即弹出新桌面窗 */
  const splitStickyTab = useCallback(
    (noteId: string, tabId: string) => {
      const prev = stickyNotesRef.current;
      const host = prev.find((n) => n.id === noteId);
      if (!host || !host.tabs || host.tabs.length <= 1) return;
      const targetTab = host.tabs.find((t) => t.id === tabId);
      if (!targetTab) return;
      const remain = host.tabs.filter((t) => t.id !== tabId);
      const maxZ = prev.reduce((m, n) => Math.max(m, n.zIndex), 60);
      const detachedId = newId();
      const detachedW = targetTab.kind === 'calendar' ? 390 : 344;
      const detachedH = targetTab.kind === 'calendar' ? 410 : 272;
      const detached: StickyNoteItem = {
        id: detachedId,
        kind: targetTab.kind,
        targetId: targetTab.targetId,
        title: targetTab.title,
        tabs: [targetTab],
        activeTabId: targetTab.id,
        expandedQueue: false,
        calendarMode: targetTab.calendarMode,
        x: Math.max(24, host.x - 36),
        y: host.y + 42,
        width: detachedW,
        height: detachedH,
        dockedEdge: null,
        collapsed: false,
        opacity: host.opacity,
        accent: targetTab.accent,
        zIndex: maxZ + 1,
      };
      const nextList = [
        ...prev.map((n) =>
          n.id === noteId
            ? {
                ...n,
                kind: remain[0].kind,
                targetId: remain[0].targetId,
                title: remain[0].title,
                tabs: remain,
                activeTabId: n.activeTabId === tabId ? remain[0].id : n.activeTabId,
              }
            : n
        ),
        detached,
      ];
      commitStickyNotes(nextList);
      openNativeDesktopWidget(detachedId, { width: detachedW, height: detachedH, title: targetTab.title });
    },
    [commitStickyNotes, openNativeDesktopWidget]
  );

  // 监听 Electron 主进程触发的「两块 Windows 桌面便签窗口重叠合并」事件
  useEffect(() => {
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          onStickyMergeRequest?: (cb: (payload: { sourceId: string; targetId: string }) => void) => () => void;
        };
      }
    ).nubDesktop;
    if (!bridge?.onStickyMergeRequest) return;
    return bridge.onStickyMergeRequest(({ sourceId, targetId }) => {
      mergeStickyNotes(sourceId, targetId);
    });
  }, [mergeStickyNotes]);

  const updateStickyNote = useCallback(
    (id: string, patch: Partial<StickyNoteItem>) => {
      commitStickyNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
    },
    [commitStickyNotes]
  );

  const removeStickyNote = useCallback(
    (id: string) => {
      commitStickyNotes((prev) => prev.filter((n) => n.id !== id));
    },
    [commitStickyNotes]
  );

  const bringStickyToFront = useCallback(
    (id: string) => {
      commitStickyNotes((prev) => {
        const maxZ = prev.reduce((m, n) => Math.max(m, n.zIndex), 60);
        return prev.map((n) => (n.id === id ? { ...n, zIndex: maxZ + 1 } : n));
      });
    },
    [commitStickyNotes]
  );

  const alignStickyNotes = useCallback(
    (mode: 'tile-right' | 'tile-left' | 'cascade') => {
      commitStickyNotes((prev) => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
        const gap = 12;
        const w = 300;
        let cursorY = 64;
        return prev.map((n, idx) => {
          if (mode === 'cascade') {
            return {
              ...n,
              dockedEdge: null,
              collapsed: false,
              x: Math.max(24, vw - w - 36 - idx * 28),
              y: 72 + idx * 34,
              width: w,
              zIndex: 61 + idx,
            };
          }
          const h = Math.min(n.height, Math.max(200, Math.floor((vh - 100 - gap * (prev.length - 1)) / Math.max(1, prev.length))));
          const y = cursorY;
          cursorY += h + gap;
          return {
            ...n,
            dockedEdge: null,
            collapsed: false,
            x: mode === 'tile-right' ? Math.max(20, vw - w - 18) : 18,
            y,
            width: w,
            height: h,
            zIndex: 61 + idx,
          };
        });
      });
    },
    [commitStickyNotes]
  );

  // 全局监听 Alt + Space 快速呼出极简添加浮窗（Electron 客户端下交由独立透明搜索窗处理，绝不拉起主背景）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLocked) return;
      const isNativeDesktop = Boolean((window as unknown as { nubDesktop?: { isNative?: boolean } }).nubDesktop?.isNative);
      if (e.altKey && (e.code === 'Space' || e.key === ' ')) {
        if (isNativeDesktop) return;
        e.preventDefault();
        e.stopPropagation();
        setQuickCaptureOpen((prev) => !prev);
      } else if (e.key === 'Escape' && quickCaptureOpen) {
        setQuickCaptureOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isLocked, quickCaptureOpen]);

  const value: NubContextValue = {
    ready,
    snapshot,
    board,
    connection,
    activeView,
    setActiveView,
    activeFolderId,
    openFolder,
    activeSmartFilterId,
    openSmartFilter,
    smartFilters,
    saveSmartFilter,
    deleteSmartFilter,
    folderDisplayMode,
    setFolderDisplayMode,
    selectedTaskId,
    setSelectedTaskId,
    activePluginPage,
    setActivePluginPage,
    searchQuery,
    setSearchQuery,
    nextFilter,
    setNextFilter,
    calFilter,
    setCalFilter,
    nextByFolder,
    setNextByFolder: setNextByFolderPersist,
    batchMode,
    selectedBatchIds,
    enterBatchMode,
    exitBatchMode,
    toggleBatchId,
    setBatchIds,
    flashingIds,
    completingIds,
    toast,
    showToast,
    dismissToast,
    mutate,
    undo,
    exportBackup,
    importBackup,
    resetToDemo,
    clearAllLocal,
    connectServer,
    disconnectServer,
    aiConfigs,
    saveAiConfigs,
    aiUsage,
    recordAiUsage,
    lockConfig,
    setLockConfig,
    isLocked,
    lockNow,
    unlockWithPin,
    unlockWithRecovery,
    lockReason,
    isPluginEnabled,
    quickCaptureOpen,
    setQuickCaptureOpen,
    onboardingOpen,
    setOnboardingOpen,
    completeOnboarding,
    stickyNotes,
    pinToSticky,
    updateStickyNote,
    removeStickyNote,
    bringStickyToFront,
    mergeStickyNotes,
    splitStickyTab,
    openNativeDesktopWidget,
    alignStickyNotes,
  };

  return <NubContext.Provider value={value}>{children}</NubContext.Provider>;
};

export function useNub(): NubContextValue {
  const ctx = useContext(NubContext);
  if (!ctx) throw new Error('useNub 必须在 NubProvider 内部使用');
  return ctx;
}
