import { Alert, Badge, IconButton, Select, Skeleton, Spinner, Surface } from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CheckCircle2, FileUp, X } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import {
  commitUpload,
  fetchSeriesCatalog,
  previewUpload,
  type SeriesMeta,
  type UploadMapping,
  type UploadPreview,
} from '../../lib/api';

/**
 * 上传映射向导。
 *
 * 为什么需要向导：自动列名映射对同义词、缩写、双语表头的命中率有限。
 * 没有纠正机制时，用户唯一出路是「改源文件重传」——这在机构里通常
 * 意味着等 IT 排期，直接把产品用废。
 *
 * 流程：选择文件 → 预览（只清洗不落库）→ 逐列确认/纠正 → 提交入库。
 */

const MAPPING_BASIS_ZH: Record<string, string> = {
  exact: '精确命中',
  header: '列名命中',
  file: '文件名命中',
  custom: '自定义序列',
};

export const UploadWizard: React.FC<{
  asOf?: string;
  onDone?: (rows: number) => void;
}> = ({ asOf, onDone }) => {
  const [phase, setPhase] = useState<'idle' | 'previewing' | 'ready' | 'committing' | 'done'>('idle');
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ rows: number; failures: number } | null>(null);

  const { data: catalog = [] } = useQuery({ queryKey: ['series-catalog'], queryFn: fetchSeriesCatalog });

  const handleFile = async (file: File) => {
    setPhase('previewing');
    setError(null);
    setResult(null);
    try {
      const res = await previewUpload(file, asOf);
      if (!res.ok) {
        setError(res.error ?? '文件解析失败');
        setPhase('idle');
        return;
      }
      setPreview(res);
      setOverrides({});
      setPhase('ready');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('idle');
    }
  };

  const handleCommit = async () => {
    if (!preview?.upload_id) return;
    setPhase('committing');
    setError(null);
    try {
      const res = await commitUpload({ upload_id: preview.upload_id, overrides, as_of: asOf });
      if (!res.ok) {
        setError(res.error ?? res.failures?.[0]?.reason ?? '入库失败');
        setPhase('ready');
        return;
      }
      setResult({ rows: res.rows ?? 0, failures: res.failures?.length ?? 0 });
      setPhase('done');
      onDone?.(res.rows ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('ready');
    }
  };

  const reset = () => {
    setPhase('idle');
    setPreview(null);
    setOverrides({});
    setError(null);
    setResult(null);
  };

  if (phase === 'idle') {
    return (
      <Surface className="border-dashed">
        <label className="flex cursor-default flex-col items-center gap-1.5 py-6 text-center transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]/40">
          <FileUp className="size-6 text-[var(--text-tertiary)]" strokeWidth={1.5} />
          <span className="text-body font-medium text-[var(--text-primary)]">选择要入库的数据文件</span>
          <span className="text-dense text-[var(--text-tertiary)]">
            支持 CSV / TSV / XLSX / JSON / JSONL / ZIP；先预览映射，确认后再入库
          </span>
          <input
            type="file"
            accept=".csv,.tsv,.xlsx,.xls,.json,.jsonl,.ndjson,.zip,.txt"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
        </label>
        {error ? (
          <Alert tone="danger" className="mt-2" icon={<AlertTriangle className="size-3" strokeWidth={1.6} />}>
            {error}
          </Alert>
        ) : null}
      </Surface>
    );
  }

  if (phase === 'previewing' || phase === 'committing') {
    return (
      <Surface>
        <div className="flex flex-col items-center gap-2 py-6">
          <Spinner className="size-4" />
          <span className="text-dense text-[var(--text-secondary)]">
            {phase === 'previewing' ? '正在解析并推断列映射…' : '正在写入工作区…'}
          </span>
          <Skeleton className="h-2 w-40" />
        </div>
      </Surface>
    );
  }

  if (phase === 'done') {
    return (
      <Surface className="border-[var(--ok-border)]">
        <div className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--ok-ink)]" strokeWidth={1.8} />
          <div>
            <div className="text-dense font-medium text-[var(--text-primary)]">
              已入库 {result?.rows ?? 0} 行观测
            </div>
            {result && result.failures > 0 ? (
              <p className="mt-1 text-dense text-[var(--warn-ink)]">{result.failures} 条序列落库失败</p>
            ) : null}
            <SituationSpecularButton size="sm" variant="secondary" className="mt-2" onClick={reset}>
              继续上传
            </SituationSpecularButton>
          </div>
        </div>
      </Surface>
    );
  }

  const accepted: UploadMapping[] = preview?.accepted ?? [];
  const needsReview = accepted.filter(
    (a) => (overrides[a.file] ?? a.series_id) !== a.series_id || a.mapping_basis === 'custom',
  );

  return (
    <Surface>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-dense font-semibold text-[var(--text-primary)]">确认映射</div>
          <div className="meta mt-0.5 truncate">{preview?.file_name}</div>
        </div>
        <IconButton label="取消上传" onClick={reset}>
          <X className="size-3.5" strokeWidth={1.6} />
        </IconButton>
      </div>
      <p className="mt-1.5 text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
        系统已推断每份数据的归属序列。推断不正确时，在右侧选择正确序列，或保持「不入库」。
      </p>

      <div className="mt-2.5 space-y-1.5">
        {accepted.map((item) => {
          const chosen = overrides[item.file] ?? item.series_id;
          return (
            <div
              key={item.file}
              className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--surface-inset)] px-2.5 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-dense font-medium text-[var(--text-primary)]">{item.file}</div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="meta">{item.rows} 行</span>
                  <Badge tone={item.mapping_basis === 'exact' ? 'ok' : 'warn'} pill={false}>
                    {MAPPING_BASIS_ZH[item.mapping_basis ?? 'custom'] ?? item.mapping_basis}
                  </Badge>
                </div>
              </div>
              <ArrowRight
                className="size-3 shrink-0 text-[var(--text-tertiary)]"
                strokeWidth={1.6}
                aria-hidden
              />
              <Select
                value={chosen}
                ariaLabel={`${item.file} 的归属序列`}
                size="sm"
                onValueChange={(v) => {
                  setOverrides((prev) => {
                    const next = { ...prev };
                    if (v === '__skip__') next[item.file] = '__skip__';
                    else if (v === item.series_id) delete next[item.file];
                    else next[item.file] = v;
                    return next;
                  });
                }}
                className="max-w-[240px] shrink-0 font-mono-code"
                options={[
                  ...(chosen !== '__skip__' && !catalog.some((s: SeriesMeta) => s.series_id === chosen)
                    ? [{ value: chosen, label: chosen }]
                    : []),
                  ...catalog.map((s: SeriesMeta) => ({
                    value: s.series_id,
                    label: s.name ? `${s.name} · ${s.series_id}` : s.series_id,
                  })),
                  { value: '__skip__', label: '不入库' },
                ]}
              />
            </div>
          );
        })}
      </div>

      {(preview?.rejected ?? []).length > 0 ? (
        <Alert tone="warn" className="mt-2">
          {preview?.rejected?.length} 个文件未通过清洗：{preview?.rejected?.[0]?.reason}
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" className="mt-2" icon={<AlertTriangle className="size-3" strokeWidth={1.6} />}>
          {error}
        </Alert>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="meta">
          {needsReview.length > 0 ? `${needsReview.length} 项建议复核` : '全部为精确命中'}
        </span>
        <div className="flex items-center gap-1.5">
          <SituationSpecularButton size="sm" variant="ghost" onClick={reset}>
            取消
          </SituationSpecularButton>
          <SituationSpecularButton size="sm" variant="primary" onClick={() => void handleCommit()}>
            确认入库
          </SituationSpecularButton>
        </div>
      </div>
    </Surface>
  );
};
