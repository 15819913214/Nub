/**
 * Nub Windows / macOS 原生桌面主进程（Electron）
 * 本轮深度重构核心能力：
 * 1. 全局 Alt+Space 独立透明搜索窗（captureWin）：
 *    - 绝对不拉起主软件窗口背景，只在当前鼠标所在显示器顶部中央弹出透明悬浮搜索框 + 站立的 Nub 字母 N 机器人
 *    - 支持内容增高动态自适应高度，按 Esc / 提交后自动平滑隐身
 * 2. 零闪屏、零抽搐、丝滑自由拖动的 Windows 桌面 3A 便签管理器：
 *    - 采用主进程 screen.getCursorScreenPoint() 精准位移拖拽（绝不吞双击改标题，100% 流畅自由挪动）
 *    - 主进程单一权威轮询 + 迟滞防抖（Hysteresis）控制「上下左右四边自动吸附隐藏」与「鼠标经过标题栏自动展开/隐藏 vs 常开模式」，从根本上消除 Windows 透明窗闪屏抽搐！
 *    - 自动吸附开关可自由开关，且支持多便签重叠磁吸合并、透明度、点击穿透锁定（Alt+Shift+L 解锁）
 * 3. 主窗口点击 × 关闭策略（首次关闭弹窗询问是否隐藏到系统托盘，记住选择，设置页随时可改）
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
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDevOverride = Boolean(process.env.NUB_APP_URL);
const GITHUB_REPO = '15819913214/Nub';

let localBaseUrl = process.env.NUB_APP_URL || '';
let staticServer = null;
let mainWin = null;
let captureWin = null;
let tray = null;
let isQuitting = false;
let saveStateTimer = null;
let hoverPollTimer = null;

/**
 * 已打开的 Windows 独立桌面便签窗口映射
 * noteId -> {
 *   win, noteId,
 *   expandedSize: { width, height },
 *   anchorPos: { x, y },
 *   dockedEdge: 'left' | 'right' | 'top' | 'bottom' | null,
 *   autoDock: boolean,
 *   hoverMode: 'always-open' | 'hover-expand',
 *   collapsed: boolean,
 *   opacity: number,
 *   clickThrough: boolean,
 *   dragging: boolean,
 *   dragOffset: { dx, dy } | null,
 *   leaveSince: number | null,
 *   lastOverlapTargetId: string | null,
 * }
 */
const stickyEntries = new Map();

/** 持久化客户端状态 */
let desktopState = {
  restoreStickies: true,
  closeBehavior: 'ask', // 'ask' | 'tray' | 'quit'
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
      const cb = parsed.closeBehavior;
      desktopState = {
        restoreStickies: parsed.restoreStickies !== false,
        closeBehavior: cb === 'tray' || cb === 'quit' || cb === 'ask' ? cb : 'ask',
        stickies: Array.isArray(parsed.stickies) ? parsed.stickies : [],
      };
    }
  } catch {
    desktopState = { restoreStickies: true, closeBehavior: 'ask', stickies: [] };
  }
}

function persistDesktopStateNow() {
  try {
    const list = [];
    for (const entry of stickyEntries.values()) {
      if (entry.win.isDestroyed()) continue;
      list.push({
        noteId: entry.noteId,
        x: entry.anchorPos.x,
        y: entry.anchorPos.y,
        width: entry.expandedSize.width,
        height: entry.expandedSize.height,
        dockedEdge: entry.dockedEdge,
        autoDock: entry.autoDock,
        hoverMode: entry.hoverMode,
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
  }, 240);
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
  return path.resolve(__dirname, '../web/dist');
}

function resolveIconPath() {
  const packaged = path.join(process.resourcesPath || '', 'icon.ico');
  if (fs.existsSync(packaged)) return packaged;
  const devIco = path.join(__dirname, 'assets', 'icon.ico');
  if (fs.existsSync(devIco)) return devIco;
  return undefined;
}

function getAppOrigin() {
  return isDevOverride ? new URL(process.env.NUB_APP_URL).origin : localBaseUrl;
}

/** 启动内置同源 HTTP 服务器（静态文件 + SPA 路由 + AI 反向代理） */
function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    const distDir = resolveWebDistDir();
    const server = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(urlObj.pathname);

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

    const onListening = () => {
      const addr = server.address();
      staticServer = server;
      resolve(`http://127.0.0.1:${addr.port}`);
    };

    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', onListening);
      } else {
        reject(err);
      }
    });
    server.listen(41731, '127.0.0.1', onListening);
  });
}

