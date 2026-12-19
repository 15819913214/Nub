/**
 * Nub Windows / macOS 原生桌面主进程（Electron）
 * 核心能力：
 * 1. 内置零外部依赖本地 HTTP 静态托管（托管 apps/web/dist）+ 同源大模型代理（/api/ai-proxy/zhipu|deepseek|qwen）
 * 2. 真正的 Windows 桌面级无边框透明置顶 3A 任务便签与桌面日历窗口管理器：
 *    - 独立存活于 Windows 桌面上（主窗口最小化或关闭至托盘后便签依然独立保留）
 *    - 拖至 Windows 屏幕左/右/顶边缘自动吸边隐藏为 28px 发光侧边标签耳，鼠标移入瞬间平滑展开
 *    - 支持透明度实时调节与「点击穿透只读锁定」（全局 Alt+Shift+L 或托盘菜单随时一键解锁）
 *    - 两块桌面便签窗口相互拖拽重叠时自动高亮提示，松手合并为多标头 3A 任务组并关闭源窗
 * 3. 开机自启（app.setLoginItemSettings）、重启自动恢复上次桌面便签窗口位置与状态、以及 GitHub Releases 检查更新
 * 4. 全局系统级 Alt+Space 快捷键唤醒主窗并弹出极简多模态快记浮窗 + 系统托盘常驻管理
 */
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
} from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDevOverride = Boolean(process.env.NUB_APP_URL);
const GITHUB_REPO = '15819913214/Nub';

let localBaseUrl = process.env.NUB_APP_URL || '';
let staticServer = null;
let mainWin = null;
let tray = null;
let isQuitting = false;
let saveStateTimer = null;

/**
 * 已打开的 Windows 独立桌面便签窗口映射
 * noteId -> { win, noteId, expandedSize: { width, height }, dockedEdge, collapsed, opacity, clickThrough, lastOverlapTargetId }
 */
const stickyEntries = new Map();

/** 持久化桌面端状态（开机自启外，还记录自动恢复开关与上次存活便签窗口） */
let desktopState = {
  restoreStickies: true,
  stickies: [],
};

function getStateFilePath() {
  return path.join(app.getPath('userData'), 'nub-desktop-state.json');
}

function loadDesktopState() {
  try {
    const raw = fs.readFileSync(getStateFilePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      desktopState = {
        restoreStickies: parsed.restoreStickies !== false,
        stickies: Array.isArray(parsed.stickies) ? parsed.stickies : [],
      };
    }
  } catch {
    desktopState = { restoreStickies: true, stickies: [] };
  }
}

function persistDesktopStateNow() {
  try {
    const list = [];
    for (const entry of stickyEntries.values()) {
      if (entry.win.isDestroyed()) continue;
      const b = entry.win.getBounds();
      list.push({
        noteId: entry.noteId,
        x: b.x,
        y: b.y,
        width: entry.expandedSize.width,
        height: entry.expandedSize.height,
        dockedEdge: entry.dockedEdge,
        collapsed: entry.collapsed,
        opacity: entry.opacity,
      });
    }
    desktopState.stickies = list;
    fs.mkdirSync(path.dirname(getStateFilePath()), { recursive: true });
    fs.writeFileSync(getStateFilePath(), JSON.stringify(desktopState, null, 2), 'utf-8');
  } catch {
    // 忽略写入异常
  }
}

function schedulePersistDesktopState() {
  if (isQuitting) return;
  if (saveStateTimer) clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => {
    saveStateTimer = null;
    persistDesktopStateNow();
  }, 220);
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const AI_PROXY_TARGETS = {
  '/api/ai-proxy/zhipu': 'https://open.bigmodel.cn/api/paas/v4',
  '/api/ai-proxy/deepseek': 'https://api.deepseek.com',
  '/api/ai-proxy/qwen': 'https://dashscope.aliyuncs.com/compatible-mode/v1',
};

function resolveWebDistDir() {
  const packaged = path.join(process.resourcesPath || '', 'web-dist');
  if (fs.existsSync(path.join(packaged, 'index.html'))) return packaged;
  const devDist = path.resolve(__dirname, '../web/dist');
  if (fs.existsSync(path.join(devDist, 'index.html'))) return devDist;
  return devDist;
}

