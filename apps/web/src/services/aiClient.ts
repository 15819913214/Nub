/**
 * 前端直连多模态 AI 客户端（支持智谱 GLM / DeepSeek / 通义千问 / OpenAI / 自定义）
 * 支持同时解析文字、粘贴的截图/图片（自动调用 glm-4v-flash 等视觉模型）与上传的文本类文件内容，
 * 提取有序待办清单、先后逻辑依赖关系、截止时间与标签。
 */
import { Board, type AiConfig, type Due, type NubSnapshot } from '@nub/core';

export interface MultimodalAttachmentInput {
  id: string;
  name: string;
  mime: string;
  size: number;
  isImage: boolean;
  /** 图片 DataURL（用于多模态视觉分析） */
  dataUrl?: string;
  /** 文本类文件内容摘录（md/txt/json/csv/code 等） */
  textContent?: string;
}

export interface AiParsedTaskDraft {
  ref: string;
  title: string;
  description?: string;
  due?: Due | null;
  start?: string | null;
  due_after?: { days: number; time?: string | null } | null;
  tags?: string[];
  after?: string[];
}

export interface AiOrganizeOutput {
  tasks: AiParsedTaskDraft[];
  summary?: string;
  modelUsed: string;
  totalMs: number;
  inputTokens?: number;
  outputTokens?: number;
}

export const WEB_AI_PRESETS: Record<
  AiConfig['provider'],
  { name: string; base_url: string; model: string; vision: boolean; hint: string }
> = {
  zhipu: {
    name: '智谱 AI (GLM)',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    vision: true,
    hint: '文本默认 glm-4-flash，含图片时自动切换 glm-4v-flash 进行视觉解析',
  },
  deepseek: {
    name: 'DeepSeek',
    base_url: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    vision: false,
    hint: '适合深度中文任务逻辑拆解',
  },
  qwen: {
    name: '通义千问',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    vision: true,
    hint: '阿里云百炼 OpenAI 兼容接口',
  },
  openai: {
    name: 'OpenAI',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    vision: true,
    hint: '原生支持文本与图片多模态理解',
  },
  custom: {
    name: '自定义 (OpenAI 兼容)',
    base_url: 'http://localhost:11434/v1',
    model: 'qwen2.5',
    vision: false,
    hint: '支持 Ollama、LM Studio 或任意中转 API',
  },
};

/**
 * 读取仅存在于本地 `.env.local` 中的个人智谱密钥。
 * 公开版本与未配置 `.env.local` 的构建环境下此值为空，用户需在设置页自行添加 API Key。
 */
export function getLocalSeededAiConfig(): AiConfig | null {
  const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const key = envObj?.VITE_NUB_LOCAL_ZHIPU_KEY?.trim();
  if (!key) return null;
  return {
    id: 'local-zhipu-default',
    name: '智谱 AI (本机专属预置)',
    provider: 'zhipu',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    api_key: key,
    thinking: 'off',
    vision: true,
    format: 'chat',
    active: true,
    updated_at: Date.now(),
  };
}

function stripJsonFences(raw: string): string {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/i);
  if (fence) s = fence[1].trim();
  const firstBrace = s.indexOf('{');
  const lastBrace = s.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    s = s.slice(firstBrace, lastBrace + 1);
  }
  return s;
}

/** 读取上传/粘贴文件为图片 DataURL 或纯文本摘录 */
export async function readMultimodalFile(file: File): Promise<MultimodalAttachmentInput> {
  const isImage = file.type.startsWith('image/');
  const base: MultimodalAttachmentInput = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || (isImage ? `粘贴截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png` : '未命名文件'),
    mime: file.type || 'application/octet-stream',
    size: file.size,
    isImage,
  };

  if (isImage) {
    base.dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
    return base;
  }

  // 对常见可读文本/代码/表格/文档文件提取前 12,000 字符供 AI 分析
  const textLike =
    file.type.startsWith('text/') ||
    /\.(md|txt|json|csv|tsv|yaml|yml|xml|html|js|ts|tsx|py|java|go|rs|sql|log|ini|conf)$/i.test(file.name);
  if (textLike && file.size <= 2 * 1024 * 1024) {
    try {
      const raw = await file.text();
      base.textContent = raw.slice(0, 12000);
    } catch {
      // 忽略读取异常
    }
  }
  return base;
}