// ============================================================================
// 1. 独立透明悬浮 Alt+Space 搜索窗（绝对不连带呼出主窗口背景）
// ============================================================================
function ensureCaptureWindow() {
  if (captureWin && !captureWin.isDestroyed()) return captureWin;

  const cursor = screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(cursor).workArea;
  const initW = 700;
  const initH = 260;

  captureWin = new BrowserWindow({
    width: initW,
    height: initH,
    x: Math.round(wa.x + (wa.width - initW) / 2),
    y: Math.round(wa.y + Math.max(48, wa.height * 0.14)),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  captureWin.setAlwaysOnTop(true, 'screen-saver');
  captureWin.loadURL(`${getAppOrigin()}/widget/capture`);

  // 点击搜索框外部自动隐藏，不干扰主窗口
  captureWin.on('blur', () => {
    if (captureWin && !captureWin.isDestroyed() && captureWin.isVisible()) {
      captureWin.hide();
    }
  });

  captureWin.on('closed', () => {
    captureWin = null;
  });

  return captureWin;
}

function toggleCaptureWindow() {
  const win = ensureCaptureWindow();
  if (win.isVisible()) {
    win.hide();
    return;
  }

  // 定位到当前鼠标所在显示器水平居中、上方 14% 位置
  const cursor = screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(cursor).workArea;
  const b = win.getBounds();
  const nx = Math.round(wa.x + (wa.width - b.width) / 2);
  const ny = Math.round(wa.y + Math.max(42, wa.height * 0.12));
  win.setPosition(nx, ny, false);

  win.show();
  win.focus();
  win.webContents.send('nub:capture-focus');
}

// ============================================================================
// 2. 主工作台窗口 + 首次关闭询问（隐藏至托盘 vs 退出）
// ============================================================================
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
    if (isQuitting) return;
    if (desktopState.closeBehavior === 'tray') {
      ev.preventDefault();
      mainWin.hide();
      return;
    }
    if (desktopState.closeBehavior === 'ask') {
      ev.preventDefault();
      if (!mainWin.isVisible()) mainWin.show();
      mainWin.focus();
      mainWin.webContents.send('nub:request-close-dialog');
      return;
    }
    // closeBehavior === 'quit'：保存状态后彻底退出
    persistDesktopStateNow();
    isQuitting = true;
    app.quit();
  });
}

// ============================================================================
// 3. 零闪屏、四边吸附、自由拖拽与八向自由拉伸缩放 Windows 桌面 3A 便签管理器
// ============================================================================
const STRIP_WIDTH_VERTICAL = 36; // 停靠在屏幕左/右侧时的宽度，保证竖排标题清晰可见
const STRIP_HEIGHT_HORIZONTAL = 34; // 停靠在屏幕顶/底部时的高度，保证横排标题清晰可见
const TITLE_COLLAPSED_HEIGHT = 44;
const MIN_STICKY_W = 260;
const MIN_STICKY_H = 180;
const MAX_STICKY_W = 920;
const MAX_STICKY_H = 820;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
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

function sendStickyState(entry, extra = {}) {
  if (!entry || entry.win.isDestroyed()) return;
  entry.win.webContents.send('nub:sticky-state', {
    dockedEdge: entry.dockedEdge,
    autoDock: entry.autoDock,
    hoverMode: entry.hoverMode,
    collapsed: entry.collapsed,
    opacity: entry.opacity,
    clickThrough: entry.clickThrough,
    ...extra,
  });
}