function resolveIconPath() {
  const packaged = path.join(process.resourcesPath || '', 'icon.ico');
  if (fs.existsSync(packaged)) return packaged;
  const devIco = path.join(__dirname, 'assets', 'icon.ico');
  if (fs.existsSync(devIco)) return devIco;
  return undefined;
}

/** 启动内置同源 HTTP 服务器（静态文件 + SPA 路由 + AI 反向代理） */
function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    const distDir = resolveWebDistDir();
    const server = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(urlObj.pathname);

      // 1) 同源 AI 反向代理
      const proxyPrefix = Object.keys(AI_PROXY_TARGETS).find((p) => pathname.startsWith(p));
      if (proxyPrefix) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
          });
          res.end();
          return;
        }
        try {
          const targetBase = AI_PROXY_TARGETS[proxyPrefix];
          const suffix = pathname.slice(proxyPrefix.length) + urlObj.search;
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const bodyBuf = Buffer.concat(chunks);
          const upstream = await fetch(`${targetBase}${suffix}`, {
            method: req.method || 'POST',
            headers: {
              'Content-Type': req.headers['content-type'] || 'application/json',
              ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
            },
            body: bodyBuf.length > 0 ? bodyBuf : undefined,
          });
          const outBuf = Buffer.from(await upstream.arrayBuffer());
          res.writeHead(upstream.status, {
            'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
          });
          res.end(outBuf);
        } catch (err) {
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `AI 代理连接失败：${err?.message || err}` }));
        }
        return;
      }

      // 2) 静态资源 + SPA Fallback
      const safeRel = pathname.replace(/^\/+/, '').replace(/\.\./g, '');
      let filePath = path.join(distDir, safeRel);
      if (!safeRel || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      if (!fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Nub Web 资源尚未构建，请先运行 npm run build -w @nub/web');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(41731, '127.0.0.1', () => {
      const addr = server.address();
      staticServer = server;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
    server.once('error', () => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        staticServer = server;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });
  });
}

function createMainWindow() {
  const iconPath = resolveIconPath();
  mainWin = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'Nub',
    icon: iconPath,
    backgroundColor: '#eff3f1',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const targetUrl = isDevOverride ? process.env.NUB_APP_URL : `${localBaseUrl}/app`;
  mainWin.loadURL(targetUrl);

  mainWin.on('close', (ev) => {
    if (!isQuitting && stickyEntries.size > 0 && tray) {
      ev.preventDefault();
      mainWin.hide();
    }
  });
}

function computeOverlapRatio(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 ? inter / minArea : 0;
}

function applyStickyDockBounds(entry, edge, collapsed) {
  if (!entry || entry.win.isDestroyed()) return;
  const bounds = entry.win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const wa = display.workArea;

  entry.dockedEdge = edge;
  entry.collapsed = Boolean(edge && collapsed);

  if (!edge) {
    entry.win.setBounds(
      {
        x: Math.max(wa.x + 12, Math.min(wa.x + wa.width - entry.expandedSize.width - 12, bounds.x)),
        y: Math.max(wa.y + 12, Math.min(wa.y + wa.height - entry.expandedSize.height - 12, bounds.y)),
        width: entry.expandedSize.width,
        height: entry.expandedSize.height,
      },
      true
    );
  } else if (collapsed) {
    const stripW = 28;
    const stripH = Math.min(184, Math.max(120, entry.expandedSize.height - 40));
    if (edge === 'right') {
      entry.win.setBounds(
        { x: wa.x + wa.width - stripW, y: bounds.y, width: stripW, height: stripH },
        true
      );
    } else if (edge === 'left') {
      entry.win.setBounds({ x: wa.x, y: bounds.y, width: stripW, height: stripH }, true);
    } else if (edge === 'top') {
      entry.win.setBounds({ x: bounds.x, y: wa.y, width: 170, height: 30 }, true);
    }
  } else {
    const w = entry.expandedSize.width;
    const h = entry.expandedSize.height;
    if (edge === 'right') {
      entry.win.setBounds({ x: wa.x + wa.width - w - 4, y: bounds.y, width: w, height: h }, true);
    } else if (edge === 'left') {
      entry.win.setBounds({ x: wa.x + 4, y: bounds.y, width: w, height: h }, true);
    } else if (edge === 'top') {
      entry.win.setBounds({ x: bounds.x, y: wa.y + 4, width: w, height: h }, true);
    }
  }

  entry.win.webContents.send('nub:sticky-state', {
    dockedEdge: entry.dockedEdge,
    collapsed: entry.collapsed,
    opacity: entry.opacity,
    clickThrough: entry.clickThrough,
  });
  schedulePersistDesktopState();
}

