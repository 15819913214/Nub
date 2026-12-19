/**
 * @nub/server 主 HTTP & WebSocket 同步服务
 * 提供完整 REST API (/api/v1/*)、实时增量同步 (/api/v1/sync)、
 * iCal 订阅、AI 整理接口及 MCP (/mcp) 端点
 */
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  MutationError,
  newId,
  type AiConfig,
  type ApplyMutationInput,
  type NubSnapshot,
} from '@nub/core';
import { NubDatabase, type TokenRecord } from './db';
import { generateIcalFeed } from './ical';
import { AI_PROVIDERS, runAiOrganize, runAiTidyFolder, testAiConfig } from './ai';
import { executeTool, handleMcpRpc, TOOL_SPECS } from './tools';

export interface NubServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
}

function readJsonBody(req: IncomingMessage, maxBytes = 22 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体超过大小限制'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req: IncomingMessage, maxBytes = 20 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('文件超过 20 MB 限制'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie ?? '';
  const map: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

function extractSecret(req: IncomingMessage, url: URL): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req);
  if (cookies.nub_session) return cookies.nub_session;
  const qp = url.searchParams.get('token');
  if (qp) return qp;
  return null;
}

function sendJson(res: ServerResponse, status: number, data: unknown, extraHeaders?: Record<string, string>): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(body);
}

