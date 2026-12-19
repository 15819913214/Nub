/**
 * Nub 原创字母「N」互动机器人（N-Bot）
 * 造型与动作特性：
 * 1. 躯干采用极高辨识度的立体几何大写字母「N」结构（左竖柱 + 对角能量斜梁 + 右竖柱），中央嵌光学全息眼屏
 * 2. 配备灵活机械双手（讲师模式下右手持发光全息教鞭指向大屏）与标志性动力推进右脚 + 协调左脚
 * 3. 支持自由走动巡游（自动转向）、定时欢快跳跃、鼠标视线追踪、自然眨眼，以及点击触发惊喜跳跃与粒子光环反馈
 */
import React, { useEffect, useRef, useState } from 'react';

export type MascotMood = 'happy' | 'teacher' | 'excited' | 'download';

interface NubMascotProps {
  size?: number;
  mood?: MascotMood;
  speech?: string;
  bubblePlacement?: 'top' | 'left' | 'right' | 'none';
  /** 是否处于自主行走+跳跃舞台模式（首页启用） */
  roaming?: boolean;
  /** 外部强制触发跳跃脉冲（如点击下载按钮或切换讲解页） */
  jumpSignal?: number;
  /** 朝向：1 朝右 / -1 朝左 */
  facing?: 1 | -1;
  onClick?: () => void;
  className?: string;
}

