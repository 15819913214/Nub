/**
 * 纯 WebAudio 实时合成专注白噪音引擎（零外部音频文件依赖，支持离线与桌面便签）
 * 内置 4 种环境声景：
 * - rain: 细雨声（柔和粉红噪声 + 带通雨丝质感）
 * - cafe: 咖啡馆（暖棕色低频环境底噪 + 温暖中频包络）
 * - forest: 林间风声（缓慢 LFO 扫频带通滤波自然风声）
 * - fireplace: 壁炉暖火（深沉暖噪 + 随机微弱木柴爆裂声）
 */

export type WhiteNoiseKind = 'rain' | 'cafe' | 'forest' | 'fireplace';

export const WHITE_NOISE_OPTIONS: Array<{ id: WhiteNoiseKind; label: string }> = [
  { id: 'rain', label: '细雨' },
  { id: 'cafe', label: '咖啡馆' },
  { id: 'forest', label: '林风' },
  { id: 'fireplace', label: '壁炉' },
];

class WhiteNoiseEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private lfoNode: OscillatorNode | null = null;
  private playing = false;
  private kind: WhiteNoiseKind = 'rain';
  private volume = 0.28;

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private buildNoiseBuffer(ctx: AudioContext, kind: WhiteNoiseKind): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 4; // 4 秒无缝循环缓冲
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let lastOut = 0;

      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        if (kind === 'rain') {
          // 粉红噪声质感（细密雨声）
          b0 = 0.99765 * b0 + white * 0.099046;
          b1 = 0.963 * b1 + white * 0.2965164;
          b2 = 0.57 * b2 + white * 1.0526913;
          data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.085;
        } else if (kind === 'cafe') {
          // 柔和棕色底噪（咖啡厅人声嗡嗡氛围）
          lastOut = (lastOut + 0.03 * white) / 1.03;
          data[i] = lastOut * 2.4;
        } else if (kind === 'forest') {
          // 轻盈带呼吸感的粉红底噪（配合 LFO 滤波模拟林风）
          b0 = 0.995 * b0 + white * 0.12;
          data[i] = b0 * 0.45;
        } else {
          // 壁炉暖火：低沉暖噪 + 偶尔轻微火星噼啪声
          lastOut = (lastOut + 0.025 * white) / 1.025;
          const crackle = Math.random() > 0.9994 ? (Math.random() * 2 - 1) * 0.32 : 0;
          data[i] = lastOut * 2.2 + crackle;
        }
      }
    }
    return buffer;
  }

  start(kind: WhiteNoiseKind = this.kind, volume = this.volume): boolean {
    this.stop();
    this.kind = kind;
    this.volume = Math.max(0.05, Math.min(1, volume));
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const src = ctx.createBufferSource();
      src.buffer = this.buildNoiseBuffer(ctx, kind);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      if (kind === 'rain') {
        filter.type = 'bandpass';
        filter.frequency.value = 1350;
        filter.Q.value = 0.65;
      } else if (kind === 'cafe') {
        filter.type = 'lowpass';
        filter.frequency.value = 680;
      } else if (kind === 'forest') {
        filter.type = 'bandpass';
        filter.frequency.value = 520;
        filter.Q.value = 1.2;
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.14; // 缓慢自然风浪起伏
        lfoGain.gain.value = 220;
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);
        lfo.start();
        this.lfoNode = lfo;
      } else {
        filter.type = 'lowpass';
        filter.frequency.value = 460;
      }

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(this.volume, ctx.currentTime + 0.25);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();

      this.sourceNode = src;
      this.masterGain = gain;
      this.playing = true;
      return true;
    } catch {
      this.playing = false;
      return false;
    }
  }

  setVolume(val: number) {
    this.volume = Math.max(0.05, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.08);
    }
  }

  stop() {
    try {
      this.sourceNode?.stop();
      this.sourceNode?.disconnect();
    } catch {
      // 忽略
    }
    try {
      this.lfoNode?.stop();
      this.lfoNode?.disconnect();
    } catch {
      // 忽略
    }
    try {
      this.masterGain?.disconnect();
    } catch {
      // 忽略
    }
    this.sourceNode = null;
    this.lfoNode = null;
    this.masterGain = null;
    this.playing = false;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getKind(): WhiteNoiseKind {
    return this.kind;
  }
}

export const whiteNoiseEngine = new WhiteNoiseEngine();

/** 播放番茄专注完成柔和提示和弦 */
export function playPomodoroFinishChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = ctx.currentTime + idx * 0.11;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
    setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch {
    // 忽略
  }
}
