import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNubServer } from '../src/index';

describe('@nub/server 端到端 API、MCP、共享与 iCal 集成测试', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nub-srv-'));
  const srv = createNubServer({ dataDir: tmpDir });
  let baseUrl = '';
  let adminSecret = '';

  beforeAll(async () => {
    const info = await srv.listen(0, '127.0.0.1');
    baseUrl = info.url;
  });

  afterAll(async () => {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('完成管理员初始化、MCP 计划批量应用、依赖解锁与 iCal 导出', async () => {
    // 1. 初始化管理员
    const setupCheck = await fetch(`${baseUrl}/api/v1/auth/setup`).then((r) => r.json() as Promise<{ needed: boolean }>);
    expect(setupCheck.needed).toBe(true);

    const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: srv.db.setupCode,
        username: 'admin',
        password: 'password123',
        display_name: '管理员',
      }),
    });
    expect(setupRes.status).toBe(200);
    const setupJson = (await setupRes.json()) as { secret: string };
    adminSecret = setupJson.secret;

    // 2. MCP tools/list 与 tools/call (apply 计划)
    const mcpList = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminSecret}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }).then((r) => r.json() as Promise<{ result: { tools: Array<{ name: string }> } }>);
    expect(mcpList.result.tools.some((t) => t.name === 'apply')).toBe(true);

    const applyRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminSecret}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'apply',
          arguments: {
            plan: {
              folder: '/工作/发布',
              tasks: [
                { ref: 'a', title: '确认需求', due: '2026-12-20 18:00' },
                { ref: 'b', title: '编码实现', after: ['a'] },
              ],
            },
          },
        },
      }),
    }).then((r) => r.json() as Promise<{ result: { content: Array<{ text: string }> } }>);
    expect(applyRes.result.content[0].text).toContain('添加 2 项事项');

    // 3. 调用 next 工具验证只列出 #1
    const nextRes = await fetch(`${baseUrl}/api/v1/tools/next`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminSecret}` },
      body: JSON.stringify({}),
    }).then((r) => r.json() as Promise<{ text: string }>);
    expect(nextRes.text).toContain('#1 确认需求');
    expect(nextRes.text).not.toContain('#2 编码实现');

    // 4. 生成日历订阅链接并下载 .ics
    const calToken = await fetch(`${baseUrl}/api/v1/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminSecret}` },
      body: JSON.stringify({ kind: 'calendar', name: 'Apple 日历' }),
    }).then((r) => r.json() as Promise<{ secret: string }>);

    const icsText = await fetch(`${baseUrl}/api/v1/calendar/${encodeURIComponent(calToken.secret)}.ics`).then((r) => r.text());
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('SUMMARY:确认需求');
  });
});
