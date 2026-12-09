import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentMessage, AgentSession } from '@cbr-maw/contracts';
import { AgentMessageSchema, AgentSessionSchema } from '@cbr-maw/contracts';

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
      // 索引缺少研究单元字段时：按契约默认值补齐研究单元字段。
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

  private readMessages(id: string): AgentMessage[] {
    if (!this.validId(id)) return [];
    try {
      const out: AgentMessage[] = [];
      const lines = fs.readFileSync(this.messageFile(id), 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        // 用契约解析补默认值：parts 等新增字段对历史消息自动回填，避免前端读到 undefined。
        const parsed = AgentMessageSchema.safeParse(JSON.parse(line));
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * 旧会话（branch 模型上线前）没有 leaf_message_id，也没有显式 parent_id。
   * 这类文件按写入顺序补一条线性父链；新会话首条消息即写 leaf，不会触发回填。
   */
  private normalize(id: string): { all: AgentMessage[]; legacy: boolean } {
    const all = this.readMessages(id);
    const session = this.get(id);
    const legacy = !session?.leaf_message_id && all.length > 1;
    if (!legacy) return { all, legacy };
    return {
      legacy,
      all: all.map((message, index) =>
        index === 0 ? { ...message, parent_id: null } : { ...message, parent_id: all[index - 1]?.id ?? null },
      ),
    };
  }

  /** 全量消息（含所有分支），供版本分组与 token 统计。 */
  messages(id: string): AgentMessage[] {
    return this.normalize(id).all;
  }

  /**
   * 会话全文检索：标题与活动分支消息正文。
   * 会话量级是本地几十个，按需读取 JSONL；只扫描最近更新的若干会话，避免每次搜索读全量历史。
   */
  search(
    query: string,
    limit = 10,
  ): Array<{
    session_id: string;
    session_title: string;
    message_id: string;
    role: string;
    excerpt: string;
    created_at: string;
  }> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const sessions = this.list().slice(0, 80);
    const hits: Array<{
      session_id: string;
      session_title: string;
      message_id: string;
      role: string;
      excerpt: string;
      created_at: string;
    }> = [];
    for (const session of sessions) {
      const titleHit = tokens.every((t) => session.title.toLowerCase().includes(t));
      const messages = this.activeMessages(session.id);
      for (const message of messages) {
        const content = message.content ?? '';
        if (!content.trim()) continue;
        const hay = content.toLowerCase();
        const matched = titleHit || tokens.every((t) => hay.includes(t));
        if (!matched) continue;
        const index = hay.indexOf(tokens[0] ?? q);
        const start = Math.max(0, index - 60);
        const excerpt = `${start > 0 ? '…' : ''}${content.slice(start, start + 220)}${content.length > start + 220 ? '…' : ''}`;
        hits.push({
          session_id: session.id,
          session_title: session.title,
          message_id: message.id,
          role: message.role,
          excerpt,
          created_at: message.created_at,
        });
        if (hits.length >= limit) return hits;
      }
    }
    return hits;
  }

  /** 当前活动分支：从 leaf 沿 parent_id 回溯到根，再按顺序返回。 */
  activeMessages(id: string): AgentMessage[] {
    const { all } = this.normalize(id);
    if (all.length === 0) return [];
    const session = this.get(id);
    const byId = new Map(all.map((m) => [m.id, m]));
    const leaf =
      session?.leaf_message_id && byId.has(session.leaf_message_id)
        ? session.leaf_message_id
        : all[all.length - 1]?.id;
    const path: AgentMessage[] = [];
    const seen = new Set<string>();
    let cursor = leaf ? byId.get(leaf) : undefined;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      path.push(cursor);
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined;
    }
    return path.reverse();
  }

  /** 同一 parent + 同一角色视为同一位置的不同版本，按创建顺序给出。 */
  versions(id: string): Record<string, string[]> {
    const { all } = this.normalize(id);
    const groups = new Map<string, AgentMessage[]>();
    for (const message of all) {
      const key = `${message.parent_id ?? 'root'}:${message.role}`;
      const bucket = groups.get(key);
      if (bucket) bucket.push(message);
      else groups.set(key, [message]);
    }
    const map: Record<string, string[]> = {};
    for (const bucket of groups.values()) {
      if (bucket.length < 2) continue;
      const ids = [...bucket].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((m) => m.id);
      for (const msg of bucket) map[msg.id] = ids;
    }
    return map;
  }

  /** 切换活动分支到指定消息（版本切换、编辑历史后回到某条）。 */
  setLeaf(id: string, leafMessageId: string): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const copy = [...list];
    copy[idx] = { ...copy[idx], leaf_message_id: leafMessageId, updated_at: nowIso() };
    this.writeIndex(copy);
    return copy[idx];
  }

  setRunStatus(
    id: string,
    status: AgentSession['last_run_status'],
    opts: { unread?: boolean } = {},
  ): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const copy = [...list];
    copy[idx] = {
      ...copy[idx],
      last_run_status: status,
      last_run_at: nowIso(),
      ...(opts.unread !== undefined ? { unread: opts.unread } : {}),
    };
    this.writeIndex(copy);
    return copy[idx];
  }

  /** 记录/清除当前会话挂起的人工动作；用于刷新后恢复确认卡。 */
  setPendingAction(id: string, pending: AgentSession['pending_action']): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const copy = [...list];
    copy[idx] = { ...copy[idx], pending_action: pending, updated_at: nowIso() };
    this.writeIndex(copy);
    return copy[idx];
  }

  markSeen(id: string): AgentSession | null {
    const list = this.readIndex();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0 || !list[idx].unread) return list[idx] ?? null;
    const copy = [...list];
    copy[idx] = { ...copy[idx], unread: false };
    this.writeIndex(copy);
    return copy[idx];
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
      // 新消息成为活动分支末端；该会话的下一次提问从这里继续。
      leaf_message_id: message.id,
      // 助手消息落盘即视为「未读」，除非用户当前就在该会话（由 GET 详情清除）。
      unread: message.role === 'assistant' ? true : list[idx].unread,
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
