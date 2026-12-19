/**
 * Nub 首次启动交互式新手教程引导（Onboarding Tour）
 * 特性：
 * 1. 首次安装启动后自动开启，引导用户快速掌握核心功能与基本操作
 * 2. 动态追踪真实界面元素（data-tour），绘制聚光灯脉冲光环 + 字母 N 机器人贴身讲解
 * 3. 支持上一步 / 下一步 / 跳过 / 随时在顶栏或设置页重播，带完整开闭动画
 */
import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  FileText,
  GitBranch,
  Pin,
  Sparkles,
  X,
} from 'lucide-react';
import { useNub } from '../store/NubContext';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { NubMascot } from '../landing/NubMascot';

interface TourStep {
  id: string;
  targetSelector?: string;
  badge: string;
  title: string;
  desc: string;
  tip: string;
  icon: React.ReactNode;
  switchView?: 'next' | 'calendar' | 'done';
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    badge: 'STEP 01 / 06 · 欢迎上手',
    title: '欢迎使用 Nub！让每天的待办清清楚楚',
    desc: '我是字母 N 小助手。花 30 秒带你认识 Nub 最核心的 5 项顺手操作：只看当下可做、极速 AI 拆解、Windows 桌面 3A 便签、自由关系图与一键 AI 周报。',
    tip: '随时可以点击右上角跳过，后续也可在顶栏「新手教程」或设置中重新打开。',
    icon: <Sparkles size={16} />,
    switchView: 'next',
  },
  {
    id: 'next-list',
    targetSelector: '[data-tour="nav-next"]',
    badge: 'STEP 02 / 06 · 待办清单',
    title: '待办清单：只显示现在就能做的事',
    desc: '还没到时间、或前置步骤没做完的事项会自动保持安静；勾完当前这一步，下游任务会自动解锁并亮起提示，让你彻底告别杂乱清单焦虑。',
    tip: '点击任意任务行可在右侧展开完整详情、截止时间、子清单和依赖关系。',
    icon: <CheckCircle2 size={16} />,
    switchView: 'next',
  },
  {
    id: 'quick-capture',
    targetSelector: '[data-tour="quick-capture"]',
    badge: 'STEP 03 / 06 · 极速快记',
    title: '随时按 Alt + Space，图文一键变有序清单',
    desc: '无论正在做什么，按下 Alt + 空格 立刻呼出极简多行输入框。支持直接粘贴截图或拖入文件，点亮「AI 润色」后自动理清先后顺序并写入指定文件夹。',
    tip: '点击输入框右侧按钮可自由切换目标文件夹与 AI 润色开关。',
    icon: <Sparkles size={16} />,
  },
  {
    id: 'desktop-sticky',
    targetSelector: '[data-tour="sidebar-folders"]',
    badge: 'STEP 04 / 06 · Windows 桌面 3A 便签',
    title: '右键清单或文件夹，直接钉在 Windows 桌面上',
    desc: '便签独立悬浮于 Windows 桌面上（不在软件页内遮挡画面），像 3A 游戏任务追踪一样只显示当前主线任务，勾完自动跳下一项。',
    tip: '把两块桌面便签拖到一起会自动合并成多标头任务组；拖到屏幕左/右边缘会自动隐藏成发光细条，鼠标移入即展开！',
    icon: <Pin size={16} />,
  },
  {
    id: 'calendar-graph',
    targetSelector: '[data-tour="nav-calendar"]',
    badge: 'STEP 05 / 06 · 单日时间轴 & 关系图',
    title: '单日时间轴智能排程，关系图自由拉线断线',
    desc: '在「日历 → 单日轴」中，同时间段多任务按重要度与创建时间智能并排，还支持手动调序；进入任意文件夹切到「关系图」，可自由拖节点、拉线连接、按住 Alt 一划切断连线。',
    tip: '日历的月 / 周 / 年 / 单日轴也支持弹出悬浮到 Windows 桌面上。',
    icon: <CalendarDays size={16} />,
    switchView: 'calendar',
  },
  {
    id: 'done-report',
    targetSelector: '[data-tour="nav-done"]',
    badge: 'STEP 06 / 06 · 已完成 AI 报告',
    title: '多选已完成事项，一键导出日报/周报/月报/年报',
    desc: '切到「已完成」页面，勾选多项已办记录即可打开 AI 任务报告工作台，输入或留空提示词自动成稿，支持直接导出 Markdown、PDF 和 Word 文档。',
    tip: '点击左下角头像进入「设置 → AI 整理」，随时可填入或切换你自己的大模型 API 密钥。',
    icon: <FileText size={16} />,
    switchView: 'done',
  },
];

