/**
 * 双程进出场动画 Hook
 * 确保弹窗、右侧抽屉、Alt+Space 浮窗与右键菜单在关闭时不会生硬消失，
 * 而是平滑播放关闭动画后再卸载 DOM。
 */
import { useEffect, useState } from 'react';

export function useAnimatedPresence(open: boolean, exitDurationMs = 210): {
  mounted: boolean;
  state: 'enter' | 'exit';
} {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<'enter' | 'exit'>(open ? 'enter' : 'exit');

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState('enter');
      return;
    }
    if (!mounted) return;
    setState('exit');
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitDurationMs]);

  return { mounted, state };
}
