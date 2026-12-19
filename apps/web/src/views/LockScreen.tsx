/**
 * 网页端 4–6 位 PIN 隐私锁屏组件
 * 连错 5 次自动切换为恢复码解锁
 */
import React, { useState } from 'react';
import { KeyRound, Lock } from 'lucide-react';
import { useNub } from '../store/NubContext';

export const LockScreen: React.FC = () => {
  const { isLocked, lockReason, unlockWithPin, unlockWithRecovery } = useNub();
  const [pin, setPin] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  if (!isLocked) return null;

  const submitPin = async () => {
    setErr(null);
    const ok = await unlockWithPin(pin);
    if (ok) {
      setPin('');
      setAttempts(0);
    } else {
      const next = attempts + 1;
      setAttempts(next);
      setPin('');
      if (next >= 5) {
        setRecoveryMode(true);
        setErr('PIN 连续输入错误 5 次，请使用恢复码解锁');
      } else {
        setErr(`PIN 错误（还可尝试 ${5 - next} 次）`);
      }
    }
  };

  const submitRecovery = async () => {
    setErr(null);
    const ok = await unlockWithRecovery(recoveryCode);
    if (ok) {
      setRecoveryCode('');
      setRecoveryMode(false);
      setAttempts(0);
    } else {
      setErr('恢复码有误');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur-xl"
      style={{ background: 'color-mix(in srgb, var(--surface) 92%, transparent)' }}
    >
      <div
        className="w-full max-w-[360px] p-7 text-center space-y-5 nub-animate-in"
        style={{
          background: 'var(--group-bg)',
          borderRadius: 'var(--radius-dialog)',
          boxShadow: 'var(--shadow-3)',
          border: '1px solid var(--outline-variant)',
        }}
      >
        <div
          className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center"
          style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}
        >
          {recoveryMode ? <KeyRound size={26} /> : <Lock size={26} />}
        </div>

        <div>
          <h2 className="text-lg font-bold">Nub 已锁定</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--on-surface-variant)' }}>
            {lockReason || '请输入 PIN 解锁'}
          </p>
        </div>

        {!recoveryMode ? (
          <div className="space-y-3">
            <input
              autoFocus
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && pin.length >= 4 && submitPin()}
              placeholder="输入 4–6 位数字 PIN"
              className="w-full text-center tracking-[0.5em] text-xl font-mono px-4 py-3 rounded-xl border outline-none"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            {err && <div className="text-xs font-medium" style={{ color: 'var(--error)' }}>{err}</div>}
            <button
              type="button"
              disabled={pin.length < 4}
              onClick={submitPin}
              className="w-full py-2.5 rounded-full text-sm font-medium cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
            >
              解锁
            </button>
            <button
              type="button"
              onClick={() => setRecoveryMode(true)}
              className="text-xs cursor-pointer hover:underline"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              忘记 PIN？使用恢复码解锁
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              autoFocus
              type="text"
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitRecovery()}
              placeholder="输入恢复码"
              className="w-full text-center font-mono text-sm px-4 py-3 rounded-xl border outline-none uppercase"
              style={{ background: 'var(--surface-low)', borderColor: 'var(--outline-variant)' }}
            />
            {err && <div className="text-xs font-medium" style={{ color: 'var(--error)' }}>{err}</div>}
            <button
              type="button"
              disabled={!recoveryCode.trim()}
              onClick={submitRecovery}
              className="w-full py-2.5 rounded-full text-sm font-medium cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
            >
              验证恢复码并解锁
            </button>
            {attempts < 5 && (
              <button
                type="button"
                onClick={() => setRecoveryMode(false)}
                className="text-xs cursor-pointer hover:underline"
                style={{ color: 'var(--on-surface-variant)' }}
              >
                返回输入 PIN
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
