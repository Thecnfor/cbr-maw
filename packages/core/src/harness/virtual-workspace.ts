import fs from 'node:fs';
import path from 'node:path';

export type WorkspacePartition = 'roles' | 'shared' | 'artifacts' | 'sandbox';

export interface WorkspaceManifestEntry {
  path: string;
  partition: WorkspacePartition;
  authorRole: string;
  updatedAt: string;
  bytes: number;
  handles?: string[];
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_WORKSPACE_BYTES = 10 * 1024 * 1024;
const MANIFEST_FILE = '_manifest.json';

/**
 * 虚拟多 Agent / 蜂群工作空间（区分于代码编辑器目录）。
 *
 * 分区约定：
 * - `roles/<roleId>/...`：角色私有草稿，L0 自由写，R0 阶段彼此不可见；
 * - `shared/...`：会话共享交接区；
 * - `artifacts/...`：交付产物区；
 * - `sandbox/<threadId>/...`：Brainstorm 半透膜写沙箱。
 */
export class VirtualWorkspace {
  constructor(private readonly workspaceDir: string) {}

  /** 解析并校验虚拟路径；无分区前缀的相对路径自动归入当前角色私有区或共享区。 */
  resolvePath(
    rawPath: string,
    roleId: string,
  ): {
    relPath: string;
    absPath: string;
    partition: WorkspacePartition;
    ownerRole?: string;
  } {
    const cleaned = rawPath
      .replace(/^ws:\/\//, '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || path.isAbsolute(cleaned)) {
      throw new Error(`非法工作区路径：${rawPath}`);
    }
    const parts = cleaned.split('/').filter(Boolean);
    let relPath = cleaned;
    let partition: WorkspacePartition;
    let ownerRole: string | undefined;

    if (parts[0] === 'roles' && parts.length >= 3) {
      partition = 'roles';
      ownerRole = parts[1];
    } else if (parts[0] === 'shared' && parts.length >= 2) {
      partition = 'shared';
    } else if (parts[0] === 'artifacts' && parts.length >= 2) {
      partition = 'artifacts';
    } else if (parts[0] === 'sandbox' && parts.length >= 3) {
      partition = 'sandbox';
    } else if (roleId === 'supervisor' || roleId === 'copilot') {
      partition = 'shared';
      relPath = `shared/${cleaned}`;
    } else {
      partition = 'roles';
      ownerRole = roleId;
      relPath = `roles/${roleId}/${cleaned}`;
    }

    const absPath = path.resolve(this.workspaceDir, relPath);
    const root = path.resolve(this.workspaceDir);
    if (!absPath.startsWith(`${root}${path.sep}`)) {
      throw new Error(`工作区路径越界：${rawPath}`);
    }
    return { relPath, absPath, partition, ownerRole };
  }

  canAccess(relPath: string, roleId: string): boolean {
    if (roleId === 'supervisor' || roleId === 'copilot') return true;
    const parts = relPath.split('/');
    if (parts[0] === 'roles' && parts[1] && parts[1] !== roleId) {
      return false;
    }
    return true;
  }

  writeNote(opts: {
    rawPath: string;
    roleId: string;
    op: 'write' | 'append' | 'patch';
    content: string;
    handles?: string[];
  }): { relPath: string; bytes: number; prevBytes?: number } {
    const resolved = this.resolvePath(opts.rawPath, opts.roleId);
    if (!this.canAccess(resolved.relPath, opts.roleId)) {
      throw new Error(`权限拒绝：角色 ${opts.roleId} 不可写入 ${resolved.relPath}`);
    }
    const contentBytes = Buffer.byteLength(opts.content, 'utf8');
    if (contentBytes > MAX_FILE_BYTES) {
      throw new Error(`单文件超过 ${MAX_FILE_BYTES} 字节上限，请改用摘要 + 句柄引用`);
    }

    fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
    let prevBytes: number | undefined;
    let nextContent = opts.content;

    if (opts.op === 'append' && fs.existsSync(resolved.absPath)) {
      const prev = fs.readFileSync(resolved.absPath, 'utf8');
      nextContent = `${prev}${opts.content}`;
    } else if (opts.op === 'patch') {
      if (!fs.existsSync(resolved.absPath)) {
        throw new Error(`patch 目标不存在：${resolved.relPath}`);
      }
      prevBytes = Buffer.byteLength(fs.readFileSync(resolved.absPath, 'utf8'), 'utf8');
    }

    const finalBytes = Buffer.byteLength(nextContent, 'utf8');
    if (finalBytes > MAX_FILE_BYTES) {
      throw new Error(`写入后文件超过 ${MAX_FILE_BYTES} 字节上限`);
    }
    if (this.totalBytes() + finalBytes > MAX_WORKSPACE_BYTES) {
      throw new Error(`会话工作区总容量超过 ${MAX_WORKSPACE_BYTES} 字节上限`);
    }

    fs.writeFileSync(resolved.absPath, nextContent, 'utf8');
    this.upsertManifest({
      path: resolved.relPath,
      partition: resolved.partition,
      authorRole: opts.roleId,
      updatedAt: new Date().toISOString(),
      bytes: finalBytes,
      handles: opts.handles,
    });
    return { relPath: resolved.relPath, bytes: finalBytes, prevBytes };
  }

  listSummary(roleId: string, maxChars = 800): string {
    const entries = this.readManifest().filter((e) => this.canAccess(e.path, roleId));
    if (entries.length === 0) return '';
    const lines = entries.map((e) => `- ws://${e.path} (${e.bytes}B, by ${e.authorRole})`);
    const joined = lines.join('\n');
    return joined.length > maxChars ? `${joined.slice(0, maxChars)}\n...` : joined;
  }

  private manifestPath(): string {
    return path.join(this.workspaceDir, MANIFEST_FILE);
  }

  private readManifest(): WorkspaceManifestEntry[] {
    const file = this.manifestPath();
    if (!fs.existsSync(file)) return [];
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as WorkspaceManifestEntry[];
    } catch {
      return [];
    }
  }

  private upsertManifest(entry: WorkspaceManifestEntry): void {
    fs.mkdirSync(this.workspaceDir, { recursive: true });
    const list = this.readManifest().filter((e) => e.path !== entry.path);
    list.push(entry);
    fs.writeFileSync(this.manifestPath(), `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  }

  private totalBytes(): number {
    return this.readManifest().reduce((sum, e) => sum + e.bytes, 0);
  }
}
