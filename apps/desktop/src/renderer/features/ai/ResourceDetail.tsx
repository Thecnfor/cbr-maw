import { Badge, Button, Divider, Sheet } from '@cbr-maw/design-system';
import type React from 'react';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { copyText } from '../../lib/clipboard';
import { parseUri } from './uri';

export interface ResourceDetail {
  title: string;
  subtitle?: string;
  detail?: string;
  uri?: string;
  input?: unknown;
  output?: unknown;
}

interface ResourceDetailApi {
  open: (detail: ResourceDetail) => void;
}

const ResourceDetailContext = createContext<ResourceDetailApi>({ open: () => undefined });

export const useResourceDetail = () => useContext(ResourceDetailContext);

function pretty(value: unknown): string {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return text.length > 4_000 ? `${text.slice(0, 4_000)}…` : text;
}

/**
 * 对话内的资源详情侧栏。
 *
 * 悬浮只给快速预览；点击句柄/工具步骤再打开这里看完整来源、入参与结果。
 * 两个对话窗口共用同一个 Provider，避免各自造一套抽屉。
 */
export const ResourceDetailProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [detail, setDetail] = useState<ResourceDetail | null>(null);
  const open = useCallback((next: ResourceDetail) => setDetail(next), []);
  const api = useMemo(() => ({ open }), [open]);
  const parsed = detail?.uri ? parseUri(detail.uri) : null;
  const Icon = parsed?.meta.icon;

  return (
    <ResourceDetailContext.Provider value={api}>
      {children}
      <Sheet
        open={Boolean(detail)}
        onOpenChange={(value) => {
          if (!value) setDetail(null);
        }}
        title={detail?.title ?? '资源详情'}
        description={detail?.subtitle ?? parsed?.meta.label}
        footer={
          detail?.uri ? (
            <Button
              variant="secondary"
              size="sm"
              className="w-full justify-center"
              onClick={() => void copyText(detail.uri ?? '')}
            >
              复制链接
            </Button>
          ) : null
        }
      >
        {detail ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              {Icon ? <Icon className="size-4 text-[var(--text-secondary)]" strokeWidth={1.7} /> : null}
              <span className="min-w-0 flex-1 truncate text-dense font-medium text-[var(--text-primary)]">
                {detail.title}
              </span>
              {detail.subtitle ? <Badge tone="neutral">{detail.subtitle}</Badge> : null}
            </div>
            {detail.detail ? (
              <p className="text-dense leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                {detail.detail}
              </p>
            ) : null}
            {detail.uri ? (
              <div>
                <div className="text-meta text-[var(--text-tertiary)]">来源链接</div>
                <div className="mt-1 break-all rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 py-1.5 font-mono-code text-meta text-[var(--text-secondary)]">
                  {detail.uri}
                </div>
              </div>
            ) : null}
            {detail.input !== undefined ? (
              <>
                <Divider />
                <div>
                  <div className="text-meta text-[var(--text-tertiary)]">入参</div>
                  <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 py-1.5 font-mono-code text-meta leading-relaxed text-[var(--text-secondary)]">
                    {pretty(detail.input)}
                  </pre>
                </div>
              </>
            ) : null}
            {detail.output !== undefined ? (
              <>
                <Divider />
                <div>
                  <div className="text-meta text-[var(--text-tertiary)]">结果</div>
                  <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 py-1.5 font-mono-code text-meta leading-relaxed text-[var(--text-secondary)]">
                    {pretty(detail.output)}
                  </pre>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </ResourceDetailContext.Provider>
  );
};
