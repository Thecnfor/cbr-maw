import type { RoleId, RoleRiskCard, RunEvent, TopologyNode } from '@cbr-maw/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  RiskBadge,
} from '@cbr-maw/design-system';
import { Loader2, MessageSquare, X } from 'lucide-react';
import type React from 'react';
import { topologyStatusLabel } from '../../lib/labels';

interface RoleThoughtModalProps {
  role: RoleId | null;
  label: string;
  ink: string;
  card?: RoleRiskCard;
  streamText: string;
  events: RunEvent[];
  subNodes: TopologyNode[];
  isRunning: boolean;
  onClose: () => void;
  onAskAssistant: (role: RoleId, label: string) => void;
}

export const RoleThoughtModal: React.FC<RoleThoughtModalProps> = ({
  role,
  label,
  ink,
  card,
  streamText,
  events,
  subNodes,
  isRunning,
  onClose,
  onAskAssistant,
}) => (
  <Dialog open={Boolean(role)} onOpenChange={(open) => !open && onClose()}>
    <DialogContent width="max-w-2xl" className="flex flex-col overflow-hidden p-0">
      {/* 头部 */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <DialogTitle className="text-dense font-semibold">
            <span style={{ color: ink }}>{label}</span>
          </DialogTitle>
          <DialogDescription className="sr-only">{label} 的推理过程与结论详情</DialogDescription>
          {card ? (
            <>
              <RiskBadge level={card.risk_level} />
              <Badge tone="neutral" pill={false}>
                {card.action_label_zh}
              </Badge>
            </>
          ) : isRunning ? (
            <span className="inline-flex items-center gap-1 text-meta text-[var(--info-ink)]">
              <Loader2 className="size-3.5 animate-spin" />
              正在思考
            </span>
          ) : (
            <span className="meta">等待执行</span>
          )}
        </div>
        <DialogClose asChild>
          <Button variant="ghost" size="sm" aria-label="关闭详情浮层">
            <X className="size-4" />
          </Button>
        </DialogClose>
      </div>

      {/* 内容滚动区 */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <section className="space-y-1">
          <h3 className="text-meta font-semibold text-[var(--text-tertiary)]">最终结论</h3>
          <p className="text-dense font-medium text-[var(--text-primary)]">
            {card?.headline || (isRunning ? '正在思考…' : '暂无结论')}
          </p>
        </section>

        <section className="space-y-1">
          <h3 className="text-meta font-semibold text-[var(--text-tertiary)]">推理过程</h3>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3 text-meta leading-relaxed text-[var(--text-secondary)]">
            {card?.action_rationale || streamText || (isRunning ? '正在分析…' : '暂无内容')}
          </div>
        </section>

        {subNodes.length > 0 ? (
          <section className="space-y-1.5">
            <h3 className="text-meta font-semibold text-[var(--text-tertiary)]">执行步骤</h3>
            <div className="grid grid-cols-1 gap-1.5 @sm:grid-cols-2">
              {subNodes.map((n) => (
                <div
                  key={n.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-1.5 text-meta"
                >
                  <span className="truncate font-medium text-[var(--text-primary)]">{n.label}</span>
                  <span className="shrink-0 text-[var(--text-tertiary)]">
                    {n.subtitle || topologyStatusLabel(n.status)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {events.length > 0 ? (
          <section className="space-y-1.5">
            <h3 className="text-meta font-semibold text-[var(--text-tertiary)]">
              工具记录（{events.length}）
            </h3>
            <div className="space-y-1">
              {events.map((ev) => (
                <div
                  key={`${ev.ts}_${ev.kind}_${ev.message}`}
                  className="flex items-center justify-between gap-2 rounded bg-[var(--surface-inset)] px-2.5 py-1.5 text-meta text-[var(--text-secondary)]"
                >
                  <span className="truncate">{ev.message}</span>
                  {typeof ev.detail?.tool === 'string' ? (
                    <span className="shrink-0 font-mono-code text-[var(--text-tertiary)]">
                      {ev.detail.tool}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {card && card.claims.length > 0 ? (
          <section className="space-y-1.5">
            <h3 className="text-meta font-semibold text-[var(--text-tertiary)]">
              主要观点（{card.claims.length}）
            </h3>
            <div className="space-y-1.5">
              {card.claims.map((c) => (
                <div
                  key={c.claim_id}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2 text-meta"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{c.subject}</span>
                    <span className="font-mono-code text-[var(--text-tertiary)]">
                      {c.evidence_ids.join(', ')}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[var(--text-secondary)]">{c.text}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {/* 底部 */}
      <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5">
        {role ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onAskAssistant(role, label);
              onClose();
            }}
          >
            <MessageSquare className="size-3.5" />
            继续追问
          </Button>
        ) : null}
        <DialogClose asChild>
          <Button variant="primary" size="sm">
            关闭
          </Button>
        </DialogClose>
      </div>
    </DialogContent>
  </Dialog>
);
