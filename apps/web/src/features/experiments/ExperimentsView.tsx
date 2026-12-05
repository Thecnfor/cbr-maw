import { useNavigate } from '@tanstack/react-router';
import { AlertTriangle, ArrowDownUp, ArrowUpRight, Download, FlaskConical, Info, Play } from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Checkbox } from '../../components/ui/checkbox';
import { Label } from '../../components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { useSetSpace } from '../../lib/nav';
import { useCaseStore } from '../../store/case';
import { getRiskMeta } from '../investigation/investigationUtils';
import '../situation/styles/situation-theme.css';
import { AblationCharts, ARM_LABEL, type ArmRow } from './AblationCharts';
import { BacktestPanel } from './BacktestPanel';

type ExperimentsTab = 'ablation' | 'backtest';
type PresetGroup = 'P1' | 'P2' | 'P3';

const EXPERIMENT_TAB_OPTIONS: ReadonlyArray<{ value: ExperimentsTab; label: string }> = [
  { value: 'ablation', label: '消融对比' },
  { value: 'backtest', label: '历史危机回测' },
];

const PRESET_OPTIONS: ReadonlyArray<{ value: PresetGroup; label: string }> = [
  { value: 'P1', label: 'P1' },
  { value: 'P2', label: 'P2' },
  { value: 'P3', label: 'P3' },
];
type SortKey =
  | 'arm'
  | 'l_action'
  | 'governance_penalty'
  | 'coordination_cost'
  | 'legacy_signal_loss'
  | 'draft_rejection_rate'
  | 'evidence_gated_completion'
  | 'samples'
  | 'p_value';

const COLUMNS: Array<{ key: SortKey; label: string; align: 'left' | 'right' }> = [
  { key: 'arm', label: '对照方案', align: 'left' },
  { key: 'l_action', label: '行动损失', align: 'right' },
  { key: 'governance_penalty', label: '合规惩罚', align: 'right' },
  { key: 'coordination_cost', label: '协同成本', align: 'right' },
  { key: 'legacy_signal_loss', label: '传统方案损失', align: 'right' },
  { key: 'draft_rejection_rate', label: '初稿打回率', align: 'right' },
  { key: 'evidence_gated_completion', label: '有据完成率', align: 'right' },
  { key: 'samples', label: '样本数', align: 'right' },
  { key: 'p_value', label: '显著性 p 值', align: 'right' },
];

