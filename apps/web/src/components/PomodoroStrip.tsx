/**
 * 便签内嵌紧凑型番茄专注 + 白噪音微条
 * - 支持开始 / 暂停 / 重置 / 预设时长切换 (15m / 25m / 45m)
 * - 支持关联当前便签内具体任务，专注时段自动累加计入任务 focus_seconds 与 focus_sessions
 * - 内置 4 种 WebAudio 环境白噪音开关与切换（细雨 / 咖啡馆 / 林风 / 壁炉）
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Task } from '@nub/core';
import {
  WHITE_NOISE_OPTIONS,
  playPomodoroFinishChime,
  whiteNoiseEngine,
  type WhiteNoiseKind,
} from '../services/whiteNoise';

const PRESET_MINUTES = [25, 15, 45] as const;

interface PomodoroStripProps {
  linkedTask: Task | null;
  onRecordFocus: (taskId: string, elapsedSeconds: number) => Promise<void> | void;
}

export function formatFocusMinutes(seconds?: number): string {
  const s = seconds ?? 0;
  if (s <= 0) return '';
  if (s < 60) return `${s}s`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h}h${rem}m` : `${h}h`;
}

export const PomodoroStrip: React.FC<PomodoroStripProps> = ({ linkedTask, onRecordFocus }) => {
  const [presetIdx, setPresetIdx] = useState(0);
  const totalSec = PRESET_MINUTES[presetIdx] * 60;
  const [remainingSec, setRemainingSec] = useState<number>(totalSec);
  const [running, setRunning] = useState(false);
  const [noiseOn, setNoiseOn] = useState(false);
  const [noiseKind, setNoiseKind] = useState<WhiteNoiseKind>('rain');
  const [savedTip, setSavedTip] = useState<string | null>(null);

  const elapsedSinceLastCommitRef = useRef<number>(0);
  const linkedTaskIdRef = useRef<string | null>(linkedTask?.id ?? null);
  linkedTaskIdRef.current = linkedTask?.id ?? null;

  // 卸载时自动停止白噪音
  useEffect(() => {
    return () => {
      whiteNoiseEngine.stop();
    };
  }, []);

  const commitElapsed = async (minSeconds = 1) => {
    const sec = elapsedSinceLastCommitRef.current;
    const tid = linkedTaskIdRef.current;
    if (sec < minSeconds || !tid) return;
    elapsedSinceLastCommitRef.current = 0;
    await onRecordFocus(tid, sec);
    setSavedTip(`+${sec < 60 ? `${sec}s` : `${Math.max(1, Math.round(sec / 60))}m`}`);
    window.setTimeout(() => setSavedTip(null), 1800);
  };

  // 每秒倒计时，归零自动播放提示音并把本轮专注时长计入关联任务统计
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      elapsedSinceLastCommitRef.current += 1;
      setRemainingSec((prev) => {
        if (prev <= 1) {
          setRunning(false);
          playPomodoroFinishChime();
          void commitElapsed(1);
          return PRESET_MINUTES[presetIdx] * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, presetIdx]);

  const toggleRun = () => {
    setRunning((v) => !v);
  };

  const handleReset = () => {
    setRunning(false);
    elapsedSinceLastCommitRef.current = 0;
    setRemainingSec(PRESET_MINUTES[presetIdx] * 60);
  };

  const cyclePreset = () => {
    if (running) return;
    const nextIdx = (presetIdx + 1) % PRESET_MINUTES.length;
    setPresetIdx(nextIdx);
    setRemainingSec(PRESET_MINUTES[nextIdx] * 60);
    elapsedSinceLastCommitRef.current = 0;
  };

  const toggleNoise = () => {
    if (noiseOn) {
      whiteNoiseEngine.stop();
      setNoiseOn(false);
    } else {
      whiteNoiseEngine.start(noiseKind);
      setNoiseOn(true);
    }
  };

  const cycleNoiseKind = () => {
    const idx = WHITE_NOISE_OPTIONS.findIndex((o) => o.id === noiseKind);
    const next = WHITE_NOISE_OPTIONS[(idx + 1) % WHITE_NOISE_OPTIONS.length].id;
    setNoiseKind(next);
    if (noiseOn) {
      whiteNoiseEngine.start(next);
    }
  };

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');
  const noiseLabel = WHITE_NOISE_OPTIONS.find((o) => o.id === noiseKind)?.label ?? '细雨';

  return (
    <div
      data-pomodoro-strip="true"
      onPointerDown={(e) => e.stopPropagation()}
      className="h-[32px] px-2.5 flex items-center justify-between gap-1.5 border-b border-white/[0.07] shrink-0 text-[11px]"
      style={{
        background: running
          ? 'linear-gradient(90deg, rgba(110, 240, 189, 0.12), rgba(245, 196, 81, 0.08))'
          : 'rgba(255, 255, 255, 0.025)',
      }}
    >
      {/* 左侧：番茄倒计时 + 开始/暂停 + 重置 + 记入统计 */}
      <div className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          data-pomodoro-preset="true"
          onClick={cyclePreset}
          title="切换专注时长 (25/15/45分钟)"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-mono font-bold tabular-nums cursor-pointer hover:bg-white/10 transition-colors"
          style={{ color: running ? '#6ef0bd' : '#f8d57e' }}
        >
          <Timer size={11} />
          <span data-pomodoro-clock="true">
            {mm}:{ss}
          </span>
        </button>

        <button
          type="button"
          data-pomodoro-toggle="true"
          onClick={toggleRun}
          title={running ? '暂停专注' : '开始专注'}
          className="w-5 h-5 rounded-md flex items-center justify-center cursor-pointer transition-colors"
          style={{
            background: running ? 'rgba(245, 196, 81, 0.24)' : 'rgba(110, 240, 189, 0.2)',
            color: running ? '#f8d57e' : '#6ef0bd',
          }}
        >
          {running ? <Pause size={10} /> : <Play size={10} />}
        </button>

        <button
          type="button"
          data-pomodoro-reset="true"
          onClick={handleReset}
          title="重置"
          className="w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <RotateCcw size={10} />
        </button>

        {(running || elapsedSinceLastCommitRef.current > 0) && linkedTask && (
          <button
            type="button"
            data-pomodoro-commit="true"
            onClick={() => {
              setRunning(false);
              void commitElapsed(1);
            }}
            title="结束本段并计入任务专注时长"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-emerald-400/20 text-emerald-200 hover:bg-emerald-400/30 cursor-pointer shrink-0"
          >
            <CheckCircle2 size={10} />
            <span>记入</span>
          </button>
        )}

        {savedTip && (
          <span
            data-pomodoro-saved="true"
            className="text-[10px] font-mono font-bold text-emerald-300 shrink-0"
          >
            {savedTip}
          </span>
        )}

        {linkedTask && !savedTip && (
          <span
            data-pomodoro-linked-title="true"
            className="text-[10px] text-slate-400 truncate max-w-[82px]"
            title={`关联任务：${linkedTask.title}`}
          >
            · {linkedTask.title}
          </span>
        )}
      </div>

      {/* 右侧：白噪音开关 + 环境音切换 */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          data-whitenoise-toggle="true"
          onClick={toggleNoise}
          title={noiseOn ? '关闭白噪音' : '开启白噪音'}
          className="w-5 h-5 rounded-md flex items-center justify-center cursor-pointer transition-colors"
          style={{
            background: noiseOn ? 'rgba(110, 240, 189, 0.22)' : 'rgba(255,255,255,0.06)',
            color: noiseOn ? '#6ef0bd' : '#94a3b8',
          }}
        >
          {noiseOn ? <Volume2 size={11} /> : <VolumeX size={11} />}
        </button>
        <button
          type="button"
          data-whitenoise-kind="true"
          onClick={cycleNoiseKind}
          title="切换白噪音环境音"
          className="px-1.5 py-0.5 rounded-md text-[10px] font-medium cursor-pointer transition-colors"
          style={{
            background: noiseOn ? 'rgba(110, 240, 189, 0.14)' : 'rgba(255,255,255,0.05)',
            color: noiseOn ? '#a7f3d0' : '#94a3b8',
          }}
        >
          {noiseLabel}
        </button>
      </div>
    </div>
  );
};
