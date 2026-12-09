import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { uint8ArrayRpcSerializer } from '@cbr-maw/contracts';
import type { CoreRuntime, UiBridgeAdapter } from '@cbr-maw/core';
import { appRouter } from '@cbr-maw/core/rpc';
import { RPCHandler } from '@orpc/server/node';

export interface UdsRpcServerHandle {
  sockPath: string;
  close: () => Promise<void>;
}

/**
 * 仅供本机 CLI / MCP 直连的 UDS / Windows Named Pipe oRPC 服务。
 * 不监听任何 TCP / HTTP 端口；仅通过文件系统权限 (`0o600`) 对本机用户开放。
 */
export function startUdsRpcServer(opts: {
  sockPath: string;
  runtime: CoreRuntime;
  uiBridge: UiBridgeAdapter;
}): UdsRpcServerHandle {
  const { sockPath, runtime, uiBridge } = opts;
  if (process.platform !== 'win32') {
    fs.mkdirSync(path.dirname(sockPath), { recursive: true });
    if (fs.existsSync(sockPath)) {
      fs.unlinkSync(sockPath);
    }
  }

  const handler = new RPCHandler(appRouter, {
    customJsonSerializers: [uint8ArrayRpcSerializer],
  });
  const server = http.createServer(async (req, res) => {
    try {
      const { matched } = await handler.handle(req, res, {
        context: { runtime, uiBridge },
      });
      if (!matched && !res.writableEnded) {
        res.statusCode = 404;
        res.end('Not Found');
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : String(err));
      }
    }
  });

  server.on('error', (err) => {
    console.error('[utility] UDS oRPC 监听异常：', err instanceof Error ? err.message : String(err));
  });

  server.listen(sockPath, () => {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(sockPath, 0o600);
      } catch {
        /* ignore chmod failures on restricted filesystems */
      }
    }
  });

  return {
    sockPath,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      if (process.platform !== 'win32' && fs.existsSync(sockPath)) {
        try {
          fs.unlinkSync(sockPath);
        } catch {
          /* ignore */
        }
      }
    },
  };
}
