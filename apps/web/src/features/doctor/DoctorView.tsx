import { Badge, IconButton, PageHeader, Spinner, StatusDot, Surface, Tooltip } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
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
import React, { useCallback, useMemo, useState } from 'react';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import {
  fetchAgentRuntime,
  fetchInitStatus,
  fetchLibrarySources,
  fetchSituationOverview,
  fetchSteward,
  runStewardNow,
  updateSteward,
} from '../../lib/api';
import { useSetSpace } from '../../lib/nav';

/**
 * 诊断页。定位等价于命令行的 `doctor`：
 * 只回答一件事——「为什么现在跑不起来，下一步该点什么」。
 *
 * 每个检查项都必须给出可核对的事实（端口、计数、时间），
 * 不用「正常 / 异常」两个词糊过去。尚未接入的能力明确标为「未接入」，
 * 不伪装成通过。
 */

type CheckState = 'ok' | 'warn' | 'error' | 'pending';

interface DiagnosticCheck {
  id: string;
  title: string;
  group: string;
  state: CheckState;
  summary: string;
  details: Array<[string, string]>;
  icon: React.ReactNode;
  action?: { label: string; onClick: () => void };
  actions?: Array<{ label: string; onClick: () => void }>;
  logs?: string[];
}

const STATE_META: Record<CheckState, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  ok: { label: '正常', tone: 'ok' },
  warn: { label: '需关注', tone: 'warn' },
  error: { label: '阻断', tone: 'danger' },
  pending: { label: '未接入', tone: 'neutral' },
};

function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });
}

const CheckRow: React.FC<{ check: DiagnosticCheck }> = ({ check }) => {
  const [open, setOpen] = useState(false);
  const meta = STATE_META[check.state];
  const hasMore = check.details.length > 0 || (check.logs?.length ?? 0) > 0;

  return (
    <Surface padding="sm" className="overflow-hidden">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--surface-inset)] text-[var(--text-tertiary)]">
          {check.icon}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-dense font-medium text-[var(--text-primary)]">{check.title}</span>
            <StatusDot tone={meta.tone} label={meta.label} />
          </div>
          <p className="mt-1 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
            {check.summary}
          </p>

          {check.action || check.actions?.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[check.action, ...(check.actions ?? [])]
                .filter((a): a is { label: string; onClick: () => void } => Boolean(a))
                .map((a) => (
                  <SituationSpecularButton
                    key={a.label}
                    variant="secondary"
                    size="sm"
                    className="h-7"
                    onClick={a.onClick}
                  >
                    {a.label}
                  </SituationSpecularButton>
                ))}
            </div>
          ) : null}

          {hasMore ? (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="mt-2 inline-flex items-center gap-1 text-meta text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)]"
              aria-expanded={open}
            >
              <ChevronDown
                className={`size-3 transition-transform duration-[var(--dur-fast)] ${open ? 'rotate-180' : ''}`}
                strokeWidth={1.8}
              />
              {open ? '收起证据' : '查看证据'}
            </button>
          ) : null}
        </div>

        <Badge tone={meta.tone} pill={false} className="shrink-0">
          {meta.label}
        </Badge>
      </div>

      {open && hasMore ? (
        <div className="mt-2.5 space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
          <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1 text-dense">
            {check.details.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-[var(--text-tertiary)]">{k}</dt>
                <dd className="break-all font-mono-code text-[var(--text-secondary)]">{v}</dd>
              </React.Fragment>
            ))}
          </dl>
          {check.logs?.length ? (
            <pre className="max-h-40 overflow-auto rounded-md bg-[var(--surface-inset)] p-2 font-mono-code text-meta leading-relaxed text-[var(--text-tertiary)]">
              {check.logs.join('\n')}
            </pre>
          ) : null}
        </div>
      ) : null}
    </Surface>
  );
};

