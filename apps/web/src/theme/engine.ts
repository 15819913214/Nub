/**
 * HCT 主题色与 Material 3 色阶生成引擎 + WebAudio 完成音效
 * 支持 8 种预设色、任意自定义 #rrggbb 色相自动推导明暗两套高对比语义色
 */
import { argbFromHex, hexFromArgb, Hct, TonalPalette } from '@material/material-color-utilities';
import { ACCENT_PRESETS, FOLDER_COLORS, type ColorScheme, type ThemeKind } from '@nub/core';

export function resolveFolderHex(color?: string | null): string | null {
  if (!color) return null;
  if (color.startsWith('#')) return color;
  return FOLDER_COLORS.find((c) => c.id === color)?.hex ?? null;
}

/** 根据 HCT 色相与明暗模式生成完整 Material 3 颜色角色表 */
export function buildAccentTokens(accent: string, isDark: boolean): Record<string, string> {
  if (!accent || accent === 'emerald') {
    return isDark
      ? {
          '--primary': '#8BD6B6',
          '--on-primary': '#003827',
          '--primary-container': '#00513B',
          '--on-primary-container': '#A6F2D1',
          '--secondary-container': '#334B40',
          '--on-secondary-container': '#D5EFE1',
          '--surface': '#0F1512',
          '--group-bg': '#1B211E',
          '--surface-low': '#171D1A',
          '--surface-container': '#222825',
          '--surface-high': '#2A302D',
          '--surface-highest': '#343A37',
          '--on-surface': '#DEE4DF',
          '--on-surface-variant': '#BFC9C2',
          '--outline': '#89938D',
          '--outline-variant': '#3F4944',
          '--rail': '#56605A',
          '--seg-on': '#3A413D',
          '--inverse-surface': '#DEE4DF',
          '--on-inverse-surface': '#2C322E',
          '--inverse-primary': '#1B6B51',
        }
      : {
          '--primary': '#1B6B51',
          '--on-primary': '#FFFFFF',
          '--primary-container': '#A6F2D1',
          '--on-primary-container': '#002116',
          '--secondary-container': '#CEE9DB',
          '--on-secondary-container': '#0F261D',
          '--surface': '#F5FBF6',
          '--group-bg': '#FFFFFF',
          '--surface-low': '#EFF5F0',
          '--surface-container': '#E9EFEA',
          '--surface-high': '#E4EAE5',
          '--surface-highest': '#DEE4DF',
          '--on-surface': '#171D1A',
          '--on-surface-variant': '#404944',
          '--outline': '#707973',
          '--outline-variant': '#BFC9C2',
          '--rail': '#BFC9C2',
          '--seg-on': '#FFFFFF',
          '--inverse-surface': '#2C322E',
          '--on-inverse-surface': '#ECF2ED',
          '--inverse-primary': '#8BD6B6',
        };
  }

  let isGray = accent === 'gray';
  let hue = 162;

  if (!isGray) {
    const preset = ACCENT_PRESETS.find((p) => p.id === accent);
    if (preset) {
      hue = preset.hue;
    } else if (/^#[0-9a-fA-F]{6}$/.test(accent)) {
      const hct = Hct.fromInt(argbFromHex(accent));
      if (hct.chroma < 8) isGray = true;
      else hue = hct.hue;
    }
  }

  const primary = TonalPalette.fromHueAndChroma(hue, isGray ? 0 : 36);
  const secondary = TonalPalette.fromHueAndChroma(hue, isGray ? 0 : 16);
  const neutral = TonalPalette.fromHueAndChroma(hue, isGray ? 0 : 6);
  const neutralVar = TonalPalette.fromHueAndChroma(hue, isGray ? 0 : 8);

  if (isDark) {
    return {
      '--primary': hexFromArgb(primary.tone(80)),
      '--on-primary': hexFromArgb(primary.tone(20)),
      '--primary-container': hexFromArgb(primary.tone(30)),
      '--on-primary-container': hexFromArgb(primary.tone(90)),
      '--secondary-container': hexFromArgb(secondary.tone(30)),
      '--on-secondary-container': hexFromArgb(secondary.tone(90)),
      '--surface': hexFromArgb(neutral.tone(6)),
      '--group-bg': hexFromArgb(neutral.tone(12)),
      '--surface-low': hexFromArgb(neutral.tone(10)),
      '--surface-container': hexFromArgb(neutral.tone(16)),
      '--surface-high': hexFromArgb(neutral.tone(19)),
      '--surface-highest': hexFromArgb(neutral.tone(24)),
      '--on-surface': hexFromArgb(neutral.tone(90)),
      '--on-surface-variant': hexFromArgb(neutralVar.tone(80)),
      '--outline': hexFromArgb(neutralVar.tone(60)),
      '--outline-variant': hexFromArgb(neutralVar.tone(30)),
      '--rail': hexFromArgb(neutralVar.tone(40)),
      '--seg-on': hexFromArgb(neutral.tone(27)),
      '--inverse-surface': hexFromArgb(neutral.tone(90)),
      '--on-inverse-surface': hexFromArgb(neutral.tone(20)),
      '--inverse-primary': hexFromArgb(primary.tone(40)),
    };
  }

  return {
    '--primary': hexFromArgb(primary.tone(40)),
    '--on-primary': '#FFFFFF',
    '--primary-container': hexFromArgb(primary.tone(90)),
    '--on-primary-container': hexFromArgb(primary.tone(10)),
    '--secondary-container': hexFromArgb(secondary.tone(90)),
    '--on-secondary-container': hexFromArgb(secondary.tone(10)),
    '--surface': hexFromArgb(neutral.tone(98)),
    '--group-bg': '#FFFFFF',
    '--surface-low': hexFromArgb(neutral.tone(96)),
    '--surface-container': hexFromArgb(neutral.tone(94)),
    '--surface-high': hexFromArgb(neutral.tone(92)),
    '--surface-highest': hexFromArgb(neutral.tone(90)),
    '--on-surface': hexFromArgb(neutral.tone(10)),
    '--on-surface-variant': hexFromArgb(neutralVar.tone(30)),
    '--outline': hexFromArgb(neutralVar.tone(50)),
    '--outline-variant': hexFromArgb(neutralVar.tone(80)),
    '--rail': hexFromArgb(neutralVar.tone(80)),
    '--seg-on': '#FFFFFF',
    '--inverse-surface': hexFromArgb(neutral.tone(20)),
    '--on-inverse-surface': hexFromArgb(neutral.tone(95)),
    '--inverse-primary': hexFromArgb(primary.tone(80)),
  };
}

