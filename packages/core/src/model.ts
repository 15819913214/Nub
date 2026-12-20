/**
 * @nub/core 核心领域数据模型与预设常量定义
 * 完整还原 NextTodo 数据模型与约束，供前端离线引擎、服务端与 CLI 同构共享
 */
import { v7 as uuidv7 } from 'uuid';
import { generateKeyBetween } from 'fractional-indexing';

export type DateStr = string; // YYYY-MM-DD 浮动本地日期
export type TimeStr = string; // HH:MM 浮动本地时间

export type TaskStatus = 'ready' | 'waiting' | 'paused' | 'done' | 'dropped';
export type FolderSortBy = 'manual' | 'due' | 'start' | 'created';
export type ThemeKind = 'default' | 'plain' | 'paper' | 'glass';
export type ColorScheme = 'system' | 'light' | 'dark';
export type AccentPreset = 'emerald' | 'lime' | 'cyan' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray';
export type Density = 'compact' | 'standard' | 'relaxed';

/** 文件夹 14 种高辨识度预设颜色 */
export const FOLDER_COLORS = [
  { id: 'red', name: '红', hex: '#f52027' },
  { id: 'orange', name: '橙', hex: '#fb7c05' },
  { id: 'amber', name: '琥珀', hex: '#f1a201' },
  { id: 'yellow', name: '黄', hex: '#e5d513' },
  { id: 'lime', name: '草绿', hex: '#96d507' },
  { id: 'green', name: '绿', hex: '#05b047' },
  { id: 'teal', name: '青绿', hex: '#0eb09e' },
  { id: 'cyan', name: '青', hex: '#03b5e4' },
  { id: 'blue', name: '蓝', hex: '#2071f3' },
  { id: 'indigo', name: '靛蓝', hex: '#5e44e6' },
  { id: 'purple', name: '紫', hex: '#a23de4' },
  { id: 'pink', name: '粉', hex: '#f43d99' },
  { id: 'brown', name: '棕', hex: '#8c5c3a' },
  { id: 'gray', name: '灰', hex: '#868686' },
] as const;

export type FolderColorPreset = (typeof FOLDER_COLORS)[number]['id'];

/** 文件夹 40 个预设 Lucide 图标名 */
export const FOLDER_ICONS = [
  'briefcase', 'graduation-cap', 'book', 'pen', 'file', 'laptop', 'code', 'flask',
  'calculator', 'lightbulb', 'target', 'house', 'cart', 'utensils', 'coffee', 'shirt',
  'baby', 'paw', 'heart', 'gift', 'dumbbell', 'bike', 'heart-pulse', 'pill',
  'wallet', 'piggy-bank', 'plane', 'car', 'map-pin', 'music', 'camera', 'palette',
  'gamepad', 'star', 'flag', 'rocket', 'trophy', 'wrench', 'leaf', 'users',
] as const;

export type FolderIconPreset = (typeof FOLDER_ICONS)[number];

/** 8 种预设主题色 */
export const ACCENT_PRESETS: Array<{ id: AccentPreset; name: string; hex: string; hue: number }> = [
  { id: 'emerald', name: '翡翠绿', hex: '#1B6B51', hue: 162 },
  { id: 'lime', name: '草绿', hex: '#4B662B', hue: 120 },
  { id: 'cyan', name: '青', hex: '#006874', hue: 210 },
  { id: 'blue', name: '蓝', hex: '#1A5FA8', hue: 260 },
  { id: 'indigo', name: '靛蓝', hex: '#4B53A8', hue: 285 },
  { id: 'purple', name: '紫', hex: '#7A49A5', hue: 310 },
  { id: 'pink', name: '粉', hex: '#A43A6B', hue: 350 },
  { id: 'gray', name: '灰', hex: '#5E5E5E', hue: 0 },
];