function unlockAllClickThroughStickies() {
  for (const entry of stickyEntries.values()) {
    if (entry.win.isDestroyed()) continue;
    if (entry.clickThrough) {
      entry.clickThrough = false;
      entry.win.setIgnoreMouseEvents(false);
      entry.win.webContents.send('nub:sticky-state', { clickThrough: false });
    }
  }
}

/** 在 Windows 桌面上创建真正脱离主程序的无边框半透明置顶 3A 任务便签窗口 */
function createStickyDesktopWindow(url, opts = {}) {
  const noteId = opts.noteId || url;
  const existing = stickyEntries.get(noteId);
  if (existing && !existing.win.isDestroyed()) {
    if (existing.clickThrough) {
      existing.clickThrough = false;
      existing.win.setIgnoreMouseEvents(false);
    }
    if (existing.collapsed) {
      applyStickyDockBounds(existing, existing.dockedEdge, false);
    }
    existing.win.show();
    existing.win.focus();
    return;
  }

  const width = Math.max(260, Math.round(opts.width || 336));
  const height = Math.max(200, Math.round(opts.height || 268));
  const primaryWa = screen.getPrimaryDisplay().workArea;
  const cascade = (stickyEntries.size % 5) * 32;
  const x = typeof opts.x === 'number' ? opts.x : Math.max(primaryWa.x + 24, primaryWa.x + primaryWa.width - width - 28 - cascade);
  const y = typeof opts.y === 'number' ? opts.y : primaryWa.y + 72 + cascade;
  const opacity = typeof opts.opacity === 'number' ? Math.max(0.4, Math.min(1, opts.opacity)) : 0.96;

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 26,
    minHeight: 28,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setOpacity(opacity);
  win.loadURL(url);

  const entry = {
    win,
    noteId,
    expandedSize: { width, height },
    dockedEdge: opts.dockedEdge ?? null,
    collapsed: Boolean(opts.dockedEdge && opts.collapsed),
    opacity,
    clickThrough: false,
    lastOverlapTargetId: null,
  };
  stickyEntries.set(noteId, entry);

  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    if (entry.dockedEdge) {
      applyStickyDockBounds(entry, entry.dockedEdge, entry.collapsed);
    } else {
      win.webContents.send('nub:sticky-state', {
        dockedEdge: null,
        collapsed: false,
        opacity: entry.opacity,
        clickThrough: false,
      });
    }
  });

  win.on('resize', () => {
    if (entry.collapsed || win.isDestroyed()) return;
    const b = win.getBounds();
    if (b.width >= 240 && b.height >= 180) {
      entry.expandedSize = { width: b.width, height: b.height };
      schedulePersistDesktopState();
    }
  });

  win.on('move', () => {
    if (entry.collapsed || win.isDestroyed()) return;
    const myBounds = win.getBounds();
    let bestTargetId = null;
    let bestRatio = 0;

    for (const [otherId, other] of stickyEntries.entries()) {
      if (otherId === noteId || other.win.isDestroyed() || other.collapsed) continue;
      const ratio = computeOverlapRatio(myBounds, other.win.getBounds());
      if (ratio > 0.24 && ratio > bestRatio) {
        bestRatio = ratio;
        bestTargetId = otherId;
      }
    }

    if (entry.lastOverlapTargetId !== bestTargetId) {
      if (entry.lastOverlapTargetId) {
        const prevTarget = stickyEntries.get(entry.lastOverlapTargetId);
        if (prevTarget && !prevTarget.win.isDestroyed()) {
          prevTarget.win.webContents.send('nub:sticky-state', { mergeHover: false });
        }
      }
      if (bestTargetId) {
        const nextTarget = stickyEntries.get(bestTargetId);
        if (nextTarget && !nextTarget.win.isDestroyed()) {
          nextTarget.win.webContents.send('nub:sticky-state', { mergeHover: true });
        }
      }
      entry.lastOverlapTargetId = bestTargetId;
    }
  });

  win.on('moved', () => {
    if (entry.collapsed || win.isDestroyed()) return;

    // 1) 优先检测窗口拖拽合并
    if (entry.lastOverlapTargetId) {
      const targetId = entry.lastOverlapTargetId;
      entry.lastOverlapTargetId = null;
      const target = stickyEntries.get(targetId);
      if (target && !target.win.isDestroyed()) {
        target.win.webContents.send('nub:sticky-state', { mergeHover: false });
        target.win.webContents.send('nub:sticky-merge', { sourceId: noteId, targetId });
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('nub:sticky-merge', { sourceId: noteId, targetId });
        }
        setTimeout(() => {
          if (!win.isDestroyed()) win.close();
        }, 120);
        return;
      }
    }

    // 2) 检测 Windows 屏幕左/右/顶边缘自动吸边隐藏
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    if (b.x + b.width >= wa.x + wa.width - 14) {
      applyStickyDockBounds(entry, 'right', true);
    } else if (b.x <= wa.x + 14) {
      applyStickyDockBounds(entry, 'left', true);
    } else if (b.y <= wa.y + 10) {
      applyStickyDockBounds(entry, 'top', true);
    } else {
      if (entry.dockedEdge) {
        entry.dockedEdge = null;
        entry.collapsed = false;
        win.webContents.send('nub:sticky-state', { dockedEdge: null, collapsed: false });
      }
      schedulePersistDesktopState();
    }
  });

  win.on('closed', () => {
    if (entry.lastOverlapTargetId) {
      const t = stickyEntries.get(entry.lastOverlapTargetId);
      if (t && !t.win.isDestroyed()) {
        t.win.webContents.send('nub:sticky-state', { mergeHover: false });
      }
    }
    stickyEntries.delete(noteId);
    if (!isQuitting) schedulePersistDesktopState();
  });

  schedulePersistDesktopState();
}

