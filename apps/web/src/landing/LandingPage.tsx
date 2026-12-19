/**
 * Nub 艺术级 3 屏产品官网
 * 严格 3 页结构 + 字母「N」互动机器人全站陪伴：
 * 1. 第 1 页（欢迎页）：电影渐入序幕 + 字母「N」机器人自由走动、跳跃、点击互动
 * 2. 第 2 页（动态大屏讲师页）：精简静态文字，正中放置科技感动态大屏实时演示核心用法，字母「N」机器人化身老师在旁边手持教鞭讲解
 * 3. 第 3 页（下载方式页）：Windows 可安装 .exe 客户端 + macOS + 在线体验，机器人全程陪伴互动
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Apple,
  ArrowDown,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  GitBranch,
  Globe,
  Laptop,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { NubMascot } from './NubMascot';
import './landing.css';

interface LandingPageProps {
  onEnterApp: () => void;
}

const PALETTES = [
  { id: 'jade', name: '森屿翡翠', accent: '#186B52', glow: '#6EF0BD', ring2: '#528C79', ring3: '#85B5A4' },
  { id: 'cobalt', name: '深海钴蓝', accent: '#1F5CA9', glow: '#8CC4FF', ring2: '#5B82B8', ring3: '#95B5DF' },
  { id: 'indigo', name: '午夜靛青', accent: '#4C4E9E', glow: '#B2B5FF', ring2: '#7577B8', ring3: '#A5A6D6' },
  { id: 'terracotta', name: '陶土暖橘', accent: '#A84B2A', glow: '#FFB899', ring2: '#C2795E', ring3: '#DCA48D' },
] as const;

const GITHUB_RELEASES_WIN_EXE =
  'https://github.com/15819913214/Nub/releases/download/v1.2.0/Nub-Setup-1.2.0.exe';
const GITHUB_RELEASES_PAGE = 'https://github.com/15819913214/Nub/releases/latest';

export const LandingPage: React.FC<LandingPageProps> = ({ onEnterApp }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const aboutRef = useRef<HTMLDialogElement>(null);

  const [dark, setDark] = useState(false);
  const [lang, setLang] = useState<'zh' | 'en'>('zh');
  const [activeScreen, setActiveScreen] = useState(0);
  const [paletteId, setPaletteId] = useState<string>('jade');

  // 首屏电影级渐进序幕：0=核心光点 → 1=字母 N 机器人跃入走动 → 2=Nub 描边大字 → 3=标语与按钮
  const [introStage, setIntroStage] = useState(0);
  const [heroTalkIdx, setHeroTalkIdx] = useState(0);
  const [teacherJumpSig, setTeacherJumpSig] = useState(0);
  const [dlJumpSig, setDlJumpSig] = useState(0);

  // 第 2 页动态大屏演示状态（4 大核心场景）
  const [slideIdx, setSlideIdx] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [demoStepDone, setDemoStepDone] = useState(false);
  const [demoGraphCut, setDemoGraphCut] = useState(false);
  const [demoStickyMerged, setDemoStickyMerged] = useState(false);
  const [demoStickyTab, setDemoStickyTab] = useState<'work' | 'life'>('work');
  const [demoStickyDone, setDemoStickyDone] = useState(false);

  // 第 3 页下载反馈
  const [downloadTip, setDownloadTip] = useState<string | null>(null);

  const isEn = lang === 'en';
  const currentPalette = PALETTES.find((p) => p.id === paletteId) ?? PALETTES[0];

  useEffect(() => {
    const t1 = window.setTimeout(() => setIntroStage(1), 260);
    const t2 = window.setTimeout(() => setIntroStage(2), 920);
    const t3 = window.setTimeout(() => setIntroStage(3), 1560);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.style.setProperty('--accent', currentPalette.accent);
    el.style.setProperty('--accent-glow', currentPalette.glow);
    el.style.setProperty('--ring-1', currentPalette.accent);
    el.style.setProperty('--ring-2', currentPalette.ring2);
    el.style.setProperty('--ring-3', currentPalette.ring3);
  }, [currentPalette]);

  // 严格 3 屏滚动监听（0 / 1 / 2）
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const onScroll = () => {
      const idx = Math.round(sc.scrollTop / Math.max(1, window.innerHeight));
      setActiveScreen(Math.max(0, Math.min(2, idx)));
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => sc.removeEventListener('scroll', onScroll);
  }, []);

  // 第 2 屏动态大屏自动轮播
  useEffect(() => {
    if (activeScreen !== 1 || !autoPlay) return;
    const timer = window.setInterval(() => {
      setSlideIdx((i) => {
        const next = (i + 1) % 4;
        setTeacherJumpSig((s) => s + 1);
        return next;
      });
    }, 6000);
    return () => clearInterval(timer);
  }, [activeScreen, autoPlay]);

  const scrollToScreen = (idx: number) => {
    scrollRef.current?.scrollTo({
      top: idx * window.innerHeight,
      behavior: 'smooth',
    });
  };

  const heroSpeeches = isEn
    ? [
        'Hi! I’m N-Bot — tap me to jump, or watch me stroll!',
        'Nub keeps only what you can do right now in focus.',
        'Scroll down and I’ll teach you Nub on the live screen ↓',
      ]
    : [
        '嗨！我是字母 N 机器人，点我跳一个，我还会自己散步哦！',
        '在 Nub 里，按 Alt + 空格就能让 AI 帮理清待办顺序。',
        '往下滑一页，我去动态大屏旁边像老师一样带你上手 ↓',
      ];

  // 第 2 页动态大屏 4 个演示模块 + 机器人老师的对应讲解台词
  const slides = [
    {
      id: 'ai',
      label: isEn ? 'Alt+Space AI' : '极速 AI 拆解',
      badge: '01 · ALT + SPACE',
      teacherSpeech: isEn
        ? 'Class 1! Press Alt+Space, drop text or a screenshot — AI splits it into ordered steps automatically.'
        : '第一课！随时按 Alt+空格，粘贴文字或截图，开启 AI 润色自动排好先后顺序！',
    },
    {
      id: 'graph',
      label: isEn ? 'Free Graph' : '自由关系图',
      badge: '02 · GRAPHIF',
      teacherSpeech: isEn
        ? 'Class 2! Drag nodes anywhere, pull handles to link, or hold Alt to slice any line in one stroke!'
        : '第二课！像画板一样拖节点、拉线连接，点大屏里的红剪刀或按 Alt 就能一划断线！',
    },
    {
      id: 'sticky',
      label: isEn ? 'Desktop HUD' : 'Windows 桌面便签',
      badge: '03 · 3A QUEST HUD',
      teacherSpeech: isEn
        ? 'Class 3! Right-click any list to pin a 3A HUD onto your Windows desktop. Drag two together to merge!'
        : '第三课！右键清单即可在 Windows 桌面悬浮 3A 主线便签，两个便签拖一起会自动合并！',
    },
    {
      id: 'timeline',
      label: isEn ? 'Day Axis & Report' : '单日轴与 AI 报告',
      badge: '04 · TIMELINE & REPORT',
      teacherSpeech: isEn
        ? 'Class 4! Single-day timeline auto-sorts overlapping tasks by priority, and AI writes your weekly report!'
        : '第四课！单日轴按重要度并排日程，完成后多选就能让 AI 导出 MD / PDF / Word 报告！',
    },
  ];

  const curSlide = slides[slideIdx];

  const switchSlide = (nextIdx: number) => {
    setAutoPlay(false);
    setSlideIdx(nextIdx);
    setTeacherJumpSig((s) => s + 1);
  };

  /** 下载客户端：Windows 直链 GitHub Releases 官方安装包 (.exe)，macOS 生成便携启动包 */
  const handleDownloadPlatform = async (platform: 'windows' | 'macos') => {
    setDlJumpSig((s) => s + 1);
    const appUrl = window.location.hostname.endsWith('github.io')
      ? `${window.location.origin}${window.location.pathname}#/app`
      : `${window.location.origin}/app`;

    if (platform === 'windows') {
      const a = document.createElement('a');
      a.href = GITHUB_RELEASES_WIN_EXE;
      a.download = 'Nub-Setup-1.1.0.exe';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setDownloadTip(
        isEn
          ? 'Downloading Nub-Setup-1.1.0.exe from GitHub Releases — run installer for standalone Alt+Space search, smooth 4-edge sticky HUD & tray close options!'
          : '已开始从 GitHub Releases 下载最新 v1.1.0 安装包 Nub-Setup-1.1.0.exe！（含独立 Alt+Space 搜索窗、无闪屏四边吸附桌面便签、三合一关系图与关闭隐藏托盘设置）'
      );
      return;
    } else {
      const cmd = [
        '#!/bin/bash',
        `if [ -d "/Applications/Google Chrome.app" ]; then`,
        `  open -na "Google Chrome" --args --app="${appUrl}"`,
        `elif [ -d "/Applications/Microsoft Edge.app" ]; then`,
        `  open -na "Microsoft Edge" --args --app="${appUrl}"`,
        `else`,
        `  open "${appUrl}"`,
        `fi`,
      ].join('\n');
      const blob = new Blob([cmd], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Nub-macOS-Desktop.command';
      a.click();
      URL.revokeObjectURL(url);
      setDownloadTip(
        isEn
          ? 'Downloaded Nub-macOS-Desktop.command — works on Apple Silicon & Intel Macs.'
          : '已开始下载 Nub-macOS-Desktop.command（兼容 Apple Silicon 与 Intel Mac）。'
      );
    }
  };

  return (
    <div ref={scrollRef} className="nub-landing" data-dark={dark ? 'true' : 'false'}>
      {/* 持久化艺术光影、网格与双旋轨道 */}
      <div className="nub-art-aurora" />
      <div className="nub-bg-grid" />
      <svg className="nub-rings" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
        <g className="nub-ring-a" style={{ transformOrigin: '720px 450px' }}>
          <circle cx="720" cy="450" r="350" fill="none" stroke="var(--ring-1)" strokeOpacity="0.13" strokeWidth="1.4" strokeDasharray="210 95 110 75" />
          <circle cx="720" cy="450" r="520" fill="none" stroke="var(--ring-2)" strokeOpacity="0.14" strokeWidth="1.15" strokeDasharray="300 130 160 110" />
        </g>
        <g className="nub-ring-b" style={{ transformOrigin: '720px 450px' }}>
          <circle cx="720" cy="450" r="670" fill="none" stroke="var(--ring-3)" strokeOpacity="0.12" strokeWidth="1.1" strokeDasharray="170 150 240 115" />
        </g>
      </svg>

      {/* ==================== 顶部悬浮磨砂胶囊导航（严格 3 页导航） ==================== */}
      <header className={`nub-float-header ${activeScreen > 0 ? 'on' : ''}`}>
        <button
          type="button"
          onClick={() => scrollToScreen(0)}
          className="flex items-center gap-1.5 pl-1 pr-2.5 h-8 rounded-full font-bold text-sm cursor-pointer hover:bg-black/5"
        >
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center text-white text-[11px] font-black"
            style={{ background: 'var(--accent)' }}
          >
            N
          </span>
          <span>Nub</span>
        </button>

        <nav className="hidden sm:flex items-center gap-0.5 text-[13px] font-medium" style={{ color: 'var(--ink-soft)' }}>
          {[
            { idx: 0, label: isEn ? 'Welcome' : '欢迎页' },
            { idx: 1, label: isEn ? 'Live Demo' : '大屏讲解' },
            { idx: 2, label: isEn ? 'Download' : '下载方式' },
          ].map((item) => (
            <button
              key={item.idx}
              type="button"
              onClick={() => scrollToScreen(item.idx)}
              className="px-3 py-1.5 rounded-full cursor-pointer transition-colors"
              style={{
                background: activeScreen === item.idx ? 'var(--accent-soft)' : 'transparent',
                color: activeScreen === item.idx ? 'var(--accent)' : 'var(--ink-soft)',
              }}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => aboutRef.current?.showModal()}
            className="px-3 py-1.5 rounded-full hover:bg-black/5 cursor-pointer"
          >
            {isEn ? 'About' : '关于'}
          </button>
        </nav>

        <button
          type="button"
          title={dark ? '浅色模式' : '深色模式'}
          onClick={() => setDark((d) => !d)}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
        >
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          type="button"
          onClick={() => setLang((l) => (l === 'zh' ? 'en' : 'zh'))}
          className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold hover:bg-black/5 cursor-pointer"
        >
          {lang === 'zh' ? 'EN' : '中'}
        </button>
        <button type="button" onClick={onEnterApp} className="nub-pill-btn primary h-8 px-3.5 text-[12.5px] rounded-full">
          <span>{isEn ? 'Open App' : '进入工作台'}</span>
          <ArrowRight size={13} />
        </button>
      </header>

      {/* 首屏右上角极简控制（主题色点 + 明暗 + 中英） */}
      <div
        className="fixed top-5 right-6 z-30 flex items-center gap-1.5 transition-opacity duration-300"
        style={{ opacity: activeScreen === 0 ? 1 : 0, pointerEvents: activeScreen === 0 ? 'auto' : 'none' }}
      >
        <div className="hidden sm:flex items-center gap-1 px-2 h-9 rounded-full nub-glass-panel">
          {PALETTES.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.name}
              onClick={() => setPaletteId(p.id)}
              className="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110"
              style={{
                background: p.accent,
                boxShadow: paletteId === p.id ? '0 0 0 2px #fff, 0 0 0 3.5px var(--accent)' : undefined,
              }}
            />
          ))}
        </div>
        <button
          type="button"
          title={dark ? '浅色模式' : '深色模式'}
          onClick={() => setDark((d) => !d)}
          className="w-9 h-9 rounded-full flex items-center justify-center nub-glass-panel cursor-pointer"
        >
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          type="button"
          onClick={() => setLang((l) => (l === 'zh' ? 'en' : 'zh'))}
          className="h-9 px-3 rounded-full text-xs font-semibold nub-glass-panel cursor-pointer"
        >
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
      </div>

      {/* 右侧极简 3 屏分页指示器 */}
      <div className="nub-screen-dots hidden sm:flex" aria-label="三页导航">
        {[0, 1, 2].map((idx) => (
          <button
            key={idx}
            type="button"
            aria-label={`切换到第 ${idx + 1} 页`}
            onClick={() => scrollToScreen(idx)}
            className={`nub-screen-dot ${activeScreen === idx ? 'active' : ''}`}
          />
        ))}
      </div>

      {/* ========================================================================
          第 1 页：欢迎页 —— 渐入序幕 + Nub 艺术品牌 + 字母 N 机器人走动跳跃互动
         ======================================================================== */}
      <section className={`nub-screen ${activeScreen === 0 ? 'is-active' : ''}`}>
        {introStage === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span
              className="w-4 h-4 rounded-full nub-intro-core-dot"
              style={{ background: 'var(--accent)', boxShadow: '0 0 38px var(--accent)' }}
            />
          </div>
        )}

        <div className="w-full max-w-[920px] flex flex-col items-center text-center gap-5">
          {/* 阶段 2：Nub 艺术描边品牌字 */}
          <div className={`nub-hero-stage ${introStage >= 2 ? 'in' : ''} flex flex-col items-center`}>
            <svg viewBox="0 0 380 132" className="w-[230px] sm:w-[320px] md:w-[370px] h-auto overflow-visible" aria-label="Nub">
              <text
                x="50%"
                y="104"
                textAnchor="middle"
                className={`nub-brand-stroke ${introStage >= 2 ? 'play' : ''}`}
                style={{
                  fontSize: '126px',
                  fontWeight: 900,
                  letterSpacing: '-0.055em',
                  fill: 'var(--ink)',
                  stroke: 'var(--accent)',
                  strokeWidth: 2.2,
                }}
              >
                Nub
              </text>
            </svg>
            <p
              className={`nub-hero-stage ${introStage >= 3 ? 'in' : ''} text-base sm:text-xl font-medium tracking-tight -mt-1`}
              style={{ color: 'var(--ink-soft)' }}
            >
              {isEn ? 'Order your thoughts. Focus on the next step.' : '理清先后，只专注当下这一步。'}
            </p>
          </div>

          {/* 阶段 1：字母 N 互动机器人专属漫步跳跃舞台 */}
          <div className={`nub-hero-stage ${introStage >= 1 ? 'in' : ''} flex flex-col items-center justify-center py-2 w-full`}>
            <div className="min-h-[255px] flex items-end justify-center w-full overflow-visible">
              <NubMascot
                size={162}
                mood="happy"
                roaming={activeScreen === 0 && introStage >= 1}
                speech={introStage >= 1 ? heroSpeeches[heroTalkIdx % heroSpeeches.length] : undefined}
                bubblePlacement="top"
                onClick={() => setHeroTalkIdx((i) => i + 1)}
              />
            </div>
            <div className="nub-walk-stage-track mt-1" />
            <span className="text-[11px] mt-2 font-mono tracking-wide" style={{ color: 'var(--ink-mute)' }}>
              {isEn ? 'TIP: CLICK N-BOT TO JUMP & INTERACT' : '点击字母 N 机器人即可跳跃互动 · 它会自动散步与蹦跳'}
            </span>
          </div>

          {/* 阶段 3：极简主行动按钮 */}
          <div className={`nub-hero-stage ${introStage >= 3 ? 'in' : ''} flex flex-wrap items-center justify-center gap-3 pt-1`}>
            <button type="button" onClick={onEnterApp} className="nub-pill-btn primary h-12 px-8 text-[15px]">
              <span>{isEn ? 'Launch Nub' : '进入工作台'}</span>
              <ArrowRight size={17} />
            </button>
            <button type="button" onClick={() => scrollToScreen(1)} className="nub-pill-btn ghost h-12 px-6 text-[14.5px]">
              <Play size={15} />
              <span>{isEn ? 'Watch N-Bot Demo' : '看机器人讲解'}</span>
            </button>
            <button type="button" onClick={() => scrollToScreen(2)} className="nub-pill-btn ghost h-12 px-6 text-[14.5px]">
              <Download size={15} />
              <span>{isEn ? 'Download .exe' : '下载客户端'}</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => scrollToScreen(1)}
          className={`nub-hero-stage ${introStage >= 3 ? 'in' : ''} absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 text-[11px] font-medium cursor-pointer nub-scroll-cue`}
          style={{ color: 'var(--ink-mute)' }}
        >
          <span>{isEn ? 'Scroll' : '下滑进入大屏讲解'}</span>
          <ArrowDown size={14} />
        </button>
      </section>

      {/* ========================================================================
          第 2 页：动态大屏 + 字母 N 机器人老师在旁讲解（极简静态文字，画面说话）
         ======================================================================== */}
      <section className={`nub-screen ${activeScreen === 1 ? 'is-active' : ''}`}>
        <div className="w-full max-w-[1160px] space-y-5">
          {/* 顶部极简模块切换胶囊（几乎无冗余文字） */}
          <div className="nub-reveal flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {slides.map((sl, idx) => (
                <button
                  key={sl.id}
                  type="button"
                  onClick={() => switchSlide(idx)}
                  className="h-9 px-4 rounded-full text-xs font-semibold cursor-pointer transition-all"
                  style={{
                    background: slideIdx === idx ? 'var(--accent)' : 'var(--bg-card)',
                    color: slideIdx === idx ? '#fff' : 'var(--ink-soft)',
                    border: '1px solid var(--border)',
                    boxShadow: slideIdx === idx ? '0 8px 24px -8px var(--accent)' : undefined,
                  }}
                >
                  {sl.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAutoPlay((v) => !v)}
                className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 nub-glass-panel cursor-pointer"
                style={{ color: 'var(--ink-soft)' }}
              >
                {autoPlay ? <Pause size={12} /> : <Play size={12} />}
                <span>{autoPlay ? (isEn ? 'Auto' : '自动轮播') : isEn ? 'Paused' : '已暂停'}</span>
              </button>
              <button
                type="button"
                aria-label="上一功能"
                onClick={() => switchSlide((slideIdx + 3) % 4)}
                className="w-8 h-8 rounded-full flex items-center justify-center nub-glass-panel cursor-pointer"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                aria-label="下一功能"
                onClick={() => switchSlide((slideIdx + 1) % 4)}
                className="w-8 h-8 rounded-full flex items-center justify-center nub-glass-panel cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          {/* 核心布局：左侧/居中 8 列科技感动态大屏 + 右侧 4 列字母 N 机器人老师讲解 */}
          <div className="nub-reveal d1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* ==================== 动态大屏本体 ==================== */}
            <div className="lg:col-span-8 nub-bigscreen-frame p-5 sm:p-7 min-h-[420px] flex flex-col justify-between">
              <div className="nub-bigscreen-scan" />

              {/* 大屏顶部状态灯条 */}
              <div className="relative z-10 flex items-center justify-between text-[11px] font-mono text-emerald-300/80 pb-4 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>NUB LIVE STAGE // {curSlide.badge}</span>
                </div>
                <span className="text-slate-400">INTERACTIVE DEMO</span>
              </div>

              {/* 动态场景区 */}
              <div key={slideIdx} className="relative z-10 flex-1 flex items-center justify-center py-5 nub-ppt-stage">
                {/* 场景 1：Alt + Space 多模态 AI 拆解动态演示 */}
                {slideIdx === 0 && (
                  <div className="w-full max-w-[560px] space-y-4">
                    <div className="rounded-2xl p-4 bg-white/[0.06] border border-emerald-400/35 shadow-[0_0_32px_rgba(110,240,189,0.12)]">
                      <div className="flex items-center justify-between mb-2.5">
                        <span className="px-2.5 py-0.5 rounded-md bg-white/10 text-[11px] font-mono text-emerald-200">
                          Alt + Space
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500 text-slate-950">
                          <Sparkles size={11} />
                          AI 润色已开启
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-200 mb-2">
                        <span className="px-2 py-1 rounded-lg bg-emerald-400/15 text-emerald-200">🖼️ 会议白板.png</span>
                        <span className="px-2 py-1 rounded-lg bg-sky-400/15 text-sky-200">📄 需求清单.md</span>
                      </div>
                      <div className="text-sm text-slate-300">“整理下周发版步骤并排好先后顺序…”</div>
                    </div>

                    <div className="space-y-2 pl-3 border-l-2 border-emerald-400/40">
                      <button
                        type="button"
                        onClick={() => setDemoStepDone((v) => !v)}
                        className="w-full text-left flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.08] border border-emerald-400/40 hover:bg-white/[0.12] cursor-pointer transition-all"
                      >
                        <span className="flex items-center gap-2.5 text-sm font-medium">
                          <span className={`w-4 h-4 rounded-full flex items-center justify-center border ${demoStepDone ? 'bg-emerald-400 border-emerald-400 text-slate-950' : 'border-emerald-300'}`}>
                            {demoStepDone && <Check size={11} strokeWidth={3} />}
                          </span>
                          <span className={demoStepDone ? 'line-through opacity-50' : ''}>① 确认设计稿与排期</span>
                        </span>
                        <span className="text-[11px] text-emerald-300">
                          {demoStepDone ? '已解锁下一步 ✨' : '点击勾选体验'}
                        </span>
                      </button>

                      <div className="grid grid-cols-2 gap-2">
                        {['② 前端页面开发', '③ 联调测试上线'].map((t, i) => (
                          <div
                            key={t}
                            className="px-3 py-2.5 rounded-xl border text-xs transition-all duration-300"
                            style={{
                              background: demoStepDone && i === 0 ? 'rgba(110, 240, 189, 0.16)' : 'rgba(255,255,255,0.04)',
                              borderColor: demoStepDone && i === 0 ? 'rgba(110, 240, 189, 0.55)' : 'rgba(255,255,255,0.1)',
                              opacity: demoStepDone && i === 0 ? 1 : 0.55,
                            }}
                          >
                            <div className="font-semibold flex items-center gap-1.5">
                              <GitBranch size={11} className="text-emerald-300" />
                              {t}
                            </div>
                            <div className="text-[10px] text-slate-400 mt-1">
                              {demoStepDone && i === 0 ? '● 已自动解锁可做' : '○ 等待前置完成'}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 场景 2：Graphif 自由关系图 + 一划切断连线 */}
                {slideIdx === 1 && (
                  <div className="w-full max-w-[560px] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">自由节点画布 · 点击按钮测试激光划断</span>
                      <button
                        type="button"
                        onClick={() => setDemoGraphCut((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold cursor-pointer"
                        style={{ background: demoGraphCut ? '#10b981' : '#ef4444', color: '#fff' }}
                      >
                        <Scissors size={12} />
                        <span>{demoGraphCut ? '恢复连线' : '激光划断'}</span>
                      </button>
                    </div>
                    <svg viewBox="0 0 460 190" className="w-full h-auto rounded-2xl bg-black/30 border border-white/10 p-2">
                      <path d="M148 95 C192 95, 192 48, 244 48" fill="none" stroke="#6ef0bd" strokeWidth="2.5" />
                      <path
                        d="M148 95 C192 95, 192 142, 244 142"
                        fill="none"
                        stroke={demoGraphCut ? '#f87171' : '#6ef0bd'}
                        strokeDasharray={demoGraphCut ? '6 6' : 'none'}
                        strokeOpacity={demoGraphCut ? 0.35 : 0.95}
                        strokeWidth="2.5"
                      />
                      {demoGraphCut && (
                        <line x1="176" y1="154" x2="214" y2="108" stroke="#ef4444" strokeWidth="2.6" strokeDasharray="5 4" />
                      )}
                      <g>
                        <rect x="18" y="68" width="130" height="54" rx="14" fill="#172321" stroke="#6ef0bd" strokeWidth="2" />
                        <text x="83" y="99" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff">#1 确定方案</text>
                      </g>
                      <g>
                        <rect x="244" y="21" width="184" height="54" rx="14" fill="#172321" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
                        <text x="336" y="52" textAnchor="middle" fontSize="13" fontWeight="600" fill="#e2e8f0">#2 采购与准备材料</text>
                      </g>
                      <g>
                        <rect x="244" y="115" width="184" height="54" rx="14" fill="#172321" stroke={demoGraphCut ? '#6ef0bd' : 'rgba(255,255,255,0.22)'} strokeWidth="1.8" />
                        <text x="336" y="146" textAnchor="middle" fontSize="13" fontWeight="600" fill="#e2e8f0">
                          {demoGraphCut ? '#3 已独立并行执行' : '#3 现场执行与收尾'}
                        </text>
                      </g>
                    </svg>
                  </div>
                )}

                {/* 场景 3：Windows 桌面 3A 游戏便签 + 拖拽合并演示 */}
                {slideIdx === 2 && (
                  <div className="w-full max-w-[560px] rounded-2xl p-4 border border-white/10 bg-gradient-to-br from-slate-900/90 to-emerald-950/40 space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-slate-300">
                      <span>Windows 桌面独立悬浮窗演示</span>
                      <button
                        type="button"
                        onClick={() => setDemoStickyMerged((m) => !m)}
                        className="px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300/45 text-amber-200 font-semibold cursor-pointer hover:bg-amber-400/30"
                      >
                        {demoStickyMerged ? '拆分为两块桌面便签' : '演示拖拽合并为多标头组'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                      <div className={`rounded-xl border border-amber-300/45 bg-[#10161b]/95 overflow-hidden shadow-xl ${demoStickyMerged ? 'sm:col-span-2' : ''}`}>
                        <div className="px-2.5 py-2 flex items-center gap-1.5 border-b border-white/10 bg-amber-400/10">
                          <button
                            type="button"
                            onMouseEnter={() => setDemoStickyTab('work')}
                            onClick={() => setDemoStickyTab('work')}
                            className="px-2.5 py-0.5 rounded-md text-[11px] font-bold cursor-pointer"
                            style={{
                              background: demoStickyTab === 'work' ? 'rgba(245,196,81,0.28)' : 'transparent',
                              color: demoStickyTab === 'work' ? '#fde68a' : '#94a3b8',
                            }}
                          >
                            ◆ 工作日常
                          </button>
                          {demoStickyMerged && (
                            <button
                              type="button"
                              onMouseEnter={() => setDemoStickyTab('life')}
                              onClick={() => setDemoStickyTab('life')}
                              className="px-2.5 py-0.5 rounded-md text-[11px] font-bold cursor-pointer"
                              style={{
                                background: demoStickyTab === 'life' ? 'rgba(245,196,81,0.28)' : 'transparent',
                                color: demoStickyTab === 'life' ? '#fde68a' : '#94a3b8',
                              }}
                            >
                              ◆ 下班生活（悬停秒切）
                            </button>
                          )}
                        </div>
                        <div className="p-3 space-y-2">
                          <div className="text-[10px] text-amber-300 font-bold tracking-wider">◆ 当前主线任务</div>
                          <button
                            type="button"
                            onClick={() => setDemoStickyDone((v) => !v)}
                            className="w-full text-left flex items-center gap-2.5 p-2.5 rounded-lg bg-amber-300/10 border border-amber-300/35 cursor-pointer"
                          >
                            <span className="w-4 h-4 rotate-45 rounded-[3px] border-2 border-amber-300 flex items-center justify-center shrink-0">
                              {demoStickyDone && <Check size={10} className="-rotate-45 text-amber-200" />}
                            </span>
                            <span className="text-xs font-semibold text-white">
                              {demoStickyTab === 'life'
                                ? '下班顺路去菜鸟驿站取快递'
                                : demoStickyDone
                                  ? '已跳下一项：给客户发项目报价单'
                                  : '整理本周工作汇总发给主管（点我完成）'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {!demoStickyMerged && (
                        <div className="rounded-xl border border-emerald-300/35 bg-[#10161b]/90 p-3 space-y-2">
                          <div className="text-[11px] font-bold text-emerald-300">◆ 下班生活</div>
                          <div className="text-xs text-slate-200 p-2 rounded-lg bg-white/5 border border-white/10">
                            下班顺路去菜鸟驿站取快递
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 场景 4：单日时间轴智能并排 & AI 一键周报导出 */}
                {slideIdx === 3 && (
                  <div className="w-full max-w-[560px] grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="rounded-2xl p-3.5 bg-white/[0.06] border border-white/10 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                        <Clock size={13} />
                        <span>单日 24h 时间轴 · 同段并排</span>
                      </div>
                      <div className="p-2 rounded-xl bg-black/30 border border-white/10 space-y-1.5">
                        <div className="text-[10px] font-mono text-slate-400">10:00 — 11:00</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="p-2 rounded-lg bg-rose-500/20 border border-rose-400/45 text-[11px]">
                            <div className="font-bold text-rose-200">高重要</div>
                            <div className="truncate">部门周会汇报</div>
                          </div>
                          <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-400/40 text-[11px]">
                            <div className="font-bold text-amber-200">中重要</div>
                            <div className="truncate">核对报销发票</div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-2xl p-3.5 bg-white/[0.06] border border-white/10 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                        <FileText size={13} />
                        <span>已完成多选 → AI 周报</span>
                      </div>
                      <div className="text-[11px] text-slate-300 bg-black/30 p-2.5 rounded-xl border border-white/10 leading-relaxed">
                        「本周已完成 6 项核心事务，重点推进客户报价与费用报销，无逾期遗留…」
                      </div>
                      <div className="flex items-center gap-1.5 text-[10.5px] font-mono">
                        <span className="px-2 py-1 rounded-md bg-emerald-400/20 text-emerald-200">.md</span>
                        <span className="px-2 py-1 rounded-md bg-rose-400/20 text-rose-200">.pdf</span>
                        <span className="px-2 py-1 rounded-md bg-sky-400/20 text-sky-200">.doc</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 底部进度条与快捷体验 */}
              <div className="relative z-10 flex items-center justify-between pt-3 border-t border-white/10">
                <div className="flex items-center gap-1.5">
                  {slides.map((s, idx) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => switchSlide(idx)}
                      className="h-1.5 rounded-full transition-all cursor-pointer"
                      style={{
                        width: slideIdx === idx ? 32 : 10,
                        background: slideIdx === idx ? '#6ef0bd' : 'rgba(255,255,255,0.22)',
                      }}
                      aria-label={s.label}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDemoStepDone(false);
                    setDemoGraphCut(false);
                    setDemoStickyDone(false);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  <RotateCcw size={11} />
                  重置演示
                </button>
              </div>
            </div>

            {/* ==================== 右侧：字母 N 机器人老师手持教鞭实时讲解 ==================== */}
            <div className="lg:col-span-4 flex flex-col items-center justify-center gap-3 text-center">
              <div className="text-[11px] font-mono px-3 py-1 rounded-full nub-glass-panel" style={{ color: 'var(--accent)' }}>
                N-BOT 讲师模式 · 点击切换下一课
              </div>
              <NubMascot
                size={168}
                mood="teacher"
                facing={-1}
                jumpSignal={teacherJumpSig}
                speech={curSlide.teacherSpeech}
                bubblePlacement="top"
                onClick={() => switchSlide((slideIdx + 1) % 4)}
              />
              <button
                type="button"
                onClick={onEnterApp}
                className="nub-pill-btn primary h-10 px-6 text-xs mt-1"
              >
                <span>{isEn ? 'Try Now in App' : '马上进工作台试一试'}</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          第 3 页：下载方式页（Windows .exe 客户端 + macOS + 机器人陪伴）
         ======================================================================== */}
      <section className={`nub-screen ${activeScreen === 2 ? 'is-active' : ''}`}>
        <div className="w-full max-w-[1040px] space-y-7">
          <div className="nub-reveal flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="text-center md:text-left space-y-2">
              <div className="text-xs font-mono font-bold tracking-widest uppercase" style={{ color: 'var(--accent)' }}>
                03 · DOWNLOAD NUB DESKTOP
              </div>
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                {isEn ? 'Install Nub on your desktop.' : '下载安装 Nub 客户端。'}
              </h2>
              <p className="text-sm" style={{ color: 'var(--ink-soft)' }}>
                {isEn
                  ? 'Native Windows .exe installer with first-launch interactive tutorial & real desktop sticky HUD.'
                  : '支持 Windows 可安装 .exe 客户端，首次启动自动引导上手，体验真正悬浮于系统桌面的 3A 任务便签。'}
              </p>
            </div>

            {/* 第 3 页机器人陪伴指引 */}
            <div className="shrink-0">
              <NubMascot
                size={126}
                mood="download"
                jumpSignal={dlJumpSig}
                speech={
                  downloadTip
                    ? isEn
                      ? 'Yay! Launch Nub after installing for your guided tour!'
                      : '下载好啦！安装后首次打开我会带你看新手教程哦！'
                    : isEn
                      ? 'Pick Windows .exe or macOS — I’ll meet you inside!'
                      : '点左边下载 Windows .exe 安装包，装好后我在软件里等你！'
                }
                bubblePlacement="left"
                onClick={() => setDlJumpSig((s) => s + 1)}
              />
            </div>
          </div>

          <div className="nub-reveal d1 grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Windows 可安装 .exe 客户端 */}
            <div className="nub-glass-panel rounded-[28px] p-7 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                    <Laptop size={24} />
                  </div>
                  <span className="text-[11px] font-mono px-2.5 py-1 rounded-full" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                    Windows 10 / 11 · .exe 安装包
                  </span>
                </div>
                <h3 className="text-xl font-bold">Nub for Windows</h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-soft)' }}>
                  完整原生 Electron 桌面安装包（NSIS 安装向导），支持全局 Alt+空格呼出、系统托盘常驻、Windows 桌面无边框置顶 3A 任务便签与贴屏边隐藏。
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDownloadPlatform('windows')}
                className="nub-pill-btn primary w-full h-12 text-sm"
              >
                <Download size={16} />
                <span>{isEn ? 'Download Windows Installer (.exe)' : '下载 Windows 安装包 (.exe)'}</span>
              </button>
            </div>

            {/* Apple macOS */}
            <div className="nub-glass-panel rounded-[28px] p-7 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                    <Apple size={24} />
                  </div>
                  <span className="text-[11px] font-mono px-2.5 py-1 rounded-full" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                    macOS · M1-M4 / Intel
                  </span>
                </div>
                <h3 className="text-xl font-bold">Nub for macOS</h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-soft)' }}>
                  支持 Apple Silicon 与 Intel 全系 Mac，独立无边框桌面窗口启动，本机离线隐私优先，可自由连接自托管同步服务与个人大模型 API。
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDownloadPlatform('macos')}
                className="nub-pill-btn ghost w-full h-12 text-sm"
              >
                <Download size={16} />
                <span>{isEn ? 'Download for macOS' : '下载 macOS 桌面启动包'}</span>
              </button>
            </div>
          </div>

          {downloadTip && (
            <div className="nub-glass-panel rounded-2xl px-4 py-3 text-xs flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span style={{ color: 'var(--accent)' }}>{downloadTip}</span>
                <a
                  href={GITHUB_RELEASES_PAGE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  打开 GitHub Releases →
                </a>
              </div>
              <button type="button" onClick={() => setDownloadTip(null)} className="p-1 rounded-full hover:bg-black/5 cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          <div className="nub-reveal d2 flex flex-wrap items-center justify-between gap-4 pt-2 border-t text-xs" style={{ borderColor: 'var(--border)', color: 'var(--ink-mute)' }}>
            <span>Nub · 本机优先 · 零追踪 · 支持接入个人智谱 / DeepSeek / OpenAI API</span>
            <button
              type="button"
              onClick={onEnterApp}
              className="inline-flex items-center gap-1.5 font-semibold cursor-pointer hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              <Globe size={13} />
              <span>{isEn ? 'Or launch Web version directly' : '或者直接打开网页版体验'}</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </section>

      {/* 原生关于弹窗 */}
      <dialog ref={aboutRef} className="nub-about-dialog" onClick={(e) => { if (e.target === aboutRef.current) aboutRef.current?.close(); }}>
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-base">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-black" style={{ background: 'var(--accent)' }}>
                N
              </span>
              <span>关于 Nub</span>
            </div>
            <button type="button" onClick={() => aboutRef.current?.close()} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer">
              <X size={16} />
            </button>
          </div>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-soft)' }}>
            Nub 是一款面向现代效率人群的依赖驱动待办与思维工作台，融合 Windows 原生 3A 桌面便签、Graphif 无限自由关系图、多模态 AI 润色拆解、单日时间轴智能排序与已完成 AI 报告导出。
          </p>
          <div className="flex justify-end">
            <button type="button" onClick={() => aboutRef.current?.close()} className="nub-pill-btn primary h-9 px-5 text-xs">
              知道了
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};