/** 8 大内置插件定义 */
export const BUILTIN_PLUGINS = [
  { id: 'calendar', name: '日历', desc: '按月、周、年与时间轴查看事项日程与完成热力图', defaultOn: true },
  { id: 'lunar', name: '农历', desc: '在日历与日期选择中显示精确农历，支持按农历重复', defaultOn: true },
  { id: 'holidays', name: '节假日', desc: '标注节日、二十四节气及法定放假与补班，支持每个法定工作日重复', defaultOn: true },
  { id: 'countdown', name: '倒数日', desc: '将截止时间显示为剩余或逾期天数，支持全局或按标签启用', defaultOn: false },
  { id: 'ai', name: 'AI 整理', desc: '使用自备大模型将随手记录或图片整理为带先后依赖的事项', defaultOn: true },
  { id: 'attachments', name: '附件', desc: '在文件夹中集中查看与检索全部事项附件', defaultOn: true },
  { id: 'recap', name: '回顾', desc: '在“已完成”中按周期汇总完成与逾期事项，一键复制日报周报', defaultOn: false },
  { id: 'lock', name: '隐私锁', desc: '设置 4–6 位 PIN 码并在闲置时自动锁定屏幕，支持远程锁屏', defaultOn: false },
] as const;

export type BuiltinPluginId = (typeof BUILTIN_PLUGINS)[number]['id'];

/** 提醒规则：提前分钟数 或 提前天数+具体时刻 */
export type Reminder =
  | { before: number } // 0 表示到点，最多 43200 分钟（30 天）
  | { days: number; time: TimeStr }; // days: 0..30, time: HH:MM

export interface FixedReminder {
  date: DateStr;
  time: TimeStr;
}

/** 重复规则 */
export interface RepeatRule {
  every: number; // 1..365
  unit: 'day' | 'week' | 'month';
  from: 'due' | 'done';
  days?: number[]; // 按周为 1..7（1=周一），按月为 1..31，农历为 1..30
  lunar?: boolean;
  legal?: boolean; // 每个法定工作日
  region?: string; // 地区代码，默认 CN
  until?: DateStr; // 重复到某天（含）
  moved_from?: DateStr; // 仅修改本次时记录的原始截止日期
}

/** 时段开始 */
export interface DueFrom {
  date: DateStr;
  time?: TimeStr | null;
  reminders?: Reminder[];
}

/** 截止时间（含可选时段与重复） */
export interface Due {
  date: DateStr;
  time?: TimeStr | null;
  from?: DueFrom | null;
  reminders?: Reminder[];
  repeat?: RepeatRule | null;
}

/** 前置完成后 N 天内截止 */
export interface DueAfter {
  days: number; // 0..365
  time?: TimeStr | null;
  reminders?: Reminder[];
}

export interface User {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  local?: boolean;
  email?: string | null;
  created_at: number;
}

export interface Person {
  id: string;
  username: string;
  display_name: string;
}

export interface FolderPluginMeta {
  id: string;
  access: 'edit' | 'view' | 'hidden';
  show?: Array<'tree' | 'next' | 'calendar' | 'reminders'>;
}

export interface Folder {
  id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  sort_key: string;
  sort_by?: FolderSortBy | null;
  color?: string | null;
  icon?: string | null;
  description?: string;
  plugin?: FolderPluginMeta | null;
  created_at: number;
  updated_at: number;
}

export type TaskPriority = 'high' | 'medium' | 'low';

export interface Task {
  id: string;
  owner_id: string;
  number: number;
  folder_id: string | null;
  title: string;
  description: string;
  done_at: number | null;
  dropped: boolean;
  paused?: boolean;
  /** 重要程度：高 / 中 / 低（未标记时单日时间轴按创建时间排序） */
  priority?: TaskPriority | null;
  /** 单日时间轴同时间段手动排序权重（越小越靠前） */
  timeline_order?: number | null;
  /** 番茄专注累计时长（秒）与完成专注轮次 */
  focus_seconds?: number;
  focus_sessions?: number;
  /** 是否对该事项启用持续强提醒 */
  persistent_remind?: boolean;
  start?: DateStr | null; // 可做日期
  start_time?: TimeStr | null; // 可做时刻
  start_reminders?: Reminder[];
  remind_at?: FixedReminder[];
  due?: Due | null;
  due_after?: DueAfter | null;
  unlocked_on?: DateStr | null;
  completions?: { count: number; last: DateStr } | null;
  tags?: string[];
  assignees?: string[];
  sort_key: string;
  created_at: number;
  updated_at: number;
  created_by: string;
  updated_by: string;
  created_via?: string | null;
  updated_via?: string | null;
}

