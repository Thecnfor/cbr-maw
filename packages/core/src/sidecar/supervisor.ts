import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import readline from 'node:readline';
import { CONTRACT_VERSION } from '@cbr-maw/contracts';
import { JSONRPCClient } from 'json-rpc-2.0';
import { terminateProcessTree } from './process-tree.js';

export interface SidecarOptions {
  name: 'kernel' | 'collector';
  binaryPath: string;
  args: string[];
  workspace: string;
  dataHome: string;
  resourceHome: string;
  clientVersion?: string;
  extraInitParams?:
    | Record<string, unknown>
    | (() => Promise<Record<string, unknown>> | Record<string, unknown>);
  initializeTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

export class SidecarError extends Error {
  constructor(
    public readonly kind: string,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'SidecarError';
  }
}

export function sidecarRequestError(err: unknown): SidecarError {
  const e = err as {
    message?: string;
    data?: {
      kind?: string;
      retryable?: boolean;
      reason?: string;
      detail?: { reason?: string };
    };
  };
  const reason = e?.data?.detail?.reason || e?.data?.reason;
  return new SidecarError(
    e?.data?.kind ?? 'E_INTERNAL',
    `${e?.message ?? String(err)}${reason ? `：${reason}` : ''}`,
    e?.data?.retryable ?? false,
  );
}

/**
 * NDJSON over stdio JSON-RPC 2.0 进程管理器：
 * 懒启动、握手版本校验、5s 心跳（跳过在途长耗时 RPC）、最多 3 次退避重启。
 */
export class SidecarSupervisor {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private client: JSONRPCClient | null = null;
  private initialized = false;
  private inFlightCount = 0;
  private restartCount = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private startPromise: Promise<void> | null = null;
  private seq = 0;
  public readonly stderrLogs: string[] = [];
  public rustUdsPath: string | null = null;

  constructor(private opts: SidecarOptions) {}

  get isReady(): boolean {
    return this.proc !== null && this.initialized;
  }

  async ensureStarted(): Promise<void> {
    if (this.isReady) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._start()
      .catch((error: unknown) => {
        this.restartCount++;
        throw error;
      })
      .finally(() => {
        this.startPromise = null;
      });
    return this.startPromise;
  }

  private async _start(): Promise<void> {
    if (this.restartCount > 3) {
      throw new SidecarError('E_PLATFORM_UNSUPPORTED', `${this.opts.name} 内核多次重启失败，已标记不可用`);
    }

    const extra =
      typeof this.opts.extraInitParams === 'function'
        ? await this.opts.extraInitParams()
        : (this.opts.extraInitParams ?? {});

    const child = spawn(this.opts.binaryPath, this.opts.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = child;
    this.initialized = false;

    const rpcClient = new JSONRPCClient(
      async (payload) => {
        if (!child.stdin.writable) {
          throw new SidecarError('E_INTERNAL', `${this.opts.name} stdin 不可写`, true);
        }
        child.stdin.write(JSON.stringify(payload) + '\n', 'utf8');
      },
      () => String(++this.seq),
    );
    this.client = rpcClient;

    child.on('error', (err) => {
      this.stderrLogs.push(`[spawn-err] ${err.message}`);
      rpcClient.rejectAllPendingRequests(`sidecar ${this.opts.name} spawn error: ${err.message}`);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed);
        rpcClient.receive(msg);
      } catch {
        this.stderrLogs.push(`[parse-err] ${trimmed.slice(0, 200)}`);
      }
    });

    const errRl = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
    errRl.on('line', (line) => {
      if (this.stderrLogs.length > 200) this.stderrLogs.shift();
      this.stderrLogs.push(line);
    });

    child.on('exit', (code) => {
      if (this.proc === child) {
        this.proc = null;
        this.initialized = false;
        this.rustUdsPath = null;
        this.stopHeartbeat();
      }
      rpcClient.rejectAllPendingRequests(`sidecar ${this.opts.name} exited with code ${code}`);
    });

