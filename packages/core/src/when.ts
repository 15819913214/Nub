/**
 * 快速添加栏自然语言时间 / 时段 / #标签 / @文件夹 实时词法解析引擎
 * 精准支持中文与英文常用表达，输出高亮区间 (HighlightSpan) 供输入层着色渲染
 */
import type { DateStr, Due, Folder, TaskPriority, TimeStr } from './model';
import { todayStr, nowTimeStr } from './model';
import { daysInMonth, shiftDate } from './repeat';
import { isoWeekday } from './lunar';

export interface HighlightSpan {
  start: number;
  end: number;
  kind: 'time' | 'tag' | 'folder' | 'priority';
  raw: string;
}

export interface QuickParseResult {
  cleanTitle: string;
  due: Due | null;
  priority: TaskPriority | null;
  tags: string[];
  folderId: string | null;
  folderName: string | null;
  spans: HighlightSpan[];
}

const TAG_STOP_RE = /[\s!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~、。〈〉《》「」『』【】〔〕〜！（），．：；？［］｛｝～—‘’“”…·]/;

function isWordBoundaryBefore(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const ch = text[idx - 1];
  if (/\s/.test(ch)) return true;
  // 非 ASCII（如中文及全角标点）前允许紧接 # 或 @
  if (ch.charCodeAt(0) > 127) return true;
  return false;
}

/** 构造文件夹最短可区分路径索引 */
export function buildFolderLookup(folders: Folder[]): Array<{ id: string; name: string; fullPath: string; keys: string[] }> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const nameCount = new Map<string, number>();
  for (const f of folders) {
    const lower = f.name.toLowerCase();
    nameCount.set(lower, (nameCount.get(lower) ?? 0) + 1);
  }

  return folders.map((f) => {
    const segments: string[] = [];
    let cur: Folder | undefined = f;
    let guard = 0;
    while (cur && guard++ < 32) {
      segments.push(cur.name);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
    segments.reverse();
    const fullPath = segments.join('/');
    const keys = [`/${fullPath}`, fullPath];
    if ((nameCount.get(f.name.toLowerCase()) ?? 0) === 1) {
      keys.push(f.name);
    }
    return { id: f.id, name: f.name, fullPath, keys };
  });
}

