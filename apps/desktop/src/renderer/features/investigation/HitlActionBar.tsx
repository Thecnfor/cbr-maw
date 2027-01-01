import type {
  DecisionCard,
  InterruptAction,
  InterruptPayload,
  RoleId,
  SuspendedRunSummary,
} from '@cbr-maw/contracts';
import { Alert, Badge, Button, RiskBadge, Select } from '@cbr-maw/design-system';
import { GitBranch, Play, RotateCcw, Send, ShieldAlert, X } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { stageLabel } from '../../lib/labels';

interface HitlActionBarProps {
  isRunning: boolean;
  pendingInterrupt: InterruptPayload | null;
  suspendedRuns: SuspendedRunSummary[];
  currentCard: DecisionCard | null;
  comparisonCard: DecisionCard | null;
  onResumeInterrupt: (
    action: InterruptAction,
    opts?: { note?: string; targetRole?: RoleId },
  ) => Promise<void>;
  onSteer: (instruction: string, targetRole?: RoleId) => Promise<void>;
  onResumeSuspended: (run: SuspendedRunSummary) => Promise<void>;
  onCloseComparison: () => void;
}

export const HitlActionBar: React.FC<HitlActionBarProps> = ({
  isRunning,
  pendingInterrupt,
  suspendedRuns,
  currentCard,
  comparisonCard,
  onResumeInterrupt,
  onSteer,
  onResumeSuspended,
  onCloseComparison,
}) => {
  const [steerText, setSteerText] = useState('');
  const [steerRole, setSteerRole] = useState<'all' | 'regulator' | 'institution' | 'investor'>('all');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSteerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!steerText.trim() || busy) return;
    setBusy(true);
    try {
      await onSteer(steerText.trim(), steerRole === 'all' ? undefined : steerRole);
      setSteerText('');
    } finally {
      setBusy(false);
    }
  };

  const handleResume = async (action: InterruptAction, targetRole?: RoleId) => {
    if (busy) return;
    setBusy(true);
    try {
      await onResumeInterrupt(action, { note: note.trim() || undefined, targetRole });
      setNote('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* 1. 运行中实时引导 (Live Steering) */}
      {isRunning ? (
        <form
          onSubmit={handleSteerSubmit}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2"
        >
          <span className="text-meta font-semibold text-[var(--text-primary)]">补充要求</span>
          <Select
            size="sm"
            ariaLabel="指定角色"
            value={steerRole}
            onValueChange={(value) => setSteerRole(value as typeof steerRole)}
            options={[
              { value: 'all', label: '全部角色' },
              { value: 'regulator', label: '监管助手' },
              { value: 'institution', label: '机构助手' },
              { value: 'investor', label: '投资者助手' },
            ]}
          />
          <input
            type="text"
            value={steerText}
            onChange={(e) => setSteerText(e.target.value)}
            placeholder="输入重点核查方向，如：汇率贬值 3% 的影响"
            className="min-w-[220px] flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-inset)] px-2.5 py-1 text-meta text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
          />
          <Button type="submit" variant="secondary" size="sm" disabled={busy || !steerText.trim()}>
            <Send className="size-3.5" />
            发送
          </Button>
        </form>
      ) : null}

      {/* 2. 人工确认闸门 */}
      {pendingInterrupt ? (
        <Alert tone="warn" title={`需要确认：${pendingInterrupt.summary}`}>
          <div className="mt-2 space-y-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="输入处理意见（可选）"
              className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-base)] px-2.5 py-1.5 text-meta text-[var(--text-primary)]"
            />
            <div className="flex flex-wrap items-center gap-2">
              {pendingInterrupt.options.includes('retry_node') ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void handleResume('retry_node')}
                >
                  <RotateCcw className="size-3.5" />
                  重试此步
                </Button>
              ) : null}
              {pendingInterrupt.options.includes('skip_degraded') ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void handleResume('skip_degraded')}
                >
                  跳过继续
                </Button>
              ) : null}
              {pendingInterrupt.options.includes('adopt_claim') ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void handleResume('adopt_claim')}
                >
                  <ShieldAlert className="size-3.5" />
                  按此意见继续
                </Button>
              ) : null}
              {pendingInterrupt.options.includes('request_recheck') ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void handleResume('request_recheck', 'regulator')}
                >
                  让监管复查
                </Button>
              ) : null}
              {pendingInterrupt.options.includes('resume') ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void handleResume('resume')}>
                  <Play className="size-3.5" />
                  继续
                </Button>
              ) : null}
            </div>
          </div>
        </Alert>
      ) : null}

      {/* 3. 历史暂停恢复提示 */}
      {!isRunning && !pendingInterrupt && suspendedRuns.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3.5 py-2">
          <div className="flex items-center gap-2 text-meta text-[var(--text-secondary)]">
            <Badge tone="warn">已暂停</Badge>
            <span>
              {suspendedRuns[0].as_of.slice(0, 10)} · 停在{' '}
              {stageLabel(suspendedRuns[0].last_stage, '未知阶段')}
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void onResumeSuspended(suspendedRuns[0])}
          >
            <RotateCcw className="size-3.5" />
            继续
          </Button>
        </div>
      ) : null}

      {/* 4. 结果对比卡片 */}
      {currentCard && comparisonCard ? (
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)] p-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
            <div className="flex items-center gap-2">
              <GitBranch className="size-4 text-[var(--info-ink)]" />
              <span className="text-dense font-semibold text-[var(--text-primary)]">结果对比</span>
            </div>
            <Button size="sm" variant="text" onClick={onCloseComparison}>
              <X className="size-3.5" />
              关闭
            </Button>
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-3 @md:grid-cols-2">
            {[
              { tag: '原结果', card: currentCard },
              { tag: '新结果', card: comparisonCard },
            ].map(({ tag, card }) => (
              <div
                key={tag}
                className="space-y-1.5 rounded border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-meta font-semibold text-[var(--text-primary)]">{tag}</span>
                  <RiskBadge level={card.risk_level} />
                </div>
                <p className="text-meta text-[var(--text-secondary)]">{card.headline}</p>
                <div className="flex flex-wrap gap-3 font-mono-code text-meta text-[var(--text-tertiary)]">
                  <span>置信 {card.confidence.toFixed(2)}</span>
                  <span>分歧 {card.conflicts.length}</span>
                  <span>证据 {card.evidence.length}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
