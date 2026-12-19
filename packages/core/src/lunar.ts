/**
 * 精确农历（1900–2100 紫金山天文台/ICU4X 历表）、二十四节气（DE440）与法定节假日/补班引擎
 * 拒绝浏览器 Intl 近似算法偏差，前后端 100% 一致
 */
import lunarTable from './data/lunar.json';
import termsTable from './data/terms.json';
import cnHolidaysTable from './data/holidays.json';
import regionsTable from './data/regions.json';
import type { DateStr } from './model';

export const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
  '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
  '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
] as const;

const LUNAR_MONTH_NAMES = [
  '', '正月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '冬月', '腊月',
];

const LUNAR_DAY_NAMES = [
  '', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

export interface LunarDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..30
  leap: boolean;
  monthLen: number; // 29 | 30
  monthLabel: string; // 如 "正月"、"闰六月"
  dayLabel: string; // 如 "初一"、"廿三"
  fullLabel: string; // 如 "正月初一"
}

export interface DayCalendarInfo {
  date: DateStr;
  lunar: LunarDate | null;
  festival: string | null; // 传统/公历节日
  term: string | null; // 二十四节气
  holiday: 'off' | 'work' | null; // 法定放假 | 调休补班
  holidayName: string | null; // 地区假期全名
  shortLabel: string; // 月历格子里优先级最高的一行小字
}

