import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCbrEnv, resolveProfileBaseDir } from './env.js';

/**
 * 单一数据根目录：`~/.cbr`（Windows `%USERPROFILE%\.cbr`）。
 *
 * 覆盖顺序：显式参数 > `CBR_DATA_HOME` > `CBR_PROFILE=demo/test` 隔离子目录 > `~/.cbr`。
 */
export function resolveDataHome(explicit?: string): string {
  if (explicit && explicit.trim()) return path.resolve(explicit.trim());
  const env = getCbrEnv();
  const root = path.join(os.homedir(), '.cbr');
  return resolveProfileBaseDir(root, env);
}

/** 扁平子目录：打开就懂，支持"拷走整个文件夹 = 完整迁移"。 */
export const DATA_SUBDIRS = [
  'workspace', // DuckDB 主库
  'traces', // 每次研判的完整决策卡
  'inbox', // 用户拖拽/上传的原始文件
  'staging', // 落库前的规范化中间文件
  'state', // 监控状态、命中台账、配置
  'logs', // 运行日志
  'secrets', // 密钥（桌面端经 safeStorage 加密）
  'exports', // 案卷导出
] as const;

export type DataSubdir = (typeof DATA_SUBDIRS)[number];

/** 确保目录结构存在（幂等）。 */
export function ensureDataLayout(dataHome: string): string {
  fs.mkdirSync(dataHome, { recursive: true });
  for (const sub of DATA_SUBDIRS) {
    fs.mkdirSync(path.join(dataHome, sub), { recursive: true });
  }
  return dataHome;
}

/** 读取 JSON 状态文件；不存在或损坏时返回 fallback（不抛错，避免阻断启动）。 */
export function readJsonState<T>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * 原子写 JSON：先写临时文件再 rename，避免断电/崩溃留下半截文件。
 * 监控状态与命中台账一旦损坏就需要人工介入，代价远高于这点开销。
 */
export function writeJsonState(file: string, value: unknown): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}
