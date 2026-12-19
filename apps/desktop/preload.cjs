/**
 * Nub Electron Preload 安全桥接脚本（CommonJS 兼容 Electron Sandbox）
 * 暴露给前端渲染进程的原生 Windows 桌面能力：
 * - 创建真正悬浮于 Windows 桌面的无边框置顶 3A 任务便签与桌面日历窗口
 * - 贴 Windows 屏幕边缘自动隐藏 & 悬浮滑出展开
 * - 便签透明度实时调节 & 点击穿透只读锁定模式（Alt+Shift+L 全局解锁）
 * - 多便签窗口拖拽重叠合并事件同步
 * - 客户端开机自启、重启自动恢复上次桌面便签 & GitHub Releases 版本检查
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nubDesktop', {
  isNative: true,
  platform: process.platform,
  openStickyWindow: (url, opts) => {
    ipcRenderer.send('nub:open-sticky', { url, opts });
  },
  dockStickyWindow: (noteId, edge) => {
    ipcRenderer.send('nub:dock-sticky', { noteId, edge });
  },
  setStickyPeek: (noteId, expanded) => {
    ipcRenderer.send('nub:peek-sticky', { noteId, expanded });
  },
  setStickyOpacity: (noteId, opacity) => {
    ipcRenderer.send('nub:opacity-sticky', { noteId, opacity });
  },
  setStickyClickThrough: (noteId, locked) => {
    ipcRenderer.send('nub:clickthrough-sticky', { noteId, locked });
  },
  closeStickyWindow: (noteId) => {
    ipcRenderer.send('nub:close-sticky', { noteId });
  },
  getDesktopSettings: () => ipcRenderer.invoke('nub:get-desktop-settings'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('nub:set-auto-launch', Boolean(enabled)),
  setRestoreStickies: (enabled) => ipcRenderer.invoke('nub:set-restore-stickies', Boolean(enabled)),
  checkForUpdates: () => ipcRenderer.invoke('nub:check-updates'),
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
});
