import type { DecisionCard } from '@cbr-maw/contracts';
import { Button, Spinner } from '@cbr-maw/design-system';
import type React from 'react';

interface SignoffBarProps {
  card: DecisionCard;
  openAnnotationsCount: number;
  hitlBusy: boolean;
  hitlMsg: string | null;
  onHitl: (status: 'approved' | 'rejected' | 'overridden') => void;
}

/**
 * 底部常驻签批条：不设多余输入框，直接关联当前文档未决批注与复核动作。
 */
export const SignoffBar: React.FC<SignoffBarProps> = ({
  card,
  openAnnotationsCount,
  hitlBusy,
  hitlMsg,
  onHitl,
}) => {
  if (card.hitl_status === 'none') return null;

  return (
    <div className="shrink-0 border-t border-[var(--border-default)] bg-[var(--surface-base)] px-4 py-2.5 shadow-[var(--shadow-e2)]">
      {card.hitl_status === 'pending' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-dense text-[var(--text-secondary)]">
            <span className="size-1.5 rounded-full bg-[var(--warn-solid)]" aria-hidden />
            <span>
              待人工签批
              {openAnnotationsCount > 0 ? ` · 关联 ${openAnnotationsCount} 条未决批注` : ''}
            </span>
            {hitlMsg ? <span className="text-meta text-[var(--text-tertiary)]">{hitlMsg}</span> : null}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="danger" disabled={hitlBusy} onClick={() => onHitl('rejected')}>
              驳回
            </Button>
            <Button size="sm" variant="secondary" disabled={hitlBusy} onClick={() => onHitl('overridden')}>
              要求补证
            </Button>
            <Button size="sm" variant="primary" disabled={hitlBusy} onClick={() => onHitl('approved')}>
              {hitlBusy ? <Spinner /> : null}
              通过并归档
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 text-dense text-[var(--text-secondary)]">
          <div className="flex items-center gap-2">
            <span
              className={`size-1.5 rounded-full ${
                card.hitl_status === 'rejected' ? 'bg-[var(--danger-solid)]' : 'bg-[var(--ok-solid)]'
              }`}
              aria-hidden
            />
            <span>
              {card.hitl_status === 'approved'
                ? '该案卷已完成人工签批归档。'
                : card.hitl_status === 'rejected'
                  ? '该案卷已被驳回并留存审计记录。'
                  : '该案卷已触发人工覆写补证。'}
            </span>
          </div>
          <span className="meta">{card.as_of.slice(0, 10)}</span>
        </div>
      )}
    </div>
  );
};