export const ExperimentsView: React.FC = () => {
  const setSpace = useSetSpace();
  const navigate = useNavigate();
  const currentCard = useCaseStore((s) => s.currentCard);

  const [tab, setTab] = useState<ExperimentsTab>('ablation');
  const [preset, setPreset] = useState<PresetGroup>('P3');
  const [weakEvidence, setWeakEvidence] = useState(false);
  const [lockModels, setLockModels] = useState(true);
  const [running, setRunning] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [rows, setRows] = useState<ArmRow[]>([]);
  const [backend, setBackend] = useState<string | null>(null);
  const [honestyNote, setHonestyNote] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [dates] = useState<string[]>(['2024-08-05', '2022-03-16', '2020-03-19']);

  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<'ascending' | 'descending'>('ascending');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'ascending' ? 'descending' : 'ascending'));
    } else {
      setSortKey(key);
      setSortDir('ascending');
    }
  };

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const factor = sortDir === 'ascending' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === 'string' && typeof bv === 'string') {
        return factor * av.localeCompare(bv);
      }
      return factor * (Number(av) - Number(bv));
    });
  }, [rows, sortKey, sortDir]);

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

  const baselineRisk = currentCard ? getRiskMeta(currentCard.risk_level) : null;

  return (
    <div className="light-web-theme h-full overflow-y-auto" data-accessibility="enhanced">
      <div className="min-h-full">
        {/* 粘性单行研究控制顶栏 */}
        <header className="sticky top-0 z-20 border-b border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-header-bg)] backdrop-blur-sm">
          <div className="mx-auto flex min-h-[56px] max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <h1 className="shrink-0 font-[family-name:var(--ds-font-ui)] text-[22px] leading-7 font-semibold tracking-[var(--ds-letter-spacing-heading)] text-[var(--ds-color-heading)]">
                研究
              </h1>

              <SegmentedControl
                ariaLabel="切换研究内容"
                options={EXPERIMENT_TAB_OPTIONS}
                value={tab}
                onValueChange={setTab}
                size="md"
                equalSlots={false}
              />
            </div>

            {tab === 'ablation' ? (
              <div className="flex shrink-0 items-center gap-2">
                {!currentCard ? (
                  <SituationSpecularButton
                    variant="secondary"
                    className="h-[34px]"
                    onClick={() => setSpace('investigation')}
                  >
                    <FlaskConical className="size-3.5" />
                    返回研判
                  </SituationSpecularButton>
                ) : null}
                <SituationSpecularButton
                  className="h-[34px] min-w-[136px]"
                  disabled={running}
                  onClick={() => void handleRun()}
                >
                  <Play className="size-3.5" />
                  {running ? `运行中 (${dates.length}×3)` : '开始对照实验'}
                </SituationSpecularButton>
              </div>
            ) : null}
          </div>
        </header>

        {/* 开放式纵向画布 */}
        <main className="mx-auto w-full max-w-[1440px] space-y-6 px-4 py-5 sm:px-6">
          {/* 开放式研判基线锚点条 (按需，无卡片盒，消除头部与锚点条双按钮重复) */}
          {currentCard && baselineRisk ? (
            <section
              aria-label="当前研判基线"
              className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ds-color-border-subtle)] pb-4"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">
                    当前参考研判
                  </span>
                  <Badge variant={baselineRisk.badgeVariant} className="h-5 px-2">
                    {baselineRisk.short}
                  </Badge>
                  <span className="truncate text-[13px] font-semibold text-[var(--ds-color-heading)]">
                    {currentCard.headline}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] text-[var(--ds-color-text-muted)] tabular-nums">
                  <span>CFSI {currentCard.cfsi_value?.toFixed(1) ?? '—'}</span>
                  <span>置信度 {currentCard.confidence.toFixed(2)}</span>
                  <span>行动损失 {currentCard.loss.weighted_action_loss}</span>
                  <span>{currentCard.as_of.slice(0, 10)}</span>
                </div>
              </div>

              <SituationSpecularButton
                variant="outline"
                size="sm"
                className="h-8 shrink-0"
                onClick={() => {
                  void navigate({
                    to: '/$space',
                    params: { space: 'investigation' },
                    search: { run: currentCard.run_id },
                  });
                }}
              >
                返回详情
                <ArrowUpRight className="size-3.5" />
              </SituationSpecularButton>
            </section>
          ) : null}

          {/* 模式 A: 多模态消融实验流 / 模式 B: 历史危机回测流 */}
          {tab === 'ablation' ? (
            <div className="space-y-6">
              {runError ? (
                <Alert variant="warning">
                  <AlertTriangle className="size-4 shrink-0 text-[var(--ds-color-badge-orange)]" />
                  <AlertDescription className="text-[13px] text-[var(--ds-color-heading)]">
                    {runError}
                  </AlertDescription>
                </Alert>
              ) : null}

              {/* 开放式实验配置、样本日期与导出带 */}
              <section
                aria-label="实验参数与口径配置"
                className="space-y-3 border-b border-[var(--ds-color-border-subtle)] pb-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">
                        测试组
                      </span>
                      <SegmentedControl
                        ariaLabel="选择测试组"
                        options={PRESET_OPTIONS}
                        value={preset}
                        onValueChange={setPreset}
                      />
                    </div>

                    <Label className="h-8 cursor-pointer">
                      <Checkbox
                        checked={weakEvidence}
                        onCheckedChange={(checked) => setWeakEvidence(checked === true)}
                      />
                      弱证据测试
                    </Label>

                    <Label className="h-8 cursor-pointer">
                      <Checkbox
                        checked={lockModels}
                        onCheckedChange={(checked) => setLockModels(checked === true)}
                      />
                      统一使用同一模型
                    </Label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex h-6 items-center gap-1.5 rounded-full bg-[var(--ds-color-canvas)] px-2.5 text-[12px] text-[var(--ds-color-text-secondary)]">
                      <span
                        className={`size-2 rounded-full ${
                          backend ? 'bg-[var(--ds-color-badge-green)]' : 'bg-[var(--ds-color-border-control)]'
                        }`}
                      />
                      <span>{backend ? `数据口径：${backend}` : '尚未运行'}</span>
                    </div>

                    {reportId ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-[var(--ds-color-text-muted)]">
                          {reportId}
                        </span>
                        {(['md', 'csv', 'latex'] as const).map((fmt) => (
                          <Button
                            key={fmt}
                            asChild
                            variant="outline"
                            size="xs"
                            className="h-7 min-w-[58px] font-mono uppercase"
                          >
                            <a
                              href={`/api/experiments/${reportId}/export?format=${fmt}`}
                              download={`${reportId}.${fmt === 'latex' ? 'tex' : fmt}`}
                            >
                              <Download className="size-3" />
                              {fmt}
                            </a>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[var(--ds-color-text-muted)]">回放日期</span>
                    {dates.map((d) => (
                      <Badge key={d} variant="secondary" className="h-6 px-2.5 font-mono text-[11px]">
                        {d}
                      </Badge>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                      所有方案使用同一批数据、预算与截止日期，结果差异不显著也会如实显示
                    </span>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="ghost" size="xs" className="h-6 px-2 text-[11px]">
                          <Info className="size-3" />
                          指标口径说明
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="end"
                        side="bottom"
                        className="light-web-theme w-80"
                        data-accessibility="enhanced"
                      >
                        <div className="mb-1 text-[12px] font-semibold text-[var(--ds-color-heading)]">
                          损失指标统计口径 (FR-11)
                        </div>
                        <p className="text-[12px] leading-relaxed text-[var(--ds-color-text-secondary)]">
                          统计包含「行动判断损失
                          (L_action)」、未决分歧惩罚与协同成本（μ·C），并在右侧保留了传统 CBR
                          方案的损失数据作为对照。
                        </p>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
              </section>

              {/* 消融核心可视化双翼 */}
              <AblationCharts rows={rows} running={running} />

              {/* 消融统计对照主表 (删除冗余下钻重复卡，支持键盘可访问横向滚动) */}
              <section aria-label="详细对比数据" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[15px] font-semibold text-[var(--ds-color-heading)]">详细对比数据</h2>
                  <span className="text-[12px] text-[var(--ds-color-text-muted)]">点击表头可按列排序</span>
                </div>

                <div className="w-full overflow-x-auto rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)]">
                  <Table className="min-w-[920px]">
                    <TableHeader className="sticky top-0 z-10">
                      <TableRow>
                        {COLUMNS.map((col) => {
                          const isSorted = sortKey === col.key;
                          return (
                            <TableHead
                              key={col.key}
                              aria-sort={isSorted ? sortDir : undefined}
                              className={`p-0 ${col.key === 'arm' ? 'w-[180px]' : ''}`}
                            >
                              <button
                                type="button"
                                aria-description="Sortable"
                                onClick={() => handleSort(col.key)}
                                className={`flex h-10 w-full cursor-pointer items-center gap-1 px-3 font-medium transition-colors hover:text-[var(--ds-color-accent)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ds-focus-color)] ${
                                  col.align === 'right' ? 'justify-end' : 'justify-start'
                                }`}
                              >
                                <span>{col.label}</span>
                                <ArrowDownUp
                                  aria-hidden="true"
                                  className={`size-3 shrink-0 ${
                                    isSorted ? 'text-[var(--ds-color-accent)]' : 'opacity-40'
                                  }`}
                                />
                              </button>
                            </TableHead>
                          );
                        })}
                      </TableRow>
                    </TableHeader>

                    <TableBody>
                      {sortedRows.length > 0 ? (
                        sortedRows.map((r) => (
                          <TableRow key={r.arm} className="h-[46px]">
                            <TableCell className="font-semibold text-[var(--ds-color-heading)]">
                              {ARM_LABEL[r.arm] ?? r.arm}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">{r.l_action}</TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {r.governance_penalty}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {r.coordination_cost}
                            </TableCell>
                            <TableCell className="text-right font-mono text-[var(--ds-color-text-muted)] tabular-nums">
                              {r.legacy_signal_loss}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {(r.draft_rejection_rate * 100).toFixed(1)}%
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {r.evidence_gated_completion.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {r.samples}
                              {r.runs_failed > 0 ? (
                                <span className="ml-1 text-[var(--ds-color-badge-orange)]">
                                  ({r.runs_failed} 失败)
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {r.p_value ?? '—'}
                            </TableCell>
                          </TableRow>
                        ))
                      ) : (
                        <TableRow className="h-[46px]">
                          <TableCell>
                            <span className="font-semibold text-[var(--ds-color-heading)]">当前研判</span>
                            <span className="ml-2 text-[12px] text-[var(--ds-color-text-muted)]">
                              {currentCard ? currentCard.mode : '尚未运行实验'}
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {currentCard ? currentCard.loss.weighted_action_loss : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {currentCard ? currentCard.loss.unresolved_conflict_penalty : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {currentCard ? currentCard.loss.coordination_cost : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[var(--ds-color-text-muted)] tabular-nums">
                            {currentCard ? currentCard.loss.legacy_signal_loss : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">—</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {currentCard ? (currentCard.quantitative_verified ? '1.00' : '0.00') : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">—</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">—</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </section>

              {/* 诚实性声明注脚 */}
              {honestyNote ? (
                <p className="border-t border-[var(--ds-color-border-subtle)] pt-3 text-[12px] leading-[18px] text-[var(--ds-color-text-muted)]">
                  {honestyNote}
                </p>
              ) : null}
            </div>
          ) : (
            <BacktestPanel />
          )}
        </main>
      </div>
    </div>
  );
};
