import {
  Badge,
  Button,
  EmptyState,
  Field,
  Metric,
  PageHeader,
  Sheet,
  Skeleton,
  Surface,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTrigger,
  type Tone,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import {
  type ColumnDef,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  type SortingState,
  sortFn_text,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { ArrowUpDown, Database, FileUp, RefreshCw, Search } from 'lucide-react';
import React from 'react';
import { orpcClient } from '../../lib/orpc';
import type { SituationOverview } from '../../lib/types';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext, useRegisterViewContext } from '../../store/pageContext';
import { LibraryCapturePanel } from './LibraryCapturePanel';
import { LibraryDocumentsPanel } from './LibraryDocumentsPanel';
import { UploadWizard } from './UploadWizard';

const DIMENSIONS = [
  ['equity', '股票市场'],
  ['bond', '债券与资金面'],
  ['credit', '信用溢价'],
  ['fx', '人民币汇率'],
  ['crossborder', '跨境资金'],
  ['global', '全球传导'],
] as const;

const SOURCE_STATE: Record<string, { label: string; tone: Tone }> = {
  reachable: { label: '已获取', tone: 'ok' },
  need_auth: { label: '需授权', tone: 'warn' },
  need_login: { label: '需登录', tone: 'warn' },
  restricted: { label: '访问受限', tone: 'danger' },
  unreachable: { label: '不可达', tone: 'danger' },
  unknown: { label: '未探测', tone: 'neutral' },
};

type LibraryTab = 'sources' | 'documents' | 'capture' | 'inbox' | 'memory';

/** v9 用显式特性树：只注册排序与文本比较器，避免把全部内建排序函数打进包里。 */
const sourceFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text },
});

