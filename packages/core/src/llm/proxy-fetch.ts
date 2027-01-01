import pRetry, { AbortError } from 'p-retry';
import { ProxyAgent, fetch as undiciFetch } from 'undici';

export type ProxyResolver = (url: string) => Promise<string | null>;

export interface EnvProxyConfig {
  http?: string;
  https?: string;
  all?: string;
  noProxy?: string;
}

type FetchInput = Parameters<typeof globalThis.fetch>[0];
type FetchInit = Parameters<typeof globalThis.fetch>[1];

let proxyResolver: ProxyResolver | null = null;
const proxyAgents = new Map<string, ProxyAgent>();

const RETRYABLE_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);

const NETWORK_CODE_RE =
  /(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_[A-Z_]+)/;

const NETWORK_MESSAGE_RE = /fetch failed|Cannot connect to API|getaddrinfo|socket hang up|network timeout/i;

/** 由桌面主进程注入系统代理解析器；Web/测试环境不注入时保持直连。 */
export function configureLlmProxyResolver(resolver: ProxyResolver | null): void {
  proxyResolver = resolver;
}

function normalizeHttpProxyUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    const auth = url.username ? `${url.username}${url.password ? `:${url.password}` : ''}@` : '';
    return `${url.protocol}//${auth}${url.host}`;
  } catch {
    return null;
  }
}

function stripBrackets(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const host = stripBrackets(new URL(rawUrl).hostname);
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

/** 解析 Chromium resolveProxy 返回串，取第一条可用的 HTTP(S) 代理。 */
export function parseElectronProxyRule(raw: string): string | null {
  for (const part of raw.split(';')) {
    const rule = part.trim();
    if (!rule) continue;
    const match = /^(PROXY|HTTP|HTTPS)\s+(.+)$/i.exec(rule);
    if (!match) continue;
    const value = match[2].trim();
    const scheme = match[1].toUpperCase() === 'HTTPS' ? 'https://' : 'http://';
    return normalizeHttpProxyUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `${scheme}${value}`);
  }
  return null;
}

function matchesNoProxy(hostname: string, port: string, noProxy: string): boolean {
  const host = stripBrackets(hostname);
  for (const rawEntry of noProxy.split(/[,\s]+/)) {
    let entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const colon = entry.lastIndexOf(':');
    if (colon > 0 && entry.indexOf(':') === colon) {
      const entryPort = entry.slice(colon + 1);
      if (entryPort && entryPort !== port) continue;
      entry = entry.slice(0, colon);
    }
    entry = entry.replace(/^\./, '');
    if (!entry) continue;
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/** 按协议与 NO_PROXY 从环境变量选择 HTTP(S) 代理；回环地址始终直连。 */
export function pickEnvProxy(rawUrl: string, env?: EnvProxyConfig): string | null {
  if (!env) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (isLoopbackUrl(rawUrl)) return null;
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (env.noProxy && matchesNoProxy(url.hostname, port, env.noProxy)) return null;
  const candidates = url.protocol === 'https:' ? [env.https, env.http, env.all] : [env.http, env.all];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = normalizeHttpProxyUrl(candidate);
    if (normalized) return normalized;
  }
  return null;
}

function getProxyAgent(proxyUrl: string): ProxyAgent {
  let agent = proxyAgents.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    proxyAgents.set(proxyUrl, agent);
  }
  return agent;
}

/** 代理感知的 fetch：每个请求先解析目标 URL 的系统代理，再决定直连或经 HTTP(S) 代理。 */
export async function proxyAwareFetch(input: FetchInput, init?: FetchInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  let proxyUrl: string | null = null;
  if (proxyResolver) {
    try {
      proxyUrl = await proxyResolver(url);
    } catch {
      proxyUrl = null;
    }
  }
  if (!proxyUrl) {
    return (await undiciFetch(input as never, init as never)) as unknown as Response;
  }
  const agent = getProxyAgent(proxyUrl);
  return (await undiciFetch(
    input as never,
    {
      ...(init as Record<string, unknown>),
      dispatcher: agent,
    } as never,
  )) as unknown as Response;
}

function collectMessages(error: unknown): string[] {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current != null; depth += 1) {
    if (current instanceof Error && current.message) {
      messages.push(current.message);
      current = (current as { cause?: unknown }).cause;
      continue;
    }
    if (typeof current === 'object') {
      const message = (current as { message?: unknown }).message;
      if (typeof message === 'string' && message) messages.push(message);
      current = (current as { cause?: unknown }).cause;
      continue;
    }
    if (typeof current === 'string' && current) messages.push(current);
    break;
  }
  return messages;
}

export function networkErrorCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current != null; depth += 1) {
    if (typeof current === 'object') {
      const code = (current as { code?: unknown }).code;
      if (typeof code === 'string' && code) return code;
      const message = (current as { message?: unknown }).message;
      if (typeof message === 'string') {
        const match = NETWORK_CODE_RE.exec(message);
        if (match) return match[1];
      }
      current = (current as { cause?: unknown }).cause;
      continue;
    }
    if (typeof current === 'string') {
      const match = NETWORK_CODE_RE.exec(current);
      if (match) return match[1];
    }
    break;
  }
  return null;
}

export function isRetryableNetworkError(error: unknown): boolean {
  const code = networkErrorCode(error);
  if (code && RETRYABLE_CODES.has(code)) return true;
  return collectMessages(error).some((message) => NETWORK_MESSAGE_RE.test(message));
}

function hostFromBaseUrl(baseUrl?: string): string | null {
  if (!baseUrl) return null;
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return null;
  }
}

function hostFromMessages(messages: string[]): string | null {
  for (const message of messages) {
    const match = /getaddrinfo\s+\S+\s+([a-z0-9.-]+)/i.exec(message);
    if (match) return match[1];
  }
  return null;
}

/** 把底层 DNS/连接错误映射为可操作的中文提示；非网络错误返回 null。 */
export function describeLlmNetworkError(error: unknown, baseUrl?: string): string | null {
  const code = networkErrorCode(error);
  const messages = collectMessages(error);
  const isNetwork = Boolean(code) || messages.some((message) => NETWORK_MESSAGE_RE.test(message));
  if (!isNetwork) return null;
  const host = hostFromBaseUrl(baseUrl) ?? hostFromMessages(messages) ?? '模型服务';
  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    /getaddrinfo|ENOTFOUND|EAI_AGAIN/i.test(messages.join(' '))
  ) {
    return `无法解析域名 ${host}，请检查网络连接或系统代理后重试。`;
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return `无法连接 ${host}，请检查网络连接或系统代理后重试。`;
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code?.startsWith('UND_ERR_')) {
    return `连接 ${host} 超时或中断，请稍后重试。`;
  }
  return `无法连接 ${host}，请检查网络连接或系统代理后重试。`;
}

/** 仅对可重试的网络/DNS 错误做指数退避重试。 */
export async function withNetworkRetry<T>(
  fn: () => Promise<T>,
  options: { retries?: number; minTimeout?: number; maxTimeout?: number } = {},
): Promise<T> {
  return pRetry(
    async () => {
      try {
        return await fn();
      } catch (error) {
        if (!isRetryableNetworkError(error)) {
          throw new AbortError(error instanceof Error ? error : String(error));
        }
        throw error;
      }
    },
    {
      retries: options.retries ?? 3,
      minTimeout: options.minTimeout ?? 400,
      maxTimeout: options.maxTimeout ?? 2500,
      factor: 2,
    },
  );
}