/** 启动时自动恢复上次存活的 Windows 桌面便签窗口 */
function restoreSavedStickyWindows() {
  if (!desktopState.restoreStickies || !Array.isArray(desktopState.stickies) || desktopState.stickies.length === 0) {
    return;
  }
  const origin = isDevOverride ? new URL(process.env.NUB_APP_URL).origin : localBaseUrl;
  for (const st of desktopState.stickies) {
    if (!st?.noteId) continue;
    const url = `${origin}/widget/sticky/${encodeURIComponent(st.noteId)}`;
    createStickyDesktopWindow(url, {
      noteId: st.noteId,
      x: st.x,
      y: st.y,
      width: st.width,
      height: st.height,
      dockedEdge: st.dockedEdge ?? null,
      collapsed: Boolean(st.collapsed),
      opacity: st.opacity ?? 0.96,
    });
  }
}

function setupTray() {
  const iconPath = resolveIconPath();
  if (!iconPath) return;
  try {
    const img = nativeImage.createFromPath(iconPath);
    tray = new Tray(img.resize({ width: 16, height: 16 }));
    tray.setToolTip('Nub · 待办与 3A 桌面便签');
    const menu = Menu.buildFromTemplate([
      {
        label: '打开 Nub 主工作台',
        click: () => {
          if (!mainWin || mainWin.isDestroyed()) createMainWindow();
          else {
            mainWin.show();
            mainWin.focus();
          }
        },
      },
      {
        label: '极速记录 (Alt + Space)',
        click: () => {
          if (!mainWin || mainWin.isDestroyed()) createMainWindow();
          mainWin.show();
          mainWin.focus();
          mainWin.webContents.executeJavaScript(
            `window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', altKey: true }))`
          );
        },
      },
      {
        label: '显示所有桌面便签',
        click: () => {
          for (const entry of stickyEntries.values()) {
            if (!entry.win.isDestroyed()) {
              if (entry.collapsed) applyStickyDockBounds(entry, entry.dockedEdge, false);
              entry.win.show();
            }
          }
        },
      },
      {
        label: '解除所有便签穿透锁定 (Alt+Shift+L)',
        click: () => unlockAllClickThroughStickies(),
      },
      { type: 'separator' },
      {
        label: '退出 Nub',
        click: () => {
          persistDesktopStateNow();
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => {
      if (!mainWin || mainWin.isDestroyed()) createMainWindow();
      else {
        mainWin.show();
        mainWin.focus();
      }
    });
  } catch {
    // 忽略托盘创建异常
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
  });

  app.whenReady().then(async () => {
    loadDesktopState();

    if (!isDevOverride) {
      localBaseUrl = await startEmbeddedServer();
    }

    createMainWindow();
    setupTray();

    // 延迟 700ms 待主窗完成初始化后自动恢复上次打开的桌面便签
    setTimeout(() => restoreSavedStickyWindows(), 700);

    // 全局 Alt+Space 唤醒快记浮窗
    globalShortcut.register('Alt+Space', () => {
      if (!mainWin || mainWin.isDestroyed()) createMainWindow();
      mainWin.show();
      mainWin.focus();
      mainWin.webContents.executeJavaScript(
        `window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', altKey: true }))`
      );
    });

    // 全局 Alt+Shift+L 一键解除所有桌面便签点击穿透锁定
    globalShortcut.register('Alt+Shift+L', () => {
      unlockAllClickThroughStickies();
    });

    ipcMain.on('nub:open-sticky', (_ev, payload) => {
      createStickyDesktopWindow(payload.url, payload.opts);
    });

    ipcMain.on('nub:dock-sticky', (_ev, { noteId, edge }) => {
      const entry = stickyEntries.get(noteId);
      if (entry) applyStickyDockBounds(entry, edge, Boolean(edge));
    });

    ipcMain.on('nub:peek-sticky', (_ev, { noteId, expanded }) => {
      const entry = stickyEntries.get(noteId);
      if (entry && entry.dockedEdge) {
        applyStickyDockBounds(entry, entry.dockedEdge, !expanded);
      }
    });

    ipcMain.on('nub:opacity-sticky', (_ev, { noteId, opacity }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      const val = Math.max(0.4, Math.min(1, Number(opacity) || 0.96));
      entry.opacity = val;
      entry.win.setOpacity(val);
      schedulePersistDesktopState();
    });

    ipcMain.on('nub:clickthrough-sticky', (_ev, { noteId, locked }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      entry.clickThrough = Boolean(locked);
      entry.win.setIgnoreMouseEvents(entry.clickThrough, { forward: true });
      entry.win.webContents.send('nub:sticky-state', { clickThrough: entry.clickThrough });
    });

    ipcMain.on('nub:close-sticky', (_ev, { noteId }) => {
      const entry = stickyEntries.get(noteId);
      if (entry && !entry.win.isDestroyed()) {
        entry.win.close();
      }
    });

    // 客户端设置查询与修改 IPC
    ipcMain.handle('nub:get-desktop-settings', () => {
      let autoLaunch = false;
      try {
        autoLaunch = Boolean(app.getLoginItemSettings().openAtLogin);
      } catch {
        autoLaunch = false;
      }
      return {
        autoLaunch,
        restoreStickies: desktopState.restoreStickies,
        appVersion: app.getVersion(),
      };
    });

    ipcMain.handle('nub:set-auto-launch', (_ev, enabled) => {
      try {
        app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
        return { ok: true, autoLaunch: Boolean(enabled) };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    });

    ipcMain.handle('nub:set-restore-stickies', (_ev, enabled) => {
      desktopState.restoreStickies = Boolean(enabled);
      persistDesktopStateNow();
      return { ok: true, restoreStickies: desktopState.restoreStickies };
    });

    ipcMain.handle('nub:check-updates', async () => {
      const currentVersion = app.getVersion();
      try {
        const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nub-Desktop' },
        });
        if (!res.ok) {
          return { currentVersion, latestVersion: currentVersion, hasUpdate: false, releaseUrl: `https://github.com/${GITHUB_REPO}/releases` };
        }
        const data = await res.json();
        const tag = String(data.tag_name || '').replace(/^v/i, '') || currentVersion;
        const exeAsset = Array.isArray(data.assets)
          ? data.assets.find((a) => String(a.name || '').toLowerCase().endsWith('.exe'))
          : null;
        return {
          currentVersion,
          latestVersion: tag,
          hasUpdate: tag !== currentVersion,
          downloadUrl: exeAsset?.browser_download_url || data.html_url,
          releaseUrl: data.html_url || `https://github.com/${GITHUB_REPO}/releases`,
        };
      } catch (err) {
        return { currentVersion, error: `检查更新失败：${err?.message || err}` };
      }
    });
  });

  app.on('before-quit', () => {
    persistDesktopStateNow();
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (staticServer) {
      try {
        staticServer.close();
      } catch {
        // 忽略
      }
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