    let initTimer: NodeJS.Timeout | null = null;
    let initRes: { contract_version?: string; rust_uds_path?: string | null };
    try {
      initRes = (await Promise.race([
        rpcClient.request('initialize', {
          contract_version: CONTRACT_VERSION,
          client_version: this.opts.clientVersion ?? '1.0.0',
          workspace: this.opts.workspace,
          data_home: this.opts.dataHome,
          resource_home: this.opts.resourceHome,
          capabilities: [],
          ...extra,
        }),
        new Promise<never>((_, reject) => {
          initTimer = setTimeout(() => {
            reject(new SidecarError('E_TIMEOUT', `${this.opts.name} initialize 超时`, true));
          }, this.opts.initializeTimeoutMs ?? 10000);
        }),
      ])) as { contract_version?: string; rust_uds_path?: string | null };
    } catch (error) {
      await terminateProcessTree(child);
      if (this.proc === child) {
        this.proc = null;
        this.initialized = false;
      }
      rpcClient.rejectAllPendingRequests(`${this.opts.name} initialize failed`);
      throw error;
    } finally {
      if (initTimer) clearTimeout(initTimer);
    }

    if (typeof initRes?.rust_uds_path === 'string' && initRes.rust_uds_path.length > 0) {
      this.rustUdsPath = initRes.rust_uds_path;
    }

    if (initRes?.contract_version && initRes.contract_version !== CONTRACT_VERSION) {
      await this.shutdown();
      throw new SidecarError(
        'E_CONTRACT_MISMATCH',
        `契约版本不匹配：期望 ${CONTRACT_VERSION}，实际 ${initRes.contract_version}`,
      );
    }

    this.initialized = true;
    this.restartCount = 0;
    this.startHeartbeat();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(async () => {
      if (!this.isReady || this.inFlightCount > 0) return;
      try {
        await this.request('ping', {}, 5000);
      } catch {
        // 心跳失败由下次请求触发重启
      }
    }, 5000);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  async request<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30000,
  ): Promise<T> {
    await this.ensureStarted();
    if (!this.client) {
      throw new SidecarError('E_NOT_INITIALIZED', `${this.opts.name} 未初始化`);
    }
    this.inFlightCount++;
    try {
      const result = await Promise.race([
        this.client.request(method, params),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new SidecarError('E_TIMEOUT', `${method} 超时 (${timeoutMs}ms)`, true)),
            timeoutMs,
          ),
        ),
      ]);
      return result as T;
    } catch (err: unknown) {
      if (err instanceof SidecarError) throw err;
      throw sidecarRequestError(err);
    } finally {
      this.inFlightCount--;
    }
  }

  /**
   * 优雅停止：先发 `shutdown` RPC 让内核退出主循环（DuckDB 在关闭时 checkpoint），
   * 再等进程真正退出。超时不能太短——大批量 `pit.ingest` 期间 WAL 可能达数十 MB，
   * checkpoint 需要时间；强行 SIGTERM 会留下不可重放的 WAL（数据丢失）。
   */
  async shutdown(timeoutMs = this.opts.shutdownTimeoutMs ?? 60000): Promise<void> {
    this.stopHeartbeat();
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    this.initialized = false;

    let exitListener: (() => void) | null = null;
    const exited = new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        resolve();
        return;
      }
      exitListener = () => resolve();
      proc.once('exit', exitListener);
    });
    let timer: NodeJS.Timeout | null = null;
    const deadline = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    try {
      const shutdownRequest = Promise.resolve(this.client?.request('shutdown', {})).catch(() => undefined);
      const finished = await Promise.race([exited.then(() => true), deadline]);
      if (!finished) {
        await terminateProcessTree(proc);
        await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
        return;
      }
      await shutdownRequest;
    } finally {
      if (timer) clearTimeout(timer);
      if (exitListener) proc.removeListener('exit', exitListener);
      this.client = null;
    }
  }

  /**
   * 切换工作区：内核只在 `initialize` 时接受 workspace，且记忆目录与工作区一一对应
   * （`<workspace>.memory`），因此必须重启进程而不是热切换。
   * 用于「教程演示库 ↔ 真实工作区」之间切换。
   */
  async switchWorkspace(workspace: string): Promise<void> {
    if (this.opts.workspace === workspace) {
      await this.ensureStarted();
      return;
    }
    await this.shutdown();
    this.opts = { ...this.opts, workspace };
    this.restartCount = 0;
    await this.ensureStarted();
  }

  get workspacePath(): string {
    return this.opts.workspace;
  }
}