/** 解析实际请求端点（在浏览器环境中为已知跨域大模型提供同源代理路径） */
function resolveBrowserLlmEndpoint(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(window.location.origin)) {
    if (clean.startsWith('https://open.bigmodel.cn/api/paas/v4')) {
      return `${clean.replace('https://open.bigmodel.cn/api/paas/v4', '/api/ai-proxy/zhipu')}/chat/completions`;
    }
    if (clean.startsWith('https://api.deepseek.com')) {
      return `${clean.replace('https://api.deepseek.com', '/api/ai-proxy/deepseek')}/chat/completions`;
    }
    if (clean.startsWith('https://dashscope.aliyuncs.com/compatible-mode/v1')) {
      return `${clean.replace('https://dashscope.aliyuncs.com/compatible-mode/v1', '/api/ai-proxy/qwen')}/chat/completions`;
    }
  }
  return `${clean}/chat/completions`;
}

/** 直连调用大模型 Chat Completions 接口 */
async function callBrowserLlm(
  config: AiConfig,
  system: string,
  userText: string,
  images: string[]
): Promise<{ text: string; modelUsed: string; totalMs: number; inputTokens?: number; outputTokens?: number }> {
  const start = Date.now();
  const endpoint = resolveBrowserLlmEndpoint(config.base_url);
  const hasImages = images.length > 0 && config.vision;
  const modelUsed =
    config.provider === 'zhipu' && hasImages && !/v|vision/i.test(config.model)
      ? 'glm-4v-flash'
      : config.model;

  const userContent: unknown = hasImages
    ? [
        { type: 'text', text: userText },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ]
    : userText;

  const body: Record<string, unknown> = {
    model: modelUsed,
    temperature: 0.3,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userContent },
    ],
  };

  // 非视觉调用且支持 json_object 时启用结构化输出
  if (!hasImages && config.provider !== 'custom') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.api_key ? { Authorization: `Bearer ${config.api_key}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  const rawBody = await res.text();
  if (!res.ok) {
    const safeMsg = rawBody.replace(config.api_key || '__EMPTY__', '***').slice(0, 220);
    throw new Error(`AI 请求失败（HTTP ${res.status}）：${safeMsg}`);
  }

  const json = JSON.parse(rawBody) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  return {
    text: json.choices?.[0]?.message?.content ?? '',
    modelUsed,
    totalMs: Date.now() - start,
    inputTokens: json.usage?.prompt_tokens,
    outputTokens: json.usage?.completion_tokens,
  };
}

/** 测试前端 AI 配置连通性 */
export async function testBrowserAiConfig(config: AiConfig): Promise<{ ok: boolean; message: string; totalMs: number }> {
  const res = await callBrowserLlm(config, '只回复 OK 两个字母。', '连接测试', []);
  return {
    ok: true,
    totalMs: res.totalMs,
    message: `连接成功（${res.modelUsed}，耗时 ${(res.totalMs / 1000).toFixed(1)} 秒）`,
  };
}

/**
 * 智能多模态润色与拆解：分析文字、图片与文件内容，生成带先后顺序与逻辑依赖的待办清单
 */
export async function organizeMultimodalWithAi(params: {
  config: AiConfig;
  snapshot: NubSnapshot;
  folderId: string | null;
  text: string;
  attachments: MultimodalAttachmentInput[];
}): Promise<AiOrganizeOutput> {
  const { config, snapshot, folderId, text, attachments } = params;
  const board = new Board(snapshot);
  const existing = snapshot.tasks
    .filter((t) => t.folder_id === folderId && t.done_at === null)
    .slice(0, 35)
    .map((t) => `#${t.number} ${t.title}`)
    .join('\n');

  const now = new Date();
  const localTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} 周${['日', '一', '二', '三', '四', '五', '六'][now.getDay()]}`;

  const fileBlocks = attachments
    .map((a, i) => {
      if (a.isImage) return `[附件图片 ${i + 1}] ${a.name}（请仔细识别图片中的日程、文字、截图需求或清单）`;
      if (a.textContent) return `[附件文件 ${i + 1}: ${a.name}]\n${a.textContent}`;
      return `[附件文件 ${i + 1}] ${a.name}（${a.mime}，${Math.round(a.size / 1024)}KB）`;
    })
    .join('\n\n');

  const system = `你是 Nub 智能待办规划专家。你会综合分析用户提供的文字、图片和文件内容，将其润色并拆解为清晰可执行、有先后逻辑依赖关系的待办事项清单。
