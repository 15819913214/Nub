/**
 * AI 整理引擎（OpenAI 兼容接口客户端）
 * 支持 DeepSeek / 通义千问 / OpenAI / 自定义 Ollama，兼容 Chat Completions 与 Responses 格式
 * 支持 16x16 纯红 PNG 自动检测模型视觉能力、文本/图片拆解为带先后依赖事项与文件夹整理建议
 */
import type { AiConfig, AiSuggestion, Due, NubSnapshot } from '@nub/core';
import { Board, newId } from '@nub/core';

export const AI_PROVIDERS = [
  {
    id: 'zhipu',
    name: '智谱 AI (GLM)',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    default_model: 'glm-4-flash',
    vision_model: 'glm-4v-flash',
    format: 'chat' as const,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    base_url: 'https://api.deepseek.com',
    default_model: 'deepseek-chat',
    format: 'chat' as const,
  },
  {
    id: 'qwen',
    name: '通义千问',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    default_model: 'qwen-plus',
    format: 'chat' as const,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    base_url: 'https://api.openai.com/v1',
    default_model: 'gpt-4o-mini',
    format: 'chat' as const,
  },
  {
    id: 'custom',
    name: '自定义 (OpenAI 兼容)',
    base_url: 'http://localhost:11434/v1',
    default_model: 'qwen2.5',
    format: 'chat' as const,
  },
];

/** 16x16 纯红色 PNG（用于自动检测模型视觉能力） */
const RED_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGP4z8BAEmIY1TCqYfgAAN6wAQG6m6sVAAAAAElFTkSuQmCC';

function stripJsonFences(raw: string): string {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
  if (fence) s = fence[1].trim();
  return s;
}

export interface LlmCallResult {
  text: string;
  input_tokens?: number;
  output_tokens?: number;
  total_ms: number;
}

