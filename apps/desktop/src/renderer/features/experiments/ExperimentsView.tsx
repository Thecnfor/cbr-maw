import {
  Alert,
  Button,
  Checkbox,
  Label,
  Metric,
  PageHeader,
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
import { AlertTriangle, Download, FlaskConical, Play } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { modeLabel } from '../../lib/labels';
import { useSetSpace } from '../../lib/nav';
import { orpcClient } from '../../lib/orpc';
import { downloadTextFile } from '../../lib/streams';
import { useCaseStore } from '../../store/case';
import { StrategyValidation } from './StrategyValidation';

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

type ResearchTab = 'validation' | 'paper';

export const ExperimentsView: React.FC = () => {
  const setSpace = useSetSpace();
  const asOf = useCaseStore((s) => s.asOf);
  const currentCard = useCaseStore((s) => s.currentCard);
  const [tab, setTab] = useState<ResearchTab>('validation');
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

  const [exportError, setExportError] = useState<string | null>(null);
  const exportReport = async (format: 'md' | 'csv' | 'latex') => {
    if (!reportId) return;
    setExportError(null);
    try {
      const { content } = await orpcClient.research.experimentsExport({ id: reportId, format });
      downloadTextFile(`${reportId}.${format === 'latex' ? 'tex' : format}`, content);
    } catch {
      setExportError('导出失败，请重新运行实验后再试。');
    }
  };

  const handleRun = async () => {
    setExportError(null);
    setRunning(true);
    setReportId(null);
    setBackend(null);
    setSelectedArm(null);
    setRows([]);
    setHonestyNote(null);
    setRunError(null);
    try {
      const data = await orpcClient.research.experimentsRun({
        preset,
        arms: ['single', 'independent', 'collaborative'],
        weak_evidence: weakEvidence,
        enable_mi_memory: true,
        lock_models: lockModels,
        dates,
      });
      if (data.results.every((row) => !row.runs_ok)) {
        setRunError('所有轮次均失败，请检查模型连接和评估日期的数据。');
        return;
      }
      setReportId(data.experiment_id);
      setRows(data.results ?? []);
      setBackend(data.backend ?? null);
      setHonestyNote(data.honesty_note ?? null);
    } catch (err) {
      setRunError(`实验 ${preset} 运行失败。${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as ResearchTab)}
      className="flex h-full flex-col overflow-hidden"
    >
      <div className="shrink-0 px-6 pt-5">
        <PageHeader
          title="策略研究"
          description="研究单元结论沉淀 · 三层验证 · 历史危机回放"
          actions={
            tab === 'paper' ? (
              <div className="flex items-center gap-1.5">
                <Button variant="secondary" size="md" onClick={() => setSpace('investigation')}>
                  <FlaskConical className="size-3" strokeWidth={1.6} />
                  返回研判
                </Button>
                <Button variant="primary" size="md" onClick={() => void handleRun()} loading={running}>
                  {!running && <Play className="size-3" strokeWidth={1.8} />}
                  {running ? `运行中（${dates.length}×3 轮）` : '运行对照实验'}
                </Button>
              </div>
            ) : null
          }
        />

        <TabsList ariaLabel="研究视图" className="mt-3">
          <TabsTrigger value="validation">研究结论与验证</TabsTrigger>
          <TabsTrigger value="paper">论文实验</TabsTrigger>
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <TabsPanel value="validation">
          <StrategyValidation asOf={asOf} />
        </TabsPanel>

        <TabsPanel value="paper" className="space-y-3">
          {runError || exportError ? (
            <Alert tone="danger" icon={<AlertTriangle className="size-4" strokeWidth={1.6} />}>
              {runError ?? exportError}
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
                弱证据消融
              </Label>

              <Label className="flex cursor-default items-center gap-2 font-normal">
                <Checkbox checked={lockModels} onChange={(e) => setLockModels(e.target.checked)} />
                锁定同模型
              </Label>

              <StatusDot
                tone={runError || backend === 'partial' ? 'warn' : backend ? 'ok' : 'neutral'}
                label={
                  running
                    ? '运行中'
                    : runError
                      ? '运行失败'
                      : backend === 'partial'
                        ? '部分轮次失败'
                        : backend
                          ? '运行完成'
                          : '尚未运行'
                }
              />

              {reportId ? (
                <div className="ml-auto flex items-center gap-1">
                  {(['md', 'csv', 'latex'] as const).map((fmt) => (
                    <Button key={fmt} size="sm" variant="ghost" onClick={() => void exportReport(fmt)}>
                      <Download className="size-2.5" strokeWidth={1.8} aria-hidden />
                      {fmt.toUpperCase()}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="meta mt-2">评估日期 {dates.join(' / ')}</div>
          </Surface>

          <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]">
            <Table>
              <TableHeader sticky>
                <TableRow>
                  <TableHead>实验臂</TableHead>
                  <TableHead align="right">行动损失</TableHead>
                  <TableHead align="right">治理惩罚</TableHead>
                  <TableHead align="right">协同成本</TableHead>
                  <TableHead align="right">旧信号对照</TableHead>
                  <TableHead align="right">草稿拒绝率</TableHead>
                  <TableHead align="right">证据门槛</TableHead>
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
                      onClick={() => setSelectedArm(selectedArm === r.arm ? null : r.arm)}
                      className={selectedArm === r.arm ? 'bg-[var(--surface-elevated)]' : undefined}
                    >
                      <TableCell className="font-medium text-[var(--text-primary)]">{r.arm}</TableCell>
                      <TableCell mono align="right">
                        {r.samples ? r.l_action : '—'}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.samples ? r.governance_penalty : '—'}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.samples ? r.coordination_cost : '—'}
                      </TableCell>
                      <TableCell mono align="right" muted>
                        {r.samples ? r.legacy_signal_loss : '—'}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.samples ? `${(r.draft_rejection_rate * 100).toFixed(1)}%` : '—'}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.evidence_gated_completion.toFixed(2)}
                      </TableCell>
                      <TableCell mono align="right">
                        {r.samples}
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
                      <span className="meta ml-1.5">
                        {currentCard ? modeLabel(currentCard.mode) : '暂无研判'}
                      </span>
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
                    <div className="mt-2 grid grid-cols-2 gap-2 @lg:grid-cols-4">
                      <Metric label="样本量" value={arm.samples} />
                      <Metric label="失败轮次" value={arm.runs_failed} />
                      <Metric
                        label="草稿拒绝率"
                        value={arm.samples ? `${(arm.draft_rejection_rate * 100).toFixed(1)}%` : '—'}
                      />
                      <Metric label="p 值" value={arm.p_value ?? '—'} />
                    </div>
                  </Surface>
                );
              })()
            : null}

          {honestyNote ? (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3 py-2 text-meta text-[var(--text-tertiary)]">
              {honestyNote}
            </p>
          ) : null}
        </TabsPanel>
      </div>
    </Tabs>
  );
};