export interface Dependency {
  before: string; // 前置 task id
  after: string; // 后续 task id
  owner_id?: string;
  created_at: number;
}

export interface CompletionRecord {
  task_id: string;
  due_date: DateStr;
  again: number;
  done_on: DateStr;
  deleted?: boolean;
}

export interface Attachment {
  id: string;
  file_id: string;
  task_id: string | null;
  job_id: string | null;
  name: string;
  type: string;
  size: number;
  created_at: number;
  data_url?: string; // 本机离线模式内联或临时缓存
}

export interface Share {
  folder_id: string;
  owner: string;
  members: string[];
  viewers: string[]; // 只读成员 ID 列表
}

export type AiSuggestion =
  | {
      kind: 'update';
      task: string;
      title?: string;
      description?: string;
      due?: Due | null;
      start?: DateStr | null;
      done?: boolean;
      folder?: string | null;
      tags_add?: string[];
      tags_remove?: string[];
      after?: string[];
      unlink?: string[];
      reason: string;
      was?: { title: string; description?: string; due?: Due | null; folder_id?: string | null };
    }
  | {
      kind: 'create';
      create: string;
      title: string;
      description?: string;
      due?: Due | null;
      start?: DateStr | null;
      due_after?: DueAfter | null;
      tags?: string[];
      after?: string[];
      before?: string[];
      reason: string;
    }
  | {
      kind: 'delete';
      delete: string;
      reason: string;
      was?: { title: string };
    }
  | {
      kind: 'style';
      style: string; // folder id
      color?: string | null;
      icon?: string | null;
      reason: string;
    };

export interface AiJob {
  id: string;
  owner_id: string;
  folder_id: string | null;
  kind: 'organize' | 'tidy';
  text: string;
  local_time: string;
  day?: DateStr | null;
  time?: TimeStr | null;
  apply?: boolean;
  to_tidy?: boolean;
  state: 'waiting' | 'running' | 'failed' | 'ready';
  error?: string | null;
  suggestions?: AiSuggestion[] | null;
  created_at: number;
  updated_at: number;
}

export interface AiConfig {
  id: string;
  name: string;
  provider: 'zhipu' | 'deepseek' | 'qwen' | 'openai' | 'custom';
  base_url: string;
  model: string;
  api_key: string; // 服务端下发脱敏末 4 位；本机保存
  thinking: 'off' | 'low' | 'high';
  vision: boolean;
  format: 'chat' | 'responses';
  active: boolean;
  updated_at: number;
}

export interface AiUsageRecord {
  id: string;
  at: number;
  kind: 'organize' | 'tidy' | 'test';
  model: string;
  error?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  total_ms: number;
}

export interface TagStyle {
  name: string;
  group?: string;
  color?: string;
  mark?: boolean; // 在月历上标出
  countdown?: boolean; // 标签级倒数日
}

export interface SavedFilter {
  id?: string;
  name: string;
  folders?: string[];
  tags?: string[];
  /** 重要程度组合过滤（如 ['high']） */
  priorities?: TaskPriority[];
  /** 未来 N 天内截止（0=今天, 3=3天内, 7=7天内, null/undefined=不限） */
  dueWithinDays?: number | null;
  /** 是否包含已逾期事项（配合 dueWithinDays 使用，默认 true） */
  includeOverdue?: boolean;
  /** 是否仅显示当前可做（未被前置阻塞） */
  onlyReady?: boolean;
  /** 是否作为“今日焦点”默认聚合预设 */
  isFocusPreset?: boolean;
  badges?: Record<string, string[]>;
}