export const LibraryView: React.FC = () => {
  const asOf = useCaseStore((st) => st.asOf);
  const [tab, setTab] = React.useState<LibraryTab>('sources');
  const [memQuery, setMemQuery] = React.useState('跨境金融风险');
  const [uploadMsg, setUploadMsg] = React.useState<string | null>(null);

  const {
    data: sourcesData,
    refetch: refetchSources,
    isFetching,
  } = useQuery({
    queryKey: ['library-sources'],
    queryFn: () => orpcClient.knowledge.sources(),
  });

  const { data: situation } = useQuery({
    queryKey: ['situation-overview', asOf],
    queryFn: () => orpcClient.situation.overview({ asOf }) as Promise<SituationOverview>,
  });

  const {
    data: memoryData,
    refetch: refetchMemory,
    isLoading: memoryLoading,
  } = useQuery({
    queryKey: ['library-memory', memQuery, asOf],
    queryFn: () => orpcClient.knowledge.memory({ q: memQuery, as_of: asOf }),
    enabled: tab === 'memory',
  });

  const sources: Array<Record<string, unknown>> = sourcesData?.list?.sources ?? [];
  const healthEntries: Array<Record<string, unknown>> = sourcesData?.health?.entries ?? [];
  const memResult = (memoryData?.res ?? {}) as { hits?: Array<Record<string, unknown>> };
  const hits: Array<Record<string, unknown>> = memResult.hits ?? [];

  interface SourceRow {
    id: string;
    name: string;
    mode: string;
    stateKey: string;
    state: { label: string; tone: Tone };
    checkedAt: string;
    latency: string;
    raw: Record<string, unknown>;
  }

  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [selectedSource, setSelectedSource] = React.useState<SourceRow | null>(null);

  const sourceRows = React.useMemo<SourceRow[]>(
    () =>
      sources.map((s) => {
        const id = String(s.id ?? s.source_id ?? '');
        const h = healthEntries.find((e) => e.source_id === id);
        const stateKey = String(h?.state ?? s.reachability ?? 'need_auth');
        const detail = (h?.detail ?? {}) as Record<string, unknown>;
        return {
          id,
          name: String(s.source_name ?? s.name ?? id),
          mode: `${String(s.modality ?? 'numeric')} · ${String(s.access_mode ?? s.tier ?? 'public')}`,
          stateKey,
          state: SOURCE_STATE[stateKey] ?? SOURCE_STATE.need_auth,
          checkedAt: detail.checked_at
            ? new Date(String(detail.checked_at)).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : '未探测',
          latency: typeof detail.latency_ms === 'number' ? `${detail.latency_ms}ms` : '—',
          raw: s,
        };
      }),
    [sources, healthEntries],
  );

  const sourceColumns = React.useMemo<ColumnDef<typeof sourceFeatures, SourceRow>[]>(
    () => [
      { id: 'id', header: '来源标识', accessorFn: (r) => r.id, sortFn: 'text' },
      {
        id: 'name',
        header: '名称',
        accessorFn: (r) => r.name,
        sortFn: 'text',
        cell: ({ getValue }) => (
          <span className="font-medium text-[var(--text-primary)]">{String(getValue())}</span>
        ),
      },
      { id: 'mode', header: '模态 / 频率', accessorFn: (r) => r.mode, sortFn: 'text' },
      {
        id: 'state',
        header: '状态',
        accessorFn: (r) => r.state.label,
        sortFn: 'text',
        cell: ({ row }) => <Badge tone={row.original.state.tone}>{row.original.state.label}</Badge>,
      },
      {
        id: 'checked',
        header: '最近探测',
        accessorFn: (r) => r.checkedAt,
        sortFn: 'text',
      },
      {
        id: 'latency',
        header: '延迟',
        accessorFn: (r) => r.latency,
        sortFn: 'text',
      },
    ],
    [],
  );

  const sourceTable = useTable({
    features: sourceFeatures,
    data: sourceRows,
    columns: sourceColumns,
    state: { sorting },
    onSortingChange: setSorting,
  });

  const coverage = situation?.coverage;
  const availableDims = new Set(Object.keys(situation?.cfsi?.dims ?? {}));
  const registered = healthEntries.length || sources.length;
  const collected = sourceRows.filter((row) => row.stateKey === 'reachable').length;
  const missingSources = sourceRows.filter((row) => row.stateKey !== 'reachable');
  const missingReason = (row: SourceRow) => {
    if (row.stateKey === 'need_auth' || row.stateKey === 'need_login') return '需授权';
    if (row.stateKey === 'restricted') return '访问受限';
    if (row.stateKey === 'unreachable') return '不可达';
    return '未探测';
  };
  const missingSummary = missingSources
    .slice(0, 6)
    .map((row) => `${row.id}(${missingReason(row)})`)
    .join('、');

  useRegisterPageContext('library', '资料库', [
    { label: '来源覆盖', value: `${collected}/${registered}` },
    { label: '缺失来源', value: String(missingSources.length) },
    { label: '维度覆盖', value: coverage ? `${coverage.dimsCovered}/${coverage.dimsTotal}` : '—' },
    { label: '维度缺口', value: coverage ? String(coverage.gaps.length) : '—' },
    ...(missingSummary ? [{ label: '待补来源', value: missingSummary }] : []),
    { label: '记忆命中', value: hits.length > 0 ? String(hits.length) : '—' },
  ]);

  useRegisterViewContext({
    resources: selectedSource ? [`kb://${selectedSource.id}`] : [],
    selection: selectedSource
      ? { kind: 'row', uri: `kb://${selectedSource.id}`, text: selectedSource.name }
      : null,
  });

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as LibraryTab)}
      className="flex h-full flex-col overflow-hidden"
    >
      <div className="shrink-0 px-6 pt-5">
        <PageHeader
          title="资料库"
          actions={
            tab === 'sources' ? (
              <Button
                variant="secondary"
                size="md"
                onClick={() => void refetchSources()}
                disabled={isFetching}
              >
                <RefreshCw className={`size-3 ${isFetching ? 'animate-spin' : ''}`} strokeWidth={1.6} />
                刷新状态
              </Button>
            ) : null
          }
        />

        <Surface padding="sm" className="mt-3" data-tutorial="library-ingest">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
              <Database className="size-3.5" strokeWidth={1.6} />
              数据体检
            </h2>
            <div className="flex items-center gap-1.5">
              {coverage ? (
                <Badge
                  tone={
                    coverage.tier === 'official' ? 'ok' : coverage.tier === 'reference' ? 'warn' : 'danger'
                  }
                >
                  {coverage.label}
                </Badge>
              ) : (
                <Badge tone="neutral">等待计算</Badge>
              )}
            </div>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2 @lg:grid-cols-4">
            <Metric
              label="覆盖维度"
              value={coverage ? `${coverage.dimsCovered}/${coverage.dimsTotal}` : '—'}
              subtext={coverage?.alertEligible ? '可产生正式告警' : '仅展示，不告警'}
            />
            <Metric label="可用维度" value={coverage?.dimsCovered ?? '—'} subtext="来自当前时点 CFSI" />
            <Metric
              label="来源覆盖"
              value={`${collected}/${registered}`}
              subtext={missingSources.length ? `${missingSources.length} 个来源待补齐` : '全部已获取'}
            />
            <Metric
              label="维度缺口"
              value={coverage?.gaps.length ?? '—'}
              subtext={!coverage ? '暂无覆盖数据' : coverage.gaps.length ? '可在下方补齐' : '六维均可用'}
            />
          </div>

          {missingSources.length > 0 ? (
            <div className="mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-meta font-medium text-[var(--text-secondary)]">
                  待补齐来源 {missingSources.length} 个
                </span>
                <span className="text-meta text-[var(--text-tertiary)]">
                  需授权 / 不可达的来源不能由 agent 伪造为已采集
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {missingSources.slice(0, 12).map((row) => (
                  <Badge key={row.id} tone={row.state.tone} pill={false}>
                    {row.id} · {missingReason(row)}
                  </Badge>
                ))}
                {missingSources.length > 12 ? (
                  <Badge tone="neutral" pill={false}>
                    +{missingSources.length - 12}
                  </Badge>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {DIMENSIONS.map(([key, label]) => {
              const ok = availableDims.has(key);
              return (
                <Badge key={key} tone={ok ? 'ok' : 'warn'} pill={false}>
                  {label}
                  <span className="text-[var(--text-tertiary)]">·</span>
                  {ok ? '可用' : '缺失'}
                </Badge>
              );
            })}
            {coverage && coverage.gaps.length > 0 ? (
              <Button variant="secondary" size="sm" className="ml-auto h-6" onClick={() => setTab('inbox')}>
                去补齐 {coverage.gaps.length} 个缺口
              </Button>
            ) : null}
          </div>
        </Surface>

        <TabsList ariaLabel="资料库分区" className="mt-3">
          <TabsTrigger value="sources">数据源台账</TabsTrigger>
          <TabsTrigger value="documents">入库文档</TabsTrigger>
          <TabsTrigger value="capture">网页采集</TabsTrigger>
          <TabsTrigger value="inbox">上传解析</TabsTrigger>
          <TabsTrigger value="memory">案例记忆</TabsTrigger>
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <TabsPanel value="sources">
          <div className="surface-card overflow-hidden">
            <Table>
              <TableHeader sticky>
                <TableRow>
                  {sourceTable.getHeaderGroups()[0]?.headers.map((header) => (
                    <TableHead key={header.id}>
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex items-center gap-1 rounded-sm transition-colors hover:text-[var(--text-primary)]"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <ArrowUpDown className="size-3" strokeWidth={1.6} aria-hidden />
                      </button>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {sourceTable.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    interactive
                    tabIndex={0}
                    aria-label={`查看 ${row.original.name} 详情`}
                    onClick={() => setSelectedSource(row.original)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedSource(row.original);
                      }
                    }}
                  >
                    {row.getAllCells().map((cell, index) => (
                      <TableCell key={cell.id} mono={index === 0} muted={index !== 1}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <Sheet
            open={Boolean(selectedSource)}
            onOpenChange={(open) => {
              if (!open) setSelectedSource(null);
            }}
            title={selectedSource?.name ?? ''}
            description={`来源 ${selectedSource?.id ?? ''}`}
          >
            <div className="space-y-3 text-body">
              <div className="flex items-center gap-2">
                <Badge tone={selectedSource?.state.tone ?? 'neutral'}>{selectedSource?.state.label}</Badge>
                <span className="meta">{selectedSource?.mode}</span>
              </div>
              <dl className="divide-y divide-[var(--border-subtle)]">
                {Object.entries(selectedSource?.raw ?? {}).map(([key, value]) => (
                  <div key={key} className="grid grid-cols-1 gap-1 py-2 @md:grid-cols-[9rem_1fr] @md:gap-3">
                    <dt className="font-mono-code text-meta text-[var(--text-tertiary)]">{key}</dt>
                    <dd className="break-words text-dense text-[var(--text-secondary)]">
                      {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </Sheet>
        </TabsPanel>

        <TabsPanel value="documents">
          <LibraryDocumentsPanel asOf={asOf} />
        </TabsPanel>

        <TabsPanel value="capture">
          <LibraryCapturePanel asOf={asOf} />
        </TabsPanel>

        <TabsPanel value="inbox" className="space-y-3">
          <UploadWizard
            asOf={asOf}
            onDone={(rows) => {
              setUploadMsg(`已入库 ${rows} 行观测`);
              void refetchSources();
              void refetchMemory();
            }}
          />
          {uploadMsg ? <p className="text-dense text-[var(--ok-ink)]">{uploadMsg}</p> : null}
        </TabsPanel>

        <TabsPanel value="memory" className="space-y-2.5">
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void refetchMemory();
            }}
          >
            <Field
              value={memQuery}
              onChange={(e) => setMemQuery(e.target.value)}
              aria-label="检索历史案例记忆"
              placeholder="检索历史案例记忆…"
            />
            <Button type="submit" variant="primary" size="md" className="shrink-0">
              <Search className="size-3" strokeWidth={1.7} />
              检索
            </Button>
          </form>

          {memoryLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : hits.length === 0 ? (
            <EmptyState
              icon={<FileUp className="size-6" strokeWidth={1.5} />}
              title="当前时点前没有匹配的记忆片段"
              description="换一个关键词，或先在「上传解析」里导入 PDF 与文本，让系统建立索引。"
            />
          ) : (
            <div className="space-y-2">
              {hits.map((h, i) => (
                <div key={i} className="surface-card p-2.5">
                  <div className="flex justify-between gap-2">
                    <span className="meta">{String(h.store ?? 'mi')}</span>
                    <span className="meta">available_at {String(h.available_at ?? '')}</span>
                  </div>
                  <p className="mt-1 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
                    {String(h.text ?? '')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </TabsPanel>
      </div>
    </Tabs>
  );
};
