#!/usr/bin/env node
/**
 * @nub/cli 命令行与本地 stdio MCP 桥接工具
 * 支持 tree / ls / next / agenda / recap / show / search / graph / log / add / done / drop / reopen / apply / undo / mcp
 */
import fs from 'node:fs';
import readline from 'node:readline';
import YAML from 'yaml';

const BASE_URL = (process.env.NUB_URL || 'http://127.0.0.1:3456').replace(/\/+$/, '');
const TOKEN = process.env.NUB_TOKEN || '';

async function callApi(path: string, body?: unknown) {
  if (!TOKEN) {
    throw new Error('请先设置环境变量 NUB_TOKEN（在 Nub 设置 -> Agent 接入 中生成令牌）');
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error || `请求失败（HTTP ${res.status}）`));
  }
  return json;
}

async function runStdioMcp() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const msg = JSON.parse(trimmed);
      const reply = await callApi('/mcp', msg);
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    } catch (err) {
      process.stderr.write(`[nub mcp] ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const filtered = args.filter((a) => a !== '--json');
  const cmd = filtered[0];

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(`Nub CLI — 以先后关系为核心的待办命令行工具

用法：
  nub tree                         查看文件夹树
  nub ls [文件夹] [--all]          查看文件夹事项
  nub next [--tag 标签]            查看现在能做的事项
  nub agenda [--days 7]            查看日程
  nub recap [--from 日期 --to 日期] 查看回顾汇总
  nub show <编号>                  查看事项详情
  nub search <关键词>              搜索事项
  nub graph [文件夹] [--mermaid]   查看依赖关系图
  nub add <标题> [--folder 路径] [--due 日期] [--after 编号]
  nub done <编号...>               标记完成并显示解锁项
  nub drop <编号...> [--with-after] 放弃事项
  nub apply <plan.yaml> [--dry-run] 批量应用依赖计划
  nub log                          查看改动记录
  nub undo <批次号>                撤销指定批次
  nub mcp                          启动 stdio MCP 桥接服务

环境变量：
  NUB_URL   服务端地址（默认 http://127.0.0.1:3456）
  NUB_TOKEN API 令牌（nub_...）`);
    return;
  }

  if (cmd === 'mcp') {
    await runStdioMcp();
    return;
  }

  const mapTool = (): { name: string; payload: Record<string, unknown> } => {
    const rest = filtered.slice(1);
    switch (cmd) {
      case 'tree':
        return { name: 'tree', payload: {} };
      case 'ls':
      case 'list':
        return {
          name: 'list',
          payload: { folder: rest.find((x) => !x.startsWith('-')), all: rest.includes('--all') },
        };
      case 'next': {
        const tagIdx = rest.indexOf('--tag');
        return { name: 'next', payload: { tags: tagIdx >= 0 && rest[tagIdx + 1] ? [rest[tagIdx + 1]] : undefined } };
      }
      case 'agenda': {
        const dIdx = rest.indexOf('--days');
        return { name: 'agenda', payload: { days: dIdx >= 0 ? Number(rest[dIdx + 1]) : 7 } };
      }
      case 'recap': {
        const fIdx = rest.indexOf('--from');
        const tIdx = rest.indexOf('--to');
        return {
          name: 'recap',
          payload: {
            from: fIdx >= 0 ? rest[fIdx + 1] : undefined,
            to: tIdx >= 0 ? rest[tIdx + 1] : undefined,
          },
        };
      }
      case 'show':
        return { name: 'show', payload: { task: rest[0] } };
      case 'search':
        return { name: 'search', payload: { query: rest.join(' ') } };
      case 'graph':
        return {
          name: 'graph',
          payload: { folder: rest.find((x) => !x.startsWith('-')), mermaid: rest.includes('--mermaid') },
        };
      case 'log':
        return { name: 'log', payload: {} };
      case 'add': {
        const title = rest[0];
        const fIdx = rest.indexOf('--folder');
        const dIdx = rest.indexOf('--due');
        const aIdx = rest.indexOf('--after');
        return {
          name: 'add',
          payload: {
            title,
            folder: fIdx >= 0 ? rest[fIdx + 1] : undefined,
            due: dIdx >= 0 ? rest[dIdx + 1] : undefined,
            after: aIdx >= 0 ? [rest[aIdx + 1]] : undefined,
          },
        };
      }
      case 'done':
        return { name: 'done', payload: { tasks: rest.filter((x) => !x.startsWith('-')), end_repeat: rest.includes('--end-repeat') } };
      case 'drop':
        return { name: 'drop', payload: { tasks: rest.filter((x) => !x.startsWith('-')), with_after: rest.includes('--with-after') } };
      case 'reopen':
        return { name: 'reopen', payload: { tasks: rest } };
      case 'apply': {
        const file = rest.find((x) => !x.startsWith('-'));
        if (!file) throw new Error('请指定 YAML 或 JSON 计划文件路径');
        const raw = fs.readFileSync(file, 'utf8');
        const plan = YAML.parse(raw);
        return { name: 'apply', payload: { plan, dry_run: rest.includes('--dry-run') } };
      }
      case 'undo':
        return { name: 'undo', payload: { batch: Number(rest[0]) } };
      default:
        throw new Error(`未知子命令：${cmd}`);
    }
  };

  const { name, payload } = mapTool();
  const out = await callApi(`/api/v1/tools/${name}`, payload);
  if (asJson) {
    console.log(JSON.stringify(out.data, null, 2));
  } else {
    console.log(String(out.text ?? ''));
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