export function createNubServer(options: NubServerOptions = {}) {
  const dataDir = options.dataDir ?? path.resolve(process.cwd(), '.nub-data');
  const db = new NubDatabase(dataDir);

  // userId -> 活跃 WebSocket 集合
  const wsClients = new Map<string, Set<WebSocket>>();

  const notifyUsers = (userIds: string[], seq: number) => {
    for (const uid of userIds) {
      const set = wsClients.get(uid);
      if (!set || set.size === 0) continue;
      const snapshot = db.getVisibleSnapshot(uid);
      const msg = JSON.stringify({ type: 'sync', seq, snapshot });
      for (const ws of set) {
        if (ws.readyState === ws.OPEN) {
          ws.send(msg);
        }
      }
    }
  };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    try {
      // 公开端点：版本与初始化检测
      if (method === 'GET' && pathname === '/api/v1/version') {
        return sendJson(res, 200, { version: '1.0.0', name: 'Nub' });
      }
      if (method === 'GET' && pathname === '/api/v1/auth/setup') {
        return sendJson(res, 200, { needed: !db.hasAnyUser(), pairing: false });
      }
      if (method === 'POST' && pathname === '/api/v1/auth/setup') {
        if (db.hasAnyUser()) return sendJson(res, 409, { error: '服务器已初始化管理员账号' });
        const body = (await readJsonBody(req)) as Record<string, string>;
        if (db.setupCode && body.code && body.code.trim().toUpperCase() !== db.setupCode) {
          return sendJson(res, 400, { error: '初始化设置码有误', field: 'code' });
        }
        const user = db.createUser({
          username: body.username ?? '',
          password: body.password ?? '',
          display_name: body.display_name ?? body.username ?? '管理员',
          is_admin: true,
        });
        const { secret } = db.issueToken(user.id, 'session', body.device || 'Web Browser', 'write');
        return sendJson(
          res,
          200,
          { secret, user },
          { 'Set-Cookie': `nub_session=${encodeURIComponent(secret)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000` }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/auth/register') {
        const body = (await readJsonBody(req)) as Record<string, string>;
        const invite = body.invite?.trim();
        if (!invite || !db.consumeInvite(invite, body.username?.trim() ?? '')) {
          return sendJson(res, 400, { error: '邀请码无效或已被使用', field: 'invite' });
        }
        const user = db.createUser({
          username: body.username ?? '',
          password: body.password ?? '',
          display_name: body.display_name ?? body.username ?? '',
        });
        const { secret } = db.issueToken(user.id, 'session', body.device || 'Web Browser', 'write');
        return sendJson(
          res,
          200,
          { secret, user },
          { 'Set-Cookie': `nub_session=${encodeURIComponent(secret)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000` }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/auth/login') {
        const body = (await readJsonBody(req)) as Record<string, string>;
        const user = db.authenticateUser(body.username ?? '', body.password ?? '');
        if (!user) return sendJson(res, 401, { error: '用户名或密码错误' });
        const { secret } = db.issueToken(user.id, 'session', body.device || 'Web Browser', 'write');
        return sendJson(
          res,
          200,
          { secret, user },
          { 'Set-Cookie': `nub_session=${encodeURIComponent(secret)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000` }
        );
      }

      // iCal 公开订阅链接（凭 secret 认证）
      const icalMatch = pathname.match(/^\/api\/v1\/calendar\/([^/]+)\.ics$/);
      if (method === 'GET' && icalMatch) {
        const resolved = db.resolveToken(decodeURIComponent(icalMatch[1]));
        if (!resolved || resolved.token.kind !== 'calendar') {
          res.writeHead(401);
          res.end('Unauthorized');
          return;
        }
        const ics = generateIcalFeed(db.getVisibleSnapshot(resolved.user.id));
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
        res.end(ics);
        return;
      }

      // 以下接口需认证
      const secret = extractSecret(req, url);
      const auth = secret ? db.resolveToken(secret) : null;
      if (!auth) {
        return sendJson(res, 401, { error: '未登录或令牌已失效' });
      }
      const { user, token } = auth;
      const actorName = token.kind === 'api' ? token.name : '';

      // MCP 端点 (/mcp)
      if (method === 'POST' && pathname === '/mcp') {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const reply = handleMcpRpc(
          { db, userId: user.id, actor: actorName || 'MCP', scope: token.scope, notify: notifyUsers },
          body
        );
        return sendJson(res, 200, reply);
      }

      if (method === 'POST' && pathname === '/api/v1/auth/logout') {
        db.deleteToken(user.id, token.id);
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'nub_session=; HttpOnly; Path=/; Max-Age=0' });
      }

      if (method === 'GET' && pathname === '/api/v1/me') {
        return sendJson(res, 200, { user });
      }

      // 令牌与邀请码管理
      if (method === 'GET' && pathname === '/api/v1/tokens') {
        return sendJson(res, 200, { tokens: db.listTokens(user.id), current_id: token.id });
      }
      if (method === 'POST' && pathname === '/api/v1/tokens') {
        const body = (await readJsonBody(req)) as { name?: string; scope?: 'read' | 'write'; kind?: 'api' | 'calendar' };
        const kind = body.kind === 'calendar' ? 'calendar' : 'api';
        const scope = kind === 'calendar' ? 'read' : body.scope === 'read' ? 'read' : 'write';
        const issued = db.issueToken(user.id, kind, body.name?.trim() || 'API 令牌', scope);
        return sendJson(res, 200, issued);
      }
      const delTokenMatch = pathname.match(/^\/api\/v1\/tokens\/([^/]+)$/);
      if (method === 'DELETE' && delTokenMatch) {
        db.deleteToken(user.id, delTokenMatch[1]);
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/v1/invites') {
        if (!user.is_admin) return sendJson(res, 403, { error: '仅管理员可查看邀请码' });
        return sendJson(res, 200, { invites: db.listInvites(user.id) });
      }
      if (method === 'POST' && pathname === '/api/v1/invites') {
        if (!user.is_admin) return sendJson(res, 403, { error: '仅管理员可生成邀请码' });
        return sendJson(res, 200, db.createInvite(user.id));
      }

      // 快照、导出与导入
      if (method === 'GET' && pathname === '/api/v1/snapshot') {
        return sendJson(res, 200, db.getVisibleSnapshot(user.id));
      }

      if (method === 'GET' && pathname === '/api/v1/export') {
        const snap = db.getSnapshot(user.id);
        return sendJson(
          res,
          200,
          { format: 1, exported_at: Date.now(), snapshot: snap },
          { 'Content-Disposition': `attachment; filename="Nub-${user.username}.json"` }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/import') {
        if (token.scope !== 'write') return sendJson(res, 403, { error: '只读令牌禁止导入' });
        const body = (await readJsonBody(req)) as { snapshot?: NubSnapshot };
        if (!body.snapshot || !Array.isArray(body.snapshot.tasks)) {
          return sendJson(res, 400, { error: '备份文件格式有误' });
        }
        const imported = { ...body.snapshot, user, seq: db.getSnapshot(user.id).seq + 1 };
        db.saveSnapshot(user.id, imported);
        notifyUsers([user.id], imported.seq);
        return sendJson(res, 200, { ok: true, tasks: imported.tasks.length, folders: imported.folders.length });
      }

      // 核心变更与撤销端点
      if (method === 'POST' && pathname === '/api/v1/mutations') {
        if (token.scope !== 'write') return sendJson(res, 403, { error: '只读令牌禁止写入' });
        const body = (await readJsonBody(req)) as ApplyMutationInput;
        const { result, notifyUsers: recipients } = db.mutateUser(user.id, {
          ...body,
          actor: body.actor ?? actorName,
        });
        notifyUsers(recipients, result.batch.seq);
        return sendJson(res, 200, {
          seq: result.batch.seq,
          batch: result.batch,
          unlocked: result.unlockedTasks,
          snapshot: db.getVisibleSnapshot(user.id),
        });
      }

      if (method === 'POST' && pathname === '/api/v1/undo') {
        if (token.scope !== 'write') return sendJson(res, 403, { error: '只读令牌禁止撤销' });
        const body = (await readJsonBody(req)) as { seq: number };
        const { result, notifyUsers: recipients } = db.undoUserBatch(user.id, Number(body.seq));
        notifyUsers(recipients, result.batch.seq);
        return sendJson(res, 200, {
          seq: result.batch.seq,
          batch: result.batch,
          snapshot: db.getVisibleSnapshot(user.id),
        });
      }

      // 附件上传与下载
      const fileMatch = pathname.match(/^\/api\/v1\/files\/([^/]+)$/);
      if (fileMatch) {
        const fid = fileMatch[1];
        if (method === 'PUT') {
          if (token.scope !== 'write') return sendJson(res, 403, { error: '只读令牌禁止上传' });
          const buf = await readRawBody(req);
          const mime = String(req.headers['content-type'] || 'application/octet-stream');
          const meta = db.saveFile(fid, user.id, mime, buf);
          return sendJson(res, 200, meta);
        }
        if (method === 'GET') {
          const found = db.readFile(fid);
          if (!found) return sendJson(res, 404, { error: '文件不存在' });
          res.writeHead(200, {
            'Content-Type': found.meta.type,
            'Content-Disposition': `attachment; filename="${fid}"`,
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': 'sandbox',
            'Cache-Control': 'no-store',
          });
          res.end(found.buffer);
          return;
        }
      }

      // AI 整理配置、测试与运行
      if (method === 'GET' && pathname === '/api/v1/ai/providers') {
        return sendJson(res, 200, { providers: AI_PROVIDERS });
      }
      if (method === 'GET' && pathname === '/api/v1/ai/settings') {
        return sendJson(res, 200, {
          configs: db.getAiConfigs(user.id),
          usage: db.listAiUsage(user.id, 30),
        });
      }
      if (method === 'PUT' && pathname === '/api/v1/ai/settings') {
        const body = (await readJsonBody(req)) as { configs: AiConfig[] };
        db.saveAiConfigs(user.id, body.configs ?? []);
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/v1/ai/test') {
        const body = (await readJsonBody(req)) as AiConfig;
        const result = await testAiConfig(body);
        db.recordAiUsage(user.id, {
          id: newId(),
          at: Date.now(),
          kind: 'test',
          model: body.model,
          total_ms: result.total_ms,
        });
        return sendJson(res, 200, result);
      }
      if (method === 'POST' && pathname === '/api/v1/ai/organize') {
        const body = (await readJsonBody(req)) as {
          config?: AiConfig;
          folder_id?: string | null;
          text: string;
          local_time: string;
          day?: string | null;
          time?: string | null;
          images?: string[];
        };
        const activeConfig = body.config ?? db.getAiConfigs(user.id).find((c) => c.active);
        if (!activeConfig) return sendJson(res, 400, { error: '请先配置并启用 AI 模型' });
        const snap = db.getVisibleSnapshot(user.id);
        const out = await runAiOrganize(activeConfig, snap, body.folder_id ?? null, body.text, body.local_time, {
          day: body.day,
          time: body.time,
          images: body.images,
        });
        db.recordAiUsage(user.id, {
          id: newId(),
          at: Date.now(),
          kind: 'organize',
          model: activeConfig.model,
          input_tokens: out.usage.input_tokens,
          output_tokens: out.usage.output_tokens,
          total_ms: out.usage.total_ms,
        });
        return sendJson(res, 200, out);
      }
      if (method === 'POST' && pathname === '/api/v1/ai/tidy') {
        const body = (await readJsonBody(req)) as {
          config?: AiConfig;
          folder_id?: string | null;
          instruction: string;
          local_time: string;
        };
        const activeConfig = body.config ?? db.getAiConfigs(user.id).find((c) => c.active);
        if (!activeConfig) return sendJson(res, 400, { error: '请先配置并启用 AI 模型' });
        const snap = db.getVisibleSnapshot(user.id);
        const out = await runAiTidyFolder(activeConfig, snap, body.folder_id ?? null, body.instruction, body.local_time);
        db.recordAiUsage(user.id, {
          id: newId(),
          at: Date.now(),
          kind: 'tidy',
          model: activeConfig.model,
          input_tokens: out.usage.input_tokens,
          output_tokens: out.usage.output_tokens,
          total_ms: out.usage.total_ms,
        });
        return sendJson(res, 200, out);
      }

      // Agent 工具 HTTP 接口
      if (method === 'GET' && pathname === '/api/v1/tools') {
        return sendJson(res, 200, { tools: TOOL_SPECS });
      }
      const toolMatch = pathname.match(/^\/api\/v1\/tools\/([^/]+)$/);
      if (method === 'POST' && toolMatch) {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const out = executeTool(
          { db, userId: user.id, actor: actorName || 'HTTP Tool', scope: token.scope, notify: notifyUsers },
          toolMatch[1],
          body
        );
        return sendJson(res, 200, out);
      }

      return sendJson(res, 404, { error: `接口不存在：${method} ${pathname}` });
    } catch (err) {
      if (err instanceof MutationError) {
        const status = err.code === 'not_found' ? 404 : err.code === 'conflict' || err.code === 'cycle' ? 409 : 400;
        return sendJson(res, status, { error: err.message, code: err.code, field: err.field, cycle: err.cycle });
      }
      return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  // WebSocket 实时增量同步端点 (/api/v1/sync)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/api/v1/sync') {
      socket.destroy();
      return;
    }
    const secret = extractSecret(req, url);
    const auth = secret ? db.resolveToken(secret) : null;
    if (!auth) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const uid = auth.user.id;
      let set = wsClients.get(uid);
      if (!set) {
        set = new Set();
        wsClients.set(uid, set);
      }
      set.add(ws);
      ws.send(JSON.stringify({ type: 'hello', seq: db.getSnapshot(uid).seq }));
      ws.on('close', () => {
        set?.delete(ws);
      });
    });
  });

  return {
    server,
    db,
    listen(port = options.port ?? Number(process.env.NUB_PORT || 3456), host = options.host ?? '127.0.0.1') {
      return new Promise<{ port: number; url: string }>((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : port;
          const url = `http://${host}:${actualPort}`;
          console.log(`[Nub Server] 运行于 ${url}`);
          if (db.setupCode) {
            console.log(`[Nub Server] 首次启动管理员初始化设置码：${db.setupCode}`);
          }
          resolve({ port: actualPort, url });
        });
      });
    },
    close() {
      return new Promise<void>((resolve) => {
        wss.close(() =>
          server.close(() => {
            try {
              db.db.close();
            } catch {
              // 忽略已关闭状态
            }
            resolve();
          })
        );
      });
    },
  };
}

// 直接运行时启动服务
const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('server', 'src', 'index.ts'));
if (isMain) {
  const app = createNubServer();
  app.listen();
}