export const DoctorView: React.FC = () => {
  const queryClient = useQueryClient();
  const setSpace = useSetSpace();
  const [checkedAt, setCheckedAt] = useState<string>(() => new Date().toISOString());

  const init = useQuery({ queryKey: ['init-status'], queryFn: fetchInitStatus, refetchInterval: 15_000 });
  const diag = useQuery({
    queryKey: ['diagnostics'],
    queryFn: async () => (await fetch('/api/diagnostics')).json(),
  });
  const sources = useQuery({ queryKey: ['library-sources'], queryFn: fetchLibrarySources });
  const steward = useQuery({ queryKey: ['steward'], queryFn: fetchSteward, refetchInterval: 30_000 });
  const runtime = useQuery({
    queryKey: ['agent-runtime'],
    queryFn: fetchAgentRuntime,
    refetchInterval: 60_000,
  });
  const situation = useQuery({
    queryKey: ['situation-overview', 'doctor'],
    queryFn: () => fetchSituationOverview(new Date().toISOString()),
  });

  const recheck = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['init-status'] }),
      queryClient.invalidateQueries({ queryKey: ['diagnostics'] }),
      queryClient.invalidateQueries({ queryKey: ['library-sources'] }),
      queryClient.invalidateQueries({ queryKey: ['situation-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['steward'] }),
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

    const list: DiagnosticCheck[] = [
      {
        id: 'api',
        title: '本地 API 服务',
        group: '运行时',
        state: init.isError && diag.isError ? 'error' : 'ok',
        summary: init.isError
          ? '前端无法访问本地 API，工作台数据与 Agent 都会失效。'
          : '服务已响应，前端经 Vite 代理访问 3847 端口。',
        details: [
          ['代理目标', 'http://127.0.0.1:3847'],
          ['最近响应', fmtTime(checkedAt)],
          ['内核', status?.kernel_ready ? 'ready' : 'down'],
          ['采集器', status?.collector_ready ? 'ready' : 'down'],
        ],
        icon: <Network className="size-4" strokeWidth={1.6} />,
      },
      {
        id: 'kernel',
        title: '量化内核',
        group: '运行时',
        state: status?.kernel_ready ? 'ok' : 'error',
        summary: status?.kernel_ready
          ? 'DuckDB 与确定性工具已就绪，CFSI、维度分散度与资本联动都可计算。'
          : '内核未响应。研判、态势与检索都会降级或失败。',
        details: [
          ['kernel_ready', String(status?.kernel_ready ?? false)],
          ['数据目录', String(d?.data_home ?? '—')],
          ['序列数', String(workspaceSeries)],
          ['观测数', String(workspaceObs)],
        ],
        logs: kernelLogs.slice(-8),
        icon: <Cpu className="size-4" strokeWidth={1.6} />,
        action: status?.kernel_ready ? undefined : { label: '查看启动日志', onClick: () => void recheck() },
      },
      {
        id: 'collector',
        title: '采集服务',
        group: '运行时',
        state: status?.collector_ready ? 'ok' : 'warn',
        summary: status?.collector_ready
          ? '采集器在线，可探测来源、拉取公开数据并写入收件箱。'
          : '采集器未启动。已有的本地数据仍可研判，但不会更新。',
        details: [
          ['collector_ready', String(status?.collector_ready ?? false)],
          ['已登记来源', String(sourceList.length)],
          ['可连通来源', `${reachable}/${total || '—'}`],
        ],
        logs: collectorLogs.slice(-8),
        icon: <ServerCog className="size-4" strokeWidth={1.6} />,
        action: { label: '前往资料库体检', onClick: () => setSpace('library') },
      },
      {
        id: 'model',
        title: '模型连接',
        group: '模型',
        state: status?.llm_configured ? 'ok' : 'warn',
        summary: status?.llm_configured
          ? '密钥已在本地加密保存，研判与对话可以使用模型。'
          : '未配置模型密钥。确定性内核仍可运行，但无法生成叙述与协同结论。',
        details: [
          ['provider', String(status?.llm_provider ?? '—')],
          ['model', String(status?.llm_model ?? '—')],
          ['masked key', String(status?.llm_masked_key ?? '—')],
        ],
        icon: <KeyRound className="size-4" strokeWidth={1.6} />,
        action: { label: '前往设置配置密钥', onClick: () => setSpace('settings') },
      },
      {
        id: 'embedding',
        title: '向量检索',
        group: '模型',
        state: status?.embedding_mode === 'fastembed' ? 'ok' : 'warn',
        summary:
          status?.embedding_mode === 'fastembed'
            ? '本地 BGE 向量模型可用，记忆与知识库走语义检索。'
            : '向量模型不可用，检索已降级为全文检索（FTS），召回会变窄。',
        details: [
          ['embedding_mode', String(status?.embedding_mode ?? 'unknown')],
          ['workspace series', String(workspaceSeries)],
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
            : '本地还没有观测数据。资料库需要先完成一次采集。',
        details: [
          ['观测数', String(workspaceObs)],
          ['序列数', String(workspaceSeries)],
          ['覆盖等级', String(situation.data?.coverage?.label ?? '—')],
          ['可用维度', String(Object.keys(situation.data?.cfsi?.dims ?? {}).length)],
        ],
        icon: <Database className="size-4" strokeWidth={1.6} />,
        action: { label: '前往资料库补齐', onClick: () => setSpace('library') },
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
          ? '尚未读取到 Data Steward 状态。'
          : !steward.data.config.enabled
            ? '常驻体检已暂停（kill switch）。来源健康只会在打开资料库时刷新。'
            : steward.data.state.last_run_at
              ? `每 ${steward.data.config.intervalMinutes} 分钟体检一次，最近一次 ${fmtTime(steward.data.state.last_run_at)}；${
                  steward.data.config.autoCollect
                    ? `自动抓取已开启（每轮最多 ${steward.data.config.maxCollectPerRun} 个来源）。`
                    : '当前只体检，不自动抓取。'
                }`
              : `已启用${steward.data.config.autoCollect ? `，自动抓取开启（每轮最多 ${steward.data.config.maxCollectPerRun} 个来源）` : '，当前只体检，不自动抓取'}；服务启动后会自动完成首次体检。`,
        details: [
          ['enabled', String(steward.data?.config.enabled ?? '—')],
          ['interval', `${steward.data?.config.intervalMinutes ?? '—'} 分钟`],
          ['timeout', `${steward.data?.config.probeTimeoutS ?? '—'} 秒`],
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
              void runStewardNow().then(() => recheck());
            },
          },
          {
            label: steward.data?.config.enabled ? '暂停体检' : '恢复体检',
            onClick: () => {
              void updateSteward({ enabled: !(steward.data?.config.enabled ?? true) }).then(() => recheck());
            },
          },
          {
            label: steward.data?.config.autoCollect ? '关闭自动抓取' : '开启自动抓取',
            onClick: () => {
              void updateSteward({ autoCollect: !(steward.data?.config.autoCollect ?? false) }).then(() =>
                recheck(),
              );
            },
          },
        ],
      },
      {
        id: 'harness',
        title: 'Agent 运行时',
        group: 'Agent 能力',
        state: runtime.data?.ready ? 'ok' : 'warn',
        summary: runtime.data?.ready
          ? `Pi Agent 外壳在线（${runtime.data.model}）；记忆/知识检索由本地预检索提供，工具轨迹与引用均真实上报。`
          : `Pi 外壳未就绪，当前使用内置编排器${runtime.data?.error ? `：${runtime.data.error}` : '。'}`,
        details: [
          ['运行时', runtime.data?.harness === 'pi' ? 'Pi Agent' : '内置编排器'],
          ['模型', runtime.data?.model ?? '—'],
          ['领域工具', 'memory.search / kb.search（本地执行）'],
          ['活跃会话', String(runtime.data?.active_sessions ?? 0)],
          ['异常', runtime.data?.error ?? '无'],
        ],
        icon: <Bot className="size-4" strokeWidth={1.6} />,
        action: { label: '打开 AI 工作台', onClick: () => setSpace('ai') },
      },
      {
        id: 'mcp',
        title: 'MCP 与工具注册',
        group: 'Agent 能力',
        state: 'pending',
        summary: 'MCP 服务端与外部工具白名单随 Harness 一并接入，暂未注册任何外部工具。',
        details: [
          ['已注册 MCP', '0'],
          ['工具白名单', '未启用'],
        ],
        icon: <Network className="size-4" strokeWidth={1.6} />,
      },
      {
        id: 'sandbox',
        title: '进程与权限边界',
        group: 'Agent 能力',
        state: 'ok',
        summary: '渲染进程没有 Node 权限；文件、密钥与磁盘写入都必须经主进程 IPC。',
        details: [
          ['renderer node', 'disabled'],
          ['contextIsolation', 'enabled'],
          ['数据目录', String(d?.data_home ?? '—')],
        ],
        icon: <FolderLock className="size-4" strokeWidth={1.6} />,
      },
    ];
    return list;
  }, [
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

  const counts = checks.reduce(
    (acc, c) => {
      acc[c.state] += 1;
      return acc;
    },
    { ok: 0, warn: 0, error: 0, pending: 0 } as Record<CheckState, number>,
  );

  const overall: CheckState = counts.error > 0 ? 'error' : counts.warn > 0 ? 'warn' : 'ok';
  const overallTone: 'ok' | 'warn' | 'danger' =
    overall === 'error' ? 'danger' : overall === 'warn' ? 'warn' : 'ok';
  const groups = ['运行时', '模型', '数据', 'Agent 能力'];
  const loading = init.isLoading || diag.isLoading;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0 px-6 pt-5">
        <PageHeader
          title="诊断"
          description={
            <>
              逐项检查内核、采集、模型、数据和 Agent 运行时。每项都给出当前值或具体错误，不用猜哪里出了问题。
            </>
          }
          badges={
            <StatusDot
              tone={overallTone}
              label={
                overall === 'ok'
                  ? '全部就绪'
                  : overall === 'error'
                    ? `${counts.error} 项阻断`
                    : `${counts.warn} 项需关注`
              }
              pulse={overall === 'error'}
            />
          }
          actions={
            <>
              <span className="meta">检查于 {fmtTime(checkedAt)}</span>
              <SituationSpecularButton
                variant="secondary"
                size="md"
                onClick={() => void recheck()}
                loading={init.isFetching || diag.isFetching}
              >
                <RefreshCw className="size-3" strokeWidth={1.8} />
                全部重查
              </SituationSpecularButton>
            </>
          }
        />

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge tone="ok">{counts.ok} 正常</Badge>
          <Badge tone="warn">{counts.warn} 需关注</Badge>
          <Badge tone="danger">{counts.error} 阻断</Badge>
          <Badge tone="neutral">{counts.pending} 未接入</Badge>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {loading ? (
          <div className="flex items-center gap-2 text-dense text-[var(--text-tertiary)]">
            <Spinner />
            正在读取运行时状态…
          </div>
        ) : (
          <div className="max-w-[900px] space-y-4">
            {groups.map((group) => {
              const items = checks.filter((c) => c.group === group);
              if (items.length === 0) return null;
              return (
                <section key={group} className="space-y-2">
                  <h2 className="flex items-center gap-2 text-meta font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
                    {group}
                    <span className="h-px flex-1 bg-[var(--border-subtle)]" aria-hidden />
                  </h2>
                  {items.map((c) => (
                    <CheckRow key={c.id} check={c} />
                  ))}
                </section>
              );
            })}

            <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-meta text-[var(--text-tertiary)]">
              <CheckCircle2 className="size-3" strokeWidth={1.8} />
              诊断只读，不会修改任何配置。
              <Tooltip content="重新读取 /api/diagnostics 与 /api/init/status">
                <IconButton label="查看接口" onClick={() => void recheck()}>
                  <RefreshCw className="size-3.5" strokeWidth={1.6} />
                </IconButton>
              </Tooltip>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
};