/** 将主题、明暗与主题色实时应用到 documentElement */
export function applyAppAppearance(params: {
  theme: ThemeKind;
  colorScheme: ColorScheme;
  accent: string;
  glassBlur?: number;
  glassOpacity?: number;
}): boolean {
  const isDark =
    params.colorScheme === 'dark' ||
    (params.colorScheme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const root = document.documentElement;
  root.dataset.colorScheme = isDark ? 'dark' : 'light';
  root.dataset.theme = isDark ? 'dark' : 'light';
  root.dataset.appTheme = params.theme;

  const tokens = buildAccentTokens(params.accent, isDark);
  for (const [k, v] of Object.entries(tokens)) {
    // plain 与 paper 主题保留自身的表面底色，但仍应用主色与容器色
    if (
      (params.theme === 'plain' || params.theme === 'paper') &&
      (k.startsWith('--surface') || k === '--group-bg' || k === '--outline-variant')
    ) {
      root.style.removeProperty(k);
    } else {
      root.style.setProperty(k, v);
    }
  }

  root.style.setProperty('--glass-blur', `${Math.round(((params.glassBlur ?? 60) / 100) * 28)}px`);
  root.style.setProperty('--glass-opacity', `${Math.max(0.2, Math.min(0.95, (params.glassOpacity ?? 56) / 100))}`);

  try {
    localStorage.setItem('nub_color_scheme', params.colorScheme);
    localStorage.setItem('nub_theme', params.theme);
  } catch {
    // 忽略隐私模式限制
  }

  return isDark;
}

/** 轻量清脆的完成提示音效（WebAudio 零外部音频资源依赖） */
export function playCompleteSound(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now); // D5
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08); // A5
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    setTimeout(() => ctx.close().catch(() => {}), 320);
  } catch {
    // 忽略自动播放限制
  }
}
