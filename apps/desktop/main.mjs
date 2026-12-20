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
  net,
  screen,
} from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDevOverride = Boolean(process.env.NUB_APP_URL);
const GITHUB_REPO = '15819913214/Nub';
const PAGES_MANIFEST_URL = 'https://15819913214.github.io/Nub/latest.json';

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
        title: entry.title,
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
    thickFrame: false,
    roundedCorners: false,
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

  // 客户端启动后后台静默检测一次更新，发现新版立即推送到主界面顶栏提示一键更新
  mainWin.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      if (!mainWin || mainWin.isDestroyed()) return;
      try {
        const info = await checkLatestReleaseInfo();
        if (info.hasUpdate && info.downloadUrl && mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('nub:update-available', info);
        }
      } catch {
        // 静默忽略后台检测网络波动
      }
    }, 2400);
  });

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
// 3. 零闪屏、无灰白边、四边吸附、便签间磁吸对齐与八向自由缩放 Windows 桌面便签管理器
// ============================================================================
const STRIP_WIDTH_VERTICAL = 40; // 停靠在屏幕左/右侧时的宽度，保证竖排中文标题完整清晰
const STRIP_HEIGHT_HORIZONTAL = 38; // 停靠在屏幕顶/底部时的高度，保证横排标题完整清晰
const TITLE_COLLAPSED_HEIGHT = 42;
const MIN_STICKY_W = 260;
const MIN_STICKY_H = 180;
const MAX_STICKY_W = 1040;
const MAX_STICKY_H = 860;
const STICKY_SNAP_GAP = 8; // 便签与便签靠近时的舒适边缘间距吸附
const STICKY_SNAP_DIST = 18; // 便签边缘磁吸感应距离