export const OnboardingTour: React.FC = () => {
  const { onboardingOpen, completeOnboarding, setActiveView } = useNub();
  const { mounted, state: animState } = useAnimatedPresence(onboardingOpen, 210);

  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [mascotJump, setMascotJump] = useState(0);

  const step = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0];

  // 每次打开重置回第 1 步
  useEffect(() => {
    if (onboardingOpen) {
      setStepIdx(0);
      setMascotJump((j) => j + 1);
    }
  }, [onboardingOpen]);

  // 同步视图与测量高亮目标坐标
  useEffect(() => {
    if (!onboardingOpen) return;
    if (step.switchView) {
      setActiveView(step.switchView);
    }

    const measure = () => {
      if (!step.targetSelector) {
        setTargetRect(null);
        return;
      }
      const el = document.querySelector(step.targetSelector);
      if (el) {
        setTargetRect(el.getBoundingClientRect());
      } else {
        setTargetRect(null);
      }
    };

    const timer = window.setTimeout(measure, 90);
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
    };
  }, [onboardingOpen, step, setActiveView]);

  if (!mounted) return null;

  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  const goStep = (next: number) => {
    setStepIdx(next);
    setMascotJump((j) => j + 1);
  };

  const finishAndGoNext = () => {
    setActiveView('next');
    completeOnboarding();
  };

  // 计算引导卡片安全位置（有聚光灯目标时避开目标区域）
  const cardStyle: React.CSSProperties = (() => {
    if (!targetRect || typeof window === 'undefined' || window.innerWidth < 768) {
      return {
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
      };
    }
    const cardW = 440;
    const cardH = 310;
    const preferRight = targetRect.right + 28 + cardW < window.innerWidth;
    const left = preferRight
      ? targetRect.right + 28
      : Math.max(24, Math.min(window.innerWidth - cardW - 24, targetRect.left));
    const top = Math.max(28, Math.min(window.innerHeight - cardH - 28, targetRect.top - 16));
    return { left, top };
  })();

  return (
    <div
      className={`fixed inset-0 z-[140] ${
        animState === 'enter' ? 'nub-backdrop-in' : 'nub-backdrop-out'
      }`}
      style={{ background: 'rgba(8, 14, 14, 0.56)' }}
    >
      {/* 聚光灯高亮目标脉冲光框 */}
      {targetRect && (
        <div
          className="fixed pointer-events-none rounded-2xl nub-tour-spotlight-ring transition-all duration-300"
          style={{
            left: targetRect.left - 6,
            top: targetRect.top - 6,
            width: targetRect.width + 12,
            height: targetRect.height + 12,
            background: 'color-mix(in srgb, var(--primary) 10%, transparent)',
          }}
        />
      )}

      {/* 科技艺术新手教程引导卡 */}
      <div
        className={`fixed w-[min(440px,92vw)] nub-dialog-frame p-6 space-y-4 ${
          animState === 'enter' ? 'nub-modal-in' : 'nub-modal-out'
        }`}
        style={cardStyle}
      >
        {/* 顶栏：步骤编号与跳过 */}
        <div className="flex items-center justify-between gap-2">
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold px-2.5 py-1 rounded-full"
            style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
          >
            {step.icon}
            {step.badge}
          </span>
          <button
            type="button"
            onClick={finishAndGoNext}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--on-surface-variant)' }}
          >
            <span>跳过教程</span>
            <X size={13} />
          </button>
        </div>

        {/* 机器人讲师 + 核心讲解正文 */}
        <div className="flex items-start gap-3.5">
          <div className="shrink-0 -mt-1">
            <NubMascot
              size={72}
              mood={isLast ? 'excited' : 'teacher'}
              jumpSignal={mascotJump}
              bubblePlacement="none"
            />
          </div>
          <div className="space-y-2 min-w-0 flex-1">
            <h3 className="text-base font-extrabold leading-snug tracking-tight">
              {step.title}
            </h3>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--on-surface-variant)' }}>
              {step.desc}
            </p>
          </div>
        </div>

        {/* 实操微提示 */}
        <div
          className="px-3.5 py-2.5 rounded-xl text-xs leading-relaxed flex items-start gap-2"
          style={{
            background: 'color-mix(in srgb, var(--primary) 8%, var(--surface-low))',
            border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)',
            color: 'var(--on-surface)',
          }}
        >
          <GitBranch size={13} className="shrink-0 mt-0.5" style={{ color: 'var(--primary)' }} />
          <span>{step.tip}</span>
        </div>

        {/* 底部进度条与上下步按钮 */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`跳至第 ${i + 1} 步`}
                onClick={() => goStep(i)}
                className="h-1.5 rounded-full transition-all cursor-pointer"
                style={{
                  width: i === stepIdx ? 22 : 7,
                  background: i === stepIdx ? 'var(--primary)' : 'var(--outline-variant)',
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => goStep(stepIdx - 1)}
                className="nub-btn-glass h-9 px-3.5 text-xs font-medium"
              >
                <ArrowLeft size={13} />
                <span>上一步</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={finishAndGoNext}
                className="nub-btn-prism h-9 px-5 text-xs"
              >
                <span>开始使用 Nub</span>
                <ArrowRight size={13} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goStep(stepIdx + 1)}
                className="nub-btn-prism h-9 px-4 text-xs"
              >
                <span>下一步</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
