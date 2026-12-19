/**
 * @nub/server SQLite (WAL) 持久化存储与鉴权层
 * 使用 Node.js 内置 node:sqlite，零 C++ 原生编译依赖
 */
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyMutation,
  createEmptySnapshot,
  newId,
  undoBatch,
  type AiConfig,
  type AiUsageRecord,
  type ApplyMutationInput,
  type ApplyMutationResult,
  type NubSnapshot,
  type Person,
  type User,
} from '@nub/core';

export interface TokenRecord {
  id: string;
  user_id: string;
  kind: 'session' | 'api' | 'calendar';
  name: string;
  scope: 'read' | 'write';
  created_at: number;
  last_used_at: number;
}

export interface StoredFileMeta {
  id: string;
  owner_id: string;
  type: string;
  size: number;
  created_at: number;
}

export class NubDatabase {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly filesDir: string;
  setupCode: string | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.filesDir = path.join(dataDir, 'files');
    fs.mkdirSync(this.filesDir, { recursive: true });

    const dbPath = path.join(dataDir, 'nub.db');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
    this.ensureSetupCode();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        email TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invites (
        code TEXT PRIMARY KEY,
        created_by TEXT NOT NULL,
        used_by TEXT,
        created_at INTEGER NOT NULL,
        used_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        scope TEXT NOT NULL,
        secret_hash TEXT UNIQUE NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_snapshots (
        user_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        type TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_configs (
        user_id TEXT PRIMARY KEY,
        configs_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_usage (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        model TEXT NOT NULL,
        error TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        total_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        user_id TEXT PRIMARY KEY,
        config_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  private ensureSetupCode(): void {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    if (row.cnt === 0) {
      this.setupCode = crypto.randomBytes(6).toString('hex').toUpperCase();
    } else {
      this.setupCode = null;
    }
  }

  hasAnyUser(): boolean {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    return row.cnt > 0;
  }

  hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt:${salt}:${derived}`;
  }

  verifyPassword(password: string, stored: string): boolean {
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const derived = crypto.scryptSync(password, parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  hashSecret(secret: string): string {
    return crypto.createHash('sha256').update(secret).digest('hex');
  }

  createUser(params: {
    username: string;
    password: string;
    display_name: string;
    is_admin?: boolean;
  }): User {
    const username = params.username.trim();
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
      throw new Error('用户名须为 3–32 位字母、数字或下划线');
    }
    if (params.password.length < 6) {
      throw new Error('密码长度须不少于 6 位');
    }
    const id = newId();
    const now = Date.now();
    const hash = this.hashPassword(params.password);
    this.db
      .prepare(
        'INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, username, params.display_name.trim() || username, hash, params.is_admin ? 1 : 0, now);

    const user: User = {
      id,
      username,
      display_name: params.display_name.trim() || username,
      is_admin: Boolean(params.is_admin),
      local: false,
      created_at: now,
    };
    const empty = createEmptySnapshot(user);
    this.saveSnapshot(user.id, empty);
    this.setupCode = null;
    return user;
  }

  authenticateUser(username: string, password: string): User | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(username.trim()) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          is_admin: number;
          email: string | null;
          created_at: number;
        }
      | undefined;
    if (!row) return null;
    if (!this.verifyPassword(password, row.password_hash)) return null;
    return {
      id: row.id,
      username: row.username,
      display_name: row.display_name,
      is_admin: row.is_admin === 1,
      local: false,
      email: row.email,
      created_at: row.created_at,
    };
  }

  getUserById(id: string): User | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | {
          id: string;
          username: string;
          display_name: string;
          is_admin: number;
          email: string | null;
          created_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      display_name: row.display_name,
      is_admin: row.is_admin === 1,
      local: false,
      email: row.email,
      created_at: row.created_at,
    };
  }

  listPeople(): Person[] {
    const rows = this.db
      .prepare('SELECT id, username, display_name FROM users ORDER BY created_at ASC')
      .all() as Array<{ id: string; username: string; display_name: string }>;
    return rows;
  }

  issueToken(userId: string, kind: 'session' | 'api' | 'calendar', name: string, scope: 'read' | 'write' = 'write') {
    const id = newId();
    const secret = `nub_${crypto.randomBytes(28).toString('base64url')}`;
    const hash = this.hashSecret(secret);
    const now = Date.now();
    this.db
      .prepare(
        'INSERT INTO tokens (id, user_id, kind, name, scope, secret_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, userId, kind, name, scope, hash, now, now);
    const token: TokenRecord = { id, user_id: userId, kind, name, scope, created_at: now, last_used_at: now };
    return { token, secret };
  }

  resolveToken(secret: string): { token: TokenRecord; user: User } | null {
    const hash = this.hashSecret(secret);
    const row = this.db.prepare('SELECT * FROM tokens WHERE secret_hash = ?').get(hash) as TokenRecord | undefined;
    if (!row) return null;
    const user = this.getUserById(row.user_id);
    if (!user) return null;
    this.db.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id);
    return { token: row, user };
  }

  listTokens(userId: string): TokenRecord[] {
    return this.db
      .prepare('SELECT id, user_id, kind, name, scope, created_at, last_used_at FROM tokens WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as unknown as TokenRecord[];
  }

  deleteToken(userId: string, tokenId: string): void {
    this.db.prepare('DELETE FROM tokens WHERE id = ? AND user_id = ?').run(tokenId, userId);
  }

  createInvite(createdBy: string): { code: string; created_at: number } {
    const code = crypto.randomBytes(6).toString('base64url').toUpperCase();
    const now = Date.now();
    this.db
      .prepare('INSERT INTO invites (code, created_by, created_at) VALUES (?, ?, ?)')
      .run(code, createdBy, now);
    return { code, created_at: now };
  }

  listInvites(createdBy: string) {
    return this.db
      .prepare('SELECT code, used_by, created_at, used_at FROM invites WHERE created_by = ? ORDER BY created_at DESC')
      .all(createdBy);
  }

  consumeInvite(code: string, usedByUsername: string): boolean {
    const row = this.db
      .prepare('SELECT code, used_by FROM invites WHERE code = ?')
      .get(code.trim()) as { code: string; used_by: string | null } | undefined;
    if (!row || row.used_by) return false;
    this.db
      .prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?')
      .run(usedByUsername, Date.now(), row.code);
    return true;
  }

  getSnapshot(userId: string): NubSnapshot {
    const row = this.db
      .prepare('SELECT data FROM user_snapshots WHERE user_id = ?')
      .get(userId) as { data: string } | undefined;
    const user = this.getUserById(userId);
    if (!user) throw new Error('用户不存在');
    if (!row) {
      const empty = createEmptySnapshot(user);
      this.saveSnapshot(userId, empty);
      return empty;
    }
    const snap = JSON.parse(row.data) as NubSnapshot;
    snap.user = user;
    snap.people = this.listPeople();
    return snap;
  }

  /**
   * 获取用户完整视图快照（包含别人共享给当前用户的文件夹、事项、依赖与完成记录）
   */
  getVisibleSnapshot(userId: string): NubSnapshot {
    const own = this.getSnapshot(userId);
    const allRows = this.db
      .prepare('SELECT user_id, data FROM user_snapshots WHERE user_id != ?')
      .all(userId) as Array<{ user_id: string; data: string }>;

    for (const r of allRows) {
      const other = JSON.parse(r.data) as NubSnapshot;
      const sharedToMe = other.shares.filter((s) => s.members.includes(userId));
      if (sharedToMe.length === 0) continue;

      for (const share of sharedToMe) {
        own.shares.push(share);
        // 收集该共享文件夹及其全部子文件夹
        const fIds = new Set<string>([share.folder_id]);
        let added = true;
        while (added) {
          added = false;
          for (const f of other.folders) {
            if (f.parent_id && fIds.has(f.parent_id) && !fIds.has(f.id)) {
              fIds.add(f.id);
              added = true;
            }
          }
        }
        for (const f of other.folders) {
          if (fIds.has(f.id)) {
            own.folders.push(f.id === share.folder_id ? { ...f, parent_id: null } : f);
          }
        }
        const tIds = new Set<string>();
        for (const t of other.tasks) {
          if (t.folder_id && fIds.has(t.folder_id)) {
            tIds.add(t.id);
            own.tasks.push(t);
          }
        }
        for (const d of other.dependencies) {
          if (tIds.has(d.before) && tIds.has(d.after)) own.dependencies.push(d);
        }
        for (const c of other.completions) {
          if (tIds.has(c.task_id)) own.completions.push(c);
        }
        for (const a of other.attachments) {
          if (a.task_id && tIds.has(a.task_id)) own.attachments.push(a);
        }
      }
    }

    return own;
  }

  saveSnapshot(userId: string, snap: NubSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO user_snapshots (user_id, seq, data, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET seq = excluded.seq, data = excluded.data, updated_at = excluded.updated_at`
      )
      .run(userId, snap.seq, JSON.stringify(snap), Date.now());
  }

  /** 应用改动并自动识别涉及的共享成员列表用于 WebSocket 广播 */
  mutateUser(userId: string, input: ApplyMutationInput): { result: ApplyMutationResult; notifyUsers: string[] } {
    const snap = this.getSnapshot(userId);
    const result = applyMutation(snap, input);
    if (!result.duplicate) {
      this.saveSnapshot(userId, result.snapshot);
    }
    const notifySet = new Set<string>([userId]);
    for (const sh of result.snapshot.shares) {
      notifySet.add(sh.owner);
      for (const m of sh.members) notifySet.add(m);
    }
    return { result, notifyUsers: [...notifySet] };
  }

  undoUserBatch(userId: string, seq: number): { result: ApplyMutationResult; notifyUsers: string[] } {
    const snap = this.getSnapshot(userId);
    const result = undoBatch(snap, seq);
    this.saveSnapshot(userId, result.snapshot);
    const notifySet = new Set<string>([userId]);
    for (const sh of result.snapshot.shares) {
      notifySet.add(sh.owner);
      for (const m of sh.members) notifySet.add(m);
    }
    return { result, notifyUsers: [...notifySet] };
  }

  saveFile(id: string, ownerId: string, type: string, buffer: Buffer): StoredFileMeta {
    const dest = path.join(this.filesDir, id);
    fs.writeFileSync(dest, buffer);
    const now = Date.now();
    this.db
      .prepare('INSERT OR REPLACE INTO files (id, owner_id, type, size, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, ownerId, type, buffer.length, now);
    return { id, owner_id: ownerId, type, size: buffer.length, created_at: now };
  }

  readFile(id: string): { meta: StoredFileMeta; buffer: Buffer } | null {
    const meta = this.db.prepare('SELECT * FROM files WHERE id = ?').get(id) as StoredFileMeta | undefined;
    if (!meta) return null;
    const p = path.join(this.filesDir, id);
    if (!fs.existsSync(p)) return null;
    return { meta, buffer: fs.readFileSync(p) };
  }

  getAiConfigs(userId: string): AiConfig[] {
    const row = this.db.prepare('SELECT configs_json FROM ai_configs WHERE user_id = ?').get(userId) as
      | { configs_json: string }
      | undefined;
    return row ? (JSON.parse(row.configs_json) as AiConfig[]) : [];
  }

  saveAiConfigs(userId: string, configs: AiConfig[]): void {
    this.db
      .prepare(
        `INSERT INTO ai_configs (user_id, configs_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET configs_json = excluded.configs_json, updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(configs), Date.now());
  }

  recordAiUsage(userId: string, rec: AiUsageRecord): void {
    this.db
      .prepare(
        'INSERT INTO ai_usage (id, user_id, at, kind, model, error, input_tokens, output_tokens, total_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        rec.id,
        userId,
        rec.at,
        rec.kind,
        rec.model,
        rec.error ?? null,
        rec.input_tokens ?? null,
        rec.output_tokens ?? null,
        rec.total_ms
      );
  }

  listAiUsage(userId: string, days = 30): AiUsageRecord[] {
    const cutoff = Date.now() - days * 86400 * 1000;
    return this.db
      .prepare('SELECT id, at, kind, model, error, input_tokens, output_tokens, total_ms FROM ai_usage WHERE user_id = ? AND at >= ? ORDER BY at DESC LIMIT 200')
      .all(userId, cutoff) as unknown as AiUsageRecord[];
  }
}