/** 按视觉宽/高单位估算标题所需像素，确保侧边停靠耳完整显示全部字符不被截半 */
function calcTitleVisualUnits(title) {
  const text = String(title || '').trim() || '便签';
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 255 ? 1.05 : 0.64;
  }
  return Math.max(2, units);
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/** 带超时的 Electron net.fetch（自动继承 Windows 系统代理与 TLS 证书栈） */
async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await net.fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 三路高可用最新版本探测（支持本地测试源 -> GitHub Pages 清单 -> GitHub API -> Releases 重定向） */
async function checkLatestReleaseInfo() {
  const currentVersion = app.getVersion();
  const customManifestUrl = process.env.NUB_UPDATE_MANIFEST_URL || '';
  const errors = [];

  // 0) 环境变量自定义清单（用于本地全流程更新实测或企业内网私有源）
  if (customManifestUrl) {
    try {
      const res = await fetchWithTimeout(customManifestUrl, { cache: 'no-store' }, 8000);
      if (res.ok) {
        const data = await res.json();
        const latestVersion = String(data.version || data.tag || '').replace(/^v/i, '') || currentVersion;
        return {
          currentVersion,
          latestVersion,
          hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
          downloadUrl: String(data.downloadUrl || ''),
          releaseUrl: String(data.releaseUrl || `https://github.com/${GITHUB_REPO}/releases`),
          releaseNotes: String(data.notes || ''),
          source: 'custom',
        };
      }
      errors.push(`manifest HTTP ${res.status}`);
    } catch (err) {
      errors.push(`manifest: ${err?.message || err}`);
    }
  }

  // 1) 首选 GitHub Pages 静态版本清单（零 API 速率限制、国内访问更稳定）
  try {
    const res = await fetchWithTimeout(
      `${PAGES_MANIFEST_URL}?t=${Date.now()}`,
      { headers: { 'User-Agent': 'Nub-Desktop' }, cache: 'no-store' },
      9000
    );
    if (res.ok) {
      const data = await res.json();
      const latestVersion = String(data.version || data.tag || '').replace(/^v/i, '');
      if (latestVersion && data.downloadUrl) {
        return {
          currentVersion,
          latestVersion,
          hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
          downloadUrl: String(data.downloadUrl),
          releaseUrl: String(data.releaseUrl || `https://github.com/${GITHUB_REPO}/releases/tag/v${latestVersion}`),
          releaseNotes: String(data.notes || ''),
          source: 'pages',
        };
      }
    }
  } catch (err) {
    errors.push(`pages: ${err?.message || err}`);
  }

  // 2) 次选 GitHub Releases API
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nub-Desktop' } },
      10000
    );
    if (res.ok) {
      const data = await res.json();
      const tag = String(data.tag_name || '').replace(/^v/i, '') || currentVersion;
      const exeAsset = Array.isArray(data.assets)
        ? data.assets.find((a) => String(a.name || '').toLowerCase().endsWith('.exe'))
        : null;
      return {
        currentVersion,
        latestVersion: tag,
        hasUpdate: compareSemver(tag, currentVersion) > 0,
        downloadUrl: exeAsset?.browser_download_url || `https://github.com/${GITHUB_REPO}/releases/download/v${tag}/Nub-Setup-${tag}.exe`,
        releaseUrl: data.html_url || `https://github.com/${GITHUB_REPO}/releases`,
        releaseNotes: typeof data.body === 'string' ? data.body : '',
        source: 'github-api',
      };
    }
    errors.push(`api HTTP ${res.status}`);
  } catch (err) {
    errors.push(`api: ${err?.message || err}`);
  }

  // 3) 兜底解析 https://github.com/<repo>/releases/latest 重定向后的最终 Tag（完全不受 GitHub API 60次/小时 限流）
  try {
    const res = await fetchWithTimeout(
      `https://github.com/${GITHUB_REPO}/releases/latest`,
      { headers: { 'User-Agent': 'Nub-Desktop' }, redirect: 'follow' },
      10000
    );
    const finalUrl = String(res.url || '');
    const m = finalUrl.match(/\/releases\/tag\/v?([0-9]+\.[0-9]+\.[0-9]+)/i);
    if (m && m[1]) {
      const tag = m[1];
      return {
        currentVersion,
        latestVersion: tag,
        hasUpdate: compareSemver(tag, currentVersion) > 0,
        downloadUrl: `https://github.com/${GITHUB_REPO}/releases/download/v${tag}/Nub-Setup-${tag}.exe`,
        releaseUrl: finalUrl,
        releaseNotes: '',
        source: 'github-redirect',
      };
    }
    errors.push(`redirect HTTP ${res.status}`);
  } catch (err) {
    errors.push(`redirect: ${err?.message || err}`);
  }

  return {
    currentVersion,
    latestVersion: currentVersion,
    hasUpdate: false,
    releaseUrl: `https://github.com/${GITHUB_REPO}/releases`,
    error: `检查更新失败，请确认网络或代理连接（${errors.slice(-1)[0] || '网络超时'}）`,
  };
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
    // 贴四边吸附模式（依据便签标题长度动态计算停靠耳尺寸，100% 完整展示标题不截半）
    const titleUnits = calcTitleVisualUnits(entry.title);
    if (entry.collapsed) {
      if (entry.dockedEdge === 'right') {
        const sh = Math.min(Math.min(380, wa.height - 24), Math.max(120, Math.ceil(titleUnits * 18 + 42)));
        const sy = Math.max(wa.y + 8, Math.min(wa.y + wa.height - sh - 8, entry.anchorPos.y));
        target = { x: wa.x + wa.width - STRIP_WIDTH_VERTICAL, y: sy, width: STRIP_WIDTH_VERTICAL, height: sh };
      } else if (entry.dockedEdge === 'left') {
        const sh = Math.min(Math.min(380, wa.height - 24), Math.max(120, Math.ceil(titleUnits * 18 + 42)));
        const sy = Math.max(wa.y + 8, Math.min(wa.y + wa.height - sh - 8, entry.anchorPos.y));
        target = { x: wa.x, y: sy, width: STRIP_WIDTH_VERTICAL, height: sh };
      } else if (entry.dockedEdge === 'top') {
        const sw = Math.min(Math.min(380, wa.width - 24), Math.max(136, Math.ceil(titleUnits * 14 + 48)));
        const sx = Math.max(wa.x + 8, Math.min(wa.x + wa.width - sw - 8, entry.anchorPos.x));
        target = { x: sx, y: wa.y, width: sw, height: STRIP_HEIGHT_HORIZONTAL };
      } else if (entry.dockedEdge === 'bottom') {
        const sw = Math.min(Math.min(380, wa.width - 24), Math.max(136, Math.ceil(titleUnits * 14 + 48)));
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
    thickFrame: false,
    roundedCorners: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false, // 主进程八向精准坐标缩放，彻底消除 Windows 透明窗边框白环与灰边闪烁
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  // 注意：绝不对透明窗口调用 win.setOpacity()，避免 Windows 11 DWM Layered Window 引发头部后层白色圆角残影与灰边；
  // 透明度统一由渲染层卡片 CSS opacity 精确渲染并持久化。
  win.loadURL(url);

  const entry = {
    win,
    noteId,
    title: typeof opts.title === 'string' ? opts.title : '',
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
  const rawX = Math.round(cursor.x - entry.dragOffset.dx);
  const rawY = Math.round(cursor.y - entry.dragOffset.dy);
  const myW = entry.expandedSize.width;
  const myH = entry.expandedSize.height;

  // 1) 先用原始坐标检测是否深度重叠进入两便签合并预览（> 28% 重叠面积）
  const rawBounds = { x: rawX, y: rawY, width: myW, height: myH };
  let bestTargetId = null;
  let bestRatio = 0;
  for (const [otherId, other] of stickyEntries.entries()) {
    if (otherId === noteId || other.win.isDestroyed() || other.collapsed) continue;
    const ratio = computeOverlapRatio(rawBounds, other.win.getBounds());
    if (ratio > 0.28 && ratio > bestRatio) {
      bestRatio = ratio;
      bestTargetId = otherId;
    }
  }

  // 2) 未进入合并重叠态时，实时执行「便签与便签之间边缘互相间距吸附 + 边缘对齐」
  let nx = rawX;
  let ny = rawY;
  if (!bestTargetId) {
    let bestDx = STICKY_SNAP_DIST + 1;
    let snapX = null;
    let bestDy = STICKY_SNAP_DIST + 1;
    let snapY = null;

    for (const [otherId, other] of stickyEntries.entries()) {
      if (otherId === noteId || other.win.isDestroyed() || other.collapsed) continue;
      const ob = other.win.getBounds();

      // Y 方向有投影重叠或邻近（±44px）时，检测水平间距吸附（左贴右+8px / 右贴左-8px）与左右边对齐
      const nearVert = rawY < ob.y + ob.height + 44 && rawY + myH > ob.y - 44;
      if (nearVert) {
        const xCandidates = [
          ob.x + ob.width + STICKY_SNAP_GAP, // 紧贴目标右侧并保持 8px 间距
          ob.x - STICKY_SNAP_GAP - myW,      // 紧贴目标左侧并保持 8px 间距
          ob.x,                              // 左边线对齐
          ob.x + ob.width - myW,             // 右边线对齐
        ];
        for (const cx of xCandidates) {
          const d = Math.abs(rawX - cx);
          if (d <= STICKY_SNAP_DIST && d < bestDx) {
            bestDx = d;
            snapX = cx;
          }
        }
      }

      // X 方向有投影重叠或邻近（±44px）时，检测垂直间距吸附（顶贴底+8px / 底贴顶-8px）与上下边对齐
      const nearHoriz = rawX < ob.x + ob.width + 44 && rawX + myW > ob.x - 44;
      if (nearHoriz) {
        const yCandidates = [
          ob.y + ob.height + STICKY_SNAP_GAP, // 紧贴目标下方并保持 8px 间距
          ob.y - STICKY_SNAP_GAP - myH,       // 紧贴目标上方并保持 8px 间距
          ob.y,                               // 顶边线对齐
          ob.y + ob.height - myH,             // 底边线对齐
        ];
        for (const cy of yCandidates) {
          const d = Math.abs(rawY - cy);
          if (d <= STICKY_SNAP_DIST && d < bestDy) {
            bestDy = d;
            snapY = cy;
          }
        }
      }
    }

    if (snapX !== null) nx = Math.round(snapX);
    if (snapY !== null) ny = Math.round(snapY);
  }

  entry.anchorPos = { x: nx, y: ny };
  entry.win.setPosition(nx, ny, false);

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
      title: st.title || '',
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

    ipcMain.on('nub:sticky-title', (_ev, { noteId, title }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      const clean = String(title || '').trim();
      if (entry.title === clean) return;
      entry.title = clean;
      if (entry.dockedEdge && entry.collapsed) {
        syncStickyGeometry(entry, true);
      }
    });

    ipcMain.on('nub:sticky-expand', (_ev, { noteId }) => {
      const entry = stickyEntries.get(noteId);
      if (!entry || entry.win.isDestroyed()) return;
      if (entry.collapsed) {
        entry.leaveSince = null;
        syncStickyGeometry(entry, false);
      }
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
      // 透明窗口仅通过渲染层 CSS opacity 呈现透明度，不调用 win.setOpacity 彻底杜绝 Windows DWM 白边/灰框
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
      return await checkLatestReleaseInfo();
    });

    // ===== 软件内一键下载并自动静默覆盖安装替换新版本 + 重新打开新版本 =====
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
          const info = await checkLatestReleaseInfo();
          if (info.error) throw new Error(info.error);
          latestVersion = info.latestVersion || app.getVersion();
          if (!info.hasUpdate) {
            sendProgress({ phase: 'up-to-date', percent: 100, message: `当前已是最新版本 v${app.getVersion()}` });
            return { ok: true, upToDate: true, currentVersion: app.getVersion(), latestVersion };
          }
          if (!info.downloadUrl) {
            throw new Error('最新版本未找到 Windows 安装包 (.exe)');
          }
          downloadUrl = info.downloadUrl;
        }

        const safeVer = (latestVersion || 'latest').replace(/[^0-9A-Za-z._-]/g, '');
        const tempDir = app.getPath('temp');
        const partPath = path.join(tempDir, `Nub-Setup-${safeVer}.exe.part`);
        const installerPath = path.join(tempDir, `Nub-Setup-${safeVer}.exe`);
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {
          // 忽略
        }

        sendProgress({ phase: 'downloading', percent: 0, message: `正在下载 v${safeVer}…` });
        // 使用 Electron net.fetch 自动继承 Windows 系统代理和 TLS 栈
        const dlRes = await net.fetch(downloadUrl, {
          headers: { 'User-Agent': 'Nub-Desktop' },
          redirect: 'follow',
        });
        if (!dlRes.ok || !dlRes.body) {
          throw new Error(`下载安装包失败 (HTTP ${dlRes.status})`);
        }

        const totalBytes = Number(dlRes.headers.get('content-length') || 0);
        const ws = fs.createWriteStream(partPath);
        const reader = dlRes.body.getReader();
        let receivedBytes = 0;
        let lastEmitAt = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const buf = Buffer.from(value);
            if (!ws.write(buf)) {
              await once(ws, 'drain');
            }
            receivedBytes += buf.byteLength;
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

        const stat = fs.statSync(partPath);
        const minSize = process.env.NUB_UPDATE_ALLOW_SMALL === '1' ? 1024 : 1024 * 1024;
        if (stat.size < minSize) {
          throw new Error(`安装包下载不完整（仅 ${stat.size} 字节），请重试`);
        }

        // 校验 Windows PE 可执行文件头 "MZ" (0x4D 0x5A)，杜绝将代理错误页误当安装包
        const headBuf = Buffer.alloc(2);
        const fd = fs.openSync(partPath, 'r');
        try {
          fs.readSync(fd, headBuf, 0, 2, 0);
        } finally {
          fs.closeSync(fd);
        }
        if (headBuf[0] !== 0x4d || headBuf[1] !== 0x5a) {
          throw new Error('下载的文件不是有效的 Windows 安装程序，请检查网络或代理设置');
        }

        try {
          if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
        } catch {
          // 忽略
        }
        fs.renameSync(partPath, installerPath);

        sendProgress({ phase: 'installing', percent: 100, message: '下载完成，正在静默替换安装并重新打开…' });

        // 仅在正式安装版（或显式启用测试标志）执行覆盖替换重启；未打包开发模式返回已下载路径
        const forceExecInstall = process.env.NUB_UPDATE_FORCE_EXEC === '1';
        if (!app.isPackaged && !forceExecInstall) {
          return {
            ok: true,
            devSkippedInstall: true,
            installerPath,
            message: `开发模式已下载安装包至 ${installerPath}`,
          };
        }

        // 生成 UTF-8 BOM PowerShell 后台更新器脚本：
        // 1. 精准等待旧主进程 PID 与同安装目录下所有 Nub.exe 彻底释放文件锁（绝不使用会因无 stdin 而报错的 timeout /t）
        // 2. 以 NSIS 官方静默覆盖语法 /S /D=<installDir>（/D= 位于末尾且不带引号）静默替换旧版
        // 3. 安装完成后自动重新拉起新版 Nub.exe 并记录日志至 %TEMP%\nub-updater.log
        const currentExe = process.env.NUB_UPDATE_TARGET_EXE || process.execPath;
        const installDir = path.dirname(currentExe);
        const logPath = path.join(tempDir, 'nub-updater.log');
        const ts = Date.now();
        const psPath = path.join(tempDir, `nub-auto-update-${ts}.ps1`);
        const vbsPath = path.join(tempDir, `nub-auto-update-${ts}.vbs`);
        const escPs = (s) => String(s).replace(/'/g, "''");
        const psScript = [
          `$ErrorActionPreference = 'Continue'`,
          `$logFile = '${escPs(logPath)}'`,
          `function Write-Log($m) { Add-Content -Path $logFile -Value ("[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $m) -Encoding UTF8 }`,
          `$oldPid = ${process.pid}`,
          `$installer = '${escPs(installerPath)}'`,
          `$installDir = '${escPs(installDir)}'`,
          `$targetExe = '${escPs(currentExe)}'`,
          `$vbsFile = '${escPs(vbsPath)}'`,
          `Write-Log "=== Start auto update to v${safeVer} (oldPid=$oldPid) ==="`,
          `Write-Log "Installer: $installer | InstallDir: $installDir"`,
          `# 1. 等待旧主进程与同安装目录进程退出释放 app.asar 锁`,
          `for ($i = 0; $i -lt 45; $i++) {`,
          `  $alive = Get-Process -Id $oldPid -ErrorAction SilentlyContinue`,
          `  if (-not $alive) { break }`,
          `  Start-Sleep -Milliseconds 300`,
          `  if ($i -eq 18) {`,
          `    Write-Log "Force stopping lingering oldPid=$oldPid"`,
          `    Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue`,
          `  }`,
          `}`,
          `$sameDirProcs = Get-CimInstance Win32_Process -Filter "Name='Nub.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($installDir.ToLower()) }`,
          `foreach ($p in $sameDirProcs) {`,
          `  Write-Log "Stopping lingering Nub.exe PID=$($p.ProcessId)"`,
          `  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue`,
          `}`,
          `Start-Sleep -Milliseconds 600`,
          `# 2. 执行 NSIS 静默覆盖安装（/S 区分大小写，/D= 放最后且无引号）`,
          `Write-Log "Launching NSIS installer silently..."`,
          `$argLine = "/S /D=$installDir"`,
          `$proc = Start-Process -FilePath $installer -ArgumentList $argLine -Wait -PassThru`,
          `Write-Log "NSIS installer exited with code=$($proc.ExitCode)"`,
          `Start-Sleep -Milliseconds 900`,
          `# 3. 安装完成后自动重新打开新版本`,
          `if (Test-Path $targetExe) {`,
          `  Write-Log "Relaunching updated app: $targetExe"`,
          `  Start-Process -FilePath $targetExe -WorkingDirectory $installDir`,
          `} else {`,
          `  Write-Log "ERROR: targetExe not found after install: $targetExe"`,
          `}`,
          `Start-Sleep -Milliseconds 600`,
          `Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue`,
          `Remove-Item -LiteralPath $vbsFile -Force -ErrorAction SilentlyContinue`,
          `Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue`,
        ].join('\r\n');
        // 写入 UTF-8 BOM 以确保 Windows PowerShell 5.1 正确解析中文安装路径
        fs.writeFileSync(psPath, '\uFEFF' + psScript, 'utf-8');

        // 关键：Windows 11 上对 cmd.exe/powershell.exe 使用 detached:true 会被剥离控制台并静默秒退；
        // 使用原生 GUI 宿主 wscript.exe 托管隐藏运行 PowerShell（UTF-16LE BOM 兼容任意中文用户名路径），
        // 100% 脱离父进程且零黑框闪烁，在旧版 app.exit(0) 后稳定完成覆盖安装并自动重新打开新版本！
        const sysRoot = process.env.SystemRoot || 'C:\\Windows';
        const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const wscriptExe = path.join(sysRoot, 'System32', 'wscript.exe');
        const escVbs = (s) => '"' + String(s).replace(/"/g, '""') + '"';
        const psCmdLine = `"${psExe}" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${psPath}"`;
        const vbsContent = `CreateObject("WScript.Shell").Run ${escVbs(psCmdLine)}, 0, False\r\n`;
        fs.writeFileSync(vbsPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(vbsContent, 'utf16le')]));

        const updater = spawn(wscriptExe, ['//B', '//Nologo', vbsPath], {
          detached: true,
          stdio: 'ignore',
        });
        updater.unref();

        // 返回 IPC 后立刻优雅释放全部窗口/托盘/本地端口并秒速退出，确保安装器 0 占用直接覆盖
        setTimeout(() => {
          persistDesktopStateNow();
          isQuitting = true;
          try {
            globalShortcut.unregisterAll();
          } catch {
            // 忽略
          }
          try {
            if (tray) {
              tray.destroy();
              tray = null;
            }
          } catch {
            // 忽略
          }
          try {
            if (staticServer) {
              staticServer.close();
              staticServer = null;
            }
          } catch {
            // 忽略
          }
          for (const win of BrowserWindow.getAllWindows()) {
            try {
              if (!win.isDestroyed()) win.destroy();
            } catch {
              // 忽略
            }
          }
          app.exit(0);
        }, 280);

        return { ok: true, installing: true, latestVersion: safeVer, updaterLog: logPath };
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
