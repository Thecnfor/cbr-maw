import fs from 'node:fs';
import path from 'node:path';
import { resolveDataHome } from '@cbr-maw/core';
import { serve } from '@hono/node-server';
import { createCbrApp } from './app.js';

/**
 * **开发 / 调试宿主（非交付形态）**。
 *
 * CBR-MAW 的唯一交付形态是 Electron 桌面端：业务与编排运行在
 * `apps/desktop/src/utility/index.ts` 的 `utilityProcess` 内，渲染层经
 * `MessagePort` 直连，不监听任何本地端口。
 *
 * 本文件只服务于两件事：
 * 1. `pnpm dev` 给纯浏览器调试提供 `/api`（Vite 代理），
 * 2. 本地用 HTTP 工具排查接口行为。
 *
 * 生产打包不会包含这个 HTTP 监听；`apps/server` 的 `createCbrApp` 会被
 * 桌面端复用，但 `serve()` 这段只在开发态启动。
 */

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const envFile = path.join(REPO_ROOT, '.env');
if (fs.existsSync(envFile)) {
  // 逐行 strip CR：Windows/跨平台编辑过的 .env 常带 CRLF，`(.*)$` 不匹配结尾 \r，
  // 会导致 `KEY=value\r` 整行被丢弃（曾使 TYPESAFE_API_KEY 等 3 个键静默丢失）。
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

// 数据根：CBR_DATA_HOME > ~/.cbr。仓库内的 .local-workspace 只作为开发默认。
const DATA_HOME = resolveDataHome(
  process.env.CBR_DATA_HOME ||
    (process.env.NODE_ENV === 'production' ? undefined : path.join(REPO_ROOT, '.local-workspace')),
);
const { app, shutdown } = createCbrApp({ repoRoot: REPO_ROOT, dataHome: DATA_HOME });

const port = Number(process.env.CBR_SERVER_PORT || 3847);
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`[cbr-server] dev/debug HTTP host on http://127.0.0.1:${port}`);
  console.log('[cbr-server] 交付形态是 Electron 桌面端；此端口仅用于开发调试。');
});

process.on('SIGINT', async () => {
  await shutdown();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  await shutdown();
  process.exit(0);
});