/** 计算并应用便签精确矩形（始终 animate=false 避免 Windows 透明窗闪屏撕裂） */
function syncStickyGeometry(entry, collapsed) {
  if (!entry || entry.win.isDestroyed()) return;
  const wa = screen.getDisplayMatching(entry.win.getBounds()).workArea;
  const w = entry.expandedSize.width;
  const h = entry.expandedSize.height;

  entry.collapsed = Boolean(collapsed);

  let target = null;
  if (entry.dockedEdge) {
    // 贴四边吸附模式（上下左右，保留充足尺寸以完整展示便签标题）
    if (entry.collapsed) {
      if (entry.dockedEdge === 'right') {
        const sh = Math.min(228, Math.max(140, h - 20));
        const sy = Math.max(wa.y + 8, Math.min(wa.y + wa.height - sh - 8, entry.anchorPos.y));
        target = { x: wa.x + wa.width - STRIP_WIDTH_VERTICAL, y: sy, width: STRIP_WIDTH_VERTICAL, height: sh };
      } else if (entry.dockedEdge === 'left') {
        const sh = Math.min(228, Math.max(140, h - 20));
        const sy = Math.max(wa.y + 8, Math.min(wa.y + wa.height - sh - 8, entry.anchorPos.y));
        target = { x: wa.x, y: sy, width: STRIP_WIDTH_VERTICAL, height: sh };
      } else if (entry.dockedEdge === 'top') {
        const sw = Math.min(240, Math.max(152, w - 24));
        const sx = Math.max(wa.x + 8, Math.min(wa.x + wa.width - sw - 8, entry.anchorPos.x));
        target = { x: sx, y: wa.y, width: sw, height: STRIP_HEIGHT_HORIZONTAL };
      } else if (entry.dockedEdge === 'bottom') {
        const sw = Math.min(240, Math.max(152, w - 24));
        const sx = Math.max(wa.x + 8, Math.min(wa.x + wa.width - sw - 8, entry.anchorPos.x));
        target = { x: sx, y: wa.y + wa.height - STRIP_HEIGHT_HORIZONTAL, width: sw, height: STRIP_HEIGHT_HORIZONTAL };
      }
    } else {
      // 吸附展开态（紧贴对应边缘完整展示）
      if (entry.dockedEdge === 'right') {
        const sy = Math.max(wa.y + 6, Math.min(wa.y + wa.height - h - 6, entry.anchorPos.y));
        target = { x: wa.x + wa.width - w - 4, y: sy, width: w, height: h };
      } else if (entry.dockedEdge === 'left') {
        const sy = Math.max(wa.y + 6, Math.min(wa.y + wa.height - h - 6, entry.anchorPos.y));
        target = { x: wa.x + 4, y: sy, width: w, height: h };
      } else if (entry.dockedEdge === 'top') {
        const sx = Math.max(wa.x + 6, Math.min(wa.x + wa.width - w - 6, entry.anchorPos.x));
        target = { x: sx, y: wa.y + 4, width: w, height: h };
      } else if (entry.dockedEdge === 'bottom') {
        const sx = Math.max(wa.x + 6, Math.min(wa.x + wa.width - w - 6, entry.anchorPos.x));
        target = { x: sx, y: wa.y + wa.height - h - 4, width: w, height: h };
      }
    }
  } else {
    // 非贴边自由悬浮模式：根据 hoverMode 决定「常开」还是「仅留标题条、鼠标经过自动展开」
    const sx = Math.max(wa.x + 6, Math.min(wa.x + wa.width - w - 6, entry.anchorPos.x));
    const sy = Math.max(wa.y + 6, Math.min(wa.y + wa.height - (entry.collapsed ? TITLE_COLLAPSED_HEIGHT : h) - 6, entry.anchorPos.y));
    target = {
      x: sx,
      y: sy,
      width: w,
      height: entry.collapsed ? TITLE_COLLAPSED_HEIGHT : h,
    };
  }

  if (target) {
    const cur = entry.win.getBounds();
    const changed =
      cur.x !== target.x || cur.y !== target.y || cur.width !== target.width || cur.height !== target.height;
    if (changed) {
      entry.win.setBounds(target, false);
    }
  }
  sendStickyState(entry);
}

/** 主进程统一鼠标悬停轮询（带 220ms 离场防抖 + 14px 安全缓冲区，从数学上根治闪屏抽搐） */
function ensureHoverPoller() {
  if (hoverPollTimer) return;
  hoverPollTimer = setInterval(() => {
    let anyNeedsWatch = false;
    const pt = screen.getCursorScreenPoint();
    const now = Date.now();

    for (const entry of stickyEntries.values()) {
      if (entry.win.isDestroyed()) continue;

      // 看门狗：若渲染层因失焦/跨屏意外丢失 pointerup，自动安全解除拖拽/缩放锁，彻底杜绝卡死
      if (entry.dragging && entry.lastInteractionAt && now - entry.lastInteractionAt > 750) {
        handleStickyDragEnd(entry.noteId);
      }
      if (entry.resizing && entry.lastInteractionAt && now - entry.lastInteractionAt > 750) {
        handleStickyResizeEnd(entry.noteId);
      }

      if (entry.dragging || entry.resizing) {
        anyNeedsWatch = true;
        continue;
      }

      // 贴边吸附时始终支持鼠标靠近展开；非贴边时仅在 hover-expand 模式下自动折叠展开
      const autoCollapsible = Boolean(entry.dockedEdge) || entry.hoverMode === 'hover-expand';
      if (!autoCollapsible) continue;
      anyNeedsWatch = true;

      const b = entry.win.getBounds();
      const pad = entry.collapsed ? 4 : 16; // 展开态加大缓冲区防止边缘抖动
      const inside =
        pt.x >= b.x - pad &&
        pt.x <= b.x + b.width + pad &&
        pt.y >= b.y - pad &&
        pt.y <= b.y + b.height + pad;

      if (inside) {
        entry.leaveSince = null;
        if (entry.collapsed) {
          syncStickyGeometry(entry, false);
        }
      } else if (!entry.collapsed) {
        if (entry.leaveSince === null) {
          entry.leaveSince = now;
        } else if (now - entry.leaveSince >= 260) {
          entry.leaveSince = null;
          syncStickyGeometry(entry, true);
        }
      }
    }

    if (!anyNeedsWatch && hoverPollTimer) {
      clearInterval(hoverPollTimer);
      hoverPollTimer = null;
    }
  }, 85);
}

