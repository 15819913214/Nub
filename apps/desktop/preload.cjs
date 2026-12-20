/**
 * Nub Electron Preload 安全桥接脚本（CommonJS 兼容 Electron Sandbox）
 * 暴露给前端渲染进程的原生 Windows 桌面能力：
 * 1. 独立透明悬浮 Alt+Space 搜索窗（绝不连带呼出主窗口背景）
 * 2. 丝滑无闪屏 Windows 桌面 3A 便签（精准自定义拖拽、四边自动吸附开关、鼠标经过自动展开/常开、透明度、穿透锁定）
 * 3. 主窗口首次点 × 关闭询问（隐藏到系统托盘 / 直接退出）与设置页配置
 * 4. 开机自启、重启自动恢复桌面便签 & GitHub Releases 版本检查
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nubDesktop', {
  isNative: true,
  platform: process.platform,

  // ===== 独立 Alt+Space 悬浮搜索窗 =====
  toggleCaptureWindow: () => ipcRenderer.send('nub:toggle-capture'),
  hideCaptureWindow: () => ipcRenderer.send('nub:hide-capture'),
  resizeCaptureWindow: (width, height) => ipcRenderer.send('nub:resize-capture', { width, height }),
  onCaptureFocus: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('nub:capture-focus', handler);
    return () => ipcRenderer.removeListener('nub:capture-focus', handler);
  },

  // ===== Windows 独立桌面便签窗口 =====
  openStickyWindow: (url, opts) => ipcRenderer.send('nub:open-sticky', { url, opts }),
  startStickyDrag: (noteId) => ipcRenderer.send('nub:sticky-drag-start', { noteId }),
  moveStickyDrag: (noteId) => ipcRenderer.send('nub:sticky-drag-move', { noteId }),
  endStickyDrag: (noteId) => ipcRenderer.send('nub:sticky-drag-end', { noteId }),
  startStickyResize: (noteId, edge) => ipcRenderer.send('nub:sticky-resize-start', { noteId, edge }),
  moveStickyResize: (noteId) => ipcRenderer.send('nub:sticky-resize-move', { noteId }),
  endStickyResize: (noteId) => ipcRenderer.send('nub:sticky-resize-end', { noteId }),
  setStickyAutoDock: (noteId, enabled) => ipcRenderer.send('nub:sticky-auto-dock', { noteId, enabled: Boolean(enabled) }),
  setStickyHoverMode: (noteId, mode) => ipcRenderer.send('nub:sticky-hover-mode', { noteId, mode }),
  setStickyTitle: (noteId, title) => ipcRenderer.send('nub:sticky-title', { noteId, title: String(title || '') }),
  expandStickyTemporarily: (noteId) => ipcRenderer.send('nub:sticky-expand', { noteId }),
  dockStickyWindow: (noteId, edge) => ipcRenderer.send('nub:dock-sticky', { noteId, edge }),
  setStickyOpacity: (noteId, opacity) => ipcRenderer.send('nub:opacity-sticky', { noteId, opacity }),
  setStickyClickThrough: (noteId, locked) => ipcRenderer.send('nub:clickthrough-sticky', { noteId, locked }),
  closeStickyWindow: (noteId) => ipcRenderer.send('nub:close-sticky', { noteId }),
  onStickyState: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('nub:sticky-state', handler);
    return () => ipcRenderer.removeListener('nub:sticky-state', handler);
  },
  onStickyMergeRequest: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('nub:sticky-merge', handler);
    return () => ipcRenderer.removeListener('nub:sticky-merge', handler);
  },

  // ===== 主窗口首次关闭询问（隐藏至托盘 vs 退出）=====
  requestMainClose: () => ipcRenderer.send('nub:request-main-close'),
  onCloseConfirmRequest: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('nub:request-close-dialog', handler);
    return () => ipcRenderer.removeListener('nub:request-close-dialog', handler);
  },
  resolveCloseAction: (action, remember) =>
    ipcRenderer.send('nub:resolve-close-action', { action, remember: Boolean(remember) }),

  // ===== 客户端设置与检查更新 =====
  getDesktopSettings: () => ipcRenderer.invoke('nub:get-desktop-settings'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('nub:set-auto-launch', Boolean(enabled)),
  setRestoreStickies: (enabled) => ipcRenderer.invoke('nub:set-restore-stickies', Boolean(enabled)),
  setCloseBehavior: (behavior) => ipcRenderer.invoke('nub:set-close-behavior', behavior),
  checkForUpdates: () => ipcRenderer.invoke('nub:check-updates'),
  downloadAndInstallUpdate: (opts) => ipcRenderer.invoke('nub:download-and-install-update', opts),
  onUpdateAvailable: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('nub:update-available', handler);
    return () => ipcRenderer.removeListener('nub:update-available', handler);
  },
  onUpdateProgress: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('nub:update-progress', handler);
    return () => ipcRenderer.removeListener('nub:update-progress', handler);
  },
});
