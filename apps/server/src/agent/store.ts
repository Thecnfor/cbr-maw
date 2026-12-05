import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentMessage, AgentSession } from '@cbr-maw/contracts';
import { AgentSessionSchema } from '@cbr-maw/contracts';

/**
 * Agent 会话存储。
 *
 * 刻意不使用 SQLite：桌面端打包后的 Electron 内置 Node 版本与开发态不同，
 * `node:sqlite` 并非所有版本都可用。这里用「一个索引文件 + 每会话一个 JSONL」
 * 的纯文本方案，读写路径短、可直接用编辑器排查，且天然支持追加写。
 *
 * 写入顺序：先追加消息，再重写索引（临时文件 + rename），避免半写状态。
 */

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;

function nowIso() {
  return new Date().toISOString();
}

function sessionId(): string {
  return `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export interface AgentEventRecord {
  ts: string;
  session_id: string;
  kind: 'tool' | 'message' | 'dream' | 'error';
  name: string;
  status: 'ok' | 'error' | 'skipped';
  latency_ms?: number;
  detail?: Record<string, unknown>;
}

export class AgentStore {
  private readonly root: string;
  private readonly messagesDir: string;
  private readonly eventsDir: string;
  private readonly indexFile: string;
  private indexCache: AgentSession[] | null = null;

  constructor(dataHome: string) {
    this.root = path.join(dataHome, 'agent');
    this.messagesDir = path.join(this.root, 'messages');
    this.eventsDir = path.join(this.root, 'events');
    this.indexFile = path.join(this.root, 'sessions.json');
    fs.mkdirSync(this.messagesDir, { recursive: true });
    fs.mkdirSync(this.eventsDir, { recursive: true });
  }

  private validId(id: string): boolean {
    return SESSION_ID_RE.test(id);
  }

  private readIndex(): AgentSession[] {
    if (this.indexCache) return this.indexCache;
    try {
      const raw = fs.readFileSync(this.indexFile, 'utf8');
      const parsed = JSON.parse(raw) as AgentSession[];
      // 旧索引可能只有 v1 的 7 个字段：按契约默认值补齐研究单元字段。
      this.indexCache = Array.isArray(parsed) ? parsed.map((s) => AgentSessionSchema.parse(s)) : [];
    } catch {
      this.indexCache = [];
    }
    return this.indexCache;
  }

  private writeIndex(list: AgentSession[]) {
    this.indexCache = list;
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexFile);
  }

  private messageFile(id: string) {
    return path.join(this.messagesDir, `${id}.jsonl`);
  }

  list(): AgentSession[] {
    // 置顶优先，其次按最近更新；桌面端首屏需要稳定顺序。
    return [...this.readIndex()].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }

  get(id: string): AgentSession | null {
    if (!this.validId(id)) return null;
    return this.readIndex().find((s) => s.id === id) ?? null;
  }

  create(title?: string): AgentSession {
    const ts = nowIso();
    const id = sessionId();
    // 研究单元字段由契约默认值统一填充，避免存储层重复实现默认口径。
    const session = AgentSessionSchema.parse({
      id,
      title: (title ?? '新会话').trim().slice(0, 60) || '新会话',
      pinned: false,
      created_at: ts,
      updated_at: ts,
      message_count: 0,
      workspace_id: path.join(this.root, 'sessions', id, 'workspace'),
      thread_id: id,
      memory_namespace: `session:${id}`,
    });
    this.writeIndex([session, ...this.readIndex()]);
    fs.writeFileSync(this.messageFile(session.id), '', 'utf8');
    return session;
  }

  update(id: string, patch: { title?: string; pinned?: boolean }): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const next: AgentSession = {
      ...list[idx],
      ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 60) || list[idx].title } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      updated_at: nowIso(),
    };
    const copy = [...list];
    copy[idx] = next;
    this.writeIndex(copy);
    return next;
  }

  /** 更新研究单元字段（scope / as_of / pit_strict / recall_scope / focus 等）。 */
  updateResearchUnit(
    id: string,
    patch: {
      as_of?: string;
      pit_strict?: boolean;
      recall_scope?: AgentSession['recall_scope'];
      scope?: Partial<AgentSession['scope']>;
      situation_snapshot_ref?: string | null;
    },
  ): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const prev = list[idx];
    const next = AgentSessionSchema.parse({
      ...prev,
      ...(patch.as_of !== undefined ? { as_of: patch.as_of } : {}),
      ...(patch.pit_strict !== undefined ? { pit_strict: patch.pit_strict } : {}),
      ...(patch.recall_scope !== undefined ? { recall_scope: patch.recall_scope } : {}),
      ...(patch.scope !== undefined ? { scope: { ...prev.scope, ...patch.scope } } : {}),
      ...(patch.situation_snapshot_ref !== undefined
        ? { situation_snapshot_ref: patch.situation_snapshot_ref }
        : {}),
      updated_at: nowIso(),
    });
    const copy = [...list];
    copy[idx] = next;
    this.writeIndex(copy);
    return next;
  }

  remove(id: string): boolean {
    if (!this.validId(id)) return false;
    const list = this.readIndex();
    if (!list.some((s) => s.id === id)) return false;
    this.writeIndex(list.filter((s) => s.id !== id));
    for (const p of [this.messageFile(id), path.join(this.eventsDir, `${id}.jsonl`)]) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        /* 文件已不存在时无需处理 */
      }
    }
    return true;
  }

  messages(id: string): AgentMessage[] {
    if (!this.validId(id)) return [];
    try {
      return fs
        .readFileSync(this.messageFile(id), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as AgentMessage);
    } catch {
      return [];
    }
  }

  append(message: AgentMessage): AgentSession | null {
    if (!this.validId(message.session_id)) return null;
    fs.appendFileSync(this.messageFile(message.session_id), `${JSON.stringify(message)}\n`, 'utf8');
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === message.session_id);
    if (idx < 0) return null;
    const next: AgentSession = {
      ...list[idx],
      message_count: list[idx].message_count + 1,
      updated_at: message.created_at,
      last_message: message.content.replace(/\s+/g, ' ').slice(0, 80),
      // 首条用户消息自动成为会话标题，避免一堆「新会话」。
      title:
        list[idx].message_count === 0 && message.role === 'user'
          ? message.content.replace(/\s+/g, ' ').slice(0, 28) || list[idx].title
          : list[idx].title,
    };
    const copy = [...list];
    copy[idx] = next;
    this.writeIndex(copy);
    return next;
  }

  appendEvent(event: AgentEventRecord) {
    if (!this.validId(event.session_id)) return;
    fs.appendFileSync(
      path.join(this.eventsDir, `${event.session_id}.jsonl`),
      `${JSON.stringify(event)}\n`,
      'utf8',
    );
  }

  events(sessionId: string): AgentEventRecord[] {
    if (!this.validId(sessionId)) return [];
    try {
      return fs
        .readFileSync(path.join(this.eventsDir, `${sessionId}.jsonl`), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as AgentEventRecord);
    } catch {
      return [];
    }
  }
}

export function newMessageId(): string {
  return `m_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
}