function unlockAllClickThroughStickies() {
  for (const entry of stickyEntries.values()) {
    if (entry.win.isDestroyed()) continue;
    if (entry.clickThrough) {
      entry.clickThrough = false;
      entry.win.setIgnoreMouseEvents(false);
      sendStickyState(entry);
    }
  }
}

function createStickyDesktopWindow(url, opts = {}) {
  const noteId = opts.noteId || url;
  const existing = stickyEntries.get(noteId);
  if (existing && !existing.win.isDestroyed()) {
    if (existing.clickThrough) {
      existing.clickThrough = false;
      existing.win.setIgnoreMouseEvents(false);
    }
    if (existing.collapsed) {
      syncStickyGeometry(existing, false);
    }
    existing.win.show();
    existing.win.focus();
    return;
  }

  const width = Math.max(MIN_STICKY_W, Math.min(MAX_STICKY_W, Math.round(opts.width || 344)));
  const height = Math.max(MIN_STICKY_H, Math.min(MAX_STICKY_H, Math.round(opts.height || 276)));
  const primaryWa = screen.getPrimaryDisplay().workArea;
  const cascade = (stickyEntries.size % 5) * 32;
  const x =
    typeof opts.x === 'number'
      ? Math.round(opts.x)
      : Math.max(primaryWa.x + 24, primaryWa.x + primaryWa.width - width - 36 - cascade);
  const y =
    typeof opts.y === 'number'
      ? Math.round(opts.y)
      : primaryWa.y + 76 + cascade;
  const opacity = typeof opts.opacity === 'number' ? Math.max(0.45, Math.min(1, opts.opacity)) : 0.96;

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 26,
    minHeight: 26,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false, // 固定平滑渲染消除 Windows 透明窗边框闪烁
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
    anchorPos: { x, y },
    dockedEdge: opts.dockedEdge ?? null,
    autoDock: opts.autoDock !== false,
    hoverMode: opts.hoverMode === 'hover-expand' ? 'hover-expand' : 'always-open',
    collapsed: false,
    opacity,
    clickThrough: false,
    dragging: false,
    dragOffset: null,
    resizing: false,
    resizeState: null,
    lastInteractionAt: 0,
    leaveSince: null,
    lastOverlapTargetId: null,
  };
  stickyEntries.set(noteId, entry);

  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    if (entry.dockedEdge) {
      syncStickyGeometry(entry, true);
      ensureHoverPoller();
    } else if (entry.hoverMode === 'hover-expand') {
      syncStickyGeometry(entry, false);
      ensureHoverPoller();
    } else {
      sendStickyState(entry);
    }
  });

  win.on('closed', () => {
    if (entry.lastOverlapTargetId) {
      const t = stickyEntries.get(entry.lastOverlapTargetId);
      if (t && !t.win.isDestroyed()) sendStickyState(t, { mergeHover: false });
    }
    stickyEntries.delete(noteId);
    if (!isQuitting) schedulePersistDesktopState();
  });

  schedulePersistDesktopState();
}

/** 自定义精准拖动开始 / 移动 / 松手（完全替代不稳定的系统 drag，零抖动不吞双击） */
function handleStickyDragStart(noteId) {
  const entry = stickyEntries.get(noteId);
  if (!entry || entry.win.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const cur = entry.win.getBounds();

  // 如果当前处于贴边或收起态，开始拖动瞬间立即还原为完整尺寸并把光标保持在顶栏
  if (entry.collapsed || entry.dockedEdge) {
    entry.dockedEdge = null;
    entry.collapsed = false;
    const nx = Math.round(cursor.x - entry.expandedSize.width / 2);
    const ny = Math.round(cursor.y - 20);
    entry.anchorPos = { x: nx, y: ny };
    entry.win.setBounds({ x: nx, y: ny, width: entry.expandedSize.width, height: entry.expandedSize.height }, false);
    sendStickyState(entry);
    entry.dragOffset = { dx: cursor.x - nx, dy: cursor.y - ny };
  } else {
    entry.dragOffset = { dx: cursor.x - cur.x, dy: cursor.y - cur.y };
  }

  entry.dragging = true;
  entry.lastInteractionAt = Date.now();
  entry.leaveSince = null;
  ensureHoverPoller();
}

function handleStickyDragMove(noteId) {
  const entry = stickyEntries.get(noteId);
  if (!entry || !entry.dragging || !entry.dragOffset || entry.win.isDestroyed()) return;
  entry.lastInteractionAt = Date.now();
  const cursor = screen.getCursorScreenPoint();
  const nx = Math.round(cursor.x - entry.dragOffset.dx);
  const ny = Math.round(cursor.y - entry.dragOffset.dy);
  entry.anchorPos = { x: nx, y: ny };
  entry.win.setPosition(nx, ny, false);

  // 实时检测与其他桌面便签的重叠合并预览
  const myBounds = { x: nx, y: ny, width: entry.expandedSize.width, height: entry.expandedSize.height };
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
      const prev = stickyEntries.get(entry.lastOverlapTargetId);
      if (prev && !prev.win.isDestroyed()) sendStickyState(prev, { mergeHover: false });
    }
    if (bestTargetId) {
      const next = stickyEntries.get(bestTargetId);
      if (next && !next.win.isDestroyed()) sendStickyState(next, { mergeHover: true });
    }
    entry.lastOverlapTargetId = bestTargetId;
  }
}

