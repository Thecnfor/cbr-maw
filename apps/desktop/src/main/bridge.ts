import path from 'node:path';
import type { SecretStore } from '@cbr-maw/core';
import type { UtilityProcess, WebContents } from 'electron';
import { MessageChannelMain, Notification, utilityProcess } from 'electron';
import {
  BRIDGE_PORT_CHANNEL,
  BRIDGE_STATUS_CHANNEL,
  type BridgeStatus,
  createSecretServer,
  fromNodePort,
  type SecretServer,
} from '../shared/bridge.js';

/**
 * Main 侧的 utilityProcess 守护与端口分发（harness-redesign §4 / D12）。
 *
 * Main **不碰业务逻辑**：只负责
 * 1. 拉起 utilityProcess（唯一业务与编排中心）；
 * 2. 每次渲染层握手都新建一条 `MessageChannelMain`，把业务端口经
 *    `webContents.mainFrame.send` 交给 Renderer，把另一端交给 utilityProcess；
 * 3. 守护 utilityProcess 生命周期：崩溃后指数退避重启，重建密钥/控制通道，
 *    并在新进程就绪后对当前窗口重新握手；
 * 4. 转发系统通知与优雅退出。
 *
 * 业务数据流（/api 请求与响应）完全在 Renderer ↔ utilityProcess 的 MessagePort 上，
 * 不经过 Main。
 */

export interface DesktopBridge {
  /** 渲染层请求业务端口（每次调用都新建一条 MessageChannelMain）。 */
  connectRenderer(contents: WebContents): void;
  shutdown(): Promise<void>;
}

export interface DesktopBridgeOptions {
  repoRoot: string;
  dataHome: string;
  secrets: SecretStore;
  /** 点击系统通知时把主窗口带到前台。 */
  onActivate?: () => void;
}

/** utilityProcess 优雅退出的等待上限，超时后强杀，避免卡住主进程退出。 */
const SHUTDOWN_GRACE_MS = 5_000;

/** 崩溃重启的指数退避：250ms → 500ms → … 上限 5s。 */
const RESTART_BASE_MS = 250;
const RESTART_MAX_MS = 5_000;

export function startDesktopBridge(opts: DesktopBridgeOptions): DesktopBridge {
  const utilityEntry = path.join(import.meta.dirname, '../utility/index.mjs');

  let utility: UtilityProcess | null = null;
  let utilityReady = false;
  let secretServer: SecretServer | null = null;
  let lastRenderer: WebContents | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let restartAttempt = 0;
  let shuttingDown = false;

  const notify = (status: BridgeStatus): void => {
    const contents = lastRenderer;
    if (!contents || contents.isDestroyed()) return;
    try {
      contents.send(BRIDGE_STATUS_CHANNEL, { status });
    } catch {
      /* 窗口已销毁：下一轮握手会带来新的 contents。 */
    }
  };

  /**
   * 每一次握手都新建一条通道：
   * - `port2` 经 Main↔utility 控制通道交给 utilityProcess；
   * - `port1` 经 `mainFrame.send` 交给渲染层。
   * 这样 reload / 重启后都不会重复 transfer 已失效的 MessagePortMain。
   */
  const handshake = (contents: WebContents): void => {
    if (!utility || !utilityReady || contents.isDestroyed()) return;
    const business = new MessageChannelMain();
    utility.postMessage({ kind: 'renderer-port' }, [business.port2]);
    try {
      // 必须用 `webContents.postMessage` 的 transfer 列表转移 MessagePortMain；
      // `webFrameMain.send` 只做结构化克隆，会把端口当成不可克隆对象直接抛错。
      contents.postMessage(BRIDGE_PORT_CHANNEL, null, [business.port1]);
    } catch {
      /* 渲染层正在导航：新页面加载后 preload 会再次请求。 */
    }
  };

  const connectRenderer = (contents: WebContents): void => {
    lastRenderer = contents;
    handshake(contents);
  };

  const spawn = (): void => {
    const secretChannel = new MessageChannelMain();
    const child = utilityProcess.fork(utilityEntry, [], {
      env: {
        ...process.env,
        CBR_REPO_ROOT: opts.repoRoot,
        CBR_DATA_HOME: opts.dataHome,
      },
      stdio: 'ignore',
    });
    utility = child;

    // 密钥通道留在 Main：safeStorage 只在 Main 进程可用，utilityProcess 经此代理。
    secretServer = createSecretServer(fromNodePort(secretChannel.port2), opts.secrets);

    const activate = opts.onActivate;
    child.on('message', (message: unknown) => {
      const msg = message as { kind?: string; title?: string; body?: string } | null;
      if (msg?.kind === 'notify') {
        showNotification(msg, activate);
        return;
      }
      if (msg?.kind === 'ready') {
        // utilityProcess 已挂好 renderer-port 监听：把之前缓存的握手补上。
        utilityReady = true;
        restartAttempt = 0;
        if (lastRenderer) handshake(lastRenderer);
      }
    });

    child.on('error', (type, location, report) => {
      console.error(`[cbr] utilityProcess 致命错误（${type} @ ${location}）：\n${report}`);
    });

    child.on('exit', () => {
      utilityReady = false;
      secretServer?.close();
      secretServer = null;
      if (utility === child) utility = null;
      if (shuttingDown) return;
      scheduleRestart();
    });

    // 把密钥端口交给 utilityProcess；业务端口随后按每次握手单独下发。
    child.postMessage({ kind: 'hello' }, [secretChannel.port1]);
  };

  const scheduleRestart = (): void => {
    if (shuttingDown || restartTimer) return;
    notify('restarting');
    const delay = Math.min(RESTART_MAX_MS, RESTART_BASE_MS * 2 ** restartAttempt);
    restartAttempt += 1;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (shuttingDown) return;
      try {
        spawn();
      } catch (err) {
        console.error('[cbr] utilityProcess 重启失败：', err);
        scheduleRestart();
      }
    }, delay);
  };

  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    const child = utility;
    if (child) {
      child.postMessage({ kind: 'shutdown' });
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill();
          resolve();
        }, SHUTDOWN_GRACE_MS);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    secretServer?.close();
    secretServer = null;
    utility = null;
  };

  spawn();

  return { connectRenderer, shutdown };
}

/** 系统通知只能由 Main 弹出；不可用时静默降级，不影响业务链路。 */
function showNotification(msg: { title?: string; body?: string }, activate?: () => void) {
  try {
    const notification = new Notification({
      title: msg.title ?? 'CBR-MAW',
      body: msg.body ?? '',
    });
    if (activate) notification.on('click', activate);
    notification.show();
  } catch {
    /* 通知能力不可用时不阻断业务。 */
  }
}
