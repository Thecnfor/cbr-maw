import {
  type EnvProxyConfig,
  isLoopbackUrl,
  parseElectronProxyRule,
  pickEnvProxy,
  type SecretStore,
  type UiCommandPayload,
} from '@cbr-maw/core';
import { os } from '@orpc/server';
import { session } from 'electron';
import { z } from 'zod';
import {
  captureOsintPage,
  captureOsintXhr,
  openOsintLogin,
  renderOsintBundle,
  sessionFetchOsint,
} from './osint-capture.js';

export interface MainHostContext {
  secrets: SecretStore;
  notify: (msg: { title?: string; body?: string }) => void;
  uiDispatch: (cmd: UiCommandPayload) => { ok: boolean; error?: string };
  envProxy?: EnvProxyConfig;
}

const base = os.$context<MainHostContext>();

export const mainHostRouter = base.router({
  network: {
    resolveProxy: base.input(z.object({ url: z.string() })).handler(async ({ input, context }) => {
      let url: URL;
      try {
        url = new URL(input.url);
      } catch {
        return { proxy: null };
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { proxy: null };
      if (isLoopbackUrl(input.url)) return { proxy: null };
      let systemProxy: string | null = null;
      try {
        systemProxy = parseElectronProxyRule(await session.defaultSession.resolveProxy(input.url));
      } catch {
        systemProxy = null;
      }
      return { proxy: systemProxy ?? pickEnvProxy(input.url, context.envProxy) };
    }),
  },
  secrets: {
    get: base.input(z.object({ key: z.string() })).handler(async ({ input, context }) => {
      return await context.secrets.get(input.key);
    }),
    set: base.input(z.object({ key: z.string(), value: z.string() })).handler(async ({ input, context }) => {
      await context.secrets.set(input.key, input.value);
      return { ok: true };
    }),
    delete: base.input(z.object({ key: z.string() })).handler(async ({ input, context }) => {
      await context.secrets.delete(input.key);
      return { ok: true };
    }),
    hasKey: base.handler(async ({ context }) => {
      return Boolean(await context.secrets.get('DEEPSEEK_API_KEY'));
    }),
  },
  osint: {
    capturePage: base
      .input(z.object({ url: z.string(), timeoutMs: z.number().optional(), maxChars: z.number().optional() }))
      .handler(async ({ input }) => {
        return await captureOsintPage(input.url, { timeoutMs: input.timeoutMs, maxChars: input.maxChars });
      }),
    captureXhr: base
      .input(z.object({ url: z.string(), timeoutMs: z.number().optional() }))
      .handler(async ({ input }) => {
        return await captureOsintXhr(input.url, { timeoutMs: input.timeoutMs });
      }),
    openLogin: base
      .input(z.object({ url: z.string(), timeoutMs: z.number().optional() }))
      .handler(async ({ input }) => {
        await openOsintLogin(input.url, input.timeoutMs);
        return { ok: true };
      }),
    sessionFetch: base
      .input(
        z.object({
          request_id: z.string(),
          url: z.string(),
          headers: z.record(z.string(), z.string()).optional(),
          timeout_ms: z.number().optional(),
          spool_dir: z.string(),
        }),
      )
      .handler(({ input }) => sessionFetchOsint(input)),
    renderBundle: base
      .input(
        z.object({
          request_id: z.string(),
          url: z.string(),
          timeout_ms: z.number().optional(),
          capture_xhr: z.boolean().optional(),
          spool_dir: z.string(),
        }),
      )
      .handler(({ input }) => renderOsintBundle(input)),
  },
  notify: {
    show: base
      .input(z.object({ title: z.string().optional(), body: z.string().optional() }))
      .handler(async ({ input, context }) => {
        context.notify(input);
        return { ok: true };
      }),
  },
  ui: {
    dispatch: base
      .input(
        z.object({
          action: z.enum([
            'navigate',
            'set_as_of',
            'open_welcome',
            'toggle_ai_dock',
            'inspect_run',
            'inspect_evidence',
            'focus_session',
          ]),
          space: z.string().optional(),
          asOf: z.string().optional(),
          runId: z.string().optional(),
          evidenceId: z.string().optional(),
          sessionId: z.string().optional(),
          open: z.boolean().optional(),
        }),
      )
      .handler(({ input, context }) => context.uiDispatch(input)),
  },
});

export type MainHostRouter = typeof mainHostRouter;
