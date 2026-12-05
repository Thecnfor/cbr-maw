/**
 * ACI 统一资源 URI（harness-redesign §7.1）。
 *
 * 目标：让模型不必盲猜长 ID，所有资源都用可读、可校验的 URI 表达。
 * 这里只做解析/构造/合法性校验，不触碰存储。
 */

export const URI_SCHEMES = ['series', 'ev', 'kb', 'mem', 'wiki', 'bb', 'ws', 'web', 'view', 'run'] as const;

export type UriScheme = (typeof URI_SCHEMES)[number];

export interface ParsedUri {
  scheme: UriScheme;
  /** 路径部分（已去掉 scheme:// 前缀）；view://current 的 path 为 'current'。 */
  path: string;
}

const ID_RE = /^[A-Za-z0-9._:/@-]{1,512}$/;

export function parseUri(uri: string): ParsedUri | null {
  const m = /^([a-z]+):\/\/(.+)$/.exec(uri.trim());
  if (!m) return null;
  const scheme = m[1] as UriScheme;
  if (!URI_SCHEMES.includes(scheme)) return null;
  const path = m[2];
  if (!ID_RE.test(path)) return null;
  if (scheme === 'view' && path !== 'current') return null;
  return { scheme, path };
}

export function isUri(uri: string): boolean {
  return parseUri(uri) !== null;
}

/** 构造 URI。`view` 只允许 current。 */
export function formatUri(scheme: UriScheme, id: string): string {
  if (scheme === 'view' && id !== 'current') {
    throw new Error(`view URI 只支持 view://current，收到 ${id}`);
  }
  if (!ID_RE.test(id)) throw new Error(`非法 URI id：${id}`);
  return `${scheme}://${id}`;
}

/** 会话工作区相对路径必须是安全的相对路径（防目录穿越）。 */
export function isSafeWorkspacePath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || relPath.startsWith('\\')) return false;
  if (relPath.includes('\0')) return false;
  const parts = relPath.split(/[/\\]/);
  return parts.every((p) => p !== '..' && p !== '.' && p.length > 0);
}

export function workspaceUri(relPath: string): string {
  if (!isSafeWorkspacePath(relPath)) throw new Error(`非法工作区路径：${relPath}`);
  return `ws://${relPath}`;
}
