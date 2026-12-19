/**
 * 三合一「日期和提醒」弹窗
 * 完整实现：截止（按日期 / 前置完成后 N 天）、时段开始、可做时间（按日期 / 截止前 N 天）、
 * 固定 6 行农历/节假日月历、自研可键盘输入+5分钟刻度滚轮时间选择器、公历/农历/法定工作日重复与多选提醒
 */
import React, { useMemo, useState } from 'react';
import { Bell, ChevronLeft, ChevronRight, Clock, Repeat, X } from 'lucide-react';
import {
  daysInMonth,
  getDayCalendarInfo,
  isoWeekday,
  shiftDate,
  solarToLunar,
  todayStr,
  type DateStr,
  type Due,
  type DueAfter,
  type Reminder,
  type RepeatRule,
  type TimeStr,
} from '@nub/core';
import { useNub } from '../store/NubContext';

export interface DateRemindValue {
  due: Due | null;
  due_after: DueAfter | null;
  start: DateStr | null;
  start_time: TimeStr | null;
  start_reminders?: Reminder[];
}

interface DateRemindDialogProps {
  initialTab?: 'due' | 'from' | 'start';
  hasPrereqs?: boolean;
  value: DateRemindValue;
  onSave: (val: DateRemindValue) => void;
  onClose: () => void;
}

const WEEKDAYS_MON = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAYS_SUN = ['日', '一', '二', '三', '四', '五', '六'];

