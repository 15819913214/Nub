/**
 * 公历 / 农历 / 法定工作日重复计算与日期推演引擎
 * 涵盖顺延、跳过、暂停恢复、仅修改本次、重复到结束日及日历未来次数投影
 */
import type { DateStr, Due, RepeatRule } from './model';
import {
  advanceLunarMonth,
  dateToDayNumber,
  dayNumberToDate,
  isLegalWorkday,
  isoWeekday,
  solarToLunar,
} from './lunar';

/** 给 YYYY-MM-DD 增减若干天 */
export function shiftDate(date: DateStr, deltaDays: number): DateStr {
  return dayNumberToDate(dateToDayNumber(date) + deltaDays);
}

/** 两个日期相差的天数 (b - a) */
export function daysBetween(a: DateStr, b: DateStr): number {
  return dateToDayNumber(b) - dateToDayNumber(a);
}

/** 某年某月的总天数 (month: 1..12) */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 公历按月推进（月末保持月末，无对应日期取当月最后一天） */
function addGregorianMonths(date: DateStr, months: number): DateStr {
  const [y, m, d] = date.split('-').map(Number);
  const wasEndOfMonth = d === daysInMonth(y, m);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const maxD = daysInMonth(ny, nm);
  const nd = wasEndOfMonth ? maxD : Math.min(d, maxD);
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/**
 * 从基准日期严格往后推一步（1 个间隔或下一个选中的周几/几号/法定工作日/农历日）
 */
export function stepRepeatOnce(baseDate: DateStr, rule: RepeatRule): DateStr | null {
  const every = Math.max(1, Math.min(365, rule.every || 1));

  // 1. 每个法定工作日
  if (rule.legal) {
    const region = rule.region ?? 'CN';
    let cur = shiftDate(baseDate, 1);
    for (let i = 0; i < 60; i++) {
      if (isLegalWorkday(cur, region)) return cur;
      cur = shiftDate(cur, 1);
    }
    return shiftDate(baseDate, 1);
  }

  // 2. 按农历重复（单位为 month；12 的倍数为按农历年同名非闰月）
  if (rule.lunar && rule.unit === 'month') {
    const lunar = solarToLunar(baseDate);
    if (!lunar) return null;
    const days = (rule.days && rule.days.length > 0 ? [...rule.days] : [lunar.day]).sort((a, b) => a - b);
    const byYear = every % 12 === 0;
    const baseNum = dateToDayNumber(baseDate);

    // 如果不是按年，先查当前农历月后面还有没有选中的日子
    if (!byYear) {
      const curMonth = advanceLunarMonth(baseDate, 0, false);
      if (curMonth) {
        for (const d of days) {
          const actual = Math.min(d, curMonth.len);
          const candNum = curMonth.start + actual - 1;
          if (candNum > baseNum) return dayNumberToDate(candNum);
        }
      }
    }

    // 跳到 every 个农历月（或 every/12 个农历年）后取第一个选中日子
    const nextMonth = advanceLunarMonth(baseDate, every, byYear);
    if (!nextMonth) return null;
    const first = Math.min(days[0], nextMonth.len);
    return dayNumberToDate(nextMonth.start + first - 1);
  }

  // 3. 按天
  if (rule.unit === 'day') {
    return shiftDate(baseDate, every);
  }

  // 4. 按周
  if (rule.unit === 'week') {
    if (!rule.days || rule.days.length === 0) {
      return shiftDate(baseDate, every * 7);
    }
    const sorted = [...new Set(rule.days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
    if (sorted.length === 0) return shiftDate(baseDate, every * 7);
    const wd = isoWeekday(baseDate);
    // 先找本周内更晚的选中周几
    const later = sorted.find((d) => d > wd);
    if (later !== undefined) {
      return shiftDate(baseDate, later - wd);
    }
    // 否则跳到 every 周后的第一个选中周几
    const weekStart = shiftDate(baseDate, -(wd - 1));
    return shiftDate(weekStart, every * 7 + (sorted[0] - 1));
  }

  // 5. 按公历月（含每年 = 12 个月）
  if (!rule.days || rule.days.length === 0) {
    return addGregorianMonths(baseDate, every);
  }
  const sorted = [...new Set(rule.days)].filter((d) => d >= 1 && d <= 31).sort((a, b) => a - b);
  if (sorted.length === 0) return addGregorianMonths(baseDate, every);

  const [y, m, d] = baseDate.split('-').map(Number);
  const maxNow = daysInMonth(y, m);
  for (const target of sorted) {
    const actual = Math.min(target, maxNow);
    if (actual > d) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(actual).padStart(2, '0')}`;
    }
  }
  // 跳到 every 个月后的第一个选中日期
  const total = y * 12 + (m - 1) + every;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const maxNext = daysInMonth(ny, nm);
  const actual = Math.min(sorted[0], maxNext);
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(actual).padStart(2, '0')}`;
}

/**
 * 计算完成或跳过后，下一次截止日期
 * 若已超过 repeat.until，返回 null 表示本次即为最后一次
 */
export function computeNextRepeatDate(
  currentDue: DateStr,
  rule: RepeatRule,
  today: DateStr,
  mode: 'complete' | 'skip' | 'resume' = 'complete'
): DateStr | null {
  // 恢复暂停：截止还没过则不动
  if (mode === 'resume') {
    if (currentDue >= today) return currentDue;
    if (rule.from === 'done') {
      return rule.until && today > rule.until ? null : today;
    }
  }

  let next: DateStr | null;

  if (mode === 'complete' && rule.from === 'done') {
    const hasSpecificDays = Boolean((rule.days && rule.days.length > 0) || rule.legal);
    const startFrom = hasSpecificDays && today < currentDue ? currentDue : today;
    next = stepRepeatOnce(startFrom, rule);
  } else {
    // 按截止日期算（若有 moved_from 仅修改本次，从原始日子起推直到晚于 currentDue）
    const origin = rule.moved_from ?? currentDue;
    next = stepRepeatOnce(origin, rule);
    let guard = 0;
    while (next && next <= currentDue && guard++ < 5000) {
      next = stepRepeatOnce(next, rule);
    }
    // 追赶到不早于今天
    while (next && next < today && guard++ < 5000) {
      next = stepRepeatOnce(next, rule);
    }
  }

  if (!next) return null;
  if (rule.until && next > rule.until) return null;
  return next;
}

/**
 * 推演重复事项在 [rangeStart, rangeEnd] 内的未来所有截止日期（不含当前这一次本身）
 */
export function projectFutureOccurrences(
  due: Due,
  rangeEnd: DateStr,
  maxCount = 200
): DateStr[] {
  if (!due.repeat) return [];
  const rule = due.repeat;
  const results: DateStr[] = [];
  let cursor: DateStr = rule.moved_from ?? due.date;
  let guard = 0;

  while (results.length < maxCount && guard++ < 1500) {
    const next = stepRepeatOnce(cursor, rule);
    if (!next) break;
    if (rule.until && next > rule.until) break;
    if (next > rangeEnd) break;
    if (next > due.date) {
      results.push(next);
    }
    cursor = next;
  }
  return results;
}

const WEEKDAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/** 将重复规则格式化为简明中文文案 */
export function formatRepeatRule(rule: RepeatRule, dueDate?: DateStr): string {
  if (rule.legal) {
    return rule.region && rule.region !== 'CN'
      ? `每个法定工作日（${rule.region}）`
      : '每个法定工作日';
  }
  if (rule.lunar && rule.unit === 'month') {
    const lunar = dueDate ? solarToLunar(dueDate) : null;
    if (rule.every % 12 === 0) {
      const years = rule.every / 12;
      const prefix = years === 1 ? '每年' : `每 ${years} 年`;
      return lunar ? `${prefix}农历${lunar.fullLabel}` : `${prefix}农历`;
    }
    const daysText = (rule.days ?? []).map((d) => (d === 30 ? '三十' : `${d}日`)).join('、');
    const prefix = rule.every === 1 ? '农历每月' : `农历每 ${rule.every} 个月`;
    return daysText ? `${prefix}${daysText}` : prefix;
  }
  if (rule.unit === 'day') {
    return rule.every === 1 ? '每天' : `每 ${rule.every} 天`;
  }
  if (rule.unit === 'week') {
    const days = rule.days ? [...rule.days].sort((a, b) => a - b) : [];
    if (rule.every === 1 && days.length === 5 && days.join(',') === '1,2,3,4,5') {
      return '每个工作日';
    }
    const prefix = rule.every === 1 ? '每周' : `每 ${rule.every} 周`;
    if (days.length === 0) return prefix;
    return `${prefix}${days.map((d) => WEEKDAY_LABELS[d]).join('、')}`;
  }
  // month
  if (rule.every % 12 === 0 && (!rule.days || rule.days.length === 0)) {
    const y = rule.every / 12;
    return y === 1 ? '每年' : `每 ${y} 年`;
  }
  const prefix = rule.every === 1 ? '每月' : `每 ${rule.every} 个月`;
  if (!rule.days || rule.days.length === 0) return prefix;
  const labels = [...rule.days].sort((a, b) => a - b).map((d) => (d === 31 ? '最后一天' : `${d} 号`));
  return `${prefix} ${labels.join('、')}`;
}
