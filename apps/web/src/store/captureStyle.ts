/**
 * Alt + Space 全局快记搜索框样式配置存储与跨窗口同步
 * 支持在「设置 → 快记浮窗」中自由调试外观参数，并实时同步到独立透明搜索窗 (/widget/capture)
 */
export type CaptureStylePreset = 'aurora-glass' | 'cyber-gold' | 'minimal-light' | 'neon-prism';

export interface QuickCaptureStyleConfig {
  preset: CaptureStylePreset;
  width: number;
  radius: number;
  opacity: number;
  fontSize: number;
  showMascot: boolean;
  mascotSize: number;
}

export const DEFAULT_CAPTURE_STYLE: QuickCaptureStyleConfig = {
  preset: 'aurora-glass',
  width: 660,
  radius: 24,
  opacity: 0.94,
  fontSize: 15,
  showMascot: true,
  mascotSize: 74,
};

export const CAPTURE_STYLE_PRESETS: Record<
  CaptureStylePreset,
  {
    name: string;
    desc: string;
    bg: (opacity: number) => string;
    text: string;
    muted: string;
    border: string;
    aiBorder: string;
    shadow: string;
    chipBg: string;
  }
> = {
  'aurora-glass': {
    name: '极光磨砂玻璃',
    desc: '通透高级玻璃质感，自动融合当前主题色',
    bg: (op) => `color-mix(in srgb, var(--group-bg) ${Math.round(op * 100)}%, transparent)`,
    text: 'var(--on-surface)',
    muted: 'var(--on-surface-variant)',
    border: '1.5px solid color-mix(in srgb, var(--primary) 30%, var(--outline-variant))',
    aiBorder: '1.8px solid color-mix(in srgb, var(--primary) 72%, transparent)',
    shadow: '0 24px 64px -14px rgba(10, 22, 18, 0.34), inset 0 1px 0 rgba(255,255,255,0.45)',
    chipBg: 'var(--surface-container)',
  },
  'cyber-gold': {
    name: '深邃暗金 3A',
    desc: '深空黑底配琥珀金边，与 3A 桌面便签浑然一体',
    bg: (op) => `rgba(14, 19, 24, ${Math.max(0.72, op).toFixed(2)})`,
    text: '#F1F5F9',
    muted: '#94A3B8',
    border: '1.5px solid rgba(245, 196, 81, 0.52)',
    aiBorder: '1.8px solid rgba(110, 240, 189, 0.78)',
    shadow: '0 26px 68px -12px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255,255,255,0.16)',
    chipBg: 'rgba(255, 255, 255, 0.1)',
  },
  'minimal-light': {
    name: '纯净极简白',
    desc: '克制利落的纯白浮动胶囊，聚焦输入本身',
    bg: (op) => `rgba(255, 255, 255, ${Math.max(0.75, op).toFixed(2)})`,
    text: '#111827',
    muted: '#6B7280',
    border: '1.5px solid rgba(15, 23, 42, 0.14)',
    aiBorder: '1.8px solid var(--primary)',
    shadow: '0 24px 60px -14px rgba(15, 23, 42, 0.22)',
    chipBg: 'rgba(15, 23, 42, 0.06)',
  },
  'neon-prism': {
    name: '棱镜霓虹光晕',
    desc: '科技青绿极光描边，极具未来感视觉冲击',
    bg: (op) => `rgba(11, 20, 22, ${Math.max(0.72, op).toFixed(2)})`,
    text: '#ECFDF5',
    muted: '#86EFAC',
    border: '1.6px solid rgba(110, 240, 189, 0.56)',
    aiBorder: '2px solid #6EF0BD',
    shadow: '0 24px 68px -10px rgba(16, 185, 129, 0.34), 0 0 24px rgba(110, 240, 189, 0.18)',
    chipBg: 'rgba(110, 240, 189, 0.14)',
  },
};

const STORAGE_KEY = 'nub_capture_style';

export function loadCaptureStyle(): QuickCaptureStyleConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CAPTURE_STYLE;
    const parsed = JSON.parse(raw) as Partial<QuickCaptureStyleConfig>;
    return {
      preset: parsed.preset && parsed.preset in CAPTURE_STYLE_PRESETS ? parsed.preset : DEFAULT_CAPTURE_STYLE.preset,
      width: Math.max(520, Math.min(820, Number(parsed.width) || DEFAULT_CAPTURE_STYLE.width)),
      radius: Math.max(12, Math.min(34, Number(parsed.radius) || DEFAULT_CAPTURE_STYLE.radius)),
      opacity: Math.max(0.68, Math.min(1, Number(parsed.opacity) || DEFAULT_CAPTURE_STYLE.opacity)),
      fontSize: Math.max(14, Math.min(18, Number(parsed.fontSize) || DEFAULT_CAPTURE_STYLE.fontSize)),
      showMascot: parsed.showMascot !== false,
      mascotSize: Math.max(54, Math.min(96, Number(parsed.mascotSize) || DEFAULT_CAPTURE_STYLE.mascotSize)),
    };
  } catch {
    return DEFAULT_CAPTURE_STYLE;
  }
}

export function saveCaptureStyle(cfg: QuickCaptureStyleConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('nub-desktop-sync');
      ch.postMessage({ type: 'capture-style-updated' });
      ch.close();
    }
    window.dispatchEvent(new CustomEvent('nub-capture-style-changed', { detail: cfg }));
  } catch {
    // 忽略
  }
}
