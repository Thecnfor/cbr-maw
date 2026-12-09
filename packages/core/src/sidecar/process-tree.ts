import { spawn } from 'node:child_process';

export interface ProcessTreeChild {
  pid?: number;
  exitCode?: number | null;
  signalCode?: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export function windowsTreeKillArgs(pid: number): string[] {
  return ['/PID', String(pid), '/T', '/F'];
}

/**
 * Windows 上只 kill 直接子进程会留下它派生的 sidecar；taskkill /T 终止整棵树。
 * 调用方应先完成优雅关闭等待，再使用此函数。
 */
export async function terminateProcessTree(child: ProcessTreeChild): Promise<void> {
  if (child.exitCode != null || child.signalCode != null) return;

  if (process.platform === 'win32' && child.pid) {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', windowsTreeKillArgs(child.pid as number), {
        stdio: 'ignore',
        windowsHide: true,
      });
      let settled = false;
      const finish = (failed: boolean): void => {
        if (settled) return;
        settled = true;
        if (failed) child.kill();
        resolve();
      };
      killer.once('error', () => finish(true));
      killer.once('exit', (code) => finish(code !== 0));
    });
    return;
  }

  child.kill('SIGTERM');
}
