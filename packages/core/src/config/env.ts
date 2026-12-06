import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type CbrEnv,
  CbrEnvSchema,
  ENV_VAR_DESCRIPTORS,
  type EnvVarDescriptor,
  SECRET_ENV_KEYS,
  type UiRuntimeFlags,
  UiRuntimeFlagsSchema,
} from '@cbr-maw/contracts';
import { maskSecret } from '../secrets/secret-store.js';

let cachedEnv: CbrEnv | null = null;

/** 把空字符串视为未设置，避免 `.env` 留空导致 enum 校验失败。 */
function normalizeRawEnv(
  raw: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && value.trim().length > 0) {
      clean[key] = value.trim();
    }
  }
  return clean;
}

/** 按单源 `CbrEnvSchema` 解析并校验环境变量；非法值显式报错。 */
export function parseCbrEnv(
  raw: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): CbrEnv {
  return CbrEnvSchema.parse(normalizeRawEnv(raw));
}

/** 读取进程级缓存的已校验环境变量；单元测试可调用 `resetCbrEnvCache()` 刷新。 */
export function getCbrEnv(): CbrEnv {
  if (!cachedEnv) {
    cachedEnv = parseCbrEnv(process.env);
  }
  return cachedEnv;
}

export function resetCbrEnvCache(): void {
  cachedEnv = null;
}

/** 从指定目录 `.env` 文件补齐尚未设置的环境变量，不覆盖已有的显式环境变量。 */
export function loadDotEnv(dir: string): void {
  const envFile = path.join(dir, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const raw of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].trim();
    }
  }
  resetCbrEnvCache();
}

/** 从完整 `CbrEnv` 提取允许进入渲染进程/preload 的脱敏只读 UI 开关快照。 */
export function extractUiFlags(env: CbrEnv = getCbrEnv()): UiRuntimeFlags {
  const profile = env.CBR_PROFILE ?? (env.ELECTRON_RENDERER_URL ? 'dev' : 'prod');
  return UiRuntimeFlagsSchema.parse({
    profile,
    welcome: env.CBR_WELCOME,
    welcomeStep: env.CBR_WELCOME_STEP,
    tutorial: env.CBR_TUTORIAL,
    space: env.CBR_SPACE,
    asOf: env.CBR_AS_OF,
    theme: env.CBR_THEME,
    agentDock: env.CBR_AGENT_DOCK,
    llmMode: env.CBR_LLM_MODE,
    agentUiBridge: env.CBR_AGENT_UI_BRIDGE === '1',
    nonInteractive: env.CBR_NON_INTERACTIVE === '1',
  });
}

/** 解析桌面端与 CLI/MCP 共享的本地 IPC Socket（Unix UDS / Windows Named Pipe）。 */
export function resolveIpcSocketPath(dataHome: string, env: CbrEnv = getCbrEnv()): string {
  if (env.CBR_SOCKET_PATH) {
    return env.CBR_SOCKET_PATH.startsWith('\\\\.\\pipe\\')
      ? env.CBR_SOCKET_PATH
      : path.resolve(env.CBR_SOCKET_PATH);
  }
  if (process.platform === 'win32') {
    const hash = crypto.createHash('sha1').update(dataHome).digest('hex').slice(0, 10);
    return `\\\\.\\pipe\\cbr-maw-${hash}`;
  }
  return path.join(dataHome, 'cbr.sock');
}

export interface EnvDiagnosticEntry extends EnvVarDescriptor {
  isSet: boolean;
  preview: string | null;
}

const SECRET_SET = new Set<string>(SECRET_ENV_KEYS);

/** 供 CLI / MCP / `DoctorView` 展示的安全环境变量诊断视图，密钥自动脱敏。 */
export function describeEnvState(env: CbrEnv = getCbrEnv()): EnvDiagnosticEntry[] {
  return ENV_VAR_DESCRIPTORS.map((desc) => {
    const raw = env[desc.key];
    const str = raw === undefined ? undefined : String(raw);
    const isSecret = Boolean(desc.secret || SECRET_SET.has(desc.key));
    return {
      ...desc,
      isSet: Boolean(str && str.length > 0),
      preview: isSecret ? maskSecret(str) : (str ?? null),
    };
  });
}

export function resolveProfileBaseDir(dataHomeRoot: string, env: CbrEnv = getCbrEnv()): string {
  if (env.CBR_DATA_HOME) return path.resolve(env.CBR_DATA_HOME);
  if (env.CBR_PROFILE === 'demo') return path.join(dataHomeRoot, 'profiles', 'demo');
  if (env.CBR_PROFILE === 'test') return path.join(os.tmpdir(), 'cbr-maw-test');
  return dataHomeRoot;
}
