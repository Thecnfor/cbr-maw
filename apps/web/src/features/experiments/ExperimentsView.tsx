import {
  Alert,
  Button,
  Checkbox,
  Label,
  Metric,
  PageHeader,
  RiskBadge,
  SegmentedControl,
  StatusDot,
  Surface,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTrigger,
} from '@cbr-maw/design-system';
import { useNavigate } from '@tanstack/react-router';
import { AlertTriangle, ArrowUpRight, Download, FlaskConical, Play } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { useSetSpace } from '../../lib/nav';
import { useCaseStore } from '../../store/case';
import { BacktestPanel } from './BacktestPanel';

interface ArmRow {
  arm: string;
  l_action: number;
  governance_penalty: number;
  coordination_cost: number;
  legacy_signal_loss: number;
  draft_rejection_rate: number;
  evidence_gated_completion: number;
  samples: number;
  p_value: number | null;
  runs_ok: number;
  runs_failed: number;
}

type ExperimentsTab = 'ablation' | 'backtest';

export const ExperimentsView: React.FC = () => {
  const setSpace = useSetSpace();
  const navigate = useNavigate();
  const currentCard = useCaseStore((s) => s.currentCard);
  const [tab, setTab] = useState<ExperimentsTab>('ablation');
  const [preset, setPreset] = useState<'P1' | 'P2' | 'P3'>('P3');
  const [weakEvidence, setWeakEvidence] = useState(false);
  const [lockModels, setLockModels] = useState(true);
  const [running, setRunning] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [rows, setRows] = useState<ArmRow[]>([]);
  const [selectedArm, setSelectedArm] = useState<string | null>(null);
  const [backend, setBackend] = useState<string | null>(null);
  const [honestyNote, setHonestyNote] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [dates] = useState<string[]>(['2024-08-05', '2022-03-16', '2020-03-19']);

  const handleRun = async () => {
    setRunning(true);
    setRunError(null);
    try {
      const resp = await fetch('/api/experiments/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset,
          arms: ['single', 'independent', 'collaborative'],
          weak_evidence: weakEvidence,
          enable_mi_memory: true,
          lock_models: lockModels,
          dates,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || data.error) {
        setRunError(data.error ?? `实验运行失败（HTTP ${resp.status}）`);
        setRows([]);
        return;
      }
      setReportId(data.experiment_id);
      setRows(data.results ?? []);
      setBackend(data.backend ?? null);
      setHonestyNote(data.honesty_note ?? null);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as ExperimentsTab)}
      className="flex h-full flex-col overflow-hidden"
    >
      <div className="shrink-0 px-6 pt-5">
        <PageHeader
          title="研究"
          description="消融实验与历史危机回测。"
          actions={
            tab === 'ablation' ? (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setSpace('investigation')}
                  className="shrink-0"
                >
                  <FlaskConical className="size-3" strokeWidth={1.6} />
                  返回研判
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleRun()}
                  loading={running}
                  className="shrink-0"
                >
                  {!running && <Play className="size-3" strokeWidth={1.8} />}
                  {running ? '运行中' : '运行实验'}
                </Button>
              </div>
            ) : null
          }
        />

        {currentCard ? (
          <Surface padding="sm" className="mt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-meta text-[var(--text-tertiary)]">当前研判</span>
                <RiskBadge level={currentCard.risk_level} />
                <span className="truncate text-dense text-[var(--text-secondary)]">
                  {currentCard.headline}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigate({
                    to: '/$space',
                    params: { space: 'investigation' },
                    search: { run: currentCard.run_id },
                  });
                }}
              >
                回到决策卡
                <ArrowUpRight className="size-3" strokeWidth={1.6} />
              </Button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-meta text-[var(--text-tertiary)]">
              <span className="font-mono-code">CFSI {currentCard.cfsi_value?.toFixed(1) ?? '—'}</span>
              <span className="font-mono-code">置信度 {currentCard.confidence.toFixed(2)}</span>
              <span className="font-mono-code">L_action {currentCard.loss.weighted_action_loss}</span>
              <span>{currentCard.as_of.slice(0, 10)}</span>
            </div>
          </Surface>
        ) : null}

        <TabsList ariaLabel="实验类型" className="mt-3">
          <TabsTrigger value="ablation">多模态消融</TabsTrigger>
          <TabsTrigger value="backtest">历史危机回测</TabsTrigger>
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <TabsPanel value="backtest">
          <BacktestPanel />
        </TabsPanel>

        <TabsPanel value="ablation" className="space-y-3">
          {runError ? (
            <Alert tone="danger" icon={<AlertTriangle className="size-4" strokeWidth={1.6} />}>
              {runError}
            </Alert>
          ) : null}

          <Surface padding="sm">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-dense">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-tertiary)]">命题组</span>
                <SegmentedControl
                  ariaLabel="命题组"
                  value={preset}
                  onChange={setPreset}
                  options={[
                    { value: 'P1', label: 'P1' },
                    { value: 'P2', label: 'P2' },
                    { value: 'P3', label: 'P3' },
                  ]}
                />
              </div>

              <Label className="flex cursor-default items-center gap-2 font-normal">
                <Checkbox checked={weakEvidence} onChange={(e) => setWeakEvidence(e.target.checked)} />
                弱证据测试
              </Label>

              <Label className="flex cursor-default items-center gap-2 font-normal">
                <Checkbox checked={lockModels} onChange={(e) => setLockModels(e.target.checked)} />
                统一模型
              </Label>

              <div className="flex flex-wrap items-center gap-1.5">
                <StatusDot
                  tone={backend ? 'ok' : 'neutral'}
                  label={backend ? `后端口径 ${backend}` : '尚未运行'}
                />
                {reportId ? <span className="meta">{reportId}</span> : null}
              </div>

              {reportId ? (
                <div className="ml-auto flex items-center gap-1">
                  {(['md', 'csv', 'latex'] as const).map((fmt) => (
                    <a
                      key={fmt}
                      href={`/api/experiments/${reportId}/export?format=${fmt}`}
                      download={`${reportId}.${fmt === 'latex' ? 'tex' : fmt}`}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-default)] px-1.5 py-px font-mono-code text-meta text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <Download className="size-2.5" strokeWidth={1.8} aria-hidden />
                      {fmt.toUpperCase()}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="meta mt-2">日期 {dates.join(' / ')}</div>
          </Surface>

          <Alert tone="warn" icon={<AlertTriangle className="size-3.5" strokeWidth={1.6} />}>
            FR-11 损失口径：已启用「主体离散行动映射损失 L_action」+ 独立治理/成本项（μ·C），并保留旧 CBR
            信号损失对照列。
          </Alert>

          <div className="surface-card overflow-hidden">
            <Table>
              <TableHeader sticky>
                <TableRow>
                  <TableHead>实验臂</TableHead>
                  <TableHead align="right">L_action</TableHead>
                  <TableHead align="right">治理惩罚</TableHead>
                  <TableHead align="right">协同成本 μ·C</TableHead>
                  <TableHead align="right">旧 CBR 对照</TableHead>
                  <TableHead align="right">草稿拒绝率</TableHead>
                  <TableHead align="right">证据门槛完成率</TableHead>
                  <TableHead align="right">样本量</TableHead>
                  <TableHead align="right">p 值</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length > 0 ? (
                  rows.map((r) => (
                    <TableRow
                      key={r.arm}
                      interactive
                      tabIndex={0}
                      aria-label={`选择实验臂 ${r.arm}`}
                      aria-selected={selectedArm === r.arm}
                      onClick={() => setSelectedArm(selectedArm === r.arm ? null : r.arm)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedArm(selectedArm === r.arm ? null : r.arm);
                        }
                      }}
                      className={selectedArm === r.arm ? 'bg-[var(--surface-elevated)]' : undefined}
                    >
                      <TableCell>
                        <span className="font-medium text-[var(--text-primary)]">{r.arm}</span>
                      </TableCell>
                      <TableCell mono align="right">
                        {r.l_action}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.governance_penalty}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.coordination_cost}
                      </TableCell>
                      <TableCell mono align="right" muted>
                        {r.legacy_signal_loss}
                      </TableCell>
                      <TableCell mono align="right">
                        {(r.draft_rejection_rate * 100).toFixed(1)}%
                      </TableCell>
                      <TableCell mono align="right">
                        {r.evidence_gated_completion.toFixed(2)}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.samples}
                        {r.runs_failed > 0 ? (
                          <span className="ml-1 text-[var(--warn-ink)]">({r.runs_failed} 失败)</span>
                        ) : null}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.p_value ?? '—'}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell>
                      <span className="font-medium text-[var(--text-primary)]">当前研判</span>
                      <span className="meta ml-1.5">{currentCard ? currentCard.mode : '尚未运行实验'}</span>
                    </TableCell>
                    <TableCell mono align="right">
                      {currentCard ? currentCard.loss.weighted_action_loss : '—'}
                    </TableCell>
                    <TableCell mono align="right">
                      {currentCard ? currentCard.loss.unresolved_conflict_penalty : '—'}
                    </TableCell>
                    <TableCell mono align="right">
                      {currentCard ? currentCard.loss.coordination_cost : '—'}
                    </TableCell>
                    <TableCell mono align="right" muted>
                      {currentCard ? currentCard.loss.legacy_signal_loss : '—'}
                    </TableCell>
                    <TableCell mono align="right">
                      —
                    </TableCell>
                    <TableCell mono align="right">
                      {currentCard ? (currentCard.quantitative_verified ? '1.00' : '0.00') : '—'}
                    </TableCell>
                    <TableCell mono align="right">
                      —
                    </TableCell>
                    <TableCell mono align="right">
                      —
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {selectedArm
            ? (() => {
                const arm = rows.find((r) => r.arm === selectedArm);
                if (!arm) return null;
                return (
                  <Surface padding="sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body font-semibold text-[var(--text-primary)]">{arm.arm}</span>
                      <Button size="sm" variant="ghost" onClick={() => setSelectedArm(null)}>
                        收起
                      </Button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Metric label="样本量" value={arm.samples} />
                      <Metric label="失败轮次" value={arm.runs_failed} />
                      <Metric label="草稿拒绝率" value={`${(arm.draft_rejection_rate * 100).toFixed(1)}%`} />
                      <Metric label="p 值" value={arm.p_value ?? '—'} />
                    </div>
                  </Surface>
                );
              })()
            : null}

          {honestyNote ? (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3 py-2 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
              {honestyNote}
            </p>
          ) : null}
        </TabsPanel>
      </div>
    </Tabs>
  );
};