export async function callLlm(
  config: AiConfig,
  system: string,
  userText: string,
  options?: { jsonMode?: boolean; images?: string[] }
): Promise<LlmCallResult> {
  const start = Date.now();
  const base = config.base_url.replace(/\/+$/, '');
  const isResponses = config.format === 'responses';
  const url = isResponses ? `${base}/responses` : `${base}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.api_key) {
    headers.Authorization = `Bearer ${config.api_key}`;
  }

  const hasImages = Boolean(options?.images && options.images.length > 0);
  // 智谱 AI 若配置为纯文本 glm-4-flash 等，在附带图片时自动切换为视觉模型 glm-4v-flash
  const effectiveModel =
    config.provider === 'zhipu' && hasImages && !/v|vision/i.test(config.model)
      ? 'glm-4v-flash'
      : config.model;

  let body: Record<string, unknown>;
  if (isResponses) {
    const content: unknown[] = [{ type: 'input_text', text: userText }];
    for (const img of options?.images ?? []) {
      content.push({ type: 'input_image', image_url: img });
    }
    body = {
      model: effectiveModel,
      instructions: system,
      input: [{ role: 'user', content }],
    };
  } else {
    const userContent: unknown = hasImages
      ? [
          { type: 'text', text: userText },
          ...(options?.images ?? []).map((img) => ({ type: 'image_url', image_url: { url: img } })),
        ]
      : userText;
    body = {
      model: effectiveModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
    };
    if (options?.jsonMode && config.provider !== 'custom' && !hasImages) {
      body.response_format = { type: 'json_object' };
    }
    if (config.provider === 'deepseek') {
      if (config.thinking === 'off') body.thinking = { type: 'disabled' };
      else {
        body.thinking = { type: 'enabled' };
        body.reasoning_effort = config.thinking;
      }
    } else if (config.provider === 'qwen') {
      body.enable_thinking = config.thinking !== 'off';
    } else if (config.provider === 'openai') {
      body.reasoning_effort = config.thinking === 'off' ? 'minimal' : config.thinking;
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  const textBody = await res.text();
  if (!res.ok) {
    const statusHint: Record<number, string> = {
      401: 'API 密钥无效',
      402: '账户余额不足',
      403: '无权访问该模型或区域受限',
      404: '接口地址或模型名称有误',
      429: '请求过于频繁或额度不足',
    };
    const prefix = statusHint[res.status] ?? (res.status >= 500 ? '服务商暂时不可用' : '接口请求失败');
    const safeErr = textBody.replace(config.api_key || '__NONE__', '***').slice(0, 240);
    throw new Error(`${prefix}（HTTP ${res.status}：${safeErr}）`);
  }

  const json = JSON.parse(textBody) as Record<string, unknown>;
  let text = '';
  let input_tokens: number | undefined;
  let output_tokens: number | undefined;

  if (isResponses) {
    const out = (json.output as Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>) ?? [];
    text = out
      .filter((item) => item.type === 'message')
      .flatMap((m) => m.content ?? [])
      .filter((c) => c.type === 'output_text')
      .map((c) => c.text ?? '')
      .join('');
    const usage = json.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    input_tokens = usage?.input_tokens;
    output_tokens = usage?.output_tokens;
  } else {
    const choices = (json.choices as Array<{ message?: { content?: string } }>) ?? [];
    text = choices[0]?.message?.content ?? '';
    const usage = json.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    input_tokens = usage?.prompt_tokens;
    output_tokens = usage?.completion_tokens;
  }

  return { text, input_tokens, output_tokens, total_ms: Date.now() - start };
}

/** 测试模型连通性与视觉图片识别能力 */
export async function testAiConfig(config: AiConfig): Promise<{ ok: boolean; vision: boolean; total_ms: number; message: string }> {
  const res = await callLlm(config, 'Reply OK in one word.', 'ping');
  let vision = false;
  try {
    const vRes = await callLlm(config, 'Answer with the main color name only.', 'What color is this image?', {
      images: [RED_PNG_DATA_URL],
    });
    if (/红|red/i.test(vRes.text)) vision = true;
  } catch {
    vision = false;
  }
  const sec = (res.total_ms / 1000).toFixed(1);
  return {
    ok: true,
    vision,
    total_ms: res.total_ms,
    message: `连接成功，用时 ${sec} 秒，模型${vision ? '支持' : '不支持'}识别图片`,
  };
}

/** AI 整理添加：将随手记录（含可选图片）整理为带先后依赖的事项 JSON */
export async function runAiOrganize(
  config: AiConfig,
  snapshot: NubSnapshot,
  folderId: string | null,
  rawText: string,
  localTime: string,
  options?: { day?: string | null; time?: string | null; images?: string[] }
): Promise<{
  tasks: Array<{
    ref: string;
    title: string;
    description?: string;
    due?: Due | null;
    start?: string | null;
    due_after?: { days: number; time?: string | null } | null;
    tags?: string[];
    after?: string[];
  }>;
  usage: LlmCallResult;
}> {
  const board = new Board(snapshot);
  const existing = snapshot.tasks
    .filter((t) => t.folder_id === folderId && t.done_at === null)
    .slice(0, 50)
    .map((t) => `#${t.number} ${t.title}`)
    .join('\n');
  const note = snapshot.prefs.ai_notes?.[folderId ?? '__root__'] || snapshot.prefs.ai_notes?.['__root__'] || '';

  const system = `你是 Nub 待办应用的专业任务拆解助手。请将用户的随手记录整理为严格合法的 JSON 对象（只输出 JSON，不要输出额外说明）：
{
  "tasks": [
    {
      "ref": "a",
      "title": "简短动词开头的事项标题",
      "description": "可选 Markdown 描述，保留所有细节与数据",
      "due": { "date": "YYYY-MM-DD", "time": "HH:MM" },
      "start": "YYYY-MM-DD",
      "due_after": { "days": 3 },
      "tags": ["标签名"],
      "after": ["前一项的 ref 或已有事项编号如 #12"]
    }
  ]
}
规则：
1. 拆分独立步骤并建立合理的 after 先后依赖；若不可拆则只建一条。
2. 仅在原文明确提及时间时设置 due 或 start；有明确期限接在前置之后时设 due_after。
3. 标题不丢关键对象，描述采用简洁书面语，保留代码/链接/数字原样。
${note ? `用户补充说明：${note}` : ''}`;

  const contextLines = [
    `当前本地时间：${localTime}`,
    `目标文件夹：${board.folderPath(folderId)}`,
    options?.day ? `日历选中日期：${options.day}${options.time ? ` ${options.time}` : ''}` : '',
    existing ? `文件夹内现有未完成事项：\n${existing}` : '',
    `用户输入：\n${rawText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callLlm(config, system, contextLines, {
    jsonMode: true,
    images: config.vision ? options?.images : undefined,
  });

  const parsed = JSON.parse(stripJsonFences(res.text)) as { tasks?: unknown[] };
  if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    throw new Error('模型未返回有效的 tasks 列表');
  }

  return {
    tasks: parsed.tasks as Array<{
      ref: string;
      title: string;
      description?: string;
      due?: Due | null;
      start?: string | null;
      due_after?: { days: number; time?: string | null } | null;
      tags?: string[];
      after?: string[];
    }>,
    usage: res,
  };
}

/** AI 整理文件夹：针对文件夹已有事项输出结构化修改建议 */
export async function runAiTidyFolder(
  config: AiConfig,
  snapshot: NubSnapshot,
  folderId: string | null,
  instruction: string,
  localTime: string
): Promise<{ suggestions: AiSuggestion[]; usage: LlmCallResult }> {
  const board = new Board(snapshot);
  const subtree = folderId ? board.folderSubtreeIds(folderId) : null;
  const targetTasks = snapshot.tasks
    .filter((t) => t.done_at === null && (!subtree || (t.folder_id && subtree.has(t.folder_id))))
    .slice(0, 60);

  const taskSummary = targetTasks
    .map((t) => `- id=${t.id} #${t.number} "${t.title}" due=${t.due?.date ?? '无'} tags=${(t.tags ?? []).join(',')}`)
    .join('\n');

  const system = `你是 Nub 待办的文件夹整理助手。根据用户要求分析现有事项，输出严格 JSON：
{
  "suggestions": [
    { "kind": "update", "task": "<task_id>", "title": "新标题", "due": {"date":"YYYY-MM-DD"}, "after": ["<前置task_id>"], "reason": "简短理由" },
    { "kind": "create", "title": "新事项标题", "reason": "简短理由" },
    { "kind": "delete", "delete": "<task_id>", "reason": "简短理由" }
  ]
}
仅修改需要改动的事项，每条必须附简短书面语 reason。`;

  const prompt = `当前时间：${localTime}\n文件夹：${board.folderPath(folderId)}\n现有未完成事项：\n${taskSummary || '（空）'}\n\n用户整理要求：${instruction}`;
  const res = await callLlm(config, system, prompt, { jsonMode: true });
  const parsed = JSON.parse(stripJsonFences(res.text)) as { suggestions?: AiSuggestion[] };
  const list = (parsed.suggestions ?? []).map((s) =>
    s.kind === 'create' ? { ...s, create: s.create || newId() } : s
  );
  return { suggestions: list, usage: res };
}