/** YYYY-MM-DD 转为自 1970-01-01 起的整数天数（纯 UTC 无时区漂移） */
export function dateToDayNumber(date: DateStr): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/** 整数天数转回 YYYY-MM-DD */
export function dayNumberToDate(n: number): DateStr {
  const dt = new Date(n * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 获取日期的 ISO 星期几：1=周一 .. 7=周日 */
export function isoWeekday(date: DateStr): number {
  const n = dateToDayNumber(date);
  // 1970-01-01 是星期四 (4)
  return ((((n + 3) % 7) + 7) % 7) + 1;
}

interface LunarMonthEntry {
  start: number;
  len: number;
  year: number;
  number: number;
  leap: boolean;
}

/** 展开 1900–2100 全部农历月份条目 */
const LUNAR_MONTHS: LunarMonthEntry[] = (() => {
  const list: LunarMonthEntry[] = [];
  const raw = lunarTable as number[];
  for (let idx = 0; idx < raw.length; idx++) {
    const year = 1900 + idx;
    const bits = raw[idx];
    const leap = (bits >>> 13) & 0xf;
    let start = dateToDayNumber(`${year}-01-21`) + (bits >>> 17);
    const count = 12 + (leap !== 0 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const isLeap = leap !== 0 && i === leap;
      const number = leap === 0 || i < leap ? i + 1 : i;
      const len = (bits & (1 << i)) !== 0 ? 30 : 29;
      list.push({ start, len, year, number, leap: isLeap });
      start += len;
    }
  }
  return list;
})();

/** 二分查找公历日所在农历月索引 */
function findLunarMonthIndex(dayNum: number): number {
  let lo = 0;
  let hi = LUNAR_MONTHS.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (LUNAR_MONTHS[mid].start <= dayNum) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (ans < 0) return -1;
  const entry = LUNAR_MONTHS[ans];
  return dayNum < entry.start + entry.len ? ans : -1;
}

/** 公历 YYYY-MM-DD 转精确农历 */
export function solarToLunar(date: DateStr): LunarDate | null {
  const dayNum = dateToDayNumber(date);
  const idx = findLunarMonthIndex(dayNum);
  if (idx < 0) return null;
  const m = LUNAR_MONTHS[idx];
  const day = dayNum - m.start + 1;
  const monthLabel = `${m.leap ? '闰' : ''}${LUNAR_MONTH_NAMES[m.number]}`;
  const dayLabel = LUNAR_DAY_NAMES[day] ?? `${day}`;
  return {
    year: m.year,
    month: m.number,
    day,
    leap: m.leap,
    monthLen: m.len,
    monthLabel,
    dayLabel,
    fullLabel: `${monthLabel}${dayLabel}`,
  };
}

/** 农历年月日转公历 YYYY-MM-DD（小月三十自动取廿九） */
export function lunarToSolar(year: number, month: number, day: number, leap = false): DateStr | null {
  const entry = LUNAR_MONTHS.find((m) => m.year === year && m.number === month && m.leap === leap);
  if (!entry) return null;
  const actualDay = Math.min(Math.max(1, day), entry.len);
  return dayNumberToDate(entry.start + actualDay - 1);
}

/** 查找某个农历月之后偏移 count 个月（或 byYear 按农历年同名非闰月）的农历月条目 */
export function advanceLunarMonth(
  date: DateStr,
  count: number,
  byYear: boolean
): { start: number; len: number; year: number; number: number; leap: boolean } | null {
  const idx = findLunarMonthIndex(dateToDayNumber(date));
  if (idx < 0) return null;
  const cur = LUNAR_MONTHS[idx];
  if (count === 0) return cur;
  if (byYear) {
    const targetYear = cur.year + Math.floor(count / 12);
    return LUNAR_MONTHS.find((m) => m.year === targetYear && m.number === cur.number && !m.leap) ?? null;
  }
  return LUNAR_MONTHS[idx + count] ?? null;
}

/** 查询某公历日的二十四节气 */
export function solarTermOf(date: DateStr): string | null {
  const [y, m, d] = date.split('-').map(Number);
  const row = (termsTable as string[])[y - 1900];
  if (!row) return null;
  const idxA = (m - 1) * 2;
  const idxB = idxA + 1;
  const dayA = Number(row.slice(idxA * 2, idxA * 2 + 2));
  const dayB = Number(row.slice(idxB * 2, idxB * 2 + 2));
  if (d === dayA) return SOLAR_TERMS[idxA];
  if (d === dayB) return SOLAR_TERMS[idxB];
  return null;
}

/** 中国大陆放假/补班索引 */
const CN_HOLIDAY_MAP = new Map<DateStr, { kind: 'off' | 'work'; name: string }>();
for (const item of cnHolidaysTable as Array<{ name: string; from: string; to: string; work: string[] }>) {
  const a = dateToDayNumber(item.from);
  const b = dateToDayNumber(item.to);
  for (let n = a; n <= b; n++) {
    CN_HOLIDAY_MAP.set(dayNumberToDate(n), { kind: 'off', name: item.name });
  }
  for (const w of item.work) {
    CN_HOLIDAY_MAP.set(w, { kind: 'work', name: `${item.name}补班` });
  }
}

/** 30 个海外与港澳台地区假期索引 */
type RegionRaw = Record<string, { name: string; english: string; days: string[][] }>;
const REGIONS_RAW = regionsTable as RegionRaw;
const REGION_MAPS = new Map<string, Map<DateStr, string>>();

function getRegionMap(region: string): Map<DateStr, string> | null {
  if (!region || region === 'CN') return null;
  let m = REGION_MAPS.get(region);
  if (m) return m;
  const entry = REGIONS_RAW[region];
  if (!entry) return null;
  m = new Map();
  for (const [d, zh] of entry.days) {
    m.set(d, zh);
  }
  REGION_MAPS.set(region, m);
  return m;
}

/** 支持的地区列表（含中国大陆） */
export const HOLIDAY_REGIONS: Array<{ code: string; name: string }> = [
  { code: 'CN', name: '中国大陆' },
  ...Object.entries(REGIONS_RAW).map(([code, v]) => ({ code, name: v.name })),
];

const SOLAR_FESTIVALS: Record<string, string> = {
  '01-01': '元旦',
  '03-08': '妇女节',
  '05-01': '劳动节',
  '06-01': '儿童节',
  '09-10': '教师节',
  '10-01': '国庆节',
};

function lunarFestivalOf(lunar: LunarDate | null): string | null {
  if (!lunar || lunar.leap) return null;
  if (lunar.month === 12 && lunar.day === lunar.monthLen) return '除夕';
  const key = `${lunar.month}-${lunar.day}`;
  const map: Record<string, string> = {
    '1-1': '春节',
    '1-15': '元宵节',
    '5-5': '端午节',
    '7-7': '七夕',
    '8-15': '中秋节',
    '9-9': '重阳节',
    '12-8': '腊八节',
  };
  return map[key] ?? null;
}

/** 判断某天在指定地区是否为法定工作日（周一到五剔除放假，CN 额外算入调休补班） */
export function isLegalWorkday(date: DateStr, region = 'CN'): boolean {
  if (!region || region === 'CN') {
    const h = CN_HOLIDAY_MAP.get(date);
    if (h) return h.kind === 'work';
    const wd = isoWeekday(date);
    return wd >= 1 && wd <= 5;
  }
  const map = getRegionMap(region);
  if (map?.has(date)) return false;
  const wd = isoWeekday(date);
  return wd >= 1 && wd <= 5;
}

/** 获取某一天在日历中的完整历法信息（农历、节日、节气、放假/补班、格内短标） */
export function getDayCalendarInfo(
  date: DateStr,
  options?: { region?: string; showLunar?: boolean; showHolidays?: boolean }
): DayCalendarInfo {
  const region = options?.region ?? 'CN';
  const showLunar = options?.showLunar ?? true;
  const showHolidays = options?.showHolidays ?? true;

  const lunar = solarToLunar(date);
  const term = solarTermOf(date);
  const lunarFest = lunarFestivalOf(lunar);
  const solarFest = SOLAR_FESTIVALS[date.slice(5)] ?? null;
  const festival = lunarFest ?? (term === '清明' ? '清明节' : null) ?? solarFest;

  let holiday: 'off' | 'work' | null = null;
  let holidayName: string | null = null;

  if (showHolidays) {
    if (region === 'CN') {
      const h = CN_HOLIDAY_MAP.get(date);
      if (h) {
        holiday = h.kind;
        holidayName = h.name;
      }
    } else {
      const map = getRegionMap(region);
      const rName = map?.get(date);
      if (rName) {
        holiday = 'off';
        holidayName = rName;
      }
    }
  }

  // 格内短标签优先级：非 CN 地区假期 > 节日 > 节气 > 农历初一月份 > 农历日子
  let shortLabel = '';
  if (region !== 'CN' && holidayName) {
    shortLabel = holidayName.endsWith('补假') ? '补假' : holidayName;
  } else if (festival) {
    shortLabel = festival;
  } else if (showLunar && term) {
    shortLabel = term;
  } else if (showLunar && lunar) {
    shortLabel = lunar.day === 1 ? lunar.monthLabel : lunar.dayLabel;
  }

  return { date, lunar, festival, term, holiday, holidayName, shortLabel };
}