export interface PersistentReminderPref {
  enabled: boolean;
  /** 重复提醒间隔（分钟，支持小数用于快速测试） */
  interval_minutes: number;
  /** 最大连续重复提醒次数（1..10） */
  max_repeats: number;
}

export interface TidyPrompt {
  name: string;
  text: string;
}

export interface DefaultRemindersPref {
  timed: Array<{ before: number }>;
  dated: Array<{ days: number; time: TimeStr }>;
  timed_from?: Array<{ before: number }>;
  dated_from?: Array<{ days: number; time: TimeStr }>;
  timed_start?: Array<{ before: number }>;
  dated_start?: Array<{ days: number; time: TimeStr }>;
}

export interface Prefs {
  language?: 'zh' | 'en';
  reminders?: DefaultRemindersPref;
  persistent_reminder?: PersistentReminderPref;
  accent?: string; // AccentPreset | #rrggbb
  theme?: ThemeKind;
  color_scheme?: ColorScheme;
  week_start?: 'monday' | 'sunday';
  time_grid?: boolean;
  holiday_region?: string;
  task_colors?: boolean;
  show_description?: boolean;
  countdown_all?: boolean;
  keep_done?: number; // 0..20
  keep_chains?: boolean;
  done_sound?: boolean;
  show_undo_toast?: boolean;
  ai_send_key?: 'ctrl_enter' | 'enter';
  add_to?: { folder: string | null } | null;
  new_tasks?: 'top' | 'bottom';
  hidden_from_next?: string[];
  root_sort_by?: FolderSortBy | null;
  calendar_only_mine?: string[];
  tag_styles?: TagStyle[];
  filters?: SavedFilter[];
  tidy_prompts?: TidyPrompt[];
  ai_pictures?: 'keep' | 'drop' | 'auto';
  glass_bg?: 'gradient' | 'image';
  glass_blur?: number;
  glass_opacity?: number;
  swipe_left?: 'none' | 'done' | 'reschedule' | 'move' | 'delete' | 'more';
  swipe_right?: 'none' | 'done' | 'reschedule' | 'move' | 'delete' | 'more';
  backup_remind_days?: number;
  compress_images?: boolean;
  ai_notes?: Record<string, string>; // key: folderId 或 '__root__'
}

export interface DeviceInfo {
  id: string;
  name: string;
  app: 'browser' | 'desktop' | 'android' | 'ios';
  kind: 'computer' | 'phone';
  pin: boolean;
  alias?: string | null;
  note?: string | null;
  locked: boolean;
  request?: { lock: boolean; by: string; at: number } | null;
}

export interface InstalledPluginManifest {
  id: string;
  name: string | { zh?: string; en?: string };
  description?: string | { zh?: string; en?: string };
  version: string;
  author?: { name: string; url?: string };
  permissions?: string[];
  pages?: Array<{ id: string; title: string; file: string }>;
  panels?: Array<{ id: string; at: 'detail' | 'next'; file: string }>;
  views?: Array<{ id: string; title: string; file: string }>;
  files: Record<string, string>; // 沙箱内 HTML/CSS/JS 资源
}

export interface PluginRecord {
  id: string;
  builtin?: boolean;
  enabled: boolean;
  manifest?: InstalledPluginManifest;
  installed_at?: number;
}

export interface PluginBadge {
  plugin_id: string;
  task_id: string;
  text: string;
  color: 'primary' | 'error' | 'warn' | 'neutral';
  place?: 'title' | null;
  rank?: number | null;
}

export interface PluginMark {
  plugin_id: string;
  day: DateStr;
  text: string;
  color: 'primary' | 'error' | 'warn' | 'neutral';
}

export interface ReminderHandle {
  task_id: string;
  at: number;
  until?: number | null;
}

