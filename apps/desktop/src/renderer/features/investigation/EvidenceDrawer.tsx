import type { EvidenceItem } from '@cbr-maw/contracts';
import {
  Badge,
  Button,
  Divider,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Sheet,
} from '@cbr-maw/design-system';
import { Check, Copy } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';

const KIND_LABEL: Record<string, string> = {
  tool: '工具',
  kb: '文件片段',
  signal: '信号',
};

const Row: React.FC<{ label: string; children: React.ReactNode; mono?: boolean }> = ({
  label,
  children,
  mono = false,
}) => (
  <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-1.5">
    <dt className="text-meta text-[var(--text-tertiary)]">{label}</dt>
    <dd
      className={`break-words text-dense text-[var(--text-secondary)] ${mono ? 'font-mono-code tabular-nums' : ''}`}
    >
      {children}
    </dd>
  </div>
);

/** 证据抽屉：摘要 → 来源 → 凭据，三层逐级展开；不展示原始 JSON。 */
export const EvidenceDrawer: React.FC<{
  evidence: EvidenceItem | null;
  onClose: () => void;
}> = ({ evidence, onClose }) => {
  const [copied, setCopied] = useState(false);

  const params =
    evidence?.params &&
    Object.values(evidence.params).every(
      (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v),
    )
      ? Object.entries(evidence.params)
      : [];

  const copyId = async () => {
    if (!evidence) return;
    try {
      await navigator.clipboard.writeText(evidence.evidence_id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Sheet
      open={Boolean(evidence)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={evidence?.title ?? evidence?.evidence_id ?? ''}
      width="w-[min(34rem,94vw)]"
      footer={
        evidence ? (
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-code text-meta text-[var(--text-tertiary)]">
              {evidence.evidence_id}
            </span>
            <Button size="sm" variant="secondary" onClick={() => void copyId()}>
              {copied ? (
                <Check className="size-3" strokeWidth={1.8} />
              ) : (
                <Copy className="size-3" strokeWidth={1.6} />
              )}
              {copied ? '已复制' : '复制编号'}
            </Button>
          </div>
        ) : null
      }
    >
      {evidence ? (
        <div className="space-y-4">
          <section>
            <div className="mb-1.5 flex items-center gap-2">
              <Badge
                tone={evidence.kind === 'tool' ? 'info' : evidence.kind === 'kb' ? 'accent' : 'ok'}
                pill={false}
              >
                {KIND_LABEL[evidence.kind] ?? evidence.kind}
              </Badge>
              {evidence.tool ? (
                <span className="font-mono-code text-meta text-[var(--text-tertiary)]">{evidence.tool}</span>
              ) : null}
            </div>
            <dl className="divide-y divide-[var(--border-subtle)]">
              <Row label="观测时点" mono>
                {evidence.as_of}
              </Row>
              {typeof evidence.value === 'number' ? (
                <Row label="数值" mono>
                  <span className="text-subtitle font-semibold text-[var(--text-primary)]">
                    {evidence.value}
                  </span>
                  {evidence.unit ? (
                    <span className="ml-1 text-meta text-[var(--text-tertiary)]">{evidence.unit}</span>
                  ) : null}
                </Row>
              ) : null}
              {params.length > 0 ? (
                <Row label="计算参数">
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                    {params.map(([key, value]) => (
                      <span key={key} className="font-mono-code text-meta">
                        {key}={String(value)}
                      </span>
                    ))}
                  </span>
                </Row>
              ) : null}
            </dl>
          </section>

          {evidence.excerpt || evidence.source || evidence.locator || evidence.published_at ? (
            <>
              <Divider />
              <section>
                <h3 className="mb-1.5 text-dense font-medium text-[var(--text-primary)]">来源</h3>
                <dl className="divide-y divide-[var(--border-subtle)]">
                  {evidence.source ? <Row label="数据源">{evidence.source}</Row> : null}
                  {evidence.published_at ? (
                    <Row label="发布时间" mono>
                      {evidence.published_at}
                    </Row>
                  ) : null}
                  {evidence.locator ? (
                    <Row label="定位" mono>
                      {evidence.locator}
                    </Row>
                  ) : null}
                </dl>
                {evidence.excerpt ? (
                  <blockquote className="mt-2 rounded-md border-l-2 border-[var(--info-border)] bg-[var(--surface-inset)] px-3 py-2 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
                    {evidence.excerpt}
                  </blockquote>
                ) : null}
              </section>
            </>
          ) : null}

          <Divider />

          <section>
            <h3 className="mb-1.5 text-dense font-medium text-[var(--text-primary)]">凭据</h3>
            <dl className="divide-y divide-[var(--border-subtle)]">
              <Row label="证据编号" mono>
                {evidence.evidence_id}
              </Row>
              {evidence.version ? (
                <Row label="工具版本" mono>
                  {evidence.version}
                </Row>
              ) : null}
              {evidence.inputs_hash ? (
                <Row label="输入哈希" mono>
                  {evidence.inputs_hash}
                </Row>
              ) : null}
              {evidence.hash ? (
                <Row label="内容哈希" mono>
                  {evidence.hash}
                </Row>
              ) : null}
            </dl>
          </section>
        </div>
      ) : null}
    </Sheet>
  );
};

export const EvidenceChip: React.FC<{
  id: string;
  evidence: EvidenceItem[];
  onInspect: (item: EvidenceItem) => void;
}> = ({ id, evidence, onInspect }) => {
  const item = evidence.find((e) => e.evidence_id === id);
  if (!item) {
    return <span className="font-mono-code text-meta text-[var(--text-tertiary)]">[证据]</span>;
  }
  return (
    <HoverCard openDelay={120} closeDelay={60}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={`展开证据 ${item.evidence_id}`}
          className="rounded-sm font-mono-code text-meta text-[var(--info-ink)] underline-offset-2 transition-colors duration-[var(--dur-fast)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          [证据]
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start">
        <div className="line-clamp-2 text-dense font-medium text-pretty text-[var(--text-primary)]">
          {item.title ?? item.tool ?? item.evidence_id}
        </div>
        <dl className="mt-1.5 space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5 text-meta">
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--text-tertiary)]">工具</dt>
            <dd className="font-mono-code text-[var(--text-secondary)]">{item.tool ?? item.kind}</dd>
          </div>
          {typeof item.value === 'number' ? (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-tertiary)]">数值</dt>
              <dd className="font-mono-code tabular-nums text-[var(--text-primary)]">
                {item.value}
                {item.unit ?? ''}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--text-tertiary)]">时点</dt>
            <dd className="font-mono-code text-[var(--text-secondary)]">{item.as_of.slice(0, 10)}</dd>
          </div>
        </dl>
        <Button variant="secondary" size="sm" className="mt-2 w-full" onClick={() => onInspect(item)}>
          打开来源与凭据
        </Button>
      </HoverCardContent>
    </HoverCard>
  );
};
