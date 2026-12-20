/**
 * 10 大设置子页完整实现
 * 1. 本机与同步  2. 改动记录(90天/仅已删除/任意撤销)  3. 外观(4套主题缩略卡/明暗/HCT 9色/玻璃调节)
 * 4. 列表和添加  5. 标签(分组/配色/月历标记/倒数日/重命名合并)  6. 提醒  7. 插件(8大内置+沙箱插件安装)
 * 8. AI 整理(多配置/测试/用量/AI说明)  9. 隐私锁 & Agent 接入(CLI/MCP)  10. 关于
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, Bot, Check, Cloud, Download, HardDrive, History, Info, Lock,
  Palette, Plus, Puzzle, RotateCcw, Server, SlidersHorizontal, Sparkles,
  Tag, Terminal, Trash2, Upload,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  BUILTIN_PLUGINS,
  FOLDER_COLORS,
  HOLIDAY_REGIONS,
  newId,
  type AiConfig,
  type ColorScheme,
  type ThemeKind,
} from '@nub/core';
import { sha256Hex, useNub } from '../store/NubContext';
import {
  CAPTURE_STYLE_PRESETS,
  DEFAULT_CAPTURE_STYLE,
  loadCaptureStyle,
  saveCaptureStyle,
  type CaptureStylePreset,
  type QuickCaptureStyleConfig,
} from '../store/captureStyle';
import { NubMascot } from '../landing/NubMascot';
import { WEB_AI_PRESETS, testBrowserAiConfig } from '../services/aiClient';
import { resolveFolderHex } from '../theme/engine';

type SettingsTab =
  | 'storage'
  | 'log'
  | 'appearance'
  | 'capture'
  | 'lists'
  | 'tags'
  | 'reminders'
  | 'plugins'
  | 'ai'
  | 'lock'
  | 'agent'
  | 'about';

const POMODORO_SANDBOX_HTML = `
<div style="max-width:420px;margin:16px auto;text-align:center;font-family:system-ui,sans-serif">
  <h2 style="margin:0 0 8px">番茄专注插件（沙箱运行示例）</h2>
  <p style="font-size:13px;color:#5c5c60;margin:0 0 20px">通过安全 postMessage 与 Nub 主体通信，读取当前可做事项并打上番茄小标签。</p>
  <div id="clock" style="font-size:56px;font-weight:700;font-variant-numeric:tabular-nums;margin:16px 0;color:#1B6B51">25:00</div>
  <div style="display:flex;gap:10px;justify-content:center;margin-bottom:20px">
    <button id="toggle" style="padding:10px 24px;border-radius:999px;border:0;background:#1B6B51;color:#fff;font-weight:600;cursor:pointer">开始专注</button>
    <button id="reset" style="padding:10px 20px;border-radius:999px;border:1px solid #ccc;background:transparent;cursor:pointer">重置</button>
  </div>
  <div id="tasks" style="text-align:left;font-size:13px"></div>
</div>
<script>
  let sec = 1500, timer = null;
  const clock = document.getElementById('clock');
  const toggle = document.getElementById('toggle');
  const render = () => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    clock.textContent = m + ':' + s;
  };
  toggle.onclick = () => {
    if (timer) { clearInterval(timer); timer = null; toggle.textContent = '继续专注'; return; }
    toggle.textContent = '暂停';
    timer = setInterval(() => {
      sec--; render();
      if (sec <= 0) { clearInterval(timer); timer = null; window.nt.ui.toast('🍅 本轮 25 分钟番茄专注已完成！'); sec = 1500; render(); toggle.textContent = '开始专注'; }
    }, 1000);
  };
  document.getElementById('reset').onclick = () => { clearInterval(timer); timer = null; sec = 1500; render(); toggle.textContent = '开始专注'; };
  window.nt.data().then((d) => {
    const list = (d.tasks || []).filter(t => !t.done_at).slice(0, 5);
    const box = document.getElementById('tasks');
    box.innerHTML = '<div style="font-weight:600;margin-bottom:8px">点击为事项添加 🍅 专注徽标：</div>' + list.map(t =>
      '<button data-id="' + t.id + '" style="display:block;width:100%;text-align:left;padding:8px 12px;margin:4px 0;border-radius:10px;border:1px solid #ddd;background:#fff;cursor:pointer">#' + t.number + ' ' + t.title + '</button>'
    ).join('');
    box.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        window.nt.badges.set(btn.dataset.id, { text: '🍅 专注中', color: 'primary', place: 'title' });
        window.nt.ui.toast('已为该事项贴上 🍅 专注小标签');
      };
    });
  });
</script>`;

export const SettingsView: React.FC = () => {
  const {
    snapshot,
    mutate,
    undo,
    exportBackup,
    importBackup,
    resetToDemo,
    clearAllLocal,
    connection,
    connectServer,
    disconnectServer,
    aiConfigs,
    saveAiConfigs,
    aiUsage,
    lockConfig,
    setLockConfig,
    lockNow,
    showToast,
    setActivePluginPage,
    setActiveView,
    setOnboardingOpen,
    setQuickCaptureOpen,
  } = useNub();

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [logOnlyDeleted, setLogOnlyDeleted] = useState(false);

  // 连接服务器表单状态
  const [srvUrl, setSrvUrl] = useState(connection.url || 'http://127.0.0.1:3456');
  const [srvUser, setSrvUser] = useState('');
  const [srvPass, setSrvPass] = useState('');
  const [srvSetupCode, setSrvSetupCode] = useState('');
  const [srvConnecting, setSrvConnecting] = useState(false);

  // 标签管理状态
  const [newTagName, setNewTagName] = useState('');
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [renameTagDraft, setRenameTagDraft] = useState('');

  // AI 配置编辑状态
  const [aiDraft, setAiDraft] = useState<AiConfig>({
    id: newId(),
    name: WEB_AI_PRESETS.zhipu.name,
    provider: 'zhipu',
    base_url: WEB_AI_PRESETS.zhipu.base_url,
    model: WEB_AI_PRESETS.zhipu.model,
    api_key: '',
    thinking: 'off',
    vision: true,
    format: 'chat',
    active: true,
    updated_at: Date.now(),
  });
  const [aiTesting, setAiTesting] = useState(false);

  // 隐私锁设置状态
  const [newPin, setNewPin] = useState('');
  const [generatedRecovery, setGeneratedRecovery] = useState<string | null>(null);

  // 原生 Windows 客户端设置状态（开机自启 / 恢复桌面便签 / 关闭策略 / Win11 材质 / 自动更新）
  const [desktopBridgeReady, setDesktopBridgeReady] = useState(false);
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [restoreStickies, setRestoreStickies] = useState(true);
  const [closeBehavior, setCloseBehavior] = useState<'ask' | 'tray' | 'quit'>('ask');
  const [stickyMaterial, setStickyMaterialState] = useState<'solid' | 'acrylic' | 'mica'>('solid');
  const [nativeMaterialSupported, setNativeMaterialSupported] = useState(false);
  const [lastUpdateCheckAt, setLastUpdateCheckAt] = useState<number>(0);
  const [appVersion, setAppVersion] = useState('1.2.2');
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingNow, setUpdatingNow] = useState(false);
  const [updatePercent, setUpdatePercent] = useState<number>(0);
  const [availableUpdate, setAvailableUpdate] = useState<{
    latestVersion: string;
    downloadUrl: string;
    blockmapUrl?: string;
    sha512?: string;
    releaseNotes?: string;
  } | null>(null);
  const autoCheckedAboutRef = useRef(false);

  // Alt+Space 快记浮窗自由样式调试状态
  const [captureStyle, setCaptureStyle] = useState<QuickCaptureStyleConfig>(() => loadCaptureStyle());
  const updateCaptureStyle = (patch: Partial<QuickCaptureStyleConfig>) => {
    setCaptureStyle((prev) => {
      const next = { ...prev, ...patch };
      saveCaptureStyle(next);
      return next;
    });
  };

  useEffect(() => {
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          isNative?: boolean;
          getDesktopSettings?: () => Promise<{
            autoLaunch: boolean;
            restoreStickies: boolean;
            closeBehavior?: 'ask' | 'tray' | 'quit';
            stickyMaterial?: 'solid' | 'acrylic' | 'mica';
            nativeMaterialSupported?: boolean;
            lastUpdateCheckAt?: number;
            appVersion: string;
          }>;
        };
      }
    ).nubDesktop;
    if (!bridge?.isNative || !bridge.getDesktopSettings) return;
    setDesktopBridgeReady(true);
    bridge
      .getDesktopSettings()
      .then((st) => {
        setAutoLaunch(Boolean(st.autoLaunch));
        setRestoreStickies(st.restoreStickies !== false);
        if (st.closeBehavior === 'ask' || st.closeBehavior === 'tray' || st.closeBehavior === 'quit') {
          setCloseBehavior(st.closeBehavior);
        }
        if (st.stickyMaterial === 'solid' || st.stickyMaterial === 'acrylic' || st.stickyMaterial === 'mica') {
          setStickyMaterialState(st.stickyMaterial);
        }
        if (typeof st.nativeMaterialSupported === 'boolean') {
          setNativeMaterialSupported(st.nativeMaterialSupported);
        }
        if (typeof st.lastUpdateCheckAt === 'number') {
          setLastUpdateCheckAt(st.lastUpdateCheckAt);
        }
        if (st.appVersion) setAppVersion(st.appVersion);
      })
      .catch(() => {});

    const unsubProgress = (
      window as unknown as {
        nubDesktop?: {
          onUpdateProgress?: (
            cb: (p: { phase: string; percent?: number; message?: string }) => void
          ) => () => void;
        };
      }
    ).nubDesktop?.onUpdateProgress?.((p) => {
      if (typeof p.percent === 'number') setUpdatePercent(p.percent);
      if (p.message) setUpdateMsg(p.message);
      if (p.phase === 'error' || p.phase === 'up-to-date') {
        setUpdatingNow(false);
      }
    });

    return () => {
      unsubProgress?.();
    };
  }, []);

  // 打开「关于 Nub」页时自动静默检测一次新版本，检测到新版立即显示「一键更新至 vX.Y.Z」
  useEffect(() => {
    if (tab !== 'about' || !desktopBridgeReady || autoCheckedAboutRef.current) return;
    autoCheckedAboutRef.current = true;
    const bridge = (
      window as unknown as {
        nubDesktop?: {
          checkForUpdates?: () => Promise<{
            currentVersion: string;
            latestVersion?: string;
            hasUpdate?: boolean;
            downloadUrl?: string;
            error?: string;
          }>;
        };
      }
    ).nubDesktop;
    if (!bridge?.checkForUpdates) return;
    setCheckingUpdate(true);
    bridge
      .checkForUpdates()
      .then((r: {
        currentVersion: string;
        latestVersion?: string;
        hasUpdate?: boolean;
        downloadUrl?: string;
        blockmapUrl?: string;
        sha512?: string;
        releaseNotes?: string;
        checkedAt?: number;
        error?: string;
      } | undefined) => {
        if (!r) return;
        if (r.checkedAt) setLastUpdateCheckAt(r.checkedAt);
        if (r.error) {
          setUpdateMsg(r.error);
        } else if (r.hasUpdate && r.downloadUrl && r.latestVersion) {
          setAvailableUpdate({
            latestVersion: r.latestVersion,
            downloadUrl: r.downloadUrl,
            blockmapUrl: r.blockmapUrl,
            sha512: r.sha512,
            releaseNotes: r.releaseNotes,
          });
          setUpdateMsg(`发现新版本 v${r.latestVersion}`);
        } else {
          setUpdateMsg(`已是最新版本 v${r.currentVersion}`);
        }
      })
      .catch(() => {})
      .finally(() => setCheckingUpdate(false));
  }, [tab, desktopBridgeReady]);

  const backupFileRef = useRef<HTMLInputElement>(null);
  const prefs = snapshot.prefs;

  const updatePrefs = (patch: Partial<typeof prefs>) =>
    mutate([{ op: 'prefs.set', prefs: patch }], { silent: true });

  const allTags = useMemo(() => {
    const map = new Map<string, { count: number }>();
    for (const st of prefs.tag_styles ?? []) map.set(st.name, { count: 0 });
    for (const t of snapshot.tasks) {
      if (t.done_at !== null) continue;
      for (const tg of t.tags ?? []) {
        map.set(tg, { count: (map.get(tg)?.count ?? 0) + 1 });
      }
    }
    return [...map.entries()].map(([name, meta]) => ({
      name,
      count: meta.count,
      style: prefs.tag_styles?.find((s) => s.name === name),
    }));
  }, [prefs.tag_styles, snapshot.tasks]);

  const navItems: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'storage', label: '本机与同步', icon: <HardDrive size={16} /> },
    { id: 'log', label: '改动记录', icon: <History size={16} /> },
    { id: 'appearance', label: '外观主题', icon: <Palette size={16} /> },
    { id: 'capture', label: '快记浮窗', icon: <Sparkles size={16} /> },
    { id: 'lists', label: '列表和添加', icon: <SlidersHorizontal size={16} /> },
    { id: 'tags', label: '标签管理', icon: <Tag size={16} /> },
    { id: 'reminders', label: '默认提醒', icon: <Bell size={16} /> },
    { id: 'plugins', label: '插件扩展', icon: <Puzzle size={16} /> },
    { id: 'ai', label: 'AI 整理', icon: <Sparkles size={16} /> },
    { id: 'lock', label: '隐私锁', icon: <Lock size={16} /> },
    { id: 'agent', label: 'Agent 接入', icon: <Terminal size={16} /> },
    { id: 'about', label: '关于 Nub', icon: <Info size={16} /> },
  ];

  const handleServerLogin = async (isSetup: boolean) => {
    setSrvConnecting(true);
    try {
      const clean = srvUrl.replace(/\/+$/, '');
      const path = isSetup ? '/api/v1/auth/setup' : '/api/v1/auth/login';
      const res = await fetch(`${clean}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: srvUser,
          password: srvPass,
          display_name: srvUser,
          code: srvSetupCode || undefined,
          device: 'Nub Web',
        }),
      });
      const data = (await res.json()) as { secret?: string; error?: string };
      if (!res.ok || !data.secret) throw new Error(data.error || '连接失败');
      await connectServer(clean, data.secret);
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : '连接失败', error: true });
    } finally {
      setSrvConnecting(false);
    }
  };

  const handleInstallDemoPomodoro = async () => {
    await mutate(
      [
        {
          op: 'plugin.install',
          record: {
            id: 'community/nub-pomodoro',
            enabled: true,
            installed_at: Date.now(),
            manifest: {
              id: 'community/nub-pomodoro',
              name: '番茄专注计时器',
              description: '运行于 sandbox="allow-scripts" 沙箱内的官方演示插件，支持读取待办并打 🍅 徽标。',
              version: '1.0.0',
              permissions: ['read', 'badges'],
              pages: [{ id: 'main', title: '番茄专注', file: 'index.html' }],
              files: { 'index.html': POMODORO_SANDBOX_HTML },
            },
          },
        },
      ],
      { toastMessage: '已安装沙箱插件“番茄专注计时器”' }
    );
  };

  const filteredHistory = useMemo(() => {
    if (!logOnlyDeleted) return snapshot.history;
    return snapshot.history.filter((h) => h.effects.some((e) => e.action === 'delete'));
  }, [snapshot.history, logOnlyDeleted]);

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-7 py-5">
      <h1 className="text-[28px] font-bold mb-5">设置</h1>

      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-5 items-start">
        {/* 设置左侧分类导航 */}
        <nav className="nub-card nub-glass-card p-1.5 flex md:flex-col gap-0.5 overflow-x-auto nub-scroll">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap cursor-pointer transition-colors hover:bg-[var(--hover-tint)]"
              style={{
                background: tab === item.id ? 'var(--secondary-container)' : 'transparent',
                color: tab === item.id ? 'var(--on-secondary-container)' : 'var(--on-surface-variant)',
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {/* 设置右侧内容区 */}
        <div className="space-y-4 min-w-0">
          {/* ==================== 1. 本机与同步 ==================== */}
          {tab === 'storage' && (
            <>
              <div className="nub-card nub-glass-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold">
                      {connection.mode === 'server' ? '已连接同步服务器' : '本机离线模式'}
                    </h2>
                    {connection.mode === 'server' && (
                      <p className="text-xs mt-0.5" style={{ color: 'var(--on-surface-variant)' }}>
                        {connection.url} · {connection.connected ? '在线' : '离线'}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={exportBackup}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
                    style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                  >
                    <Download size={14} />
                    导出完整备份 (.json)
                  </button>
                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        try {
                          await importBackup(f);
                        } catch (err) {
                          showToast({ message: err instanceof Error ? err.message : '恢复失败', error: true });
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => backupFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium cursor-pointer border hover:bg-[var(--hover-tint)]"
                    style={{ borderColor: 'var(--outline-variant)' }}
                  >
                    <Upload size={14} />
                    从备份恢复
                  </button>
                  <button
                    type="button"
                    onClick={resetToDemo}
                    className="px-3.5 py-2 rounded-full text-xs cursor-pointer hover:bg-[var(--hover-tint)]"
                    style={{ color: 'var(--on-surface-variant)' }}
                  >
                    重置示例数据
                  </button>
                  <button
                    type="button"
                    onClick={clearAllLocal}
                    className="px-3.5 py-2 rounded-full text-xs cursor-pointer hover:bg-[var(--hover-tint)]"
                    style={{ color: 'var(--error)' }}
                  >
                    清空全部数据
                  </button>
                </div>
              </div>

              <div className="nub-card nub-glass-card p-5 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-base">
                  <Cloud size={17} style={{ color: 'var(--primary)' }} />
                  <span>连接自建 Nub 同步服务器</span>
                </div>
                {connection.mode === 'server' ? (
                  <button
                    type="button"
                    onClick={disconnectServer}
                    className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
                    style={{ background: 'var(--error-container)', color: 'var(--error)' }}
                  >
                    断开并切回本机模式
                  </button>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      value={srvUrl}
                      onChange={(e) => setSrvUrl(e.target.value)}
                      placeholder="服务器地址（如 http://127.0.0.1:3456）"
                      className="sm:col-span-2 px-3 py-2 text-sm rounded-xl border outline-none"
                      style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                    />
                    <input
                      value={srvUser}
                      onChange={(e) => setSrvUser(e.target.value)}
                      placeholder="用户名"
                      className="px-3 py-2 text-sm rounded-xl border outline-none"
                      style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                    />
                    <input
                      type="password"
                      value={srvPass}
                      onChange={(e) => setSrvPass(e.target.value)}
                      placeholder="密码"
                      className="px-3 py-2 text-sm rounded-xl border outline-none"
                      style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                    />
                    <input
                      value={srvSetupCode}
                      onChange={(e) => setSrvSetupCode(e.target.value)}
                      placeholder="首次初始化设置码（登录已有账号留空）"
                      className="sm:col-span-2 px-3 py-2 text-sm rounded-xl border outline-none"
                      style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                    />
                    <div className="sm:col-span-2 flex gap-2">
                      <button
                        type="button"
                        disabled={srvConnecting || !srvUser || !srvPass}
                        onClick={() => handleServerLogin(false)}
                        className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer disabled:opacity-40"
                        style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                      >
                        登录连接
                      </button>
                      <button
                        type="button"
                        disabled={srvConnecting || !srvUser || !srvPass}
                        onClick={() => handleServerLogin(true)}
                        className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer border disabled:opacity-40"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        初始化首个管理员
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==================== 2. 改动记录（90天历史与撤销） ==================== */}
          {tab === 'log' && (
            <div className="nub-card nub-glass-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">改动记录</h2>
                <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
                  <button
                    type="button"
                    onClick={() => setLogOnlyDeleted(false)}
                    className="px-3 py-1 rounded-lg cursor-pointer"
                    style={{ background: !logOnlyDeleted ? 'var(--seg-on)' : 'transparent' }}
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    onClick={() => setLogOnlyDeleted(true)}
                    className="px-3 py-1 rounded-lg cursor-pointer"
                    style={{ background: logOnlyDeleted ? 'var(--seg-on)' : 'transparent' }}
                  >
                    已删除
                  </button>
                </div>
              </div>

              <div className="divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
                {filteredHistory.length === 0 ? (
                  <div className="py-10 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
                    暂无改动记录。
                  </div>
                ) : (
                  filteredHistory.slice(0, 60).map((batch) => (
                    <div key={batch.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">
                          <span className="font-mono text-xs mr-2" style={{ color: 'var(--outline)' }}>
                            #{batch.seq}
                          </span>
                          {batch.summary}
                        </div>
                        <div className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                          {new Date(batch.created_at).toLocaleString('zh-CN')}
                          {batch.actor ? ` · 来源：${batch.actor}` : ' · 本机操作'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => undo(batch.seq)}
                        className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full hover:bg-[var(--hover-tint)] shrink-0 cursor-pointer"
                        style={{ color: 'var(--primary)' }}
                      >
                        <RotateCcw size={13} />
                        撤销
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ==================== 3. 外观（4套主题 + 明暗 + HCT 9色 + 玻璃） ==================== */}
          {tab === 'appearance' && (
            <div className="nub-card nub-glass-card p-5 space-y-6">
              <div>
                <div className="text-xs font-semibold mb-3" style={{ color: 'var(--on-surface-variant)' }}>
                  主题风格
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {(
                    [
                      { id: 'default', name: '默认', bg: '#F5FBF6', card: '#FFFFFF', desc: 'Material 3 + iOS' },
                      { id: 'plain', name: '简洁', bg: '#FFFFFF', card: '#F7F7F7', desc: '中性纯粹通栏' },
                      { id: 'paper', name: '纸张', bg: '#F2ECDF', card: '#FFFCF5', desc: '暖色纸纹与宋体' },
                      { id: 'glass', name: '玻璃', bg: 'linear-gradient(135deg,#d2f3e6,#e4ecff)', card: 'rgba(255,255,255,0.68)', desc: '流体渐变毛玻璃' },
                    ] as Array<{ id: ThemeKind; name: string; bg: string; card: string; desc: string }>
                  ).map((th) => {
                    const active = (prefs.theme ?? 'default') === th.id;
                    return (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => updatePrefs({ theme: th.id })}
                        className="text-left p-2.5 rounded-2xl border-2 transition-all cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--primary)' : 'var(--outline-variant)',
                        }}
                      >
                        <div className="h-20 rounded-xl p-2 flex flex-col justify-between mb-2" style={{ background: th.bg }}>
                          <div className="h-9 rounded-lg p-1.5 space-y-1 shadow-xs" style={{ background: th.card }}>
                            <div className="h-1.5 w-3/4 rounded bg-black/20" />
                            <div className="h-1.5 w-1/2 rounded bg-black/12" />
                          </div>
                          <div className="h-2.5 w-12 rounded-full mx-auto bg-black/15" />
                        </div>
                        <div className="text-sm font-semibold" style={{ color: active ? 'var(--primary)' : 'var(--on-surface)' }}>
                          {th.name}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--on-surface-variant)' }}>
                          {th.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                <span className="text-sm font-medium">明暗模式</span>
                <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
                  {(
                    [
                      { id: 'system', label: '跟随系统' },
                      { id: 'light', label: '浅色' },
                      { id: 'dark', label: '深色' },
                    ] as Array<{ id: ColorScheme; label: string }>
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => updatePrefs({ color_scheme: s.id })}
                      className="px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                      style={{
                        background: (prefs.color_scheme ?? 'system') === s.id ? 'var(--seg-on)' : 'transparent',
                        boxShadow: (prefs.color_scheme ?? 'system') === s.id ? 'var(--shadow-1)' : undefined,
                      }}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--outline-variant)' }}>
                <div className="text-sm font-medium">主题色</div>
                <div className="flex items-center flex-wrap gap-2.5">
                  {ACCENT_PRESETS.map((ac) => {
                    const active = (prefs.accent ?? 'emerald') === ac.id;
                    return (
                      <button
                        key={ac.id}
                        type="button"
                        title={ac.name}
                        onClick={() => updatePrefs({ accent: ac.id })}
                        className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
                        style={{
                          background: ac.hex,
                          boxShadow: active ? '0 0 0 2px var(--group-bg), 0 0 0 4px var(--primary)' : undefined,
                        }}
                      >
                        {active && <Check size={14} className="text-white" strokeWidth={2.5} />}
                      </button>
                    );
                  })}
                  <label
                    title="自定义色相"
                    className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer overflow-hidden"
                    style={{
                      background: prefs.accent?.startsWith('#')
                        ? prefs.accent
                        : 'conic-gradient(#f52027, #f1a201, #05b047, #03b5e4, #5e44e6, #f43d99, #f52027)',
                    }}
                  >
                    <input
                      type="color"
                      value={prefs.accent?.startsWith('#') ? prefs.accent : '#1B6B51'}
                      onChange={(e) => updatePrefs({ accent: e.target.value })}
                      className="opacity-0 w-full h-full cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {prefs.theme === 'glass' && (
                <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="flex items-center justify-between text-sm">
                    <span>玻璃模糊度（{prefs.glass_blur ?? 60}%）</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={prefs.glass_blur ?? 60}
                      onChange={(e) => updatePrefs({ glass_blur: Number(e.target.value) })}
                      className="w-40 accent-[var(--primary)]"
                    />
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>卡片不透明度（{prefs.glass_opacity ?? 56}%）</span>
                    <input
                      type="range"
                      min={25}
                      max={95}
                      value={prefs.glass_opacity ?? 56}
                      onChange={(e) => updatePrefs({ glass_opacity: Number(e.target.value) })}
                      className="w-40 accent-[var(--primary)]"
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 border-t space-y-3 text-sm" style={{ borderColor: 'var(--outline-variant)' }}>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>事项使用所在文件夹的颜色</span>
                  <input
                    type="checkbox"
                    checked={prefs.task_colors !== false}
                    onChange={(e) => updatePrefs({ task_colors: e.target.checked })}
                    className="accent-[var(--primary)] w-4 h-4"
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>列表中显示单行描述摘要</span>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.show_description)}
                    onChange={(e) => updatePrefs({ show_description: e.target.checked })}
                    className="accent-[var(--primary)] w-4 h-4"
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>所有事项截止显示为倒数日（需启用倒数日插件）</span>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.countdown_all)}
                    onChange={(e) => updatePrefs({ countdown_all: e.target.checked })}
                    className="accent-[var(--primary)] w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between">
                  <span>一周的第一天</span>
                  <select
                    value={prefs.week_start ?? 'monday'}
                    onChange={(e) => updatePrefs({ week_start: e.target.value as 'monday' | 'sunday' })}
                    className="px-2.5 py-1 rounded-lg border text-xs"
                    style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                  >
                    <option value="monday">周一</option>
                    <option value="sunday">周日</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span>节假日地区</span>
                  <select
                    value={prefs.holiday_region ?? 'CN'}
                    onChange={(e) => updatePrefs({ holiday_region: e.target.value })}
                    className="px-2.5 py-1 rounded-lg border text-xs"
                    style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                  >
                    {HOLIDAY_REGIONS.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 4. 列表和添加 ==================== */}
          {tab === 'lists' && (
            <div className="nub-card nub-glass-card p-5 space-y-4 text-sm">
              <label className="flex items-center justify-between cursor-pointer">
                <span>勾选完成时播放提示音效</span>
                <input
                  type="checkbox"
                  checked={prefs.done_sound !== false}
                  onChange={(e) => updatePrefs({ done_sound: e.target.checked })}
                  className="accent-[var(--primary)] w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>操作后显示底部撤销提示条</span>
                <input
                  type="checkbox"
                  checked={prefs.show_undo_toast !== false}
                  onChange={(e) => updatePrefs({ show_undo_toast: e.target.checked })}
                  className="accent-[var(--primary)] w-4 h-4"
                />
              </label>
              <div className="flex items-center justify-between">
                <span>新事项默认插入位置</span>
                <select
                  value={prefs.new_tasks ?? 'top'}
                  onChange={(e) => updatePrefs({ new_tasks: e.target.value as 'top' | 'bottom' })}
                  className="px-2.5 py-1 rounded-lg border text-xs"
                  style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                >
                  <option value="top">列表最前</option>
                  <option value="bottom">列表最后</option>
                </select>
              </div>
              <label className="flex items-center justify-between cursor-pointer">
                <span>上传 JPEG 附件前自动压缩并清除位置 EXIF</span>
                <input
                  type="checkbox"
                  checked={prefs.compress_images !== false}
                  onChange={(e) => updatePrefs({ compress_images: e.target.checked })}
                  className="accent-[var(--primary)] w-4 h-4"
                />
              </label>
            </div>
          )}

          {/* ==================== 5. 标签管理 ==================== */}
          {tab === 'tags' && (
            <div className="nub-card nub-glass-card p-5 space-y-4">
              <div className="flex gap-2">
                <input
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder="新建标签名称（不含 # 与空格）"
                  className="flex-1 px-3 py-2 text-sm rounded-xl border outline-none"
                  style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    const name = newTagName.trim().replace(/^#/, '');
                    if (!name) return;
                    const cur = prefs.tag_styles ?? [];
                    if (!cur.some((s) => s.name === name)) {
                      await updatePrefs({ tag_styles: [...cur, { name }] });
                    }
                    setNewTagName('');
                  }}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
                  style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                >
                  <Plus size={14} />
                  新建标签
                </button>
              </div>

              <div className="divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
                {allTags.length === 0 ? (
                  <p className="py-8 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
                    暂无标签
                  </p>
                ) : (
                  allTags.map((tg) => {
                    const st = tg.style ?? { name: tg.name };
                    const hex = resolveFolderHex(st.color);
                    const saveTagStyle = (patch: Partial<typeof st>) => {
                      const list = [...(prefs.tag_styles ?? [])];
                      const idx = list.findIndex((s) => s.name === tg.name);
                      if (idx >= 0) list[idx] = { ...list[idx], ...patch };
                      else list.push({ name: tg.name, ...patch });
                      updatePrefs({ tag_styles: list });
                    };
                    return (
                      <div key={tg.name} className="py-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-3 h-3 rounded-full"
                              style={{ background: hex ?? 'var(--outline)' }}
                            />
                            {editingTag === tg.name ? (
                              <input
                                autoFocus
                                value={renameTagDraft}
                                onChange={(e) => setRenameTagDraft(e.target.value)}
                                onBlur={async () => {
                                  setEditingTag(null);
                                  if (renameTagDraft.trim() && renameTagDraft.trim() !== tg.name) {
                                    await mutate([{ op: 'tag.rename', from: tg.name, to: renameTagDraft.trim() }]);
                                  }
                                }}
                                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                                className="px-2 py-0.5 text-sm rounded border"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTag(tg.name);
                                  setRenameTagDraft(tg.name);
                                }}
                                className="font-medium text-sm hover:underline cursor-pointer"
                              >
                                #{tg.name}
                              </button>
                            )}
                            <span className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                              {tg.count} 项待办
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-xs">
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(st.mark)}
                                onChange={(e) => saveTagStyle({ mark: e.target.checked })}
                                className="accent-[var(--primary)]"
                              />
                              月历标出
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(st.countdown)}
                                onChange={(e) => saveTagStyle({ countdown: e.target.checked })}
                                className="accent-[var(--primary)]"
                              />
                              倒数日
                            </label>
                            <button
                              type="button"
                              onClick={() => mutate([{ op: 'tag.delete', name: tg.name }])}
                              className="p-1 rounded hover:bg-[var(--hover-tint)] cursor-pointer"
                              style={{ color: 'var(--error)' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap pl-5">
                          {FOLDER_COLORS.slice(0, 10).map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => saveTagStyle({ color: c.id })}
                              className="w-4 h-4 rounded-full cursor-pointer"
                              style={{
                                background: c.hex,
                                boxShadow: st.color === c.id ? '0 0 0 2px var(--group-bg), 0 0 0 3.5px var(--primary)' : undefined,
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ==================== 6. 默认提醒 ==================== */}
          {tab === 'reminders' && (
            <div className="nub-card nub-glass-card p-5 space-y-4 text-sm">
              <div className="flex items-center justify-between">
                <span>有具体时间的事项默认提醒</span>
                <select
                  value={prefs.reminders?.timed?.[0]?.before ?? -1}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updatePrefs({
                      reminders: {
                        timed: v >= 0 ? [{ before: v }] : [],
                        dated: prefs.reminders?.dated ?? [],
                      },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border text-xs"
                  style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                >
                  <option value={-1}>不提醒</option>
                  <option value={0}>截止时</option>
                  <option value={15}>提前 15 分钟</option>
                  <option value={30}>提前 30 分钟</option>
                  <option value={60}>提前 1 小时</option>
                </select>
              </div>
              <div className="flex items-center justify-between">
                <span>仅有日期的事项默认提醒</span>
                <select
                  value={prefs.reminders?.dated?.[0]?.days ?? -1}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updatePrefs({
                      reminders: {
                        timed: prefs.reminders?.timed ?? [],
                        dated: v >= 0 ? [{ days: v, time: v === 0 ? '09:00' : '20:00' }] : [],
                      },
                    });
                  }}
                  className="px-2.5 py-1.5 rounded-lg border text-xs"
                  style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                >
                  <option value={-1}>不提醒</option>
                  <option value={0}>当天 09:00</option>
                  <option value={1}>前一天 20:00</option>
                </select>
              </div>

              {/* 持续强提醒模式（可配置间隔与次数 + 系统交互 Toast 通知测试） */}
              <div className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--outline-variant)' }}>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-semibold">开启持续强提醒模式</span>
                  <input
                    data-persistent-remind-toggle="true"
                    type="checkbox"
                    checked={prefs.persistent_reminder?.enabled !== false}
                    onChange={(e) =>
                      updatePrefs({
                        persistent_reminder: {
                          enabled: e.target.checked,
                          interval_minutes: prefs.persistent_reminder?.interval_minutes ?? 5,
                          max_repeats: prefs.persistent_reminder?.max_repeats ?? 3,
                        },
                      })
                    }
                    className="w-4 h-4 accent-[var(--primary)] cursor-pointer"
                  />
                </label>

                <div className="flex items-center justify-between gap-3">
                  <span>重复提醒间隔</span>
                  <select
                    data-persistent-remind-interval="true"
                    value={prefs.persistent_reminder?.interval_minutes ?? 5}
                    onChange={(e) =>
                      updatePrefs({
                        persistent_reminder: {
                          enabled: prefs.persistent_reminder?.enabled !== false,
                          interval_minutes: Number(e.target.value),
                          max_repeats: prefs.persistent_reminder?.max_repeats ?? 3,
                        },
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg border text-xs"
                    style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                  >
                    <option value={1}>每 1 分钟</option>
                    <option value={3}>每 3 分钟</option>
                    <option value={5}>每 5 分钟</option>
                    <option value={10}>每 10 分钟</option>
                    <option value={15}>每 15 分钟</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span>最大重复次数</span>
                  <select
                    data-persistent-remind-max="true"
                    value={prefs.persistent_reminder?.max_repeats ?? 3}
                    onChange={(e) =>
                      updatePrefs({
                        persistent_reminder: {
                          enabled: prefs.persistent_reminder?.enabled !== false,
                          interval_minutes: prefs.persistent_reminder?.interval_minutes ?? 5,
                          max_repeats: Number(e.target.value),
                        },
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg border text-xs"
                    style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                  >
                    <option value={1}>1 次</option>
                    <option value={2}>2 次</option>
                    <option value={3}>3 次</option>
                    <option value={5}>5 次</option>
                    <option value={8}>8 次</option>
                  </select>
                </div>

                <div className="pt-1 flex items-center gap-2">
                  <button
                    type="button"
                    data-test-reminder-toast="true"
                    disabled={!desktopBridgeReady}
                    onClick={() => {
                      const targetTask = snapshot.tasks.find((t) => t.done_at === null && !t.dropped);
                      const bridge = (
                        window as unknown as {
                          nubDesktop?: {
                            showReminderToast?: (p: Record<string, unknown>) => void;
                          };
                        }
                      ).nubDesktop;
                      if (!targetTask || !bridge?.showReminderToast) return;
                      bridge.showReminderToast({
                        id: `test_${Date.now()}`,
                        taskId: targetTask.id,
                        title: targetTask.title,
                        dueLabel: targetTask.due?.time ? `${targetTask.due.date} ${targetTask.due.time}` : '现在到期',
                        folderId: targetTask.folder_id,
                        repeatIndex: 1,
                        maxRepeats: prefs.persistent_reminder?.max_repeats ?? 3,
                        persistent: prefs.persistent_reminder?.enabled !== false,
                      });
                    }}
                    className="nub-btn-glass h-8 px-3.5 text-xs font-medium disabled:opacity-40"
                  >
                    发送交互式强提醒测试通知
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 7. 插件扩展（8大内置 + 沙箱插件） ==================== */}
          {tab === 'plugins' && (
            <div className="space-y-4">
              <div className="nub-card nub-glass-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold">内置功能模块</h2>
                </div>
                <div className="divide-y" style={{ borderColor: 'color-mix(in srgb, var(--outline-variant) 45%, transparent)' }}>
                  {BUILTIN_PLUGINS.map((bp) => {
                    const rec = snapshot.plugins.find((p) => p.id === bp.id);
                    const enabled = rec ? rec.enabled : bp.defaultOn;
                    return (
                      <label key={bp.id} className="py-3 flex items-center justify-between gap-4 cursor-pointer">
                        <div>
                          <div className="text-sm font-medium">{bp.name}</div>
                          <div className="text-xs mt-0.5" style={{ color: 'var(--on-surface-variant)' }}>
                            {bp.desc}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => mutate([{ op: 'plugin.enable', id: bp.id, enabled: e.target.checked }], { silent: true })}
                          className="accent-[var(--primary)] w-4 h-4 shrink-0"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="nub-card nub-glass-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold">第三方插件</h2>
                  <button
                    type="button"
                    onClick={handleInstallDemoPomodoro}
                    className="px-4 py-1.5 rounded-full text-xs font-medium cursor-pointer"
                    style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                  >
                    + 安装番茄钟示例插件
                  </button>
                </div>

                {snapshot.plugins
                  .filter((p) => !p.builtin)
                  .map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between p-3 rounded-xl"
                      style={{ background: 'var(--surface-low)' }}
                    >
                      <div>
                        <div className="text-sm font-medium">
                          {typeof p.manifest?.name === 'string' ? p.manifest.name : p.id}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                          v{p.manifest?.version ?? '1.0.0'} · 权限：{(p.manifest?.permissions ?? []).join(', ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {p.manifest?.pages?.[0] && (
                          <button
                            type="button"
                            onClick={() => {
                              setActivePluginPage({ pluginId: p.id, pageId: p.manifest!.pages![0].id });
                              setActiveView('plugin');
                            }}
                            className="text-xs px-3 py-1 rounded-full cursor-pointer"
                            style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                          >
                            打开
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => mutate([{ op: 'plugin.uninstall', id: p.id }])}
                          className="text-xs px-2.5 py-1 rounded-full cursor-pointer"
                          style={{ color: 'var(--error)' }}
                        >
                          卸载
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* ==================== 8. AI 整理配置 ==================== */}
          {tab === 'ai' && (
            <div className="space-y-4">
              <div className="nub-card nub-glass-card p-5 space-y-4">
                <h2 className="text-base font-semibold">模型配置（OpenAI 兼容接口）</h2>
                {aiConfigs.length > 0 && (
                  <div className="space-y-2">
                    {aiConfigs.map((cfg) => (
                      <div
                        key={cfg.id}
                        className="flex items-center justify-between p-3 rounded-xl"
                        style={{ background: 'var(--surface-low)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold flex items-center gap-1.5 flex-wrap">
                            <span>{cfg.name}</span>
                            {cfg.vision && (
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                                style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                              >
                                多模态识图
                              </span>
                            )}
                            {cfg.active && (
                              <span className="text-xs" style={{ color: 'var(--primary)' }}>
                                ● 当前启用
                              </span>
                            )}
                          </div>
                          <div className="text-xs truncate mt-0.5" style={{ color: 'var(--on-surface-variant)' }}>
                            {cfg.model} · {cfg.base_url} · 密钥 {cfg.api_key ? `••••${cfg.api_key.slice(-4)}` : '未填'}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={aiTesting}
                            onClick={async () => {
                              setAiTesting(true);
                              try {
                                const res = await testBrowserAiConfig(cfg);
                                showToast({ message: res.message });
                              } catch (err) {
                                showToast({ message: err instanceof Error ? err.message : '连接测试失败', error: true });
                              } finally {
                                setAiTesting(false);
                              }
                            }}
                            className="text-xs px-2.5 py-1 rounded-full border cursor-pointer hover:bg-[var(--hover-tint)] disabled:opacity-40"
                            style={{ borderColor: 'var(--outline-variant)' }}
                          >
                            {aiTesting ? '测试中…' : '测试'}
                          </button>
                          {!cfg.active && (
                            <button
                              type="button"
                              onClick={() => saveAiConfigs(aiConfigs.map((c) => ({ ...c, active: c.id === cfg.id })))}
                              className="text-xs px-3 py-1 rounded-full cursor-pointer"
                              style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
                            >
                              启用
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => saveAiConfigs(aiConfigs.filter((c) => c.id !== cfg.id))}
                            className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
                            style={{ color: 'var(--error)' }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                  <select
                    value={aiDraft.provider}
                    onChange={(e) => {
                      const p = e.target.value as AiConfig['provider'];
                      const preset = WEB_AI_PRESETS[p];
                      setAiDraft({
                        ...aiDraft,
                        provider: p,
                        name: preset.name,
                        base_url: preset.base_url,
                        model: preset.model,
                        vision: preset.vision,
                      });
                    }}
                    className="px-3 py-2 text-sm rounded-xl border"
                    style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                  >
                    <option value="zhipu">智谱 AI（GLM-4 / GLM-4V 识图）</option>
                    <option value="deepseek">DeepSeek</option>
                    <option value="qwen">通义千问（百炼）</option>
                    <option value="openai">OpenAI</option>
                    <option value="custom">自定义（Ollama / LM Studio 等）</option>
                  </select>
                  <input
                    value={aiDraft.model}
                    onChange={(e) => setAiDraft({ ...aiDraft, model: e.target.value })}
                    placeholder="模型名称"
                    className="px-3 py-2 text-sm rounded-xl border outline-none"
                    style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                  />
                  <input
                    value={aiDraft.base_url}
                    onChange={(e) => setAiDraft({ ...aiDraft, base_url: e.target.value })}
                    placeholder="接口地址"
                    className="sm:col-span-2 px-3 py-2 text-sm rounded-xl border outline-none"
                    style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                  />
                  <input
                    type="password"
                    value={aiDraft.api_key}
                    onChange={(e) => setAiDraft({ ...aiDraft, api_key: e.target.value })}
                    placeholder="API 密钥（仅保存在本机，公开版本不含预置密钥）"
                    className="sm:col-span-2 px-3 py-2 text-sm rounded-xl border outline-none"
                    style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                  />
                  <label className="sm:col-span-2 flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--on-surface-variant)' }}>
                    <input
                      type="checkbox"
                      checked={aiDraft.vision}
                      onChange={(e) => setAiDraft({ ...aiDraft, vision: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                    启用多模态图片解析（{WEB_AI_PRESETS[aiDraft.provider].hint}）
                  </label>
                  <div className="sm:col-span-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!aiDraft.base_url || !aiDraft.model}
                      onClick={async () => {
                        const saved: AiConfig = { ...aiDraft, id: newId(), active: true, updated_at: Date.now() };
                        await saveAiConfigs([...aiConfigs.map((c) => ({ ...c, active: false })), saved]);
                        setAiDraft({ ...aiDraft, id: newId(), api_key: '' });
                        showToast({ message: `已保存并启用模型“${saved.name}”` });
                      }}
                      className="px-5 py-2 rounded-full text-xs font-medium cursor-pointer"
                      style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    >
                      保存并启用配置
                    </button>
                    <button
                      type="button"
                      disabled={aiTesting || !aiDraft.base_url || !aiDraft.model || !aiDraft.api_key}
                      onClick={async () => {
                        setAiTesting(true);
                        try {
                          const res = await testBrowserAiConfig(aiDraft);
                          showToast({ message: res.message });
                        } catch (err) {
                          showToast({ message: err instanceof Error ? err.message : '连接失败', error: true });
                        } finally {
                          setAiTesting(false);
                        }
                      }}
                      className="px-4 py-2 rounded-full text-xs font-medium border cursor-pointer hover:bg-[var(--hover-tint)] disabled:opacity-40"
                      style={{ borderColor: 'var(--outline-variant)' }}
                    >
                      {aiTesting ? '测试连接中…' : '测试连通性'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="nub-card nub-glass-card p-5 space-y-2">
                <h3 className="text-sm font-semibold">全局 AI 说明提示词</h3>
                <textarea
                  rows={3}
                  value={prefs.ai_notes?.['__root__'] ?? ''}
                  onChange={(e) => updatePrefs({ ai_notes: { ...(prefs.ai_notes ?? {}), __root__: e.target.value } })}
                  placeholder="例如：我的工作周从周一开始，未说明时间的工作任务默认归入“产品发布”文件夹…"
                  className="w-full px-3 py-2 text-sm rounded-xl border outline-none"
                  style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                />
                {aiUsage.length > 0 && (
                  <p className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                    近 30 天累计调用 {aiUsage.length} 次。
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 9. 隐私锁 ==================== */}
          {tab === 'lock' && (
            <div className="nub-card nub-glass-card p-5 space-y-4">
              <h2 className="text-base font-semibold">屏幕隐私锁</h2>

              {lockConfig.enabled ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span>闲置自动锁定时间</span>
                    <select
                      value={lockConfig.idleMinutes}
                      onChange={(e) => setLockConfig({ ...lockConfig, idleMinutes: Number(e.target.value) })}
                      className="px-3 py-1.5 rounded-lg border text-xs"
                      style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                    >
                      <option value={0}>不自动锁定</option>
                      <option value={1}>1 分钟</option>
                      <option value={5}>5 分钟</option>
                      <option value={15}>15 分钟</option>
                      <option value={30}>30 分钟</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => lockNow('已手动锁定屏幕')}
                      className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
                      style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    >
                      立即锁定
                    </button>
                    <button
                      type="button"
                      onClick={() => setLockConfig({ enabled: false, pinHash: '', recoveryHash: '', idleMinutes: 5 })}
                      className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
                      style={{ background: 'var(--error-container)', color: 'var(--error)' }}
                    >
                      关闭隐私锁
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="设置 4–6 位数字 PIN"
                    className="w-full max-w-xs px-3.5 py-2 text-sm font-mono rounded-xl border outline-none"
                    style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
                  />
                  <div>
                    <button
                      type="button"
                      disabled={newPin.length < 4}
                      onClick={async () => {
                        const recovery = `NUB-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
                        const pinHash = await sha256Hex(newPin);
                        const recoveryHash = await sha256Hex(recovery);
                        setLockConfig({ enabled: true, pinHash, recoveryHash, idleMinutes: 5 });
                        setGeneratedRecovery(recovery);
                        setNewPin('');
                        showToast({ message: '隐私锁已启用，请妥善保存恢复码' });
                      }}
                      className="px-5 py-2 rounded-full text-xs font-medium cursor-pointer disabled:opacity-40"
                      style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                    >
                      开启隐私锁
                    </button>
                  </div>
                </div>
              )}

              {generatedRecovery && (
                <div className="p-3.5 rounded-xl text-xs space-y-1" style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
                  <div className="font-semibold">请立即记录您的恢复码（仅展示这一次）：</div>
                  <div className="font-mono text-base font-bold select-all">{generatedRecovery}</div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 10. Agent 接入（CLI & MCP） ==================== */}
          {tab === 'agent' && (
            <div className="nub-card nub-glass-card p-5 space-y-4">
              <div className="flex items-center gap-2 font-semibold text-base">
                <Bot size={18} style={{ color: 'var(--primary)' }} />
                <span>Agent 接入</span>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold">1. 命令行快捷示例</div>
                <pre
                  className="p-3.5 rounded-xl text-xs font-mono overflow-x-auto select-all"
                  style={{ background: 'var(--surface-container)' }}
                >{`export NUB_URL="http://127.0.0.1:3456"
export NUB_TOKEN="<你的 API 令牌>"

npx tsx packages/cli/src/index.ts next
npx tsx packages/cli/src/index.ts apply plan.yaml --dry-run
npx tsx packages/cli/src/index.ts undo 12`}</pre>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold">2. MCP Streamable HTTP 端点</div>
                <pre
                  className="p-3.5 rounded-xl text-xs font-mono overflow-x-auto select-all"
                  style={{ background: 'var(--surface-container)' }}
                >{`Endpoint: POST http://127.0.0.1:3456/mcp
Header:   Authorization: Bearer <NUB_TOKEN>
Stdio:    npx tsx packages/cli/src/index.ts mcp`}</pre>
              </div>
            </div>
          )}

          {/* ==================== 3.5 Alt+Space 快记浮窗样式自由调试 ==================== */}
          {tab === 'capture' && (
            <div className="space-y-4">
              {/* 实时交互式视觉预览舞台（含站立在搜索框上的 Nub 字母 N 机器人） */}
              <div
                className="nub-card nub-glass-card p-6 space-y-3 overflow-hidden"
                style={{
                  background:
                    'radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--primary) 16%, transparent), transparent 60%), var(--surface-low)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold">Alt + Space 搜索框预览</div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateCaptureStyle(DEFAULT_CAPTURE_STYLE)}
                      className="nub-btn-glass h-8 px-3 text-xs font-medium"
                    >
                      恢复默认
                    </button>
                    <button
                      type="button"
                      onClick={() => {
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
                      }}
                      className="nub-btn-prism h-8 px-3.5 text-xs"
                    >
                      立即呼出体验
                    </button>
                  </div>
                </div>

                {/* 预览框体 */}
                <div className="pt-4 pb-2 flex justify-center">
                  <div
                    className="relative w-full transition-all"
                    style={{
                      maxWidth: Math.min(540, captureStyle.width * 0.82),
                      paddingTop: captureStyle.showMascot ? Math.round(captureStyle.mascotSize * 0.85) : 4,
                    }}
                  >
                    {captureStyle.showMascot && (
                      <div className="absolute left-6 top-0 z-20">
                        <NubMascot size={Math.round(captureStyle.mascotSize * 0.85)} mood="happy" bubblePlacement="none" />
                      </div>
                    )}
                    <div
                      className="p-3.5 transition-all"
                      style={{
                        background: CAPTURE_STYLE_PRESETS[captureStyle.preset].bg(captureStyle.opacity),
                        color: CAPTURE_STYLE_PRESETS[captureStyle.preset].text,
                        borderRadius: captureStyle.radius,
                        border: CAPTURE_STYLE_PRESETS[captureStyle.preset].border,
                        boxShadow: CAPTURE_STYLE_PRESETS[captureStyle.preset].shadow,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ fontSize: captureStyle.fontSize, opacity: 0.7 }}>
                          快速记下待办事项…（可粘贴截图 / 文件）
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className="px-2.5 py-1 rounded-full text-[11px] font-medium"
                            style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
                          >
                            ✦ AI 润色
                          </span>
                          <span
                            className="px-2.5 py-1 rounded-full text-[11px]"
                            style={{ background: CAPTURE_STYLE_PRESETS[captureStyle.preset].chipBg }}
                          >
                            根目录
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 风格主题选择 */}
              <div className="nub-card nub-glass-card p-5 space-y-4">
                <div className="text-xs font-semibold" style={{ color: 'var(--on-surface-variant)' }}>
                  预设风格材质
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(Object.keys(CAPTURE_STYLE_PRESETS) as CaptureStylePreset[]).map((pid) => {
                    const p = CAPTURE_STYLE_PRESETS[pid];
                    const active = captureStyle.preset === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => updateCaptureStyle({ preset: pid })}
                        className="text-left p-3 rounded-2xl border cursor-pointer transition-all"
                        style={{
                          background: active ? 'var(--primary-container)' : 'var(--surface-low)',
                          borderColor: active ? 'var(--primary)' : 'var(--outline-variant)',
                        }}
                      >
                        <div className="text-xs font-bold">{p.name}</div>
                        <div className="text-[10.5px] mt-1 leading-snug" style={{ color: 'var(--on-surface-variant)' }}>
                          {p.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* 精细参数滑块调试 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <label className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium">搜索框宽度</span>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--primary)' }}>{captureStyle.width} px</span>
                    </div>
                    <input
                      type="range"
                      min={520}
                      max={820}
                      step={10}
                      value={captureStyle.width}
                      onChange={(e) => updateCaptureStyle({ width: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)] cursor-pointer"
                    />
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium">边框圆角弧度</span>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--primary)' }}>{captureStyle.radius} px</span>
                    </div>
                    <input
                      type="range"
                      min={12}
                      max={34}
                      value={captureStyle.radius}
                      onChange={(e) => updateCaptureStyle({ radius: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)] cursor-pointer"
                    />
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium">背景不透明度</span>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--primary)' }}>{Math.round(captureStyle.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={68}
                      max={100}
                      value={Math.round(captureStyle.opacity * 100)}
                      onChange={(e) => updateCaptureStyle({ opacity: Number(e.target.value) / 100 })}
                      className="w-full accent-[var(--primary)] cursor-pointer"
                    />
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium">输入文字大小</span>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--primary)' }}>{captureStyle.fontSize} px</span>
                    </div>
                    <input
                      type="range"
                      min={14}
                      max={18}
                      value={captureStyle.fontSize}
                      onChange={(e) => updateCaptureStyle({ fontSize: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)] cursor-pointer"
                    />
                  </label>
                </div>

                {/* 搜索框顶部的 Nub 字母 N 机器人开关与大小 */}
                <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-4" style={{ borderColor: 'var(--outline-variant)' }}>
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={captureStyle.showMascot}
                      onChange={(e) => updateCaptureStyle({ showMascot: e.target.checked })}
                      className="w-4 h-4 accent-[var(--primary)] cursor-pointer"
                    />
                    <span>在呼出的搜索框上方站立 Nub 字母 N 机器人</span>
                  </label>

                  {captureStyle.showMascot && (
                    <label className="flex items-center gap-2 text-xs min-w-[200px]">
                      <span>机器人大小</span>
                      <input
                        type="range"
                        min={56}
                        max={96}
                        value={captureStyle.mascotSize}
                        onChange={(e) => updateCaptureStyle({ mascotSize: Number(e.target.value) })}
                        className="flex-1 accent-[var(--primary)] cursor-pointer"
                      />
                      <span className="font-mono w-9 text-right" style={{ color: 'var(--primary)' }}>{captureStyle.mascotSize}</span>
                    </label>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ==================== 11. 关于 Nub 与客户端行为 ==================== */}
          {tab === 'about' && (
            <div className="space-y-4 text-sm">
              {/* Windows 客户端桌面行为卡片（开机自启 / 重启自动恢复桌面便签 / 版本检查） */}
              <div className="nub-card nub-glass-card p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">Windows 桌面客户端行为</span>
                  <span
                    className="text-[11px] px-2 py-0.5 rounded-full font-mono"
                    style={{
                      background: desktopBridgeReady ? 'var(--primary-container)' : 'var(--surface-container)',
                      color: desktopBridgeReady ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                    }}
                  >
                    {desktopBridgeReady ? `原生桌面端 v${appVersion}` : '网页预览模式'}
                  </span>
                </div>

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="text-xs font-semibold">开机自动启动 Nub</div>
                  <input
                    type="checkbox"
                    disabled={!desktopBridgeReady}
                    checked={autoLaunch}
                    onChange={async (e) => {
                      const next = e.target.checked;
                      const bridge = (
                        window as unknown as {
                          nubDesktop?: { setAutoLaunch?: (v: boolean) => Promise<{ ok: boolean }> };
                        }
                      ).nubDesktop;
                      const res = await bridge?.setAutoLaunch?.(next);
                      if (res?.ok) {
                        setAutoLaunch(next);
                        showToast({ message: next ? '已开启开机自启动' : '已关闭开机自启动' });
                      }
                    }}
                    className="w-4 h-4 accent-[var(--primary)] cursor-pointer disabled:opacity-40"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="text-xs font-semibold">重启自动恢复桌面便签</div>
                  <input
                    type="checkbox"
                    disabled={!desktopBridgeReady}
                    checked={restoreStickies}
                    onChange={async (e) => {
                      const next = e.target.checked;
                      const bridge = (
                        window as unknown as {
                          nubDesktop?: { setRestoreStickies?: (v: boolean) => Promise<{ ok: boolean }> };
                        }
                      ).nubDesktop;
                      const res = await bridge?.setRestoreStickies?.(next);
                      if (res?.ok) {
                        setRestoreStickies(next);
                        showToast({ message: next ? '已开启自动恢复桌面便签' : '已关闭自动恢复桌面便签' });
                      }
                    }}
                    className="w-4 h-4 accent-[var(--primary)] cursor-pointer disabled:opacity-40"
                  />
                </label>

                {/* 点击关闭按钮 × 的默认行为 */}
                <div className="flex items-center justify-between gap-3 flex-wrap pt-1 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="text-xs font-semibold">点击主窗口关闭按钮（×）时</div>
                  <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
                    {(
                      [
                        ['ask', '每次询问'],
                        ['tray', '隐藏到托盘'],
                        ['quit', '直接退出'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        disabled={!desktopBridgeReady}
                        onClick={async () => {
                          const bridge = (
                            window as unknown as {
                              nubDesktop?: { setCloseBehavior?: (b: 'ask' | 'tray' | 'quit') => Promise<{ ok: boolean }> };
                            }
                          ).nubDesktop;
                          const res = await bridge?.setCloseBehavior?.(val);
                          if (res?.ok) {
                            setCloseBehavior(val);
                            showToast({ message: `已设为「${label}」` });
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg font-medium cursor-pointer disabled:opacity-40"
                        style={{
                          background: closeBehavior === val ? 'var(--seg-on)' : 'transparent',
                          color: closeBehavior === val ? 'var(--on-surface)' : 'var(--on-surface-variant)',
                          boxShadow: closeBehavior === val ? 'var(--shadow-1)' : undefined,
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Win11 原生云母 / 亚克力桌面便签材质设置（非 Win11 自动平滑降级） */}
                <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold">桌面便签毛玻璃材质</span>
                    <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}>
                      {nativeMaterialSupported ? 'Win11 原生支持' : '毛玻璃降级'}
                    </span>
                  </div>
                  <div className="flex p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
                    {(
                      [
                        ['solid', '纯黑棱镜'],
                        ['acrylic', '亚克力'],
                        ['mica', '云母'],
                      ] as const
                    ).map(([mat, label]) => (
                      <button
                        key={mat}
                        type="button"
                        data-settings-material={mat}
                        disabled={!desktopBridgeReady}
                        onClick={async () => {
                          const bridge = (
                            window as unknown as {
                              nubDesktop?: {
                                setStickyMaterial?: (m: 'solid' | 'acrylic' | 'mica') => Promise<{
                                  ok: boolean;
                                  stickyMaterial?: 'solid' | 'acrylic' | 'mica';
                                  nativeMaterialSupported?: boolean;
                                }>;
                              };
                            }
                          ).nubDesktop;
                          const res = await bridge?.setStickyMaterial?.(mat);
                          if (res?.ok) {
                            setStickyMaterialState(mat);
                            if (typeof res.nativeMaterialSupported === 'boolean') {
                              setNativeMaterialSupported(res.nativeMaterialSupported);
                            }
                            showToast({ message: `已切换桌面便签材质为「${label}」` });
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg font-medium cursor-pointer disabled:opacity-40"
                        style={{
                          background: stickyMaterial === mat ? 'var(--seg-on)' : 'transparent',
                          color: stickyMaterial === mat ? 'var(--on-surface)' : 'var(--on-surface-variant)',
                          boxShadow: stickyMaterial === mat ? 'var(--shadow-1)' : undefined,
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 桌面便签全局快捷布局（托盘菜单 + 全局热键 + 一键触发） */}
                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="text-xs font-semibold">桌面全局快捷布局</div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-layout-dock-all="true"
                      disabled={!desktopBridgeReady}
                      onClick={async () => {
                        const b = (window as unknown as { nubDesktop?: { dockAllStickies?: (e?: string) => Promise<unknown> } }).nubDesktop;
                        await b?.dockAllStickies?.('right');
                        showToast({ message: '已将全部便签贴边隐藏' });
                      }}
                      className="nub-btn-glass h-8 px-3 text-xs font-medium disabled:opacity-40"
                    >
                      一键全部贴边 (Ctrl+Alt+H)
                    </button>
                    <button
                      type="button"
                      data-layout-restore-all="true"
                      disabled={!desktopBridgeReady}
                      onClick={async () => {
                        const b = (window as unknown as { nubDesktop?: { restoreAllStickies?: () => Promise<unknown> } }).nubDesktop;
                        await b?.restoreAllStickies?.();
                        showToast({ message: '已恢复展开全部便签' });
                      }}
                      className="nub-btn-glass h-8 px-3 text-xs font-medium disabled:opacity-40"
                    >
                      一键恢复展开 (Ctrl+Alt+S)
                    </button>
                    <button
                      type="button"
                      data-layout-align-grid="true"
                      disabled={!desktopBridgeReady}
                      onClick={async () => {
                        const b = (window as unknown as { nubDesktop?: { alignStickiesGrid?: () => Promise<unknown> } }).nubDesktop;
                        await b?.alignStickiesGrid?.();
                        showToast({ message: '已按网格对齐所有桌面便签' });
                      }}
                      className="nub-btn-glass h-8 px-3 text-xs font-medium disabled:opacity-40"
                    >
                      一键右侧网格对齐 (Ctrl+Alt+G)
                    </button>
                  </div>
                </div>

                {/* 一键检查并自动增量差分(.blockmap)/全量下载覆盖安装替换新版本 */}
                <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--on-surface-variant)' }}>
                    <span>每 6 小时后台定时静默检查 · 支持 .blockmap 增量差分更新</span>
                    {lastUpdateCheckAt > 0 && (
                      <span className="font-mono tabular-nums">
                        上次检查 {new Date(lastUpdateCheckAt).toLocaleTimeString('zh-CN', { hour12: false })}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-auto-update-btn="true"
                      disabled={checkingUpdate || updatingNow}
                      onClick={async () => {
                        const bridge = (
                          window as unknown as {
                            nubDesktop?: {
                              checkForUpdates?: () => Promise<{
                                currentVersion: string;
                                latestVersion?: string;
                                hasUpdate?: boolean;
                                downloadUrl?: string;
                                blockmapUrl?: string;
                                sha512?: string;
                                releaseNotes?: string;
                                checkedAt?: number;
                                error?: string;
                              }>;
                              downloadAndInstallUpdate?: (opts?: {
                                downloadUrl?: string;
                                blockmapUrl?: string;
                                sha512?: string;
                                latestVersion?: string;
                              }) => Promise<{ ok: boolean; upToDate?: boolean; error?: string; message?: string }>;
                            };
                          }
                        ).nubDesktop;

                        if (!bridge?.downloadAndInstallUpdate) {
                          window.open('https://github.com/15819913214/Nub/releases/latest', '_blank');
                          return;
                        }

                        if (availableUpdate) {
                          setUpdatingNow(true);
                          setUpdatePercent(0);
                          setUpdateMsg(`正在准备更新 v${availableUpdate.latestVersion}…`);
                          const res = await bridge.downloadAndInstallUpdate(availableUpdate);
                          if (!res.ok) {
                            setUpdatingNow(false);
                            setUpdateMsg(res.error || '更新失败');
                          } else if (res.message) {
                            setUpdatingNow(false);
                            setUpdateMsg(res.message);
                          }
                          return;
                        }

                        setCheckingUpdate(true);
                        setUpdateMsg(null);
                        try {
                          const r = await bridge.checkForUpdates?.();
                          if (!r) return;
                          if (r.checkedAt) setLastUpdateCheckAt(r.checkedAt);
                          if (r.error) {
                            setUpdateMsg(r.error);
                          } else if (r.hasUpdate && r.downloadUrl && r.latestVersion) {
                            const updObj = {
                              latestVersion: r.latestVersion,
                              downloadUrl: r.downloadUrl,
                              blockmapUrl: r.blockmapUrl,
                              sha512: r.sha512,
                              releaseNotes: r.releaseNotes,
                            };
                            setAvailableUpdate(updObj);
                            setCheckingUpdate(false);
                            setUpdatingNow(true);
                            setUpdatePercent(0);
                            setUpdateMsg(`发现 v${r.latestVersion}，正在自动下载并安装替换…`);
                            const instRes = await bridge.downloadAndInstallUpdate(updObj);
                            if (!instRes.ok) {
                              setUpdatingNow(false);
                              setUpdateMsg(instRes.error || '自动更新失败');
                            } else if (instRes.message) {
                              setUpdatingNow(false);
                              setUpdateMsg(instRes.message);
                            }
                          } else {
                            setUpdateMsg(`已是最新版本 v${r.currentVersion}`);
                          }
                        } finally {
                          setCheckingUpdate(false);
                        }
                      }}
                      className="nub-btn-prism text-xs h-8 px-4 font-medium disabled:opacity-50"
                    >
                      {updatingNow
                        ? `正在更新 (${updatePercent}%)`
                        : checkingUpdate
                          ? '正在检查…'
                          : availableUpdate
                            ? `更新版本 v${availableUpdate.latestVersion}`
                            : '更新版本'}
                    </button>

                    {updateMsg && (
                      <span className="text-xs" style={{ color: 'var(--primary)' }}>
                        {updateMsg}
                      </span>
                    )}
                  </div>

                  {availableUpdate?.releaseNotes && (
                    <div
                      data-settings-update-notes="true"
                      className="p-3 rounded-xl text-[11.5px] leading-relaxed whitespace-pre-line max-h-[140px] overflow-y-auto nub-scroll border"
                      style={{
                        background: 'var(--surface-low)',
                        borderColor: 'var(--outline-variant)',
                        color: 'var(--on-surface-variant)',
                      }}
                    >
                      {availableUpdate.releaseNotes}
                    </div>
                  )}

                  {updatingNow && (
                    <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-container)' }}>
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${Math.max(4, updatePercent)}%`,
                          background: 'var(--primary)',
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="nub-card nub-glass-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-lg">Nub</span>
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-mono" style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
                    v{appVersion}
                  </span>
                </div>
                <div className="pt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveView('next');
                      setOnboardingOpen(true);
                    }}
                    className="nub-btn-prism text-xs h-9 px-4"
                  >
                    新手引导
                  </button>
                  <a
                    href={window.location.hostname.endsWith('github.io') ? '#/' : '/'}
                    className="nub-btn-glass text-xs font-medium h-9 px-4"
                  >
                    产品官网
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
