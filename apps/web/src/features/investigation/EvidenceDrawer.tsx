import type { EvidenceItem } from '@cbr-maw/contracts';
import { Check, Copy } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Badge } from '../../components/ui/badge';
import { ScrollArea } from '../../components/ui/scroll-area';
import { Separator } from '../../components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '../../components/ui/sheet';

const KIND_META: Record<string, { label: string; variant: 'default' | 'purple' | 'green' }> = {
  tool: { label: '指标计算', variant: 'default' },
  kb: { label: '知识库资料', variant: 'purple' },
  signal: { label: '市场信号', variant: 'green' },
};

const Row: React.FC<{ label: string; children: React.ReactNode; mono?: boolean }> = ({
  label,
  children,
  mono = false,
}) => (
  <div className="grid min-h-[32px] grid-cols-[112px_1fr] items-center gap-3 py-1.5">
    <dt className="text-[12px] text-[var(--ds-color-text-muted)]">{label}</dt>
    <dd
      className={`break-words text-[13px] text-[var(--ds-color-heading)] ${mono ? 'font-mono tabular-nums' : ''}`}
    >
      {children}
    </dd>
  </div>
);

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

  const kindMeta = evidence
    ? (KIND_META[evidence.kind] ?? { label: evidence.kind, variant: 'default' as const })
    : null;

  return (
    <Sheet
      open={Boolean(evidence)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="light-web-theme" data-accessibility="enhanced">
        {/* Header (H: 64px) */}
        <SheetHeader className="min-h-[64px]">
          <div className="flex items-center gap-2">
            {kindMeta ? (
              <Badge variant={kindMeta.variant} className="h-[22px] min-w-[84px] justify-center">
                {kindMeta.label}
              </Badge>
            ) : null}
            {evidence?.tool ? (
              <span className="truncate font-mono text-[12px] text-[var(--ds-color-text-muted)]">
                {evidence.tool}
              </span>
            ) : null}
          </div>
          <SheetTitle className="line-clamp-1">{evidence?.title ?? evidence?.evidence_id ?? ''}</SheetTitle>
          <SheetDescription className="sr-only">证据详情：数据结果、来源与校验信息</SheetDescription>
        </SheetHeader>

        {/* Body (3-section provenance) */}
        {evidence ? (
          <ScrollArea className="min-h-0 flex-1 px-5 py-4">
            <div className="space-y-4">
              {/* 1. 确定性数值高亮卡 (H: 76px) */}
              <section className="flex min-h-[76px] items-center justify-between gap-4 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-4 py-3">
                <div>
                  <div className="text-[12px] text-[var(--ds-color-text-muted)]">核定数值</div>
                  <div className="mt-0.5 font-[family-name:var(--ds-font-display)] text-[22px] leading-7 font-bold text-[var(--ds-color-heading)] tabular-nums">
                    {typeof evidence.value === 'number' ? evidence.value : '非数值内容'}
                    {evidence.unit ? (
                      <span className="ml-1.5 text-[13px] font-normal text-[var(--ds-color-text-muted)]">
                        {evidence.unit}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[12px] text-[var(--ds-color-text-muted)]">数据日期</div>
                  <div className="mt-0.5 font-mono text-[13px] font-medium text-[var(--ds-color-heading)] tabular-nums">
                    {evidence.as_of}
                  </div>
                </div>
              </section>

              {/* 2. 来源与参数键值表 */}
              <section>
                <h3 className="mb-1.5 text-[13px] font-semibold text-[var(--ds-color-heading)]">
                  来源与计算参数
                </h3>
                <dl className="divide-y divide-[var(--ds-color-border-subtle)] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] px-3">
                  {evidence.source ? <Row label="数据来源">{evidence.source}</Row> : null}
                  {evidence.published_at ? (
                    <Row label="发布日期" mono>
                      {evidence.published_at}
                    </Row>
                  ) : null}
                  {evidence.locator ? (
                    <Row label="位置" mono>
                      {evidence.locator}
                    </Row>
                  ) : null}
                  {params.length > 0 ? (
                    <Row label="计算参数">
                      <span className="flex flex-wrap gap-1.5">
                        {params.map(([key, value]) => (
                          <Badge key={key} variant="secondary" className="font-mono text-[11px]">
                            {key}={String(value)}
                          </Badge>
                        ))}
                      </span>
                    </Row>
                  ) : null}
                </dl>
              </section>

              {/* 3. 原始摘录 */}
              {evidence.excerpt ? (
                <section>
                  <h3 className="mb-1.5 text-[13px] font-semibold text-[var(--ds-color-heading)]">
                    原文摘录
                  </h3>
                  <blockquote className="max-h-[320px] min-h-[120px] overflow-y-auto rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] border-l-[3px] border-l-[var(--ds-color-accent)] bg-[var(--ds-color-canvas)] px-3.5 py-2.5 text-[13px] leading-[21px] text-[var(--ds-color-text-secondary)]">
                    {evidence.excerpt}
                  </blockquote>
                </section>
              ) : null}

              <Separator />

              {/* 凭据校验信息 */}
              <section>
                <h3 className="mb-1.5 text-[13px] font-semibold text-[var(--ds-color-heading)]">校验凭据</h3>
                <dl className="divide-y divide-[var(--ds-color-border-subtle)] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] px-3">
                  <Row label="证据编号" mono>
                    {evidence.evidence_id}
                  </Row>
                  {evidence.version ? (
                    <Row label="工具版本" mono>
                      {evidence.version}
                    </Row>
                  ) : null}
                  {evidence.inputs_hash ? (
                    <Row label="输入指纹" mono>
                      {evidence.inputs_hash}
                    </Row>
                  ) : null}
                  {evidence.hash ? (
                    <Row label="内容指纹" mono>
                      {evidence.hash}
                    </Row>
                  ) : null}
                </dl>
                <p className="mt-2 text-[12px] text-[var(--ds-color-text-muted)]">
                  原始参数与摘录内容已一并归档，可在页面顶部点击「案卷」导出核对。
                </p>
              </section>
            </div>
          </ScrollArea>
        ) : null}

        {/* Footer (H: 52px) */}
        {evidence ? (
          <SheetFooter className="min-h-[52px]">
            <span className="truncate font-mono text-[12px] text-[var(--ds-color-text-muted)]">
              {evidence.evidence_id}
            </span>
            <SituationSpecularButton
              variant="secondary"
              className="h-8 min-w-[92px] shrink-0"
              onClick={() => void copyId()}
            >
              {copied ? (
                <Check className="size-3.5 text-[var(--ds-color-badge-green)]" />
              ) : (
                <Copy className="size-3.5" />
              )}
              {copied ? '已复制' : '复制编号'}
            </SituationSpecularButton>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