/** 原子操作定义（全系统唯一写通道） */
export type MutationOp =
  | {
      op: 'folder.create';
      id: string;
      name: string;
      parent_id?: string | null;
      sort_key?: string;
      sort_by?: FolderSortBy | null;
      color?: string | null;
      icon?: string | null;
      description?: string;
    }
  | {
      op: 'folder.update';
      id: string;
      name?: string;
      parent_id?: string | null;
      sort_key?: string;
      sort_by?: FolderSortBy | null;
      color?: string | null;
      icon?: string | null;
      description?: string;
    }
  | { op: 'folder.delete'; id: string }
  | {
      op: 'task.create';
      id: string;
      title: string;
      folder_id?: string | null;
      description?: string;
      start?: DateStr | null;
      start_time?: TimeStr | null;
      start_reminders?: Reminder[];
      remind_at?: FixedReminder[];
      due?: Due | null;
      due_after?: DueAfter | null;
      sort_key?: string;
      done?: boolean;
      done_at?: number | null;
      priority?: TaskPriority | null;
      timeline_order?: number | null;
      focus_seconds?: number;
      focus_sessions?: number;
      persistent_remind?: boolean;
      tags?: string[];
      assignees?: string[];
    }
  | {
      op: 'task.update';
      id: string;
      folder_id?: string | null;
      title?: string;
      description?: string;
      priority?: TaskPriority | null;
      timeline_order?: number | null;
      focus_seconds?: number;
      focus_sessions?: number;
      persistent_remind?: boolean;
      start?: DateStr | null;
      start_time?: TimeStr | null;
      start_reminders?: Reminder[];
      remind_at?: FixedReminder[];
      due?: Due | null;
      due_after?: DueAfter | null;
      sort_key?: string;
      done?: boolean;
      done_at?: number | null;
      end_repeat?: boolean;
      skip?: boolean;
      paused?: boolean;
      tag?: string[];
      untag?: string[];
      assign?: string[];
      unassign?: string[];
      today?: DateStr;
    }
  | { op: 'task.drop'; id: string }
  | { op: 'task.delete'; id: string }
  | { op: 'dep.add'; before: string; after: string }
  | { op: 'dep.remove'; before: string; after: string }
  | {
      op: 'completion.update';
      task_id: string;
      due: DateStr;
      again: number;
      done: DateStr;
    }
  | { op: 'completion.delete'; task_id: string; due: DateStr; again: number }
  | { op: 'completion.restore'; task_id: string; due: DateStr; again: number }
  | {
      op: 'attachment.add';
      id: string;
      file_id?: string;
      task_id?: string | null;
      job_id?: string | null;
      name: string;
      type: string;
      size: number;
      data_url?: string;
    }
  | { op: 'attachment.update'; id: string; name?: string; task_id?: string | null; job_id?: string | null }
  | { op: 'attachment.delete'; id: string }
  | { op: 'tag.rename'; from: string; to: string }
  | { op: 'tag.delete'; name: string }
  | { op: 'prefs.set'; prefs: Partial<Prefs> }
  | { op: 'ai_job.create'; job: AiJob }
  | { op: 'ai_job.update'; id: string; patch: Partial<AiJob> }
  | { op: 'ai_job.delete'; id: string }
  | { op: 'share.add'; folder_id: string; username: string; role?: 'edit' | 'view' }
  | { op: 'share.remove'; folder_id: string; user_id: string }
  | { op: 'share.role'; folder_id: string; user_id: string; role: 'edit' | 'view' }
  | { op: 'plugin.enable'; id: string; enabled: boolean }
  | { op: 'plugin.install'; record: PluginRecord }
  | { op: 'plugin.uninstall'; id: string }
  | { op: 'plugin.badge'; badge: PluginBadge | { plugin_id: string; task_id: string; remove: true } }
  | { op: 'plugin.mark'; mark: PluginMark | { plugin_id: string; day: DateStr; remove: true } }
  | { op: 'reminder.handle'; task_id: string; at: number; until?: number | null };

export interface MutationEffect {
  entity: 'folder' | 'task' | 'dep' | 'completion' | 'attachment' | 'prefs' | 'ai_job' | 'share' | 'plugin';
  action: 'create' | 'update' | 'delete';
  id: string;
  before?: unknown;
  after?: unknown;
}