请严格仅输出合法 JSON（不要输出 Markdown 以外的解释），结构如下：
{
  "summary": "一句话说明你的拆解思路与执行顺序",
  "tasks": [
    {
      "ref": "t1",
      "title": "动宾结构的清晰任务标题",
      "description": "可选 Markdown 补充说明或子清单（保留原图/原文件关键信息、数字、链接）",
      "due": { "date": "YYYY-MM-DD", "time": "HH:MM" },
      "start": "YYYY-MM-DD",
      "due_after": { "days": 2 },
      "tags": ["核心标签"],
      "after": ["前置步骤的 ref，如 t1；或已有事项编号如 #3"]
    }
  ]
}
重要规则：
1. 若内容包含多个步骤或复杂流程，拆成 2~8 个颗粒度适中的步骤，用 after 字段串联清晰的前后依赖（可串行也可并行汇合）。
2. 若内容本身就是单一简单事项，只输出 1 条润色后的精炼事项，不画蛇添足。
3. 图片中若含聊天截图、日程表、白板草图、报错界面或清单，请提取其中所有待处理行动项并排好先后顺序。
4. 仅在明确出现日期/时间时设置 due（不确定的不要乱编日期，time 可省略或为 null）。`;

  const userPrompt = [
    `当前本地时间：${localTime}`,
    `目标文件夹：${board.folderPath(folderId)}`,
    existing ? `该文件夹已有未完成事项：\n${existing}` : '',
    text.trim() ? `用户输入内容：\n${text.trim()}` : '用户未输入额外文字，请直接解析下方附件图片/文件内容并生成待办清单。',
    fileBlocks ? `附带图片与文件信息：\n${fileBlocks}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const images = attachments.filter((a) => a.isImage && a.dataUrl).map((a) => a.dataUrl!);
  const llmRes = await callBrowserLlm(config, system, userPrompt, images);

  const parsed = JSON.parse(stripJsonFences(llmRes.text)) as {
    summary?: string;
    tasks?: AiParsedTaskDraft[];
  };

  if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    throw new Error('AI 未能识别出有效待办事项，请补充文字说明后重试');
  }

  return {
    tasks: parsed.tasks.map((t, i) => ({
      ref: t.ref || `t${i + 1}`,
      title: String(t.title || '').trim() || `待办步骤 ${i + 1}`,
      description: t.description ? String(t.description) : undefined,
      due: t.due && t.due.date ? { date: t.due.date, time: t.due.time || null } : null,
      start: t.start || null,
      due_after: t.due_after && typeof t.due_after.days === 'number' ? t.due_after : null,
      tags: Array.isArray(t.tags) ? t.tags.map(String).filter(Boolean) : [],
      after: Array.isArray(t.after) ? t.after.map(String).filter(Boolean) : [],
    })),
    summary: parsed.summary,
    modelUsed: llmRes.modelUsed,
    totalMs: llmRes.totalMs,
    inputTokens: llmRes.inputTokens,
    outputTokens: llmRes.outputTokens,
  };
}

export type ReportPeriodType = 'daily' | 'weekly' | 'monthly' | 'yearly';