function parseClock(hRaw: number, mRaw: number, meridiem?: string): TimeStr | null {
  let h = hRaw;
  const m = mRaw;
  if (m < 0 || m > 59) return null;
  if (meridiem) {
    if (/^(下午|晚上|今晚|明晚|pm)$/i.test(meridiem)) {
      if (h >= 1 && h <= 11) h += 12;
    } else if (/^(上午|早上|明早|清晨|am)$/i.test(meridiem)) {
      if (h === 12) h = 0;
    }
  }
  if (h < 0 || h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function cnNumToInt(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  const map: Record<string, number> = {
    零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  if (s in map) return map[s];
  if (s.startsWith('十') && s.length === 2 && s[1] in map) return 10 + map[s[1]];
  if (s.endsWith('十') && s.length === 2 && s[0] in map) return map[s[0]] * 10;
  if (s.length === 3 && s[1] === '十' && s[0] in map && s[2] in map) return map[s[0]] * 10 + map[s[2]];
  return NaN;
}

const WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  monday: 1, mon: 1, tuesday: 2, tue: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sunday: 7,
};

/** 从给定日期起查找目标周几（nextWeek=true 表示下一自然周） */
function resolveWeekday(today: DateStr, targetWd: number, nextWeek: boolean, weekStart: 'monday' | 'sunday' = 'monday'): DateStr {
  const curWd = isoWeekday(today); // 1..7
  if (nextWeek) {
    // 计算本周起点偏移
    const offsetInWeek = weekStart === 'sunday' ? (curWd % 7) : (curWd - 1);
    const thisWeekStart = shiftDate(today, -offsetInWeek);
    const nextWeekStart = shiftDate(thisWeekStart, 7);
    const targetOffset = weekStart === 'sunday' ? (targetWd % 7) : (targetWd - 1);
    return shiftDate(nextWeekStart, targetOffset);
  }
  const diff = (targetWd - curWd + 7) % 7;
  return shiftDate(today, diff);
}

interface ParsedTimeMatch {
  start: number;
  end: number;
  due: Due;
}

/** 解析文本中第一处可识别的自然语言时间/时段（避开已被标签/文件夹占用的区间） */
function matchFirstTime(
  text: string,
  blocked: Array<[number, number]>,
  today: DateStr,
  nowTime: TimeStr,
  weekStart: 'monday' | 'sunday'
): ParsedTimeMatch | null {
  const overlapsBlocked = (s: number, e: number) => blocked.some(([bs, be]) => s < be && e > bs);
  const [ty, tm, td] = today.split('-').map(Number);

  // 辅助：解析时钟或时段片段
  const timePartPattern =
    '(?:(上午|早上|中午|下午|晚上)?\\s*(\\d{1,2})(?::(\\d{2})|点(?:(半)|(一刻)|(三刻)|(\\d{1,2})分?)?)(am|pm)?\\s*(?:-|–|~|到)\\s*(上午|早上|中午|下午|晚上)?\\s*(\\d{1,2})(?::(\\d{2})|点(?:(半)|(一刻)|(三刻)|(\\d{1,2})分?)?)(am|pm)?|(上午|早上|中午|下午|晚上)?\\s*(\\d{1,2})(?::(\\d{2})|点(?:(半)|(一刻)|(三刻)|(\\d{1,2})分?)?)(am|pm)?)';

  const extractClockFromMatch = (
    meridiem: string | undefined,
    hStr: string | undefined,
    colonMin: string | undefined,
    half: string | undefined,
    q1: string | undefined,
    q3: string | undefined,
    cnMin: string | undefined,
    ampm: string | undefined,
    fallbackMeridiem?: string
  ): TimeStr | null => {
    if (!hStr) return null;
    const h = Number(hStr);
    const m = colonMin ? Number(colonMin) : half ? 30 : q1 ? 15 : q3 ? 45 : cnMin ? Number(cnMin) : 0;
    return parseClock(h, m, meridiem ?? ampm ?? fallbackMeridiem);
  };

  // 1. 多久以后：5 分钟后、半小时后、2 小时 30 分钟后、3 天后、in 30 minutes / in 3 days
  const relRe = /(?:(\d{1,3}|半|两|[一二三四五六七八九十]{1,3})\s*(?:个)?(?:(天)|(小时)|(分钟|分))\s*(?:以?后|之后)|(?:^|[\s,，])in\s+(\d{1,3}|an|a|half\s+an)\s+(days?|hours?|minutes?)\b)/gi;
  for (const m of text.matchAll(relRe)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlapsBlocked(start, end)) continue;
    if (start > 0 && text[start - 1] === '第') continue;
    if (m[1]) {
      const rawNum = m[1];
      const val = rawNum === '半' ? 0.5 : cnNumToInt(rawNum);
      if (Number.isNaN(val) || val <= 0) continue;
      if (m[2]) {
        return { start, end, due: { date: shiftDate(today, Math.round(val)) } };
      }
      const addMins = m[3] ? Math.round(val * 60) : Math.round(val);
      const [nh, nm] = nowTime.split(':').map(Number);
      const totalMins = nh * 60 + nm + addMins;
      const dayDelta = Math.floor(totalMins / 1440);
      const rem = ((totalMins % 1440) + 1440) % 1440;
      return {
        start,
        end,
        due: {
          date: shiftDate(today, dayDelta),
          time: `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`,
        },
      };
    } else if (m[5]) {
      const numRaw = m[5].toLowerCase();
      const val = numRaw.startsWith('half') ? 0.5 : numRaw === 'a' || numRaw === 'an' ? 1 : Number(numRaw);
      const unit = m[6].toLowerCase();
      if (unit.startsWith('day')) {
        return { start, end, due: { date: shiftDate(today, Math.round(val)) } };
      }
      const addMins = unit.startsWith('hour') ? Math.round(val * 60) : Math.round(val);
      const [nh, nm] = nowTime.split(':').map(Number);
      const totalMins = nh * 60 + nm + addMins;
      const dayDelta = Math.floor(totalMins / 1440);
      const rem = ((totalMins % 1440) + 1440) % 1440;
      return {
        start,
        end,
        due: {
          date: shiftDate(today, dayDelta),
          time: `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`,
        },
      };
    }
  }

  // 2. 日期（今天/明天/后天/大后天/今晚/明晚/明早/下周五/周五/12月25日/12/25/月底/年底/today/tomorrow）+ 可选时段或钟点
  const dateCore =
    '(?:(今天|明天|后天|大后天|今晚|明晚|明早|\\btoday\\b|\\btomorrow\\b)|(下)?(?:周|星期|礼拜)([一二三四五六日天])|(next\\s+)?\\b(monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sunday)\\b|(\\d{1,2})\\s*[月/]\\s*(\\d{1,2})[日号]?|(本月底|这个月底|月底|月末|下个月底|年底|今年年底|明年底|下月初|明年初))';
  const comboRe = new RegExp(`${dateCore}(?:\\s*(?:at\\s+)?${timePartPattern})?`, 'gi');

  for (const m of text.matchAll(comboRe)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlapsBlocked(start, end)) continue;
    // 排除 "每周五" / "上周五"
    if (start > 0 && /[每上]/.test(text[start - 1])) continue;

    let date: DateStr | null = null;
    let defaultMeridiem: string | undefined;

    if (m[1]) {
      const k = m[1].toLowerCase();
      if (k === '今天' || k === 'today') date = today;
      else if (k === '今晚') {
        date = today;
        defaultMeridiem = '晚上';
      } else if (k === '明天' || k === 'tomorrow') date = shiftDate(today, 1);
      else if (k === '明晚') {
        date = shiftDate(today, 1);
        defaultMeridiem = '晚上';
      } else if (k === '明早') {
        date = shiftDate(today, 1);
        defaultMeridiem = '早上';
      } else if (k === '后天') date = shiftDate(today, 2);
      else if (k === '大后天') date = shiftDate(today, 3);
    } else if (m[3]) {
      const wd = WEEKDAY_MAP[m[3]];
      date = resolveWeekday(today, wd, Boolean(m[2]), weekStart);
    } else if (m[5]) {
      const wd = WEEKDAY_MAP[m[5].toLowerCase()];
      date = resolveWeekday(today, wd, Boolean(m[4]), weekStart);
    } else if (m[6] && m[7]) {
      const mo = Number(m[6]);
      const da = Number(m[7]);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        let yr = ty;
        const maxD = daysInMonth(yr, mo);
        const cand = `${yr}-${String(mo).padStart(2, '0')}-${String(Math.min(da, maxD)).padStart(2, '0')}`;
        if (cand < today) {
          yr += 1;
        }
        const maxD2 = daysInMonth(yr, mo);
        date = `${yr}-${String(mo).padStart(2, '0')}-${String(Math.min(da, maxD2)).padStart(2, '0')}`;
      }
    } else if (m[8]) {
      const kw = m[8];
      if (kw === '月底' || kw === '月末' || kw === '本月底' || kw === '这个月底') {
        date = `${ty}-${String(tm).padStart(2, '0')}-${String(daysInMonth(ty, tm)).padStart(2, '0')}`;
      } else if (kw === '下个月底') {
        const nm = tm === 12 ? 1 : tm + 1;
        const ny = tm === 12 ? ty + 1 : ty;
        date = `${ny}-${String(nm).padStart(2, '0')}-${String(daysInMonth(ny, nm)).padStart(2, '0')}`;
      } else if (kw === '下月初') {
        const nm = tm === 12 ? 1 : tm + 1;
        const ny = tm === 12 ? ty + 1 : ty;
        date = `${ny}-${String(nm).padStart(2, '0')}-01`;
      } else if (kw === '年底' || kw === '今年年底') {
        date = `${ty}-12-31`;
      } else if (kw === '明年底') {
        date = `${ty + 1}-12-31`;
      } else if (kw === '明年初') {
        date = `${ty + 1}-01-01`;
      }
    }

    if (!date) continue;

    // 检查是否附带了时段（m[10]..m[24]）
    if (m[10] && m[18]) {
      const t1 = extractClockFromMatch(m[9], m[10], m[11], m[12], m[13], m[14], m[15], m[16], defaultMeridiem);
      const t2 = extractClockFromMatch(m[17], m[18], m[19], m[20], m[21], m[22], m[23], m[24], m[9] ?? defaultMeridiem);
      if (t1 && t2 && t1 < t2) {
        return {
          start,
          end,
          due: { date, time: t2, from: { date, time: t1 } },
        };
      }
    }
    // 检查单个钟点（m[26]..m[32]）
    if (m[26]) {
      const t = extractClockFromMatch(m[25], m[26], m[27], m[28], m[29], m[30], m[31], m[32], defaultMeridiem);
      if (t) {
        return { start, end, due: { date, time: t } };
      }
    }

    return { start, end, due: { date } };
  }

  // 3. 单独的时段或明确钟点（14:00-15:00、下午3点半、15:30、3pm）
  const soloRe = new RegExp(timePartPattern, 'gi');
  for (const m of text.matchAll(soloRe)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlapsBlocked(start, end)) continue;
    // 过滤纯数字（必须带 : / 点 / am / pm / 上下午）
    if (!/[:点]|am|pm|上午|早上|中午|下午|晚上/i.test(m[0])) continue;

    if (m[2] && m[10]) {
      const t1 = extractClockFromMatch(m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
      const t2 = extractClockFromMatch(m[9], m[10], m[11], m[12], m[13], m[14], m[15], m[16], m[1]);
      if (t1 && t2 && t1 < t2) {
        const d = t1 >= nowTime ? today : shiftDate(today, 1);
        return { start, end, due: { date: d, time: t2, from: { date: d, time: t1 } } };
      }
    } else if (m[18]) {
      const t = extractClockFromMatch(m[17], m[18], m[19], m[20], m[21], m[22], m[23], m[24]);
      if (t) {
        const d = t >= nowTime ? today : shiftDate(today, 1);
        return { start, end, due: { date: d, time: t } };
      }
    }
  }

  // 4. 几号（25号，避开 3号楼/5号电池）
  const dayOfMonthRe = /(\d{1,2})号(?![楼线门电线电池])/g;
  for (const m of text.matchAll(dayOfMonthRe)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlapsBlocked(start, end)) continue;
    const da = Number(m[1]);
    if (da >= 1 && da <= 31) {
      let y = ty;
      let mo = tm;
      if (da < td) {
        mo += 1;
        if (mo > 12) {
          mo = 1;
          y += 1;
        }
      }
      const maxD = daysInMonth(y, mo);
      return {
        start,
        end,
        due: { date: `${y}-${String(mo).padStart(2, '0')}-${String(Math.min(da, maxD)).padStart(2, '0')}` },
      };
    }
  }

  return null;
}

