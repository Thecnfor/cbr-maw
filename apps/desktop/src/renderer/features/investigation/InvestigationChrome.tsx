import type { DecisionCard } from '@cbr-maw/contracts';
import { Button, cn, HoverCard, HoverCardContent, HoverCardTrigger } from '@cbr-maw/design-system';
import { CheckCircle2, Download, XCircle } from 'lucide-react';
import type React from 'react';
import { MODE_LABEL } from '../../lib/labels';
import { orpcClient } from '../../lib/orpc';
import { downloadTextFile } from '../../lib/streams';

export const MODE_OPTIONS = [
  { value: 'collaborative', label: MODE_LABEL.collaborative, hint: '各自分析，再对证据出联合结论' },
  { value: 'independent', label: MODE_LABEL.independent, hint: '各自出卡，不做冲突仲裁' },
  { value: 'single', label: MODE_LABEL.single, hint: '实验对照，不做协同' },
] as const;

export const VerificationGatePill: React.FC<{ card: DecisionCard }> = ({ card }) => {
  const gates = [
    {
      label: '时点泄漏（PIT）',
      ok: card.verification.pit_leakage_count === 0,
      val: `${card.verification.pit_leakage_count} 条`,
    },
    {
      label: '自产数值',
      ok: card.verification.numeric_consistency_ok,
      val: card.verification.numeric_consistency_ok ? '0 条' : '异常',
    },
    {
      label: '证据绑定',
      ok: card.verification.citation_ok,
      val: card.verification.citation_ok ? '100%' : '未达标',
    },
    {
      label: '越权拦截',
      ok: card.verification.permission_violations === 0,
      val: `${card.verification.permission_violations} 次`,
    },
  ];
  const allOk = gates.every((g) => g.ok);

  return (
    <HoverCard openDelay={100} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-meta transition-colors duration-[var(--dur-fast)]',
            allOk
              ? 'border-[var(--ok-border)] bg-[var(--ok-tint)] text-[var(--ok-ink)]'
              : 'border-[var(--danger-border)] bg-[var(--danger-tint)] text-[var(--danger-ink)]',
          )}
        >
          {allOk ? (
            <CheckCircle2 className="size-3" strokeWidth={2} />
          ) : (
            <XCircle className="size-3" strokeWidth={2} />
          )}
          <span>{allOk ? '四项硬门槛通过' : '核验存在异常'}</span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="bottom" align="end" className="w-64">
        <div className="mb-2 text-dense font-semibold text-[var(--text-primary)]">四项硬门槛校验</div>
        <dl className="space-y-1.5 text-meta">
          {gates.map((g) => (
            <div key={g.label} className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">{g.label}</dt>
              <dd
                className={cn('font-mono-code', g.ok ? 'text-[var(--ok-ink)]' : 'text-[var(--danger-ink)]')}
              >
                {g.val}
              </dd>
            </div>
          ))}
        </dl>
      </HoverCardContent>
    </HoverCard>
  );
};

export const ExportBriefMenu: React.FC<{ runId: string }> = ({ runId }) => (
  <HoverCard openDelay={80} closeDelay={100}>
    <HoverCardTrigger asChild>
      <Button variant="secondary" size="sm">
        <Download className="size-3" strokeWidth={1.7} />
        导出
      </Button>
    </HoverCardTrigger>
    <HoverCardContent side="bottom" align="end" className="w-44 p-1.5">
      <div className="flex flex-col gap-0.5">
        {(['md', 'json', 'jsonl'] as const).map((fmt) => (
          <Button
            key={fmt}
            variant="ghost"
            size="sm"
            className="justify-start font-mono-code"
            onClick={() => {
              void orpcClient.investigations.brief({ runId, format: fmt }).then((res) => {
                downloadTextFile(res.filename, res.content, res.contentType);
              });
            }}
          >
            简报 ({fmt.toUpperCase()})
          </Button>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={() => {
            void orpcClient.investigations.caseFile({ id: runId }).then((res) => {
              if (res.ok) downloadTextFile(res.filename, res.content, 'application/json;charset=utf-8');
            });
          }}
        >
          完整案卷 (JSON)
        </Button>
      </div>
    </HoverCardContent>
  </HoverCard>
);