const REPORT_LABEL: Record<ReportPeriodType, string> = {
  daily: '工作日报',
  weekly: '工作周报',
  monthly: '月度总结报告',
  yearly: '年度述职报告',
};

/**
 * 基于自由勾选的已完成事项 + 可选提示词，调用 AI 生成高质量日报/周报/月报/年度报告
 */
export async function generateTaskReportWithAi(params: {
  config: AiConfig | null;
  reportType: ReportPeriodType;
  customPrompt: string;
  items: Array<{ title: string; description: string; folder: string; doneDate: string; tags: string[] }>;
}): Promise<{ markdown: string; modelUsed: string; totalMs: number }> {
  const { config, reportType, customPrompt, items } = params;
  const label = REPORT_LABEL[reportType];
  const today = new Date().toISOString().slice(0, 10);

  const itemsText = items
    .map(
      (it, i) =>
        `${i + 1}. [${it.folder}] ${it.title}（完成于 ${it.doneDate}${it.tags.length ? ` · 标签：${it.tags.join('、')}` : ''}）${
          it.description ? `\n   补充细节：${it.description.replace(/\n+/g, '；')}` : ''
        }`
    )
    .join('\n');

  // 若用户未配置 AI 密钥，提供高质量本地结构化模板兜底
  if (!config || !config.api_key) {
    const start = Date.now();
    const grouped = new Map<string, typeof items>();
    for (const it of items) {
      const arr = grouped.get(it.folder) ?? [];
      arr.push(it);
      grouped.set(it.folder, arr);
    }
    const sections = [...grouped.entries()]
      .map(
        ([folder, list]) =>
          `### ${folder}\n${list
            .map((it) => `- **${it.title}**（${it.doneDate}）${it.description ? `\n  - ${it.description.replace(/\n+/g, '\n  - ')}` : ''}`)
            .join('\n')}`
      )
      .join('\n\n');

    const md = [
      `# ${label}（${today}）`,
      '',
      `> 本报告汇总了已选定的 **${items.length} 项** 已完成事项${customPrompt.trim() ? `，结合要求：「${customPrompt.trim()}」` : ''}整理而成。`,
      '',
      '## 一、核心完成事项',
      '',
      sections,
      '',
      '## 二、阶段亮点与总结',
      `- 共按期推进并闭环 **${items.length}** 项重点任务，覆盖 **${grouped.size}** 个核心模块。`,
      '- 各项任务均已留痕沉淀，整体推进节奏稳定清晰。',
      '',
      '## 三、下一步计划',
      '- 持续跟进关联后续事项，聚焦高重要度目标推进落地。',
    ].join('\n');
    return { markdown: md, modelUsed: '本地结构化模板（未配置 AI 密钥）', totalMs: Date.now() - start };
  }

  const system = `你是一位资深职场汇报与复盘写作顾问。请根据用户选中的已完成事项，撰写一份专业、条理清晰、通俗精炼的 Markdown 格式「${label}」。
输出要求：
1. 直接输出规范 Markdown（含一级标题、清晰二级分节、加粗关键词与要点列表），不要输出额外开场白或代码块包裹。
2. 合理归类合并同类项，提炼核心成果与价值，保留原事项中的关键数据与事实，严禁编造虚假数据。
3. 包含「核心完成概览」「分模块重点成果」「问题与沉淀」「下阶段工作计划」等符合${label}篇幅的模块。`;

  const userText = [
    `报告类型：${label}`,
    `生成日期：${today}`,
    customPrompt.trim() ? `用户特别要求（请重点遵循）：${customPrompt.trim()}` : '用户未填写额外提示词，请采用清晰专业、适合直接向上级或团队汇报的风格。',
    `已选定的完成事项清单（共 ${items.length} 项）：\n${itemsText}`,
  ].join('\n\n');

  const endpoint = resolveBrowserLlmEndpoint(config.base_url);
  const start = Date.now();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.api_key}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.45,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userText },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });

  const rawBody = await res.text();
  if (!res.ok) {
    const safe = rawBody.replace(config.api_key || '__NONE__', '***').slice(0, 220);
    throw new Error(`AI 报告生成失败（HTTP ${res.status}）：${safe}`);
  }
  const json = JSON.parse(rawBody) as { choices?: Array<{ message?: { content?: string } }> };
  let md = (json.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = md.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (fence) md = fence[1].trim();
  if (!md) throw new Error('AI 未返回有效报告内容');

  return { markdown: md, modelUsed: config.model, totalMs: Date.now() - start };
}