export const NubMascot: React.FC<NubMascotProps> = ({
  size = 180,
  mood = 'happy',
  speech,
  bubblePlacement = 'top',
  roaming = false,
  jumpSignal = 0,
  facing: forcedFacing,
  onClick,
  className = '',
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [blinking, setBlinking] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [clickCount, setClickCount] = useState(0);

  // 自主巡游状态：位置偏移(-180~180px)、方向、是否在走路
  const [walkX, setWalkX] = useState(0);
  const [walkFacing, setWalkFacing] = useState<1 | -1>(1);
  const [isWalking, setIsWalking] = useState(false);

  // 鼠标视线跟随
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const el = hostRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = (e.clientX - cx) / Math.max(220, window.innerWidth * 0.4);
      const dy = (e.clientY - cy) / Math.max(180, window.innerHeight * 0.4);
      setGaze({
        x: Math.max(-1, Math.min(1, dx)),
        y: Math.max(-1, Math.min(1, dy)),
      });
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, []);

  // 自然随机眨眼
  useEffect(() => {
    let alive = true;
    let t1: number;
    let t2: number;
    const loop = () => {
      t1 = window.setTimeout(() => {
        if (!alive) return;
        setBlinking(true);
        t2 = window.setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          loop();
        }, 135);
      }, 2200 + Math.random() * 2600);
    };
    loop();
    return () => {
      alive = false;
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  // 外部跳跃信号响应
  useEffect(() => {
    if (jumpSignal <= 0) return;
    setJumping(true);
    setBurstKey((k) => k + 1);
    const t = window.setTimeout(() => setJumping(false), 680);
    return () => clearTimeout(t);
  }, [jumpSignal]);

  // 首页舞台自主走动 & 间歇跳跃状态机
  useEffect(() => {
    if (!roaming) {
      setWalkX(0);
      setIsWalking(false);
      return;
    }

    let alive = true;
    let currentX = 0;
    const timers: number[] = [];

    const scheduleStep = () => {
      if (!alive) return;
      const actionRoll = Math.random();

      if (actionRoll < 0.28) {
        // 原地欢快跳跃
        setIsWalking(false);
        setJumping(true);
        timers.push(
          window.setTimeout(() => {
            if (!alive) return;
            setJumping(false);
            timers.push(window.setTimeout(scheduleStep, 1100 + Math.random() * 900));
          }, 680)
        );
      } else {
        // 决定下一目标巡游坐标（-140 ~ +140px）
        const maxRange = typeof window !== 'undefined' && window.innerWidth < 640 ? 68 : 148;
        let nextX = (Math.random() * 2 - 1) * maxRange;
        if (Math.abs(nextX - currentX) < 42) {
          nextX = currentX > 0 ? -maxRange * 0.7 : maxRange * 0.7;
        }
        const dir: 1 | -1 = nextX >= currentX ? 1 : -1;
        currentX = nextX;
        setWalkFacing(dir);
        setIsWalking(true);
        setWalkX(nextX);

        timers.push(
          window.setTimeout(() => {
            if (!alive) return;
            setIsWalking(false);
            // 停下来偶尔跳一下打招呼
            if (Math.random() < 0.45) {
              setJumping(true);
              timers.push(
                window.setTimeout(() => {
                  if (!alive) return;
                  setJumping(false);
                  timers.push(window.setTimeout(scheduleStep, 1200 + Math.random() * 1000));
                }, 660)
              );
            } else {
              timers.push(window.setTimeout(scheduleStep, 1100 + Math.random() * 900));
            }
          }, 1750)
        );
      }
    };

    timers.push(window.setTimeout(scheduleStep, 900));
    return () => {
      alive = false;
      timers.forEach((id) => clearTimeout(id));
    };
  }, [roaming]);

  const handleInteract = () => {
    setJumping(true);
    setBurstKey((k) => k + 1);
    setClickCount((c) => c + 1);
    window.setTimeout(() => setJumping(false), 680);
    onClick?.();
  };

  const effectiveFacing: 1 | -1 = forcedFacing ?? (roaming ? walkFacing : 1);
  const ex = gaze.x * 4.2 * effectiveFacing;
  const ey = gaze.y * 2.8;
  const isTeacher = mood === 'teacher';
  const showExcitedEyes = jumping || mood === 'excited' || mood === 'download';

  const renderEyes = () => {
    if (blinking) {
      return (
        <g transform={`translate(${ex}, ${ey})`}>
          <path d="M62 64 L74 64" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M96 64 L108 64" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="3.2" strokeLinecap="round" />
        </g>
      );
    }
    if (showExcitedEyes) {
      return (
        <g transform={`translate(${ex}, ${ey})`}>
          {/* 欢快弯弯笑眼 + 能量星光 */}
          <path d="M61 67 Q68 56 75 67" fill="none" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M95 67 Q102 56 109 67" fill="none" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M78 73 Q85 78 92 73" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
        </g>
      );
    }
    if (isTeacher) {
      return (
        <g transform={`translate(${ex}, ${ey})`}>
          {/* 讲师智能镜片感全息眼 */}
          <rect x="60" y="57" width="15" height="14" rx="5" fill="var(--accent-glow, #7CEBC0)" />
          <rect x="95" y="57" width="15" height="14" rx="5" fill="var(--accent-glow, #7CEBC0)" />
          <line x1="75" y1="64" x2="95" y2="64" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="1.8" opacity="0.7" />
          <circle cx="65" cy="61" r="2.2" fill="#ffffff" />
          <circle cx="100" cy="61" r="2.2" fill="#ffffff" />
          <path d="M80 74 Q85 77 90 74" fill="none" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="2" strokeLinecap="round" />
        </g>
      );
    }
    return (
      <g transform={`translate(${ex}, ${ey})`}>
        {/* 灵动圆角菱形全息眼 */}
        <rect x="61" y="56" width="13" height="16" rx="6.5" fill="var(--accent-glow, #7CEBC0)" />
        <rect x="96" y="56" width="13" height="16" rx="6.5" fill="var(--accent-glow, #7CEBC0)" />
        <circle cx="65" cy="61" r="2.5" fill="#ffffff" />
        <circle cx="100" cy="61" r="2.5" fill="#ffffff" />
        <path d="M79 74 Q85 78.5 91 74" fill="none" stroke="var(--accent-glow, #7CEBC0)" strokeWidth="2.1" strokeLinecap="round" />
      </g>
    );
  };

  const bubbleNode = speech && bubblePlacement !== 'none' && (
    <div
      key={speech}
      onClick={handleInteract}
      className="nub-mascot-bubble px-4 py-2 rounded-2xl text-[12.5px] font-medium cursor-pointer max-w-[290px] leading-relaxed text-left"
    >
      <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ background: 'var(--accent)' }} />
      {speech}
    </div>
  );

  return (
    <div
      ref={hostRef}
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{
        flexDirection:
          bubblePlacement === 'top'
            ? 'column'
            : bubblePlacement === 'left'
              ? 'row-reverse'
              : 'row',
        gap: 12,
        transform: roaming ? `translate3d(${walkX}px, 0, 0)` : undefined,
        transition: roaming ? 'transform 1.72s cubic-bezier(0.37, 0.08, 0.22, 1)' : undefined,
      }}
    >
      {bubblePlacement === 'top' && bubbleNode}

      <button
        type="button"
        onClick={handleInteract}
        aria-label="Nub 字母 N 互动机器人，点击跳跃互动"
        className={`relative cursor-pointer border-0 bg-transparent p-0 outline-none ${
          jumping ? 'nub-nbot-jump' : isWalking ? 'nub-nbot-walk-bob' : 'nub-nbot-idle'
        }`}
        style={{ width: size, height: size * 1.12 }}
      >
        {/* 点击或跳跃时绽放的全息粒子光环 */}
        {burstKey > 0 && (
          <span key={burstKey} className="nub-nbot-burst pointer-events-none" />
        )}

        <svg
          viewBox="0 0 180 202"
          width={size}
          height={size * 1.12}
          className="overflow-visible drop-shadow-[0_22px_28px_rgba(10,18,15,0.2)]"
        >
          <defs>
            <linearGradient id="nbotCeramic" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--mascot-shell-hi, #ffffff)" />
              <stop offset="55%" stopColor="var(--mascot-shell-mid, #ecf3ef)" />
              <stop offset="100%" stopColor="var(--mascot-shell-lo, #c7d5ce)" />
            </linearGradient>
            <linearGradient id="nbotAccent" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--accent-glow, #7cebc0)" />
              <stop offset="100%" stopColor="var(--accent, #1b6b51)" />
            </linearGradient>
            <linearGradient id="nbotDarkMetal" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#26312d" />
              <stop offset="100%" stopColor="#0f1513" />
            </linearGradient>
            <linearGradient id="nbotFootGold" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffe08a" />
              <stop offset="50%" stopColor="var(--accent-glow, #7cebc0)" />
              <stop offset="100%" stopColor="var(--accent, #1b6b51)" />
            </linearGradient>
            <radialGradient id="nbotHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent, #1b6b51)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--accent, #1b6b51)" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* 地面投影（跳跃时自动缩小变淡） */}
          <ellipse
            cx="90"
            cy="192"
            rx={jumping ? 26 : 44}
            ry={jumping ? 4 : 7}
            fill="rgba(12, 20, 17, 0.2)"
            style={{ transition: 'all 220ms ease' }}
          />

          {/* 身体整体支持平滑左右转身 */}
          <g
            transform={effectiveFacing === -1 ? 'translate(180, 0) scale(-1, 1)' : undefined}
            style={{ transition: 'transform 220ms ease' }}
          >
            {/* 柔和背景光晕 */}
            <circle cx="90" cy="96" r="64" fill="url(#nbotHalo)" />

            {/* ==================== 双腿与标志性动力右脚 ==================== */}
            {/* 左腿与左脚 */}
            <g className={isWalking ? 'nub-leg-left-walk' : jumping ? 'nub-leg-jump-l' : ''}>
              <rect x="52" y="138" width="14" height="28" rx="7" fill="url(#nbotDarkMetal)" />
              <circle cx="59" cy="150" r="3" fill="var(--accent-glow, #7cebc0)" opacity="0.7" />
              {/* 左脚鞋体 */}
              <path
                d="M46 164 Q46 158 55 158 L67 158 Q74 158 74 166 L74 174 Q74 179 67 179 L48 179 Q42 179 42 173 Z"
                fill="url(#nbotCeramic)"
                stroke="rgba(255,255,255,0.75)"
                strokeWidth="1.6"
              />
              <rect x="46" y="173" width="26" height="4" rx="2" fill="var(--accent, #1b6b51)" opacity="0.75" />
            </g>

            {/* 招牌动力推进右脚（更强调机械关节、能量鞋环与弹跳光焰） */}
            <g className={isWalking ? 'nub-leg-right-walk' : jumping ? 'nub-leg-jump-r' : 'nub-right-foot-tap'}>
              {/* 右腿机械减震柱 */}
              <rect x="114" y="136" width="16" height="30" rx="8" fill="url(#nbotDarkMetal)" />
              <rect x="118" y="142" width="8" height="14" rx="4" fill="url(#nbotAccent)" />
              {/* 右脚能量推进靴 */}
              <path
                d="M107 165 Q107 157 117 157 L134 157 Q144 157 145 168 L145 175 Q145 182 135 182 L111 182 Q104 182 104 174 Z"
                fill="url(#nbotFootGold)"
                stroke="rgba(255,255,255,0.88)"
                strokeWidth="1.8"
              />
              {/* 右脚靴面高光与能源徽标 */}
              <path d="M114 164 L135 164" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" opacity="0.75" />
              <circle cx="122" cy="172" r="3.5" fill="#0f1513" />
              <circle cx="122" cy="172" r="1.8" fill="#ffffff" />
              {/* 跳跃时右脚底喷射光焰 */}
              {jumping && (
                <path
                  d="M114 183 L124 198 L134 183 Z"
                  fill="var(--accent-glow, #7cebc0)"
                  opacity="0.92"
                />
              )}
            </g>

            {/* ==================== 左手（灵巧挥手/摆臂） ==================== */}
            <g className={isWalking ? 'nub-arm-left-walk' : jumping ? 'nub-arm-cheer-l' : 'nub-arm-wave-l'}>
              {/* 左肩磁力关节 */}
              <circle cx="38" cy="84" r="7.5" fill="url(#nbotDarkMetal)" stroke="var(--accent-glow, #7cebc0)" strokeWidth="1.4" />
              {/* 左上臂与手掌 */}
              <path
                d="M34 88 C20 96, 16 112, 22 124"
                fill="none"
                stroke="url(#nbotCeramic)"
                strokeWidth="11"
                strokeLinecap="round"
              />
              <path
                d="M34 88 C20 96, 16 112, 22 124"
                fill="none"
                stroke="var(--accent, #1b6b51)"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeDasharray="6 6"
              />
              {/* 左手掌与手指 */}
              <circle cx="23" cy="126" r="8.5" fill="url(#nbotCeramic)" stroke="rgba(255,255,255,0.82)" strokeWidth="1.5" />
              <circle cx="23" cy="126" r="3.2" fill="url(#nbotAccent)" />
            </g>

            {/* ==================== 字母「N」立体核心机身 ==================== */}
            {/* 顶部迷你天线光核 */}
            <g className="nub-crystal-bob">
              <line x1="56" y1="22" x2="56" y2="38" stroke="var(--accent, #1b6b51)" strokeWidth="3" strokeLinecap="round" />
              <polygon
                points="56,10 64,19 56,28 48,19"
                fill="url(#nbotAccent)"
                stroke="#ffffff"
                strokeWidth="1.3"
              />
            </g>

            {/* 立体大写字母「N」外轮廓底托（一眼看出是字母 N 机器人！） */}
            {/* 1) N 左立柱 */}
            <rect
              x="40"
              y="36"
              width="30"
              height="108"
              rx="14"
              fill="url(#nbotCeramic)"
              stroke="rgba(255,255,255,0.88)"
              strokeWidth="2"
            />
            {/* 2) N 右立柱 */}
            <rect
              x="110"
              y="36"
              width="30"
              height="108"
              rx="14"
              fill="url(#nbotCeramic)"
              stroke="rgba(255,255,255,0.88)"
              strokeWidth="2"
            />
            {/* 3) N 中央对角能量斜梁（连接左上到右下，构成标志性字母 N） */}
            <path
              d="M57 50 L123 130"
              stroke="url(#nbotCeramic)"
              strokeWidth="31"
              strokeLinecap="round"
            />
            <path
              d="M57 50 L123 130"
              stroke="url(#nbotAccent)"
              strokeWidth="12"
              strokeLinecap="round"
              opacity="0.95"
            />
            {/* 斜梁中央高光电路细线 */}
            <path
              d="M64 59 L116 121"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray="10 8"
              opacity="0.72"
            />

            {/* N 左右立柱的科技发光槽 */}
            <rect x="49" y="96" width="6" height="34" rx="3" fill="url(#nbotAccent)" opacity="0.88" />
            <rect x="125" y="48" width="6" height="34" rx="3" fill="url(#nbotAccent)" opacity="0.88" />

            {/* 横跨字母 N 上半部的曲面全息光学眼罩（赋予机器人生动表情） */}
            <rect
              x="47"
              y="46"
              width="86"
              height="40"
              rx="16"
              fill="url(#nbotDarkMetal)"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.8"
            />
            {/* 眼罩弧面反光 */}
            <path d="M58 51 L94 51" stroke="#ffffff" strokeOpacity="0.26" strokeWidth="2.2" strokeLinecap="round" />

            {/* 全息双眼与表情 */}
            {renderEyes()}

            {/* ==================== 右手（普通摆臂 / 讲师模式握全息激光教鞭） ==================== */}
            <g className={isTeacher ? 'nub-arm-teacher' : isWalking ? 'nub-arm-right-walk' : jumping ? 'nub-arm-cheer-r' : 'nub-arm-wave-r'}>
              {/* 右肩关节 */}
              <circle cx="142" cy="84" r="7.5" fill="url(#nbotDarkMetal)" stroke="var(--accent-glow, #7cebc0)" strokeWidth="1.4" />
              {isTeacher ? (
                <>
                  {/* 讲师抬臂指向大屏 */}
                  <path
                    d="M146 84 C162 76, 168 62, 162 48"
                    fill="none"
                    stroke="url(#nbotCeramic)"
                    strokeWidth="11"
                    strokeLinecap="round"
                  />
                  <circle cx="161" cy="46" r="8.5" fill="url(#nbotCeramic)" stroke="#ffffff" strokeWidth="1.5" />
                  {/* 发光全息教鞭 */}
                  <line
                    x1="158"
                    y1="44"
                    x2="196"
                    y2="14"
                    stroke="url(#nbotAccent)"
                    strokeWidth="3.8"
                    strokeLinecap="round"
                  />
                  <circle cx="198" cy="12" r="5" fill="var(--accent-glow, #7cebc0)" className="nub-antenna-pulse" />
                </>
              ) : (
                <>
                  <path
                    d="M146 88 C160 96, 164 112, 158 124"
                    fill="none"
                    stroke="url(#nbotCeramic)"
                    strokeWidth="11"
                    strokeLinecap="round"
                  />
                  <path
                    d="M146 88 C160 96, 164 112, 158 124"
                    fill="none"
                    stroke="var(--accent, #1b6b51)"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeDasharray="6 6"
                  />
                  <circle cx="157" cy="126" r="8.5" fill="url(#nbotCeramic)" stroke="rgba(255,255,255,0.82)" strokeWidth="1.5" />
                  <circle cx="157" cy="126" r="3.2" fill="url(#nbotAccent)" />
                </>
              )}
            </g>
          </g>
        </svg>

        {/* 点击互动彩蛋计数微标 */}
        {clickCount > 0 && roaming && (
          <span
            className="absolute -bottom-1 left-1/2 -translate-x-1/2 text-[10px] font-mono px-2 py-0.5 rounded-full whitespace-nowrap"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            ✦ 互动 ×{clickCount}
          </span>
        )}
      </button>

      {(bubblePlacement === 'right' || bubblePlacement === 'left') && bubbleNode}
    </div>
  );
};