function handleStickyDragEnd(noteId) {
  const entry = stickyEntries.get(noteId);
  if (!entry || !entry.dragging || entry.win.isDestroyed()) return;
  entry.dragging = false;
  entry.dragOffset = null;

  // 1) 优先处理两便签拖拽合并
  if (entry.lastOverlapTargetId) {
    const targetId = entry.lastOverlapTargetId;
    entry.lastOverlapTargetId = null;
    const target = stickyEntries.get(targetId);
    if (target && !target.win.isDestroyed()) {
      sendStickyState(target, { mergeHover: false });
      target.win.webContents.send('nub:sticky-merge', { sourceId: noteId, targetId });
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('nub:sticky-merge', { sourceId: noteId, targetId });
      }
      setTimeout(() => {
        if (!entry.win.isDestroyed()) entry.win.close();
      }, 120);
      return;
    }
  }

  // 2) 开启了边缘自动吸附隐藏时，检测 Windows 上下左右四条屏幕边缘
  const b = entry.win.getBounds();
  entry.anchorPos = { x: b.x, y: b.y };

  if (entry.autoDock) {
    const wa = screen.getDisplayMatching(b).workArea;
    const THRESH = 20;
    let edge = null;
    if (b.x <= wa.x + THRESH) edge = 'left';
    else if (b.x + b.width >= wa.x + wa.width - THRESH) edge = 'right';
    else if (b.y <= wa.y + THRESH) edge = 'top';
    else if (b.y + b.height >= wa.y + wa.height - THRESH) edge = 'bottom';

    if (edge) {
      entry.dockedEdge = edge;
      // 吸附就位但保持展开直到鼠标移开后由统一防抖轮询平滑收起（绝不松手瞬间抽搐！）
      syncStickyGeometry(entry, false);
      ensureHoverPoller();
      schedulePersistDesktopState();
      return;
    }
  }

  entry.dockedEdge = null;
  if (entry.hoverMode === 'hover-expand') {
    ensureHoverPoller();
  }
  sendStickyState(entry);
  schedulePersistDesktopState();
}

/** 八向自由拉伸缩放开始 / 移动 / 松手（支持任意四边与四角平滑拖拽缩放并记住尺寸，零闪白边） */
function handleStickyResizeStart(noteId, edge) {
  const entry = stickyEntries.get(noteId);
  if (!entry || entry.win.isDestroyed() || entry.collapsed) return;
  const cursor = screen.getCursorScreenPoint();
  const b = entry.win.getBounds();
  entry.resizing = true;
  entry.lastInteractionAt = Date.now();
  entry.leaveSince = null;
  entry.resizeState = {
    edge: String(edge || 'se'),
    startCursorX: cursor.x,
    startCursorY: cursor.y,
    startX: b.x,
    startY: b.y,
    startW: b.width,
    startH: b.height,
  };
  ensureHoverPoller();
}

