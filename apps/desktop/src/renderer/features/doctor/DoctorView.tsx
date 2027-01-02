import { Button, EmptyState, SegmentedControl, Spinner, StatusDot } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  FolderLock,
  Gauge,
  KeyRound,
  Network,
  Radar,
  RefreshCw,
  ServerCog,
  Waypoints,
} from 'lucide-react';
import type React from 'react';
import { useCallback, useMemo, useState } from 'react';
import { copyText } from '../../lib/clipboard';
import { useSetSpace } from '../../lib/nav';
import { orpcClient } from '../../lib/orpc';
import type { SituationOverview } from '../../lib/types';
import { type CheckState, type DiagnosticCheck, DoctorCheckRow, STATE_META } from './DoctorCheckRow';

type FilterMode = 'all' | 'attention' | 'ok' | 'pending';

function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });
}

export const DoctorView: React.FC = () => {
  const queryClient = useQueryClient();
  const setSpace = useSetSpace();
  const [checkedAt, setCheckedAt] = useState<string>(() => new Date().toISOString());
  const [filter, setFilter] = useState<FilterMode>('all');
  const [copied, setCopied] = useState(false);

  const init = useQuery({
    queryKey: ['init-status'],
    queryFn: () => orpcClient.system.initStatus(),
    refetchInterval: 15_000,
  });
  const model = useQuery({
    queryKey: ['doctor-model', init.data?.llm_provider, init.data?.llm_model],
    queryFn: () => orpcClient.system.verifyKey({}),
    enabled: !!init.data && !init.isError,
    retry: false,
    refetchOnMount: 'always',
  });
  const diag = useQuery({
    queryKey: ['diagnostics'],
    queryFn: () => orpcClient.system.diagnostics(),
  });
  const sources = useQuery({
    queryKey: ['library-sources'],
    queryFn: () => orpcClient.knowledge.sources(),
  });
  const steward = useQuery({
    queryKey: ['steward'],
    queryFn: () => orpcClient.monitor.stewardGet(),
    refetchInterval: 30_000,
  });
  const runtime = useQuery({
    queryKey: ['agent-runtime'],
    queryFn: () => orpcClient.agent.runtime(),
    refetchInterval: 60_000,
  });
  const situation = useQuery({
    queryKey: ['situation-overview', 'doctor'],
    queryFn: () =>
      orpcClient.situation.overview({ asOf: new Date().toISOString() }) as Promise<SituationOverview>,
  });

  const recheck = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['doctor-model'] }),
      queryClient.invalidateQueries({ queryKey: ['init-status'] }),
      queryClient.invalidateQueries({ queryKey: ['diagnostics'] }),
      queryClient.invalidateQueries({ queryKey: ['library-sources'] }),
      queryClient.invalidateQueries({ queryKey: ['situation-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['steward'] }),
      queryClient.invalidateQueries({ queryKey: ['agent-runtime'] }),
    ]);
    setCheckedAt(new Date().toISOString());
  }, [queryClient]);

  const checks = useMemo<DiagnosticCheck[]>(() => {
    const status = init.data;
    const d = diag.data as Record<string, unknown> | undefined;
    const healthEntries = (sources.data?.health?.entries ?? []) as Array<Record<string, unknown>>;
    const sourceList = (sources.data?.list?.sources ?? []) as Array<Record<string, unknown>>;
    const reachable = healthEntries.filter((e) => String(e.state) === 'reachable').length;
    const total = healthEntries.length || sourceList.length;
    const problematic = healthEntries.filter((e) =>
      ['restricted', 'unreachable', 'need_auth', 'need_login'].includes(String(e.state)),
    ).length;
    const probed = healthEntries.filter((e) => String(e.state) !== 'unknown').length;

    const kernelLogs = (d?.kernel_logs as string[] | undefined) ?? [];
    const collectorLogs = (d?.collector_logs as string[] | undefined) ?? [];
    const workspaceSeries = status?.workspace_series_count ?? 0;
    const workspaceObs = status?.workspace_obs_count ?? 0;

    return [
      {
        id: 'api',
        title: '本地服务通道',
        group: '运行时',
        state: init.isError && diag.isError ? 'error' : 'ok',
        summary: init.isError
          ? '界面无法连接本地服务，工作台数据与助手将不可用。'
          : '桌面端与本地工作进程通信正常。',
        details: [
          ['通道方式', 'oRPC MessagePort'],
          ['最近响应', fmtTime(checkedAt)],
          ['内核就绪', String(status?.kernel_ready ?? false)],
          ['采集就绪', String(status?.collector_ready ?? false)],
        ],
        icon: <Network className="size-4" strokeWidth={1.6} />,
      },
      {
        id: 'kernel',
        title: '量化内核',
        group: '运行时',
        state: status?.kernel_ready ? 'ok' : 'error',
        summary: status?.kernel_ready
          ? 'DuckDB 已就绪，可计算 CFSI、维度分散度与资本联动。'
          : '内核未响应。态势计算、研判与检索将降级或失败。',
        details: [
          ['运行状态', status?.kernel_ready ? 'ready' : 'down'],
          ['数据目录', String(d?.data_home ?? '—')],
          ['序列数', String(workspaceSeries)],
          ['观测数', String(workspaceObs)],
        ],
        logs: kernelLogs.slice(-8),
        icon: <Cpu className="size-4" strokeWidth={1.6} />,
        action: status?.kernel_ready ? undefined : { label: '重新检测', onClick: () => void recheck() },
      },
      {
        id: 'collector',
        title: '采集服务',
        group: '运行时',
        state: status?.collector_ready ? 'ok' : 'warn',
        summary: status?.collector_ready
          ? '采集器在线，可探测来源、拉取公开数据并写入待审队列。'
          : '采集器未启动。已有本地数据仍可研判，但不会自动更新。',
        details: [
          ['运行状态', status?.collector_ready ? 'ready' : 'down'],
          ['已登记来源', String(sourceList.length)],
          ['可连通来源', `${reachable}/${total || '—'}`],
        ],
        logs: collectorLogs.slice(-8),
        icon: <ServerCog className="size-4" strokeWidth={1.6} />,
        action: { label: '前往资料库', onClick: () => setSpace('library') },
      },
      {
        id: 'model',
        title: '模型连接',
        group: '模型',
        state:
          init.isError || model.isError
            ? 'warn'
            : model.isFetching || !model.data
              ? 'pending'
              : model.data.ok
                ? 'ok'
                : 'warn',
        summary:
          init.isError || model.isError
            ? '连接测试失败，请检查模型设置后重试。'
            : model.isFetching || !model.data
              ? '正在测试当前模型连接。'
              : model.data.ok
                ? '当前模型已响应测试请求。'
                : model.data.error || '模型未响应，请检查密钥和服务地址。',
        details: [
          ['服务商', String(status?.llm_provider ?? '—')],
          ['默认模型', String(status?.llm_model ?? '—')],
          ['脱敏密钥', String(status?.llm_masked_key ?? '—')],
        ],
        icon: <KeyRound className="size-4" strokeWidth={1.6} />,
        action: { label: '模型设置', onClick: () => setSpace('settings') },
      },
      {
        id: 'embedding',
        title: '向量检索',
        group: '模型',
        state: status?.embedding_mode === 'fastembed' ? 'ok' : 'warn',
        summary:
          status?.embedding_mode === 'fastembed'
            ? '本地 BGE 向量模型可用，记忆与知识库走语义检索。'
            : '向量模型不可用，检索已降级为全文检索（FTS），召回范围变窄。',
        details: [
          ['检索模式', String(status?.embedding_mode ?? 'unknown')],
          ['工作区序列', String(workspaceSeries)],
        ],
        icon: <Waypoints className="size-4" strokeWidth={1.6} />,
      },
      {
        id: 'data',
        title: '工作区数据',
        group: '数据',
        state: workspaceObs > 0 ? 'ok' : 'warn',
        summary:
          workspaceObs > 0
            ? '本地已有时序观测，态势与研判可以使用真实数据。'
            : '本地尚无观测数据，需先在资料库完成一次采集。',
        details: [
          ['观测数', String(workspaceObs)],
          ['序列数', String(workspaceSeries)],
          ['覆盖等级', String(situation.data?.coverage?.label ?? '—')],
          ['可用维度', String(Object.keys(situation.data?.cfsi?.dims ?? {}).length)],
        ],
        icon: <Database className="size-4" strokeWidth={1.6} />,
        action: workspaceObs > 0 ? undefined : { label: '补齐数据', onClick: () => setSpace('library') },
      },
      {
        id: 'sources',
        title: '数据源健康',
        group: '数据',
        state: !total ? 'warn' : problematic === 0 ? 'ok' : 'warn',
        summary: !total
          ? '尚未登记任何数据源，采集计划无法执行。'
          : problematic === 0
            ? `${reachable} 个来源已连通，其余尚未探测。`
            : `${reachable} 个来源可连通，${problematic} 个需要授权或已失效。`,
        details: [
          ['已登记', String(total)],
          ['已探测', String(probed)],
          ['可连通', String(reachable)],
          ['需处理', String(problematic)],
        ],
        icon: <Gauge className="size-4" strokeWidth={1.6} />,
        action: { label: '打开来源台账', onClick: () => setSpace('library') },
      },
      {
        id: 'steward',
        title: '常驻来源体检',
        group: '数据',
        state: !steward.data
          ? 'warn'
          : !steward.data.config.enabled
            ? 'warn'
            : steward.data.state.last_run_at
              ? 'ok'
              : 'warn',
        summary: !steward.data
          ? '尚未读取到常驻体检状态。'
          : !steward.data.config.enabled
            ? '常驻体检已暂停，来源健康只会在打开资料库时刷新。'
            : steward.data.state.last_run_at
              ? `每 ${steward.data.config.intervalMinutes} 分钟体检一次，最近一次 ${fmtTime(steward.data.state.last_run_at)}；${
                  steward.data.config.autoCollect
                    ? `自动抓取已开启（每轮最多 ${steward.data.config.maxCollectPerRun} 个来源）。`
                    : '当前只体检，不自动抓取。'
                }`
              : `已启用${steward.data.config.autoCollect ? `，自动抓取开启（每轮最多 ${steward.data.config.maxCollectPerRun} 个来源）` : '，当前只体检，不自动抓取'}；服务启动后将自动完成首次体检。`,
        details: [
          ['启用状态', String(steward.data?.config.enabled ?? '—')],
          ['巡检间隔', `${steward.data?.config.intervalMinutes ?? '—'} 分钟`],
          ['探测超时', `${steward.data?.config.probeTimeoutS ?? '—'} 秒`],
          ['自动抓取', steward.data?.config.autoCollect ? '开启' : '关闭（仅体检）'],
          ['单轮预算', `${steward.data?.config.maxCollectPerRun ?? '—'} 个来源`],
          ['上次体检', fmtTime(steward.data?.state.last_run_at)],
          ['本次失败', String((steward.data?.state.last_results ?? []).filter((r) => r.ok === false).length)],
          ['审计条数', String(steward.data?.audit?.length ?? 0)],
        ],
        icon: <Radar className="size-4" strokeWidth={1.6} />,
        actions: [
          {
            label: '立即体检',
            onClick: () => {
              void orpcClient.monitor.stewardRun().then(() => recheck());
            },
          },
          {
            label: steward.data?.config.enabled ? '暂停体检' : '恢复体检',
            onClick: () => {
              void orpcClient.monitor
                .stewardUpdate({ enabled: !(steward.data?.config.enabled ?? true) })
                .then(() => recheck());
            },
          },
          {
            label: steward.data?.config.autoCollect ? '关闭自动抓取' : '开启自动抓取',
            onClick: () => {
              void orpcClient.monitor
                .stewardUpdate({ autoCollect: !(steward.data?.config.autoCollect ?? false) })
                .then(() => recheck());
            },
          },
        ],
      },
      {
        id: 'harness',
        title: '研判引擎',
        group: '研判引擎',
        state: runtime.data?.ready ? 'ok' : 'warn',
        summary: runtime.data?.ready
          ? `研判引擎在线（${runtime.data.model}）。`
          : `研判引擎未就绪，改用内置编排${runtime.data?.error ? `：${runtime.data.error}` : '。'}`,
        details: [
          ['运行时', 'AI SDK v7 ToolLoopAgent'],
          ['当前模型', runtime.data?.model ?? '—'],
          ['领域工具', 'memory.search / kb.search（本地执行）'],
          ['活跃会话', String(runtime.data?.active_sessions ?? 0)],
          ['异常信息', runtime.data?.error ?? '无'],
        ],
        icon: <Bot className="size-4" strokeWidth={1.6} />,
        action: { label: '打开工作台', onClick: () => setSpace('ai') },
      },
      {
        id: 'mcp',
        title: '外部工具接入',
        group: '研判引擎',
        state: 'pending',
        summary: '暂未接入外部工具。',
        details: [
          ['已接入数量', '0'],
          ['白名单', '未启用'],
        ],
        icon: <Network className="size-4" strokeWidth={1.6} />,
      },
      {
        id: 'sandbox',
        title: '进程与权限边界',
        group: '研判引擎',
        state: 'ok',
        summary: '界面进程没有 Node 权限；文件、密钥与磁盘写入均由主进程隔离执行。',
        details: [
          ['渲染进程 Node', 'disabled'],
          ['上下文隔离', 'enabled'],
          ['数据目录', String(d?.data_home ?? '—')],
        ],
        icon: <FolderLock className="size-4" strokeWidth={1.6} />,
      },
    ];
  }, [
    model.data,
    model.isFetching,
    model.isError,
    init.data,
    init.isError,
    diag.data,
    diag.isError,
    sources.data,
    situation.data,
    steward.data,
    runtime.data,
    checkedAt,
    recheck,
    setSpace,
  ]);

  const counts = useMemo(
    () =>
      checks.reduce(
        (acc, c) => {
          acc[c.state] += 1;
          return acc;
        },
        { ok: 0, warn: 0, error: 0, pending: 0 } as Record<CheckState, number>,
      ),
    [checks],
  );

  const attentionCount = counts.error + counts.warn;
  const overall: CheckState = counts.error > 0 ? 'error' : counts.warn > 0 ? 'warn' : 'ok';
  const overallTone: 'ok' | 'warn' | 'danger' =
    overall === 'error' ? 'danger' : overall === 'warn' ? 'warn' : 'ok';

  const filteredChecks = useMemo(() => {
    if (filter === 'all') return checks;
    if (filter === 'attention') return checks.filter((c) => c.state === 'error' || c.state === 'warn');
    if (filter === 'ok') return checks.filter((c) => c.state === 'ok');
    return checks.filter((c) => c.state === 'pending');
  }, [checks, filter]);

  const copyReport = async () => {
    const lines = [
      `CBR-MAW 诊断摘要 (${fmtTime(checkedAt)})`,
      `总览: ${counts.ok} 正常 / ${counts.warn} 需关注 / ${counts.error} 阻断 / ${counts.pending} 未接入`,
      '',
      ...checks.map((c) => {
        const kv = c.details.map(([k, v]) => `  - ${k}: ${v}`).join('\n');
        return `[${STATE_META[c.state].label}] ${c.title}: ${c.summary}\n${kv}`;
      }),
    ];
    const copiedOk = await copyText(lines.join('\n'));
    if (copiedOk) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const groups = ['运行时', '模型', '数据', '研判引擎'];
  const loading = init.isLoading || diag.isLoading || model.isLoading;

  return (
    <div className="@container flex h-full flex-col overflow-hidden">
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] px-4 py-4 @2xl:px-8 @2xl:py-5">
        <div className="mx-auto max-w-[920px]">
          <div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-title font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  系统诊断
                </h1>
                <StatusDot
                  tone={model.isFetching && overall === 'ok' ? 'neutral' : overallTone}
                  label={
                    overall === 'ok'
                      ? model.isFetching
                        ? '正在测试模型'
                        : '全部就绪'
                      : overall === 'error'
                        ? `${counts.error} 项阻断`
                        : `${counts.warn} 项需关注`
                  }
                  pulse={overall === 'error'}
                />
              </div>
              <p className="mt-1 text-meta tabular-nums text-[var(--text-tertiary)]">
                最近检查：{fmtTime(checkedAt)} · 共 {checks.length} 项只读核验
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void copyReport()}>
                {copied ? (
                  <Check className="size-3.5" strokeWidth={1.8} />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.6} />
                )}
                {copied ? '已复制' : '复制摘要'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void recheck()}
                loading={init.isFetching || diag.isFetching || model.isFetching}
              >
                <RefreshCw className="size-3.5" strokeWidth={1.8} />
                重新体检
              </Button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              ariaLabel="诊断结果筛选"
              value={filter}
              onChange={(v) => setFilter(v as FilterMode)}
              options={[
                { value: 'all', label: `全部 ${checks.length}` },
                { value: 'attention', label: `需处理 ${attentionCount}` },
                { value: 'ok', label: `正常 ${counts.ok}` },
                { value: 'pending', label: `未接入 ${counts.pending}` },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 @2xl:px-8 @2xl:py-6">
        <div className="mx-auto max-w-[920px]">
          {loading ? (
            <div className="flex items-center gap-2 py-8 text-dense text-[var(--text-tertiary)]">
              <Spinner />
              正在读取运行时状态…
            </div>
          ) : filteredChecks.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="size-5" strokeWidth={1.6} />}
              title="当前筛选下没有检查项"
              description="所有关注项均已处理完毕。"
              action={
                <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                  查看全部 {checks.length} 项
                </Button>
              }
            />
          ) : (
            <div className="space-y-6">
              {groups.map((group) => {
                const items = filteredChecks.filter((c) => c.group === group);
                if (items.length === 0) return null;
                return (
                  <section key={group} className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                        {group}
                      </h2>
                      <span className="text-meta tabular-nums text-[var(--text-tertiary)]">
                        {items.length} 项
                      </span>
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                      {items.map((c) => (
                        <DoctorCheckRow key={c.id} check={c} />
                      ))}
                    </div>
                  </section>
                );
              })}

              <footer className="flex items-center gap-2 pt-2 text-meta text-[var(--text-tertiary)]">
                <CheckCircle2 className="size-3.5" strokeWidth={1.7} />
                <span>诊断会向当前模型发送一次简短测试请求，可能产生费用。</span>
              </footer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
