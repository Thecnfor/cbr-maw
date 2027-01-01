import http from 'node:http';
import net from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  configureLlmProxyResolver,
  describeLlmNetworkError,
  isRetryableNetworkError,
  parseElectronProxyRule,
  pickEnvProxy,
  proxyAwareFetch,
  withNetworkRetry,
} from './proxy-fetch.js';

describe('parseElectronProxyRule', () => {
  it('picks the first usable HTTP proxy', () => {
    expect(parseElectronProxyRule('PROXY 127.0.0.1:7897')).toBe('http://127.0.0.1:7897');
    expect(parseElectronProxyRule('DIRECT; PROXY proxy.local:8080')).toBe('http://proxy.local:8080');
    expect(parseElectronProxyRule('HTTPS proxy.local:8443')).toBe('https://proxy.local:8443');
  });

  it('ignores DIRECT and unsupported SOCKS rules', () => {
    expect(parseElectronProxyRule('DIRECT')).toBeNull();
    expect(parseElectronProxyRule('SOCKS5 127.0.0.1:7890')).toBeNull();
  });
});

describe('pickEnvProxy', () => {
  it('selects proxy by protocol and falls back to ALL_PROXY', () => {
    const env = {
      http: 'http://127.0.0.1:7897',
      https: 'http://127.0.0.1:7898',
      all: 'http://127.0.0.1:7899',
    };
    expect(pickEnvProxy('https://api.deepseek.com/v1/chat/completions', env)).toBe(
      'http://127.0.0.1:7898',
    );
    expect(pickEnvProxy('http://api.deepseek.com/v1', env)).toBe('http://127.0.0.1:7897');
    expect(pickEnvProxy('https://api.openai.com/v1', { all: '127.0.0.1:7899' })).toBe(
      'http://127.0.0.1:7899',
    );
  });

  it('respects NO_PROXY and never proxies loopback', () => {
    const env = { https: 'http://127.0.0.1:7897', noProxy: '.deepseek.com, localhost' };
    expect(pickEnvProxy('https://api.deepseek.com/v1', env)).toBeNull();
    expect(pickEnvProxy('https://api.openai.com/v1', env)).toBe('http://127.0.0.1:7897');
    expect(pickEnvProxy('http://127.0.0.1:11434/v1', env)).toBeNull();
  });

  it('ignores SOCKS-only values', () => {
    expect(pickEnvProxy('https://api.openai.com/v1', { https: 'socks5://127.0.0.1:7897' })).toBeNull();
  });
});

describe('network error helpers', () => {
  it('maps DNS failures to actionable Chinese messages', () => {
    const error = new Error('Cannot connect to API', {
      cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.deepseek.com'), {
        code: 'ENOTFOUND',
      }),
    });
    expect(isRetryableNetworkError(error)).toBe(true);
    expect(describeLlmNetworkError(error, 'https://api.deepseek.com/v1')).toContain(
      '无法解析域名 api.deepseek.com',
    );
    expect(describeLlmNetworkError(error, 'https://api.deepseek.com/v1')).toContain('代理');
  });

  it('returns null for non-network errors', () => {
    expect(describeLlmNetworkError(new Error('401 Unauthorized'))).toBeNull();
    expect(isRetryableNetworkError(new Error('invalid api key'))).toBe(false);
  });
});

describe('withNetworkRetry', () => {
  it('retries retryable DNS errors and then succeeds', async () => {
    let calls = 0;
    const dnsError = () =>
      Object.assign(new Error('getaddrinfo ENOTFOUND api.deepseek.com'), { code: 'ENOTFOUND' });
    const result = await withNetworkRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw dnsError();
        return 'ok';
      },
      { retries: 3, minTimeout: 1, maxTimeout: 1 },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('does not retry non-network errors', async () => {
    let calls = 0;
    await expect(
      withNetworkRetry(
        async () => {
          calls += 1;
          throw new Error('401 Unauthorized');
        },
        { retries: 3, minTimeout: 1, maxTimeout: 1 },
      ),
    ).rejects.toThrow('401 Unauthorized');
    expect(calls).toBe(1);
  });
});

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as net.AddressInfo).port);
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

describe('proxyAwareFetch', () => {
  it('routes through the resolved proxy and connects directly when unset', async () => {
    let proxyHits = 0;
    const target = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    const proxy = http.createServer((req, res) => {
      proxyHits += 1;
      const targetUrl = new URL(req.url ?? '');
      const upstream = http.request(
        {
          hostname: targetUrl.hostname,
          port: targetUrl.port,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method: req.method,
          headers: req.headers,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    });
    proxy.on('connect', (req, clientSocket, head) => {
      proxyHits += 1;
      const [host, port] = (req.url ?? '').split(':');
      const upstream = net.connect(Number(port), host, () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on('error', () => clientSocket.destroy());
      clientSocket.on('error', () => upstream.destroy());
    });
    const targetPort = await listen(target);
    const proxyPort = await listen(proxy);
    try {
      configureLlmProxyResolver(null);
      const direct = await proxyAwareFetch(`http://127.0.0.1:${targetPort}/ok`);
      expect(await direct.text()).toBe('ok');
      expect(proxyHits).toBe(0);

      configureLlmProxyResolver(async () => `http://127.0.0.1:${proxyPort}`);
      const proxied = await proxyAwareFetch(`http://127.0.0.1:${targetPort}/ok`);
      expect(await proxied.text()).toBe('ok');
      expect(proxyHits).toBeGreaterThan(0);
    } finally {
      configureLlmProxyResolver(null);
      await close(proxy);
      await close(target);
    }
  });
});