function handleStickyResizeMove(noteId) {
  const entry = stickyEntries.get(noteId);
  if (!entry || !entry.resizing || !entry.resizeState || entry.win.isDestroyed()) return;
  entry.lastInteractionAt = Date.now();
  const cursor = screen.getCursorScreenPoint();
  const st = entry.resizeState;
  const dx = cursor.x - st.startCursorX;
  const dy = cursor.y - st.startCursorY;

  let nx = st.startX;
  let ny = st.startY;
  let nw = st.startW;
  let nh = st.startH;

  if (st.edge.includes('e')) {
    nw = Math.max(MIN_STICKY_W, Math.min(MAX_STICKY_W, st.startW + dx));
  }
  if (st.edge.includes('s')) {
    nh = Math.max(MIN_STICKY_H, Math.min(MAX_STICKY_H, st.startH + dy));
  }
  if (st.edge.includes('w')) {
    const targetW = Math.max(MIN_STICKY_W, Math.min(MAX_STICKY_W, st.startW - dx));
    nx = st.startX + (st.startW - targetW);
    nw = targetW;
  }
  if (st.edge.includes('n')) {
    const targetH = Math.max(MIN_STICKY_H, Math.min(MAX_STICKY_H, st.startH - dy));
    ny = st.startY + (st.startH - targetH);
    nh = targetH;
  }

  nx = Math.round(nx);
  ny = Math.round(ny);
  nw = Math.round(nw);
  nh = Math.round(nh);

  entry.anchorPos = { x: nx, y: ny };
  entry.expandedSize = { width: nw, height: nh };
  entry.win.setBounds({ x: nx, y: ny, width: nw, height: nh }, false);
}

function handleStickyResizeEnd(noteId) {
  const entry = stickyEntries.get(noteId);
  if (!entry || !entry.resizing || entry.win.isDestroyed()) return;
  entry.resizing = false;
  entry.resizeState = null;
  const b = entry.win.getBounds();
  entry.anchorPos = { x: b.x, y: b.y };
  entry.expandedSize = {
    width: Math.max(MIN_STICKY_W, Math.min(MAX_STICKY_W, b.width)),
    height: Math.max(MIN_STICKY_H, Math.min(MAX_STICKY_H, b.height)),
  };
  sendStickyState(entry);
  schedulePersistDesktopState();
}