/**
 * 解析快速添加输入文本，提取 #标签、@文件夹 与自然语言时间
 */
export function parseQuickAddInput(
  text: string,
  options?: {
    folders?: Folder[];
    today?: DateStr;
    nowTime?: TimeStr;
    weekStart?: 'monday' | 'sunday';
    ignoreTime?: boolean;
    ignoreAll?: boolean;
  }
): QuickParseResult {
  if (options?.ignoreAll) {
    return {
      cleanTitle: text.trim(),
      due: null,
      priority: null,
      tags: [],
      folderId: null,
      folderName: null,
      spans: [],
    };
  }

  const today = options?.today ?? todayStr();
  const nowTime = options?.nowTime ?? nowTimeStr();
  const weekStart = options?.weekStart ?? 'monday';
  const folders = options?.folders ?? [];

  const spans: HighlightSpan[] = [];
  const tags: string[] = [];
  const tagSeen = new Set<string>();

  // 1. 提取 #标签
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === '#' || ch === '＃') && isWordBoundaryBefore(text, i)) {
      // 检查是否在网址中
      const sliceBefore = text.slice(Math.max(0, i - 30), i);
      if (/:\/\/[^\s]*$|www\.[^\s]*$/i.test(sliceBefore)) continue;

      let j = i + 1;
      while (j < text.length && !TAG_STOP_RE.test(text[j])) j++;
      const name = text.slice(i + 1, j);
      if (name.length >= 1 && name.length <= 20 && !/^\d+$/.test(name)) {
        spans.push({ start: i, end: j, kind: 'tag', raw: text.slice(i, j) });
        if (!tagSeen.has(name)) {
          tagSeen.add(name);
          tags.push(name);
        }
        i = j - 1;
      }
    }
  }

  // 2. 提取 @文件夹（只认第一个可唯一匹配的文件夹）
  let folderId: string | null = null;
  let folderName: string | null = null;
  if (folders.length > 0) {
    const lookup = buildFolderLookup(folders);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if ((ch === '@' || ch === '＠') && isWordBoundaryBefore(text, i)) {
        let j = i + 1;
        while (j < text.length && !/[\s,，。；;：:!！?？]/.test(text[j])) j++;
        const token = text.slice(i + 1, j).toLowerCase();
        if (token.length > 0) {
          const matches = lookup.filter((entry) => entry.keys.some((k) => k.toLowerCase() === token));
          if (matches.length === 1) {
            folderId = matches[0].id;
            folderName = matches[0].name;
            spans.push({ start: i, end: j, kind: 'folder', raw: text.slice(i, j) });
            break;
          }
        }
        i = j - 1;
      }
    }
  }

  // 3. 提取第一处自然语言时间（跳过标签和文件夹区间）
  let due: Due | null = null;
  if (!options?.ignoreTime) {
    const blocked: Array<[number, number]> = spans.map((s) => [s.start, s.end]);
    const timeMatch = matchFirstTime(text, blocked, today, nowTime, weekStart);
    if (timeMatch) {
      due = timeMatch.due;
      spans.push({
        start: timeMatch.start,
        end: timeMatch.end,
        kind: 'time',
        raw: text.slice(timeMatch.start, timeMatch.end),
      });
    }
  }

  // 4. 提取自然语言重要程度（高优先级/高优先/重要/紧急/!高/!1/P1、中优先级/!中/!2/P2、低优先级/!低/!3/P3）
  let priority: TaskPriority | null = null;
  {
    const blocked: Array<[number, number]> = spans.map((s) => [s.start, s.end]);
    const overlapsBlocked = (s: number, e: number) => blocked.some(([bs, be]) => s < be && e > bs);
    const prioRe =
      /(?:高优先级|高优先|很紧急|非常紧急|重要且紧急|[!！](?:高|重要|紧急|1)|(?<![a-zA-Z0-9])p1(?![a-zA-Z0-9])|中优先级|中优先|普通优先|[!！](?:中|2)|(?<![a-zA-Z0-9])p2(?![a-zA-Z0-9])|低优先级|低优先|不紧急|[!！](?:低|3)|(?<![a-zA-Z0-9])p3(?![a-zA-Z0-9]))/gi;
    for (const m of text.matchAll(prioRe)) {
      const s = m.index!;
      const e = s + m[0].length;
      if (overlapsBlocked(s, e)) continue;
      const raw = m[0];
      const low = raw.toLowerCase();
      if (/高|重要|紧急|1/.test(low)) priority = 'high';
      else if (/中|普通|2/.test(low)) priority = 'medium';
      else if (/低|3/.test(low)) priority = 'low';
      if (priority) {
        spans.push({ start: s, end: e, kind: 'priority', raw });
        break;
      }
    }
  }

  // 排序区间并从标题中移除识别到的 token
  spans.sort((a, b) => a.start - b.start);
  let clean = '';
  let cursor = 0;
  for (const sp of spans) {
    clean += text.slice(cursor, sp.start);
    cursor = sp.end;
  }
  clean += text.slice(cursor);
  // 清理多余空白与孤立分隔标点
  clean = clean
    .replace(/\s+/g, ' ')
    .replace(/^[，,、；;：:\s]+/, '')
    .replace(/[，,、；;：:\s]+$/, '')
    .trim();

  // 如果移除后标题变空，保留原始全文并不生效解析
  if (!clean) {
    return {
      cleanTitle: text.trim(),
      due: null,
      priority: null,
      tags: [],
      folderId: null,
      folderName: null,
      spans: [],
    };
  }

  return { cleanTitle: clean, due, priority, tags, folderId, folderName, spans };
}

/** 检测光标位置是否处于 #标签 或 @文件夹 补全触发上下文 */
export function getAutocompleteContext(
  text: string,
  caretPos: number
): { kind: 'tag' | 'folder'; query: string; start: number; end: number } | null {
  const left = text.slice(0, caretPos);
  const tagMatch = left.match(/(?:^|[\s\u4e00-\u9fa5])([#＃]([^\s#＃,，。；;]*))$/);
  if (tagMatch) {
    const raw = tagMatch[1];
    const start = caretPos - raw.length;
    return { kind: 'tag', query: tagMatch[2], start, end: caretPos };
  }
  const folderMatch = left.match(/(?:^|[\s\u4e00-\u9fa5])([@＠]([^\s@＠,，。；;]*))$/);
  if (folderMatch) {
    const raw = folderMatch[1];
    const start = caretPos - raw.length;
    return { kind: 'folder', query: folderMatch[2], start, end: caretPos };
  }
  return null;
}