export interface MutationBatch {
  seq: number;
  id: string;
  owner_id: string;
  actor: string; // 空表示本人设备，否则为令牌名 / "AI 整理" / 插件名
  plugin?: string | null;
  ops: MutationOp[];
  effects: MutationEffect[];
  undoes_seq?: number | null; // 标记该批次撤销了哪个批次
  summary: string;
  created_at: number;
}

/** 完整数据快照（前端本机与服务端同步共用结构） */
export interface NubSnapshot {
  user: User;
  seq: number;
  epoch: string;
  next_task_number: number;
  folders: Folder[];
  tasks: Task[];
  dependencies: Dependency[];
  completions: CompletionRecord[];
  attachments: Attachment[];
  ai_jobs: AiJob[];
  shares: Share[];
  people: Person[];
  prefs: Prefs;
  devices: DeviceInfo[];
  plugins: PluginRecord[];
  plugin_data: Record<string, Record<string, unknown>>;
  plugin_badges: PluginBadge[];
  plugin_marks: PluginMark[];
  reminder_handles: ReminderHandle[];
  history: MutationBatch[];
}

export function newId(): string {
  return uuidv7();
}

export function sortKeyBetween(a: string | null | undefined, b: string | null | undefined): string {
  try {
    return generateKeyBetween(a ?? null, b ?? null);
  } catch {
    // 兜底处理非标准旧键
    return generateKeyBetween(null, null);
  }
}

export function todayStr(now: Date = new Date()): DateStr {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function nowTimeStr(now: Date = new Date()): TimeStr {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function createEmptySnapshot(user?: Partial<User>): NubSnapshot {
  const now = Date.now();
  const u: User = {
    id: user?.id ?? newId(),
    username: user?.username ?? 'local',
    display_name: user?.display_name ?? '我',
    is_admin: user?.is_admin ?? false,
    local: user?.local ?? true,
    created_at: user?.created_at ?? now,
  };
  return {
    user: u,
    seq: 0,
    epoch: newId().replace(/-/g, ''),
    next_task_number: 1,
    folders: [],
    tasks: [],
    dependencies: [],
    completions: [],
    attachments: [],
    ai_jobs: [],
    shares: [],
    people: [{ id: u.id, username: u.username, display_name: u.display_name }],
    prefs: {
      language: 'zh',
      persistent_reminder: {
        enabled: true,
        interval_minutes: 5,
        max_repeats: 3,
      },
      accent: 'emerald',
      theme: 'default',
      color_scheme: 'system',
      week_start: 'monday',
      time_grid: true,
      holiday_region: 'CN',
      task_colors: true,
      show_description: false,
      countdown_all: false,
      keep_done: 0,
      keep_chains: false,
      done_sound: true,
      show_undo_toast: true,
      ai_send_key: 'ctrl_enter',
      new_tasks: 'top',
      hidden_from_next: [],
      root_sort_by: null,
      calendar_only_mine: [],
      tag_styles: [],
      filters: [],
      tidy_prompts: [
        { name: '整理标题和描述', text: '把事项标题改得更简洁清晰，补充必要细节到描述，并梳理合理先后依赖。' },
      ],
      ai_pictures: 'auto',
      glass_bg: 'gradient',
      glass_blur: 60,
      glass_opacity: 56,
      swipe_left: 'none',
      swipe_right: 'none',
      backup_remind_days: 7,
      compress_images: true,
      ai_notes: {},
    },
    devices: [
      {
        id: newId(),
        name: '本机浏览器',
        app: 'browser',
        kind: 'computer',
        pin: false,
        locked: false,
      },
    ],
    plugins: BUILTIN_PLUGINS.map((p) => ({
      id: p.id,
      builtin: true,
      enabled: p.defaultOn,
    })),
    plugin_data: {},
    plugin_badges: [],
    plugin_marks: [],
    reminder_handles: [],
    history: [],
  };
}
