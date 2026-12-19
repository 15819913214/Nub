/**
 * Nub Electron Preload 安全桥接脚本
 * 暴露给前端渲染进程的原生 Windows 桌面能力：
 * - 创建真正悬浮于 Windows 桌面的无边框置顶 3A 任务便签与桌面日历窗口
 * - 贴 Windows 屏幕边缘自动隐藏 & 悬浮滑出展开
 * - 多便签窗口拖拽重叠合并事件同步
 */
import { contextBridge, ipcRenderer } from 'electron';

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
  closeStickyWindow: (noteId) => {
    ipcRenderer.send('nub:close-sticky', { noteId });
  },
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
