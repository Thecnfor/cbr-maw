import {
  Badge,
  Button,
  EmptyState,
  Field,
  SegmentedControl,
  Sheet,
  Skeleton,
  Surface,
} from '@cbr-maw/design-system';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink, Globe } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { orpcClient } from '../../lib/orpc';

const CaptureFormSchema = z.object({
  url: z.string().url('请输入以 http:// 或 https:// 开头的完整网址'),
});

type CaptureFormValues = z.infer<typeof CaptureFormSchema>;
type CaptureMode = 'auto' | 'static' | 'browser';

const MODE_OPTIONS = [
  { value: 'auto', label: '自动识别' },
  { value: 'static', label: '静态抓取' },
  { value: 'browser', label: '浏览器渲染' },
] as const;

interface CapturePreview {
  title?: string;
  canonical_url?: string;
  publish_time?: string | null;
  pit_grade?: string;
  modality_origin?: string;
  summary_lead?: string;
  outline?: Array<{ uri: string; heading: string; char_count: number }>;
  tables?: Array<{ uri: string; caption: string; row_count: number }>;
}

export const LibraryCapturePanel: React.FC<{ asOf: string; onCaptured?: () => void }> = ({
  asOf,
  onCaptured,
}) => {
  const [mode, setMode] = useState<CaptureMode>('auto');
  const [sliceUri, setSliceUri] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const form = useForm<CaptureFormValues>({
    resolver: zodResolver(CaptureFormSchema),
    defaultValues: { url: '' },
  });

  const captureMutation = useMutation({
    mutationFn: (values: CaptureFormValues) =>
      orpcClient.knowledge.fetchUrl({
        url: values.url,
        mode,
        captureXhr: mode !== 'static',
        asOf,
      }),
    onSuccess: (res) => {
      setLoginNotice(null);
      if ((res as { ok?: boolean }).ok) {
        onCaptured?.();
      }
    },
  });

  const loginMutation = useMutation({
    mutationFn: (url: string) => orpcClient.knowledge.openLogin({ url }),
    onSuccess: () => {
      setLoginNotice('登录窗已关闭。登录完成后可再次点击「开始采集」。');
    },
    onError: (err) => {
      setLoginNotice(
        `E_NOT_AUTHORIZED：未能打开登录窗（${err instanceof Error ? err.message : String(err)}）。请确认在桌面窗口中运行。`,
      );
    },
  });

  const { data: sliceData, isLoading: sliceLoading } = useQuery({
    queryKey: ['library-capture-slice', sliceUri, asOf],
    queryFn: () =>
      orpcClient.knowledge.docRead({
        uri: sliceUri ?? '',
        asOf,
        limit: 60,
      }),
    enabled: Boolean(sliceUri),
  });

  const result = captureMutation.data as
    | {
        ok?: boolean;
        kind?: string;
        reason?: string;
        hint?: string;
        handle?: string;
        preview?: CapturePreview;
      }
    | undefined;

  const currentUrl = form.watch('url');

  return (
    <div className="space-y-3">
      <Surface padding="sm">
        <form
          className="space-y-2.5"
          onSubmit={form.handleSubmit((values) => captureMutation.mutate(values))}
        >
          <div className="flex flex-col gap-2 @md:flex-row @md:items-center">
            <div className="min-w-0 flex-1">
              <Field
                {...form.register('url')}
                aria-label="目标网页链接"
                placeholder="输入公告、研报或财经新闻网址（https://…）"
              />
            </div>
            <SegmentedControl ariaLabel="采集方式" options={MODE_OPTIONS} value={mode} onChange={setMode} />
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={captureMutation.isPending}
              className="shrink-0"
            >
              {captureMutation.isPending ? '采集中' : '开始采集'}
            </Button>
          </div>
          {form.formState.errors.url ? (
            <p className="text-dense text-[var(--danger-ink)]">{form.formState.errors.url.message}</p>
          ) : null}
        </form>
      </Surface>

      {loginNotice ? <p className="text-dense text-[var(--text-secondary)]">{loginNotice}</p> : null}

      {captureMutation.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : !result ? (
        <EmptyState
          icon={<Globe className="size-6" strokeWidth={1.5} />}
          title="输入外部网址转化为结构化文档"
          description="自动提取章节、表格与发布时点，供本次研判按需分片调阅。"
        />
      ) : result.ok === false ? (
        <Surface padding="sm" className="space-y-2">
          <p className="text-dense font-medium text-[var(--danger-ink)]">
            {result.kind ?? 'E_DATA_MISSING'}：{result.reason ?? '未能提取页面正文。'}
          </p>
          <p className="text-dense text-[var(--text-secondary)]">
            {result.hint ?? '请检查链接是否可公开访问，或切换为浏览器渲染重试。'}
          </p>
          {result.kind === 'E_NEED_LOGIN' && currentUrl ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => loginMutation.mutate(currentUrl)}
              disabled={loginMutation.isPending}
            >
              <ExternalLink className="size-3" strokeWidth={1.6} />
              打开登录窗
            </Button>
          ) : null}
        </Surface>
      ) : (
        <Surface padding="sm" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-subtitle font-semibold text-[var(--text-primary)]">
              {result.preview?.title || result.handle}
            </h3>
            <Badge tone={result.preview?.pit_grade === 'strict' ? 'ok' : 'warn'}>
              {result.preview?.pit_grade === 'strict' ? '时点已核验' : '外部内容待核实'}
            </Badge>
          </div>
          {result.preview?.summary_lead ? (
            <p className="text-dense leading-relaxed text-[var(--text-secondary)]">
              {result.preview.summary_lead}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
            {(result.preview?.outline ?? []).map((sec) => (
              <button
                key={sec.uri}
                type="button"
                onClick={() => setSliceUri(sec.uri)}
                className="flex items-center justify-between rounded-sm border border-[var(--border-subtle)] px-3 py-2 text-left text-dense transition-colors hover:bg-[var(--surface-elevated)]"
              >
                <span className="truncate text-[var(--text-primary)]">{sec.heading || '正文段落'}</span>
                <span className="shrink-0 text-meta text-[var(--text-tertiary)]">{sec.char_count} 字</span>
              </button>
            ))}
            {(result.preview?.tables ?? []).map((tbl) => (
              <button
                key={tbl.uri}
                type="button"
                onClick={() => setSliceUri(tbl.uri)}
                className="flex items-center justify-between rounded-sm border border-[var(--border-subtle)] px-3 py-2 text-left text-dense transition-colors hover:bg-[var(--surface-elevated)]"
              >
                <span className="truncate text-[var(--text-primary)]">{tbl.caption || '数据表格'}</span>
                <span className="shrink-0 text-meta text-[var(--text-tertiary)]">{tbl.row_count} 行</span>
              </button>
            ))}
          </div>
        </Surface>
      )}

      <Sheet
        open={Boolean(sliceUri)}
        onOpenChange={(open) => {
          if (!open) setSliceUri(null);
        }}
        title="内容片段预览"
        description={sliceUri ?? ''}
      >
        {sliceLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <pre className="whitespace-pre-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3 text-dense text-[var(--text-secondary)]">
            {JSON.stringify(sliceData?.payload ?? {}, null, 2)}
          </pre>
        )}
      </Sheet>
    </div>
  );
};
