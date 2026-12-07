import { os } from '@orpc/server';
import { z } from 'zod';
import { computeLedgerStats, runAutoStrategyFromCard } from '../../index.js';
import type { CoreRpcContext } from '../router-context.js';

const base = os.$context<CoreRpcContext>();

export const monitorRouter = base.router({
  state: base.handler(({ context }) => {
    const snap = context.runtime.monitor.snapshot();
    const ledgerEntries = context.runtime.monitor.getLedger();
    return {
      ...snap,
      config: context.runtime.monitor.getConfig(),
      ledger: {
        entries: ledgerEntries.slice(-50).reverse(),
        stats: computeLedgerStats(ledgerEntries),
      },
      events: context.runtime.monitorEvents.slice(-20).reverse(),
      dataHome: context.runtime.dataHome,
    };
  }),
  configUpdate: base.input(z.record(z.string(), z.unknown())).handler(({ input, context }) => ({
    ok: true,
    config: context.runtime.monitor.updateConfig(
      input as Partial<ReturnType<typeof context.runtime.monitor.getConfig>>,
    ),
  })),
  ledger: base.handler(({ context }) => {
    const entries = context.runtime.monitor.getLedger();
    return { entries: entries.slice(-100).reverse(), stats: computeLedgerStats(entries) };
  }),
  sweep: base
    .input(z.object({ asOf: z.string().optional(), force: z.boolean().optional() }).optional())
    .handler(async ({ input, context }) => {
      const res = await context.runtime.monitor.runSweepIfDue(new Date(), input?.force ?? true);
      return { ok: true, ...res };
    }),
  intraday: base.handler(async ({ context }) => {
    const res = await context.runtime.monitor.runIntraday();
    return { ok: true, ...res };
  }),
  notifyGet: base.handler(({ context }) => context.runtime.getNotifyConfig()),
  notifyUpdate: base.input(z.record(z.string(), z.unknown())).handler(({ input, context }) => ({
    ok: true,
    config: context.runtime.updateNotifyConfig(
      input as Parameters<typeof context.runtime.updateNotifyConfig>[0],
    ),
  })),
  notifyTest: base.handler(({ context }) => context.runtime.testNotify()),
  stewardGet: base.handler(({ context }) => context.runtime.steward.snapshot()),
  stewardUpdate: base
    .input(
      z.object({
        enabled: z.boolean().optional(),
        intervalMinutes: z.number().optional(),
        probeTimeoutS: z.number().optional(),
        allowlist: z.array(z.string()).optional(),
        autoCollect: z.boolean().optional(),
        maxCollectPerRun: z.number().optional(),
      }),
    )
    .handler(({ input, context }) => ({
      ok: true,
      config: context.runtime.steward.updateConfig(input),
    })),
  stewardRun: base.handler(async ({ context }) => {
    const res = await context.runtime.steward.runOnce('manual');
    return { ok: true, ...res };
  }),
  crawlerSweep: base
    .input(z.object({ sourceIds: z.array(z.string()).optional() }).optional())
    .handler(async ({ input, context }) => {
      const res = await context.runtime.monitor.runCrawlerSweep(input?.sourceIds);
      return { ok: true, ...res };
    }),
  autoPipeline: base
    .input(z.object({ asOf: z.string().optional(), sourceIds: z.array(z.string()).optional() }).optional())
    .handler(async ({ input, context }) => {
      const sweep = await context.runtime.monitor.runCrawlerSweep(input?.sourceIds);
      const asOf = input?.asOf ?? `${new Date().toISOString().slice(0, 10)}T18:00:00+08:00`;
      const card = await context.runtime.orchestrator.run({ asOf, flags: { mode: 'collaborative' } });
      const strategy = runAutoStrategyFromCard(context.runtime, card);
      return { ok: true, sweep, run_id: card.run_id, risk_level: card.risk_level, strategy };
    }),
});
