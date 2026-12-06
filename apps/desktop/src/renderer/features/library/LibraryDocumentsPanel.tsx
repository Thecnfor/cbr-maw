import { Badge, Button, DataTable, EmptyState, Sheet, Skeleton, type Tone } from '@cbr-maw/design-system';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileText, RefreshCw } from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import { orpcClient } from '../../lib/orpc';

const PIT_META: Record<string, { label: string; tone: Tone }> = {
  strict: { label: '时点已核验', tone: 'ok' },
  derived: { label: '规则推导', tone: 'info' },
  unverified_publish_time: { label: '时点待核验', tone: 'warn' },
};

const MODALITY_LABEL: Record<string, string> = {
  digital_native: '原生电子',
  hybrid_pdf: '图文混合',
  ocr_derived: '图像识别',
  transcript: '转写文本',
};

interface DocumentRow extends Record<string, unknown> {
  docId: string;
  title: string;
  source: string;
  category: string;
  modality: string;
  pitKey: string;
  availableAt: string;
}

export const LibraryDocumentsPanel: React.FC<{ asOf: string }> = ({ asOf }) => {
  const [selectedDoc, setSelectedDoc] = useState<DocumentRow | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const {
    data: docsData,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['library-documents', asOf],
    queryFn: () => orpcClient.knowledge.documents({ asOf, limit: 100 }),
  });

  const batchMutation = useMutation({
    mutationFn: () => orpcClient.knowledge.crawlBatch({ maxPages: 60 }),
    onSuccess: (res) => {
      const record = res as { fetched?: number; ingested?: number };
      setSyncNotice(`已抓取 ${record.fetched ?? 0} 篇，入库 ${record.ingested ?? 0} 篇。`);
      void refetch();
    },
    onError: (err) => {
      setSyncNotice(
        `E_SOURCE_UNAVAILABLE：内置源同步未完成（${err instanceof Error ? err.message : String(err)}）。可稍后重试或改用单页采集。`,
      );
    },
  });

  const { data: previewData, isLoading: previewLoading } = useQuery({
    queryKey: ['library-doc-read', selectedDoc?.docId, asOf],
    queryFn: () =>
      orpcClient.knowledge.docRead({
        uri: `kb://doc/${selectedDoc?.docId ?? ''}`,
        asOf,
        limit: 40,
      }),
    enabled: Boolean(selectedDoc?.docId),
  });

  const rows = useMemo<DocumentRow[]>(() => {
    const rawList = (docsData?.documents ?? []) as Array<Record<string, unknown>>;
    return rawList.map((d) => {
      const docId = String(d.doc_id ?? '');
      const avail = String(d.available_at ?? d.publish_time ?? '');
      return {
        docId,
        title: String(d.title || docId),
        source: String(d.source_id || d.source || '本地语料'),
        category: String(d.category || 'policy_doc'),
        modality: MODALITY_LABEL[String(d.modality_origin ?? 'digital_native')] ?? '原生电子',
        pitKey: String(d.pit_grade ?? 'strict'),
        availableAt: avail ? avail.slice(0, 16).replace('T', ' ') : '未标注',
      };
    });
  }, [docsData?.documents]);

  const columns = useMemo(
    () => [
      {
        id: 'title',
        header: '标题',
        accessorFn: (r: DocumentRow) => r.title,
        cell: ({ row }: { row: { original: DocumentRow } }) => (
          <span className="font-medium text-[var(--text-primary)]">{row.original.title}</span>
        ),
      },
      { id: 'source', header: '来源', accessorFn: (r: DocumentRow) => r.source },
      { id: 'modality', header: '解析形态', accessorFn: (r: DocumentRow) => r.modality },
      {
        id: 'pit',
        header: '时点校验',
        accessorFn: (r: DocumentRow) => PIT_META[r.pitKey]?.label ?? '时点待核验',
        cell: ({ row }: { row: { original: DocumentRow } }) => {
          const meta = PIT_META[row.original.pitKey] ?? PIT_META.unverified_publish_time;
          return <Badge tone={meta.tone}>{meta.label}</Badge>;
        },
      },
      { id: 'availableAt', header: '可用时点', accessorFn: (r: DocumentRow) => r.availableAt },
    ],
    [],
  );

  const previewPayload = (previewData?.payload ?? {}) as {
    summary_lead?: string;
    text?: string;
    sections?: Array<{ section_id?: string; heading?: string; char_count?: number }>;
    tables?: Array<{ table_id?: string; caption?: string; row_count?: number }>;
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-dense text-[var(--text-secondary)]">
          展示截至当前数据截止日可见的公告、报道与研报片段。
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`size-3 ${isFetching ? 'animate-spin' : ''}`} strokeWidth={1.6} />
            刷新列表
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => batchMutation.mutate()}
            disabled={batchMutation.isPending}
          >
            {batchMutation.isPending ? '同步中' : '同步内置源'}
          </Button>
        </div>
      </div>

      {syncNotice ? <p className="text-dense text-[var(--text-secondary)]">{syncNotice}</p> : null}

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileText className="size-6" strokeWidth={1.5} />}
          title="当前截止日前暂无已入库文档"
          description="点击右上角「同步内置源」，或在「网页采集」与「上传解析」中导入材料。"
        />
      ) : (
        <DataTable data={rows} columns={columns} onRowClick={(row) => setSelectedDoc(row)} />
      )}

      <Sheet
        open={Boolean(selectedDoc)}
        onOpenChange={(open) => {
          if (!open) setSelectedDoc(null);
        }}
        title={selectedDoc?.title ?? ''}
        description={selectedDoc ? `${selectedDoc.source} · ${selectedDoc.availableAt}` : ''}
      >
        {previewLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <div className="space-y-3 text-body">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={(PIT_META[selectedDoc?.pitKey ?? ''] ?? PIT_META.unverified_publish_time).tone}>
                {(PIT_META[selectedDoc?.pitKey ?? ''] ?? PIT_META.unverified_publish_time).label}
              </Badge>
              <span className="text-meta text-[var(--text-tertiary)]">{selectedDoc?.modality}</span>
            </div>
            {previewPayload.summary_lead ? (
              <p className="text-dense leading-relaxed text-[var(--text-secondary)]">
                {previewPayload.summary_lead}
              </p>
            ) : null}
            {previewPayload.text ? (
              <pre className="whitespace-pre-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3 text-dense text-[var(--text-secondary)]">
                {previewPayload.text}
              </pre>
            ) : null}
            {Array.isArray(previewPayload.sections) && previewPayload.sections.length > 0 ? (
              <div className="space-y-1.5">
                <h3 className="text-dense font-semibold text-[var(--text-primary)]">章节目录</h3>
                {previewPayload.sections.map((sec, idx) => (
                  <div
                    key={sec.section_id ?? idx}
                    className="flex items-center justify-between rounded-sm border border-[var(--border-subtle)] px-2.5 py-1.5 text-dense"
                  >
                    <span className="text-[var(--text-primary)]">{sec.heading || `第 ${idx + 1} 节`}</span>
                    <span className="text-meta text-[var(--text-tertiary)]">{sec.char_count ?? 0} 字</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Sheet>
    </div>
  );
};