/** 自研时间选择器（支持键盘输入 9:07 / 907 + 5 分钟刻度滚轮） */
const TimeWheelPicker: React.FC<{
  value: TimeStr | null;
  optional?: boolean;
  onChange: (v: TimeStr | null) => void;
}> = ({ value, optional = true, onChange }) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [hh, mm] = (value ?? '09:00').split(':').map(Number);

  const commitDraft = (raw: string) => {
    const s = raw.trim().replace(/[：.]/g, ':');
    if (!s) return;
    let h = NaN;
    let m = 0;
    if (s.includes(':')) {
      const [a, b] = s.split(':');
      h = Number(a);
      m = Number(b || 0);
    } else if (/^\d{3,4}$/.test(s)) {
      h = Number(s.slice(0, s.length - 2));
      m = Number(s.slice(-2));
    } else if (/^\d{1,2}$/.test(s)) {
      h = Number(s);
    }
    if (!Number.isNaN(h) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      onChange(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    }
  };

  const hours = Array.from({ length: 24 }, (_, i) => i);
  const minutes = Array.from({ length: 12 }, (_, i) => i * 5);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="text-sm font-medium px-2.5 py-1 rounded-lg hover:bg-[var(--hover-tint)] cursor-pointer tabular-nums"
        style={{ color: value ? 'var(--primary)' : 'var(--on-surface-variant)' }}
      >
        {value ?? '不设时间'}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-1 w-56 p-3 rounded-2xl z-30 nub-animate-in"
          style={{
            background: 'var(--group-bg)',
            boxShadow: 'var(--shadow-3)',
            border: '1px solid var(--outline-variant)',
          }}
        >
          <input
            type="text"
            placeholder="输入如 9:30 或 1430"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              commitDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitDraft(draft);
                setOpen(false);
              }
            }}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg mb-2 border outline-none"
            style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
          />
          <div className="grid grid-cols-2 gap-2 h-36">
            <div className="overflow-y-auto nub-scroll space-y-0.5 border-r pr-1" style={{ borderColor: 'var(--outline-variant)' }}>
              {hours.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => onChange(`${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`)}
                  className="w-full py-1 text-xs rounded-md tabular-nums cursor-pointer"
                  style={{
                    background: value && hh === h ? 'var(--primary-container)' : 'transparent',
                    color: value && hh === h ? 'var(--on-primary-container)' : 'var(--on-surface)',
                    fontWeight: value && hh === h ? 600 : 400,
                  }}
                >
                  {String(h).padStart(2, '0')} 时
                </button>
              ))}
            </div>
            <div className="overflow-y-auto nub-scroll space-y-0.5 pl-1">
              {minutes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    onChange(`${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
                    setOpen(false);
                  }}
                  className="w-full py-1 text-xs rounded-md tabular-nums cursor-pointer"
                  style={{
                    background: value && mm === m ? 'var(--primary-container)' : 'transparent',
                    color: value && mm === m ? 'var(--on-primary-container)' : 'var(--on-surface)',
                    fontWeight: value && mm === m ? 600 : 400,
                  }}
                >
                  {String(m).padStart(2, '0')} 分
                </button>
              ))}
            </div>
          </div>
          {optional && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              className="w-full mt-2 py-1.5 text-xs rounded-lg hover:bg-[var(--hover-tint)] cursor-pointer"
              style={{ color: 'var(--on-surface-variant)' }}
            >
              不设时间
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** 固定 6 行农历/节气/休班月历选择网格 */
const MiniMonthGrid: React.FC<{
  selected: DateStr | null;
  minDate?: DateStr | null;
  maxDate?: DateStr | null;
  onSelect: (d: DateStr) => void;
}> = ({ selected, minDate, maxDate, onSelect }) => {
  const { snapshot, isPluginEnabled } = useNub();
  const today = todayStr();
  const weekStart = snapshot.prefs.week_start ?? 'monday';
  const showLunar = isPluginEnabled('lunar');
  const showHolidays = isPluginEnabled('holidays');
  const region = snapshot.prefs.holiday_region ?? 'CN';

  const anchor = selected ?? today;
  const [viewYear, setViewYear] = useState(Number(anchor.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(Number(anchor.slice(5, 7)));

  const cells = useMemo(() => {
    const firstDate = `${viewYear}-${String(viewMonth).padStart(2, '0')}-01`;
    const firstWd = isoWeekday(firstDate); // 1..7
    const lead = weekStart === 'sunday' ? firstWd % 7 : firstWd - 1;
    const startGrid = shiftDate(firstDate, -lead);
    return Array.from({ length: 42 }, (_, i) => {
      const d = shiftDate(startGrid, i);
      const inMonth = Number(d.slice(5, 7)) === viewMonth;
      return { date: d, inMonth, info: getDayCalendarInfo(d, { region, showLunar, showHolidays }) };
    });
  }, [viewYear, viewMonth, weekStart, region, showLunar, showHolidays]);

  const prevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else setViewMonth((m) => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else setViewMonth((m) => m + 1);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-semibold tabular-nums">
          {viewYear} 年 {viewMonth} 月
        </span>
        <div className="flex items-center gap-1">
          <button type="button" onClick={prevMonth} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              setViewYear(Number(today.slice(0, 4)));
              setViewMonth(Number(today.slice(5, 7)));
            }}
            className="text-xs px-2 py-1 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--primary)' }}
          >
            今
          </button>
          <button type="button" onClick={nextMonth} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 text-center text-[11px] mb-1" style={{ color: 'var(--on-surface-variant)' }}>
        {(weekStart === 'sunday' ? WEEKDAYS_SUN : WEEKDAYS_MON).map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1">
        {cells.map(({ date, inMonth, info }) => {
          const disabled = Boolean((minDate && date < minDate) || (maxDate && date > maxDate));
          const isSel = selected === date;
          const isToday = date === today;
          return (
            <button
              key={date}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(date)}
              className="relative flex flex-col items-center justify-center h-11 rounded-xl transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed hover:bg-[var(--hover-tint)]"
              style={{
                background: isSel ? 'var(--primary)' : 'transparent',
                color: isSel ? 'var(--on-primary)' : inMonth ? 'var(--on-surface)' : 'var(--outline)',
                boxShadow: !isSel && isToday ? 'inset 0 0 0 1.5px var(--primary)' : undefined,
              }}
            >
              <span className="text-[13px] font-medium leading-none tabular-nums">{Number(date.slice(8))}</span>
              <span
                className="text-[9.5px] leading-tight mt-0.5 truncate max-w-full px-0.5"
                style={{
                  color: isSel
                    ? 'var(--on-primary)'
                    : info.festival || info.term
                      ? 'var(--primary)'
                      : 'var(--on-surface-variant)',
                }}
              >
                {info.shortLabel}
              </span>
              {info.holiday && (
                <span
                  className="absolute -top-0.5 right-0.5 w-3.5 h-3.5 rounded-full text-[8.5px] font-bold flex items-center justify-center"
                  style={{
                    background: isSel
                      ? 'var(--on-primary)'
                      : info.holiday === 'off'
                        ? 'var(--primary)'
                        : 'var(--warn)',
                    color: isSel ? 'var(--primary)' : '#fff',
                  }}
                >
                  {info.holiday === 'off' ? '休' : '班'}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const DateRemindDialog: React.FC<DateRemindDialogProps> = ({
  initialTab = 'due',
  hasPrereqs = false,
  value,
  onSave,
  onClose,
}) => {
  const { snapshot, isPluginEnabled } = useNub();
  const today = todayStr();

  const [tab, setTab] = useState<'due' | 'from' | 'start'>(initialTab);
  const [dueMode, setDueMode] = useState<'date' | 'after'>(value.due_after ? 'after' : 'date');

  const [dueDate, setDueDate] = useState<DateStr | null>(value.due?.date ?? (initialTab === 'due' ? today : null));
  const [dueTime, setDueTime] = useState<TimeStr | null>(value.due?.time ?? null);
  const [dueAfterDays, setDueAfterDays] = useState<number>(value.due_after?.days ?? 3);
  const [dueAfterTime, setDueAfterTime] = useState<TimeStr | null>(value.due_after?.time ?? null);

  const [fromDate, setFromDate] = useState<DateStr | null>(value.due?.from?.date ?? null);
  const [fromTime, setFromTime] = useState<TimeStr | null>(value.due?.from?.time ?? null);

  const [startDate, setStartDate] = useState<DateStr | null>(value.start ?? (initialTab === 'start' ? today : null));
  const [startTime, setStartTime] = useState<TimeStr | null>(value.start_time ?? null);

  const [repeat, setRepeat] = useState<RepeatRule | null>(value.due?.repeat ?? null);
  const [reminders, setReminders] = useState<Reminder[]>(value.due?.reminders ?? []);
  const [error, setError] = useState<string | null>(null);

  const holidaysOn = isPluginEnabled('holidays');
  const region = snapshot.prefs.holiday_region ?? 'CN';

  const repeatPresetValue = (() => {
    if (!repeat) return 'none';
    if (repeat.legal) return 'legal';
    if (repeat.lunar && repeat.every === 12) return 'lunar_year';
    if (repeat.unit === 'day' && repeat.every === 1) return 'daily';
    if (repeat.unit === 'week' && repeat.every === 1 && repeat.days?.join(',') === '1,2,3,4,5') return 'weekdays';
    if (repeat.unit === 'week' && repeat.every === 1 && (!repeat.days || repeat.days.length <= 1)) return 'weekly';
    if (repeat.unit === 'month' && repeat.every === 1 && !repeat.lunar) return 'monthly';
    if (repeat.unit === 'month' && repeat.every === 12 && !repeat.lunar) return 'yearly';
    return 'custom';
  })();

  const handleRepeatPreset = (val: string) => {
    if (val === 'none') return setRepeat(null);
    if (val === 'daily') return setRepeat({ every: 1, unit: 'day', from: 'due' });
    if (val === 'weekdays') return setRepeat({ every: 1, unit: 'week', from: 'due', days: [1, 2, 3, 4, 5] });
    if (val === 'legal') return setRepeat({ every: 1, unit: 'week', from: 'due', days: [1, 2, 3, 4, 5], legal: true, region });
    if (val === 'weekly') return setRepeat({ every: 1, unit: 'week', from: 'due', days: [isoWeekday(dueDate ?? today)] });
    if (val === 'monthly') return setRepeat({ every: 1, unit: 'month', from: 'due', days: [Number((dueDate ?? today).slice(8))] });
    if (val === 'yearly') return setRepeat({ every: 12, unit: 'month', from: 'due' });
    if (val === 'lunar_year') {
      const l = solarToLunar(dueDate ?? today);
      return setRepeat({ every: 12, unit: 'month', from: 'due', days: [l?.day ?? 1], lunar: true });
    }
    setRepeat({ every: 2, unit: 'week', from: 'due' });
  };

  const toggleReminder = (r: Reminder) => {
    const key = JSON.stringify(r);
    const exists = reminders.some((x) => JSON.stringify(x) === key);
    setReminders(exists ? reminders.filter((x) => JSON.stringify(x) !== key) : [...reminders, r]);
  };

  const handleSave = () => {
    setError(null);
    let nextDue: Due | null = null;
    let nextDueAfter: DueAfter | null = null;

    if (dueMode === 'after') {
      nextDueAfter = {
        days: Math.max(0, Math.min(365, dueAfterDays)),
        time: dueAfterTime,
        reminders: reminders.length > 0 ? reminders : undefined,
      };
    } else if (dueDate) {
      if (fromDate) {
        if (Boolean(dueTime) !== Boolean(fromTime)) {
          setError('时段开始与截止须同有具体时间或同仅含日期');
          setTab('from');
          return;
        }
        if (`${fromDate}T${fromTime ?? '00:00'}` >= `${dueDate}T${dueTime ?? '00:00'}`) {
          setError('开始时间须早于截止时间');
          setTab('from');
          return;
        }
      }
      if (startDate && `${startDate}T${startTime ?? '00:00'}` > `${dueDate}T${dueTime ?? '23:59'}`) {
        setError('可做时间不能晚于截止时间');
        setTab('start');
        return;
      }
      nextDue = {
        date: dueDate,
        time: dueTime,
        from: fromDate ? { date: fromDate, time: fromTime } : undefined,
        reminders: reminders.length > 0 ? reminders : undefined,
        repeat: repeat ?? undefined,
      };
    }

    onSave({
      due: nextDue,
      due_after: nextDueAfter,
      start: startDate,
      start_time: startDate ? startTime : null,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[7vh] bg-black/35 backdrop-blur-[3px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] max-h-[86vh] flex flex-col nub-animate-in overflow-hidden"
        style={{
          background: 'var(--group-bg)',
          borderRadius: 'var(--radius-dialog)',
          boxShadow: 'var(--shadow-3)',
          border: '1px solid var(--outline-variant)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
          <h3 className="text-base font-semibold">日期和提醒</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
            <X size={18} />
          </button>
        </div>

        {/* 截止 / 开始 / 可做 分段控件 */}
        <div className="px-5 pt-3.5">
          <div className="grid grid-cols-3 p-1 rounded-xl text-sm" style={{ background: 'var(--surface-container)' }}>
            {[
              { id: 'due' as const, label: '截止' },
              { id: 'from' as const, label: '开始' },
              { id: 'start' as const, label: '可做' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="py-1.5 rounded-lg font-medium transition-all cursor-pointer"
                style={{
                  background: tab === item.id ? 'var(--seg-on)' : 'transparent',
                  color: tab === item.id ? 'var(--on-surface)' : 'var(--on-surface-variant)',
                  boxShadow: tab === item.id ? 'var(--shadow-1)' : undefined,
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto nub-scroll">
          {tab === 'due' && (
            <>
              {(hasPrereqs || dueMode === 'after') && (
                <div className="grid grid-cols-2 p-1 rounded-xl text-xs" style={{ background: 'var(--surface-container)' }}>
                  <button
                    type="button"
                    onClick={() => setDueMode('date')}
                    className="py-1.5 rounded-lg font-medium cursor-pointer"
                    style={{
                      background: dueMode === 'date' ? 'var(--seg-on)' : 'transparent',
                    }}
                  >
                    按日期
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(repeat || fromDate)}
                    onClick={() => setDueMode('after')}
                    className="py-1.5 rounded-lg font-medium cursor-pointer disabled:opacity-40"
                    style={{
                      background: dueMode === 'after' ? 'var(--seg-on)' : 'transparent',
                    }}
                  >
                    前置完成后
                  </button>
                </div>
              )}

              {dueMode === 'date' ? (
                <MiniMonthGrid selected={dueDate} minDate={startDate} onSelect={(d) => setDueDate(d)} />
              ) : (
                <div className="p-4 rounded-xl space-y-2" style={{ background: 'var(--surface-low)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">前置完成后几天内</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDueAfterDays((d) => Math.max(0, d - 1))}
                        className="w-7 h-7 rounded-lg border cursor-pointer"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        -
                      </button>
                      <span className="w-10 text-center font-semibold tabular-nums">{dueAfterDays}</span>
                      <button
                        type="button"
                        onClick={() => setDueAfterDays((d) => Math.min(365, d + 1))}
                        className="w-7 h-7 rounded-lg border cursor-pointer"
                        style={{ borderColor: 'var(--outline-variant)' }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                    从所有前置完成之日起算，0 表示当天截止。
                  </p>
                </div>
              )}

              {/* 时间行 */}
              <div className="flex items-center justify-between py-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                <span className="inline-flex items-center gap-2 text-sm">
                  <Clock size={15} style={{ color: 'var(--on-surface-variant)' }} />
                  <span>时间</span>
                </span>
                <TimeWheelPicker
                  value={dueMode === 'after' ? dueAfterTime : dueTime}
                  onChange={(t) => {
                    if (dueMode === 'after') setDueAfterTime(t);
                    else {
                      setDueTime(t);
                      if (t && fromDate && !fromTime) setFromTime(t);
                      if (!t && fromDate === dueDate) setFromDate(null);
                    }
                  }}
                />
              </div>

              {/* 重复行 */}
              {dueMode === 'date' && dueDate && (
                <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-sm">
                      <Repeat size={15} style={{ color: 'var(--on-surface-variant)' }} />
                      <span>重复</span>
                    </span>
                    <select
                      value={repeatPresetValue}
                      onChange={(e) => handleRepeatPreset(e.target.value)}
                      className="text-sm px-2.5 py-1 rounded-lg border outline-none cursor-pointer"
                      style={{ background: 'var(--surface-container)', borderColor: 'var(--outline-variant)' }}
                    >
                      <option value="none">不重复</option>
                      <option value="daily">每天</option>
                      <option value="weekdays">每个工作日（周一至五）</option>
                      {holidaysOn && <option value="legal">每个法定工作日</option>}
                      <option value="weekly">每周</option>
                      <option value="monthly">每月</option>
                      <option value="yearly">每年</option>
                      <option value="lunar_year">每年按农历</option>
                      <option value="custom">自定义间隔</option>
                    </select>
                  </div>

                  {repeat && !repeat.legal && (
                    <div className="p-3 rounded-xl space-y-2.5 text-xs" style={{ background: 'var(--surface-low)' }}>
                      <div className="flex items-center justify-between">
                        <span>频率</span>
                        <div className="flex items-center gap-1.5">
                          <span>每</span>
                          <input
                            type="number"
                            min={1}
                            max={365}
                            value={repeat.every}
                            onChange={(e) => setRepeat({ ...repeat, every: Math.max(1, Number(e.target.value) || 1) })}
                            className="w-14 px-2 py-1 rounded border text-center tabular-nums"
                            style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}
                          />
                          <select
                            value={repeat.unit}
                            onChange={(e) =>
                              setRepeat({ ...repeat, unit: e.target.value as RepeatRule['unit'], days: undefined, lunar: false })
                            }
                            className="px-2 py-1 rounded border"
                            style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}
                          >
                            <option value="day">天</option>
                            <option value="week">周</option>
                            <option value="month">个月</option>
                          </select>
                        </div>
                      </div>

                      {repeat.unit === 'week' && (
                        <div className="flex items-center justify-between gap-1">
                          {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
                            const active = repeat.days?.includes(wd);
                            return (
                              <button
                                key={wd}
                                type="button"
                                onClick={() => {
                                  const cur = repeat.days ?? [];
                                  const next = active ? cur.filter((x) => x !== wd) : [...cur, wd].sort();
                                  if (next.length > 0) setRepeat({ ...repeat, days: next });
                                }}
                                className="w-7 h-7 rounded-full text-xs font-medium cursor-pointer"
                                style={{
                                  background: active ? 'var(--primary)' : 'var(--surface-container)',
                                  color: active ? 'var(--on-primary)' : 'var(--on-surface)',
                                }}
                              >
                                {WEEKDAYS_MON[wd - 1]}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex items-center justify-between">
                        <span>下一次从</span>
                        <div className="flex gap-1">
                          {(['due', 'done'] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setRepeat({ ...repeat, from: f })}
                              className="px-2.5 py-1 rounded-lg cursor-pointer"
                              style={{
                                background: repeat.from === f ? 'var(--primary-container)' : 'var(--surface-container)',
                                color: repeat.from === f ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                              }}
                            >
                              {f === 'due' ? '截止日期算' : '完成那天算'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between">
                        <span>重复到</span>
                        <input
                          type="date"
                          value={repeat.until ?? ''}
                          min={dueDate}
                          onChange={(e) => setRepeat({ ...repeat, until: e.target.value || undefined })}
                          className="px-2 py-1 rounded border text-xs"
                          style={{ background: 'var(--group-bg)', borderColor: 'var(--outline-variant)' }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 提醒快捷勾选 */}
              {(dueDate || dueMode === 'after') && (
                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--outline-variant)' }}>
                  <div className="inline-flex items-center gap-2 text-sm">
                    <Bell size={15} style={{ color: 'var(--on-surface-variant)' }} />
                    <span>提醒</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(dueTime || dueAfterTime
                      ? [
                          { label: '截止时', val: { before: 0 } as Reminder },
                          { label: '提前 15 分钟', val: { before: 15 } as Reminder },
                          { label: '提前 1 小时', val: { before: 60 } as Reminder },
                          { label: '提前 1 天', val: { before: 1440 } as Reminder },
                        ]
                      : [
                          { label: '当天 09:00', val: { days: 0, time: '09:00' } as Reminder },
                          { label: '前一天 20:00', val: { days: 1, time: '20:00' } as Reminder },
                          { label: '提前 2 天 09:00', val: { days: 2, time: '09:00' } as Reminder },
                        ]
                    ).map((opt) => {
                      const active = reminders.some((r) => JSON.stringify(r) === JSON.stringify(opt.val));
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => toggleReminder(opt.val)}
                          className="text-xs px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                          style={{
                            background: active ? 'var(--primary-container)' : 'var(--surface-container)',
                            color: active ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'from' && (
            <>
              <p className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                从开始到截止构成事项时段，日历与时间轴将按此时段绘制；时段开始不阻塞“接下来”。
              </p>
              {!dueDate || dueMode === 'after' ? (
                <div className="p-6 text-center rounded-xl text-sm" style={{ background: 'var(--surface-low)', color: 'var(--on-surface-variant)' }}>
                  请先在“截止”中设定具体截止日期
                </div>
              ) : (
                <>
                  <MiniMonthGrid selected={fromDate} maxDate={dueTime ? dueDate : shiftDate(dueDate, -1)} onSelect={(d) => setFromDate(d)} />
                  {dueTime && (
                    <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                      <span className="text-sm">开始时刻</span>
                      <TimeWheelPicker value={fromTime} optional={false} onChange={(t) => setFromTime(t)} />
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {tab === 'start' && (
            <>
              <p className="text-xs" style={{ color: 'var(--on-surface-variant)' }}>
                到达可做时间之前事项保持“等待中”，不会出现在“接下来”中。
              </p>
              <MiniMonthGrid selected={startDate} maxDate={dueDate} onSelect={(d) => setStartDate(d)} />
              {startDate && (
                <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--outline-variant)' }}>
                  <span className="text-sm">可做时刻</span>
                  <TimeWheelPicker value={startTime} onChange={(t) => setStartTime(t)} />
                </div>
              )}
            </>
          )}

          {error && <p className="text-xs font-medium" style={{ color: 'var(--error)' }}>{error}</p>}
        </div>

        {/* 底部操作栏 */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-t"
          style={{ borderColor: 'var(--outline-variant)' }}
        >
          <button
            type="button"
            onClick={() => {
              if (tab === 'due') {
                setDueDate(null);
                setDueTime(null);
                setFromDate(null);
                setFromTime(null);
                setRepeat(null);
                setDueMode('date');
              } else if (tab === 'from') {
                setFromDate(null);
                setFromTime(null);
              } else {
                setStartDate(null);
                setStartTime(null);
              }
            }}
            className="text-sm font-medium px-3 py-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
            style={{ color: 'var(--error)' }}
          >
            {tab === 'due' ? '清除截止' : tab === 'from' ? '清除开始' : '清除可做'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 text-sm font-medium rounded-full cursor-pointer"
              style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
            >
              确定
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
