/**
 * 独立 Windows 全局 Alt+Space 悬浮搜索框窗口（路由：/widget/capture）
 * 彻底透明无背景、绝不拉起主软件背景，搜索框上方站着 Nub 字母 N 机器人
 */
import React, { useEffect } from 'react';
import { NubProvider } from '../store/NubContext';
import { QuickCaptureSpotlight } from '../components/QuickCaptureSpotlight';

const CaptureWindowInner: React.FC = () => {
  // 确保独立搜索窗透明无白底
  useEffect(() => {
    const prevHtml = document.documentElement.style.background;
    const prevBody = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.background = prevHtml;
      document.body.style.background = prevBody;
    };
  }, []);

  return <QuickCaptureSpotlight standalone />;
};

export const QuickCaptureWindowPage: React.FC = () => (
  <NubProvider>
    <CaptureWindowInner />
  </NubProvider>
);