function restoreSavedStickyWindows() {
  if (!desktopState.restoreStickies || !Array.isArray(desktopState.stickies) || desktopState.stickies.length === 0) {
    return;
  }
  const origin = getAppOrigin();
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
      autoDock: st.autoDock !== false,
      hoverMode: st.hoverMode ?? 'always-open',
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
        label: '独立极速记录 (Alt + Space)',
        click: () => toggleCaptureWindow(),
      },
      {
        label: '显示所有桌面便签',
        click: () => {
          for (const entry of stickyEntries.values()) {
            if (!entry.win.isDestroyed()) {
              if (entry.collapsed) syncStickyGeometry(entry, false);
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

    // 预热独立的透明 Alt+Space 搜索框（隐藏状态，首次按 Alt+Space 毫秒级弹出且绝不带出主软件背景）
    setTimeout(() => ensureCaptureWindow(), 500);
    setTimeout(() => restoreSavedStickyWindows(), 750);

    // 全局 Alt+Space：只呼出独立的透明搜索框（带站立的 Nub 字母 N 机器人），绝不唤醒主窗口！
    globalShortcut.register('Alt+Space', () => {
      toggleCaptureWindow();
    });

    // 全局 Alt+Shift+L 一键解除所有便签穿透锁定
    globalShortcut.register('Alt+Shift+L', () => {
      unlockAllClickThroughStickies();
    });

    // ===== 独立搜索窗 IPC =====
    ipcMain.on('nub:toggle-capture', () => toggleCaptureWindow());
    ipcMain.on('nub:hide-capture', () => {
      if (captureWin && !captureWin.isDestroyed()) captureWin.hide();
    });
    ipcMain.on('nub:resize-capture', (_ev, { width, height }) => {
      if (!captureWin || captureWin.isDestroyed()) return;
      const cur = captureWin.getBounds();
      const nw = Math.max(540, Math.min(880, Math.round(width || cur.width)));
      const nh = Math.max(200, Math.min(720, Math.round(height || cur.height)));
      if (Math.abs(cur.width - nw) > 2 || Math.abs(cur.height - nh) > 2) {
        const wa = screen.getDisplayMatching(cur).workArea;
        const nx = Math.round(wa.x + (wa.width - nw) / 2);
        captureWin.setBounds({ x: nx, y: cur.y, width: nw, height: nh }, false);
      }
    });

    // ===== 桌面便签 IPC =====
    ipcMain.on('nub:open-sticky', (_ev, payload) => {
      createStickyDesktopWindow(payload.url, payload.opts);
    });
    ipcMain.on('nub:sticky-drag-start', (_ev, { noteId }) => handleStickyDragStart(noteId));
    ipcMain.on('nub:sticky-drag-move', (_ev, { noteId }) => handleStickyDragMove(noteId));
    ipcMain.on('nub:sticky-drag-end', (_ev, { noteId }) => handleStickyDragEnd(noteId));
    ipcMain.on('nub:sticky-resize-start', (_ev, { noteId, edge }) => handleStickyResizeStart(noteId, edge));
    ipcMain.on('nub:sticky-resize-move', (_ev, { noteId }) => handleStickyResizeMove(noteId));
    ipcMain.on('nub:sticky-resize-end', (_ev, { noteId }) => handleStickyResizeEnd(noteId));

    ipcMain.on('nub:sticky-auto-dock', (_ev, { noteId, enabled }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      entry.autoDock = Boolean(enabled);
      if (!entry.autoDock && entry.dockedEdge) {
        entry.dockedEdge = null;
        syncStickyGeometry(entry, false);
      } else {
        sendStickyState(entry);
      }
      schedulePersistDesktopState();
    });

    ipcMain.on('nub:sticky-hover-mode', (_ev, { noteId, mode }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      entry.hoverMode = mode === 'hover-expand' ? 'hover-expand' : 'always-open';
      if (entry.hoverMode === 'always-open' && !entry.dockedEdge) {
        syncStickyGeometry(entry, false);
      } else {
        if (entry.hoverMode === 'hover-expand') ensureHoverPoller();
        sendStickyState(entry);
      }
      schedulePersistDesktopState();
    });

    ipcMain.on('nub:dock-sticky', (_ev, { noteId, edge }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      entry.dockedEdge = edge || null;
      if (entry.dockedEdge) {
        syncStickyGeometry(entry, true);
        ensureHoverPoller();
      } else {
        syncStickyGeometry(entry, false);
      }
      schedulePersistDesktopState();
    });

    ipcMain.on('nub:opacity-sticky', (_ev, { noteId, opacity }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      const val = Math.max(0.45, Math.min(1, Number(opacity) || 0.96));
      entry.opacity = val;
      entry.win.setOpacity(val);
      sendStickyState(entry);
      schedulePersistDesktopState();
    });

    ipcMain.on('nub:clickthrough-sticky', (_ev, { noteId, locked }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      entry.clickThrough = Boolean(locked);
      entry.win.setIgnoreMouseEvents(entry.clickThrough, { forward: true });
      sendStickyState(entry);
    });

    ipcMain.on('nub:close-sticky', (_ev, { noteId }) => {
      const entry = stickyEntries.get(noteId);
      if (entry && !entry.win.isDestroyed()) entry.win.close();
    });

    // ===== 主窗口首次关闭弹窗决议 IPC =====
    ipcMain.on('nub:request-main-close', () => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.close();
    });
    ipcMain.on('nub:resolve-close-action', (_ev, { action, remember }) => {
      if (remember && (action === 'tray' || action === 'quit')) {
        desktopState.closeBehavior = action;
        persistDesktopStateNow();
      }
      if (action === 'tray') {
        if (mainWin && !mainWin.isDestroyed()) mainWin.hide();
      } else {
        persistDesktopStateNow();
        isQuitting = true;
        app.quit();
      }
    });

    // ===== 客户端设置与更新检查 IPC =====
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
        closeBehavior: desktopState.closeBehavior,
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

    ipcMain.handle('nub:set-close-behavior', (_ev, behavior) => {
      if (behavior === 'ask' || behavior === 'tray' || behavior === 'quit') {
        desktopState.closeBehavior = behavior;
        persistDesktopStateNow();
        return { ok: true, closeBehavior: desktopState.closeBehavior };
      }
      return { ok: false };
    });

    ipcMain.handle('nub:check-updates', async () => {
      const currentVersion = app.getVersion();
      try {
        const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nub-Desktop' },
        });
        if (!res.ok) {
          return {
            currentVersion,
            latestVersion: currentVersion,
            hasUpdate: false,
            releaseUrl: `https://github.com/${GITHUB_REPO}/releases`,
          };
        }
        const data = await res.json();
        const tag = String(data.tag_name || '').replace(/^v/i, '') || currentVersion;
        const exeAsset = Array.isArray(data.assets)
          ? data.assets.find((a) => String(a.name || '').toLowerCase().endsWith('.exe'))
          : null;
        return {
          currentVersion,
          latestVersion: tag,
          hasUpdate: compareSemver(tag, currentVersion) > 0,
          downloadUrl: exeAsset?.browser_download_url || '',
          releaseUrl: data.html_url || `https://github.com/${GITHUB_REPO}/releases`,
          releaseNotes: typeof data.body === 'string' ? data.body : '',
        };
      } catch (err) {
        return { currentVersion, error: `检查更新失败：${err?.message || err}` };
      }
    });

    // ===== 软件内一键下载并自动静默覆盖安装替换新版本 =====
    ipcMain.handle('nub:download-and-install-update', async (_ev, opts = {}) => {
      const sendProgress = (payload) => {
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('nub:update-progress', payload);
        }
      };

      try {
        let downloadUrl = opts?.downloadUrl || '';
        let latestVersion = String(opts?.latestVersion || '').replace(/^v/i, '');

        if (!downloadUrl) {
          sendProgress({ phase: 'checking', percent: 0, message: '正在获取最新版本…' });
          const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nub-Desktop' },
          });
          if (!res.ok) throw new Error(`获取版本信息失败 (${res.status})`);
          const data = await res.json();
          latestVersion = String(data.tag_name || '').replace(/^v/i, '') || app.getVersion();
          const exeAsset = Array.isArray(data.assets)
            ? data.assets.find((a) => String(a.name || '').toLowerCase().endsWith('.exe'))
            : null;
          if (compareSemver(latestVersion, app.getVersion()) <= 0) {
            sendProgress({ phase: 'up-to-date', percent: 100, message: `当前已是最新版本 v${app.getVersion()}` });
            return { ok: true, upToDate: true, currentVersion: app.getVersion(), latestVersion };
          }
          if (!exeAsset?.browser_download_url) {
            throw new Error('最新版本未找到 Windows 安装包 (.exe)');
          }
          downloadUrl = exeAsset.browser_download_url;
        }

        const safeVer = (latestVersion || 'latest').replace(/[^0-9A-Za-z._-]/g, '');
        const tempDir = app.getPath('temp');
        const installerPath = path.join(tempDir, `Nub-Setup-${safeVer}.exe`);

        sendProgress({ phase: 'downloading', percent: 0, message: `正在下载 v${safeVer}…` });
        const dlRes = await fetch(downloadUrl, {
          headers: { 'User-Agent': 'Nub-Desktop' },
          redirect: 'follow',
        });
        if (!dlRes.ok || !dlRes.body) {
          throw new Error(`下载安装包失败 (HTTP ${dlRes.status})`);
        }

        const totalBytes = Number(dlRes.headers.get('content-length') || 0);
        const ws = fs.createWriteStream(installerPath);
        const reader = dlRes.body.getReader();
        let receivedBytes = 0;
        let lastEmitAt = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            ws.write(Buffer.from(value));
            receivedBytes += value.byteLength;
            const now = Date.now();
            if (now - lastEmitAt >= 120) {
              lastEmitAt = now;
              const percent = totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 50;
              sendProgress({
                phase: 'downloading',
                percent,
                receivedBytes,
                totalBytes,
                message: `正在下载 v${safeVer} (${percent}%)`,
              });
            }
          }
        }
        await new Promise((resolve, reject) => {
          ws.on('finish', resolve);
          ws.on('error', reject);
          ws.end();
        });

        const stat = fs.statSync(installerPath);
        if (stat.size < 1024 * 1024) {
          throw new Error('安装包下载不完整，请重试');
        }

        sendProgress({ phase: 'installing', percent: 100, message: '下载完成，正在自动安装替换并重启…' });

        // 仅在正式安装版客户端执行自动覆盖替换重启；未打包开发模式提示安装包路径
        if (!app.isPackaged) {
          return {
            ok: true,
            devSkippedInstall: true,
            installerPath,
            message: `开发模式已下载安装包至 ${installerPath}`,
          };
        }

        // 编写 Windows 后台静默更新替换脚本：等待旧进程释放锁 -> NSIS /S 自动覆盖当前安装目录 -> 自动拉起新版 -> 自清理
        const currentExe = process.execPath;
        const installDir = path.dirname(currentExe);
        const batPath = path.join(tempDir, `nub-auto-update-${Date.now()}.cmd`);
        const batContent = [
          '@echo off',
          'chcp 65001 >nul',
          'timeout /t 2 /nobreak >nul',
          `start "" /wait "${installerPath}" /S /D=${installDir}`,
          'timeout /t 1 /nobreak >nul',
          `start "" "${currentExe}"`,
          `del /f /q "${installerPath}" >nul 2>&1`,
          'del /f /q "%~f0" >nul 2>&1',
        ].join('\r\n');
        fs.writeFileSync(batPath, batContent, 'utf-8');

        const updater = spawn('cmd.exe', ['/c', batPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        updater.unref();

        // 延迟 350ms 返回 IPC 后优雅退出旧版进程，由后台更新器完成无缝静默替换并重启新版
        setTimeout(() => {
          persistDesktopStateNow();
          isQuitting = true;
          app.quit();
        }, 350);

        return { ok: true, installing: true, latestVersion: safeVer };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sendProgress({ phase: 'error', percent: 0, message: `自动更新失败：${msg}` });
        return { ok: false, error: msg };
      }
    });
  });

  app.on('before-quit', () => {
    persistDesktopStateNow();
    isQuitting = true;
    if (hoverPollTimer) clearInterval(hoverPollTimer);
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