/** 极简 Markdown 转精美排版 HTML（供 PDF 打印与 Word 导出复用） */
export function markdownToCleanHtml(md: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-family:Consolas,monospace;font-size:0.9em;">$1</code>');

  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (line.startsWith('### ')) {
      closeList();
      out.push(`<h3 style="font-size:15px;font-weight:700;margin:16px 0 6px;color:#1e293b;">${inline(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      closeList();
      out.push(`<h2 style="font-size:17px;font-weight:700;margin:20px 0 8px;padding-bottom:4px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${inline(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      closeList();
      out.push(`<h1 style="font-size:22px;font-weight:800;margin:0 0 14px;color:#0f172a;">${inline(line.slice(2))}</h1>`);
    } else if (line.startsWith('> ')) {
      closeList();
      out.push(`<blockquote style="margin:10px 0;padding:10px 14px;border-left:3px solid #1b6b51;background:#f8faf9;color:#475569;border-radius:0 8px 8px 0;">${inline(line.slice(2))}</blockquote>`);
    } else if (/^[-*+]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul style="margin:6px 0 10px 20px;padding:0;line-height:1.75;">');
        inList = true;
      }
      out.push(`<li style="margin:3px 0;">${inline(line.replace(/^[-*+]\s+/, ''))}</li>`);
    } else if (/^\d+\.\s+/.test(line)) {
      if (!inList) {
        out.push('<ul style="margin:6px 0 10px 20px;padding:0;line-height:1.75;">');
        inList = true;
      }
      out.push(`<li style="margin:3px 0;">${inline(line.replace(/^\d+\.\s+/, ''))}</li>`);
    } else {
      closeList();
      out.push(`<p style="margin:8px 0;line-height:1.78;color:#334155;">${inline(line)}</p>`);
    }
  }
  closeList();
  return out.join('\n');
}

/** 导出为 Markdown (.md) */
export function downloadReportMarkdown(markdown: string, filename: string): void {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.md') ? filename : `${filename}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

/** 导出为 Word (.doc，Microsoft Word & WPS 原生完美排版打开) */
export function downloadReportWord(markdown: string, title: string, filename: string): void {
  const bodyHtml = markdownToCleanHtml(markdown);
  const wordDoc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; font-size: 11pt; color: #1e293b; line-height: 1.75; padding: 24pt; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
  const blob = new Blob(['\ufeff', wordDoc], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.doc') ? filename : `${filename}.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

/** 导出为高质量 PDF（打开独立精排版打印页并自动调起系统“另存为 PDF”） */
export function exportReportPdf(markdown: string, title: string): boolean {
  const bodyHtml = markdownToCleanHtml(markdown);
  const win = window.open('', '_blank', 'width=860,height=920');
  if (!win) return false;
  win.document.write(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  @page { size: A4; margin: 18mm 18mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #0f172a; max-width: 740px; margin: 28px auto; padding: 0 20px; line-height: 1.75; }
  .bar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 18px; }
  .btn { padding: 8px 16px; border-radius: 999px; border: 0; background: #1b6b51; color: #fff; font-weight: 600; cursor: pointer; font-size: 13px; }
  @media print { .bar { display: none; } body { margin: 0; padding: 0; } }
</style>
</head>
<body>
  <div class="bar"><button class="btn" onclick="window.print()">保存为 PDF / 打印</button></div>
  ${bodyHtml}
  <script>setTimeout(() => { window.print(); }, 260);</script>
</body>
</html>`);
  win.document.close();
  return true;
}
