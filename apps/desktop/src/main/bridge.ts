import path from 'node:path';
import { type EnvProxyConfig, type SecretStore, terminateProcessTree } from '@cbr-maw/core';
import { RPCHandler } from '@orpc/server/message-port';
import type { MessagePortMain, UtilityProcess, WebContents } from 'electron';
import { MessageChannelMain, Notification, utilityProcess } from 'electron';
import { mainHostRouter } from './host-router.js';

export const BRIDGE_CONNECT_CHANNEL = 'cbr:bridge:connect';
export const BRIDGE_STATUS_CHANNEL = 'cbr:bridge:status';

export interface DesktopBridge {
  connectRendererPort(contents: WebContents, port: MessagePortMain): void;
  shutdown(): Promise<void>;
}

export interface DesktopBridgeOptions {
  repoRoot: string;
  dataHome: string;
  secrets: SecretStore;
  onActivate?: () => void;
}

const SHUTDOWN_GRACE_MS = 70_000;
const RESTART_BASE_MS = 250;
const RESTART_MAX_MS = 5_000;

export function startDesktopBridge(opts: DesktopBridgeOptions): DesktopBridge {
  const utilityEntry = path.join(import.meta.dirname, 'utility.mjs');

  let utility: UtilityProcess | null = null;
  let utilityReady = false;
  let hostPort: MessagePortMain | null = null;
  let lastRenderer: WebContents | null = null;
  let pendingRendererPort: MessagePortMain | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let restartAttempt = 0;
  let shuttingDown = false;

  const hostHandler = new RPCHandler(mainHostRouter);
  const envProxy: EnvProxyConfig = {
    http: process.env.HTTP_PROXY ?? process.env.http_proxy,
    https: process.env.HTTPS_PROXY ?? process.env.https_proxy,
    all: process.env.ALL_PROXY ?? process.env.all_proxy,
    noProxy: process.env.NO_PROXY ?? process.env.no_proxy,
  };

  const notifyRenderer = (status: 'ready' | 'restarting'): void => {
    const contents = lastRenderer;
    if (!contents || contents.isDestroyed()) return;
    try {
      contents.send(BRIDGE_STATUS_CHANNEL, { status });
    } catch {
      /* window destroyed */
    }
  };

  const forwardPortToUtility = (port: MessagePortMain): void => {
    if (!utility || !utilityReady) {
      pendingRendererPort?.close();
      pendingRendererPort = port;
      return;
    }
    utility.postMessage({ kind: 'renderer-port' }, [port]);
  };

  const connectRendererPort = (contents: WebContents, port: MessagePortMain): void => {
    lastRenderer = contents;
    forwardPortToUtility(port);
  };

  const spawn = (): void => {
    const hostChannel = new MessageChannelMain();
    const child = utilityProcess.fork(utilityEntry, [], {
      env: {
        ...process.env,
        CBR_REPO_ROOT: opts.repoRoot,
        CBR_DATA_HOME: opts.dataHome,
      },
      stdio: 'ignore',
    });
    utility = child;

    hostPort = hostChannel.port2;
    hostHandler.upgrade(hostPort as unknown as Parameters<typeof hostHandler.upgrade>[0], {
      context: {
        secrets: opts.secrets,
        envProxy,
        notify: (msg) => showNotification(msg, opts.onActivate),
        uiDispatch: (cmd) => {
          const contents = lastRenderer;
          if (!contents || contents.isDestroyed()) {
            return { ok: false, error: '主窗口尚未就绪或已关闭。' };
          }
          contents.send('cbr:ui:command', cmd);
          return { ok: true };
        },
      },
    });
    hostPort.start();

    child.on('message', (message: unknown) => {
      const msg = message as { kind?: string } | null;
      if (msg?.kind === 'ready') {
        utilityReady = true;
        restartAttempt = 0;
        if (pendingRendererPort) {
          const p = pendingRendererPort;
          pendingRendererPort = null;
          forwardPortToUtility(p);
        }
        notifyRenderer('ready');
      }
    });

    child.on('error', (type, location, report) => {
      console.error(`[cbr] utilityProcess fatal error (${type} @ ${location}):\n${report}`);
    });

    child.on('exit', () => {
      utilityReady = false;
      hostPort?.close();
      hostPort = null;
      if (utility === child) utility = null;
      if (shuttingDown) return;
      scheduleRestart();
    });

    child.postMessage({ kind: 'hello' }, [hostChannel.port1]);
  };

  const scheduleRestart = (): void => {
    if (shuttingDown || restartTimer) return;
    notifyRenderer('restarting');
    const delay = Math.min(RESTART_MAX_MS, RESTART_BASE_MS * 2 ** restartAttempt);
    restartAttempt += 1;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (shuttingDown) return;
      try {
        spawn();
      } catch (err) {
        console.error('[cbr] utilityProcess restart failed:', err);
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
    pendingRendererPort?.close();
    pendingRendererPort = null;
    const child = utility;
    if (child) {
      child.postMessage({ kind: 'shutdown' });
      let exited = false;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          void terminateProcessTree(child).finally(resolve);
        }, SHUTDOWN_GRACE_MS);
        child.once('exit', () => {
          exited = true;
          clearTimeout(timer);
          resolve();
        });
      });
      if (!exited) await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    hostPort?.close();
    hostPort = null;
    utility = null;
  };

  spawn();

  return { connectRendererPort, shutdown };
}

function showNotification(msg: { title?: string; body?: string }, activate?: () => void) {
  try {
    const notification = new Notification({
      title: msg.title ?? 'CBR-MAW',
      body: msg.body ?? '',
    });
    if (activate) notification.on('click', activate);
    notification.show();
  } catch {
    /* ignore */
  }
}
