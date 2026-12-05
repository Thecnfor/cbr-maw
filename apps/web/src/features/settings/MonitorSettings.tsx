import type { MonitorConfig, NotifyConfig } from '@cbr-maw/contracts';
import {
  Alert,
  Badge,
  Divider,
  Field,
  Label,
  Select,
  Spinner,
  Surface,
  Switch,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { Bell, CheckCircle2, Clock, Gauge, RotateCcw, Send, Webhook } from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { fetchMonitor, updateMonitorConfig } from '../../lib/api';
import { useUiStore } from '../../store/ui';

type NotifyFormat = NotifyConfig['webhookFormat'];

const Row: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex items-start justify-between gap-4 py-2.5">
    <div className="min-w-0">
      <div className="text-dense font-medium text-[var(--text-primary)]">{label}</div>
      {hint ? (
        <div className="mt-0.5 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">{hint}</div>
      ) : null}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

export const MonitorSettings: React.FC = () => {
  const setWelcomeOpen = useUiStore((s) => s.setWelcomeOpen);
  const { data: monitor } = useQuery({
    queryKey: ['monitor'],
    queryFn: fetchMonitor,
    refetchInterval: 30000,
  });
  const [monitorCfg, setMonitorCfg] = useState<MonitorConfig | null>(null);
  const [notifyCfg, setNotifyCfg] = useState<NotifyConfig | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (monitor?.config && !monitorCfg) setMonitorCfg(monitor.config);
  }, [monitor?.config, monitorCfg]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/notify/config');
        setNotifyCfg((await res.json()) as NotifyConfig);
      } catch {
        setNotifyCfg(null);
      }
    })();
  }, []);

  const saveMonitor = async (patch: Partial<MonitorConfig>) => {
    if (!monitorCfg) return;
    setMonitorCfg({ ...monitorCfg, ...patch });
    const res = await updateMonitorConfig(patch);
    if (res?.config) setMsg({ ok: true, text: '监测设置已保存' });
  };

  const saveNotify = async (patch: Partial<NotifyConfig>) => {
    if (!notifyCfg) return;
    setNotifyCfg({ ...notifyCfg, ...patch });
    await fetch('/api/notify/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    setMsg({ ok: true, text: '告警设置已保存' });
  };

  const sendTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const res = await fetch('/api/notify/test', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; errors?: string[]; skippedReason?: string };
      setMsg({
        ok: data.ok,
        text: data.ok
          ? '测试通知已发送（原生 / webhook）'
          : (data.skippedReason ?? (data.errors?.join('；') || '发送失败')),
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-3">
      <Surface>
        <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
          <Clock className="size-3.5" strokeWidth={1.6} />
          监测节奏
        </div>
        <p className="mt-1 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
          早间巡检到点自动运行；应用未打开时在下次启动补跑。盘中新数据先跑 1
          秒确定性闸门，跨档才升级为完整协同。
        </p>
        <Divider className="my-2" />
        {monitorCfg ? (
          <>
            <Row label="早间巡检" hint="默认 08:00，需在开盘前拿到隔夜外盘与跨境资金变化">
              <div className="flex items-center gap-2">
                <Field
                  type="time"
                  value={monitorCfg.sweepAt}
                  aria-label="早间巡检时间"
                  onChange={(e) => void saveMonitor({ sweepAt: e.target.value })}
                  className="w-auto py-1 font-mono-code text-dense"
                />
                <Switch
                  label="早间巡检开关"
                  checked={monitorCfg.sweepEnabled}
                  onCheckedChange={(v) => void saveMonitor({ sweepEnabled: v })}
                />
              </div>
            </Row>
            <Row label="盘中数据驱动" hint="有新观测时先跑确定性信号，跨档才升级">
              <Switch
                label="盘中数据驱动开关"
                checked={monitorCfg.intradayEnabled}
                onCheckedChange={(v) => void saveMonitor({ intradayEnabled: v })}
              />
            </Row>
            <Row label="冷却时间" hint="两次完整协同的最小间隔，避免盘中反复烧 token">
              <div className="flex items-center gap-1.5">
                <Field
                  type="number"
                  min={5}
                  max={720}
                  aria-label="冷却时间（分钟）"
                  value={monitorCfg.cooldownMinutes}
                  onChange={(e) => setMonitorCfg({ ...monitorCfg, cooldownMinutes: Number(e.target.value) })}
                  onBlur={(e) => void saveMonitor({ cooldownMinutes: Number(e.target.value) })}
                  className="w-16 py-1 font-mono-code text-dense"
                />
                <span className="text-meta text-[var(--text-tertiary)]">分钟</span>
              </div>
            </Row>
            <Row label="每日完整协同上限" hint="达到上限后降级为仅确定性信号，并在时间线留痕">
              <div className="flex items-center gap-1.5">
                <Field
                  type="number"
                  min={1}
                  max={48}
                  aria-label="每日完整协同上限（次）"
                  value={monitorCfg.maxFullRunsPerDay}
                  onChange={(e) =>
                    setMonitorCfg({ ...monitorCfg, maxFullRunsPerDay: Number(e.target.value) })
                  }
                  onBlur={(e) => void saveMonitor({ maxFullRunsPerDay: Number(e.target.value) })}
                  className="w-16 py-1 font-mono-code text-dense"
                />
                <span className="text-meta text-[var(--text-tertiary)]">次</span>
              </div>
            </Row>
            <Row label="每日 token 预算" hint="0 表示不限制；超限后降级为确定性信号">
              <div className="flex items-center gap-1.5">
                <Field
                  type="number"
                  min={0}
                  step={10000}
                  aria-label="每日 token 预算"
                  value={monitorCfg.dailyTokenBudget}
                  onChange={(e) => setMonitorCfg({ ...monitorCfg, dailyTokenBudget: Number(e.target.value) })}
                  onBlur={(e) => void saveMonitor({ dailyTokenBudget: Number(e.target.value) })}
                  className="w-28 py-1 font-mono-code text-dense"
                />
                <span className="text-meta text-[var(--text-tertiary)]">tokens</span>
              </div>
            </Row>
            <div className="mt-1 flex items-center gap-1.5 text-meta text-[var(--text-tertiary)]">
              <Gauge className="size-3" strokeWidth={1.6} />
              今日已用 {monitor?.state?.fullRunsToday ?? 0} 次完整协同 ·{' '}
              {(monitor?.state?.tokensToday ?? 0).toLocaleString()} tokens
            </div>
          </>
        ) : (
          <div className="flex items-center gap-1.5 py-3 text-dense text-[var(--text-tertiary)]">
            <Spinner />
            正在读取监测配置…
          </div>
        )}
      </Surface>

      <Surface>
        <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
          <Bell className="size-3.5" strokeWidth={1.6} />
          告警触达
        </div>
        <p className="mt-1 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
          只发送实质变化：等级跨档、主体行动变更、新增未决冲突、概率跨 5pp。无变化时保持静默。
        </p>
        <Divider className="my-2" />
        {notifyCfg ? (
          <>
            <Row label="系统原生通知" hint="桌面端直接弹出，无需配置">
              <Switch
                label="系统原生通知开关"
                checked={notifyCfg.nativeEnabled}
                onCheckedChange={(v) => void saveNotify({ nativeEnabled: v })}
              />
            </Row>
            <Row label="通知最低等级" hint="低于该等级的变化只在应用内展示">
              <SegmentedControl
                ariaLabel="通知最低等级"
                value={notifyCfg.minLevel}
                onChange={(v) => void saveNotify({ minLevel: v })}
                options={[
                  { value: 'medium', label: '中' },
                  { value: 'high', label: '高' },
                  { value: 'critical', label: '极高' },
                ]}
              />
            </Row>
            <Row label="极高风险要求确认" hint="确认前托盘持续标记，并写入审计链">
              <Switch
                label="极高风险确认开关"
                checked={notifyCfg.requireAckForCritical}
                onCheckedChange={(v) => void saveNotify({ requireAckForCritical: v })}
              />
            </Row>

            <div className="mt-1 border-t border-[var(--border-subtle)] pt-2.5">
              <Label htmlFor="webhook-url" className="mb-1 flex items-center gap-1.5">
                <Webhook className="size-3" strokeWidth={1.6} />
                Webhook 地址
              </Label>
              <div className="flex items-center gap-1.5">
                <Field
                  id="webhook-url"
                  value={notifyCfg.webhookUrl}
                  onChange={(e) => setNotifyCfg({ ...notifyCfg, webhookUrl: e.target.value })}
                  onBlur={(e) => void saveNotify({ webhookUrl: e.target.value })}
                  placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…"
                  spellCheck={false}
                  className="font-mono-code text-meta"
                />
                <Select
                  value={notifyCfg.webhookFormat}
                  ariaLabel="Webhook 格式"
                  size="sm"
                  onValueChange={(v) => void saveNotify({ webhookFormat: v as NotifyFormat })}
                  options={[
                    { value: 'wecom', label: '企业微信' },
                    { value: 'feishu', label: '飞书' },
                    { value: 'dingtalk', label: '钉钉' },
                    { value: 'generic', label: '通用 JSON' },
                  ]}
                />
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <SituationSpecularButton
                size="sm"
                variant="secondary"
                onClick={() => void sendTest()}
                loading={testing}
              >
                <Send className="size-3" strokeWidth={1.6} />
                {testing ? '发送中…' : '发送测试通知'}
              </SituationSpecularButton>
              {msg ? (
                <span
                  className={`flex items-center gap-1 text-meta ${
                    msg.ok ? 'text-[var(--ok-ink)]' : 'text-[var(--danger-ink)]'
                  }`}
                >
                  {msg.ok ? <CheckCircle2 className="size-3" strokeWidth={1.7} /> : null}
                  {msg.text}
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex items-center gap-1.5 py-3 text-dense text-[var(--text-tertiary)]">
            <Spinner />
            正在读取告警配置…
          </div>
        )}
      </Surface>

      <Surface>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-dense font-medium text-[var(--text-primary)]">新手引导</div>
            <div className="mt-0.5 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
              全仿真教程仅首次可用；之后重看为轻量指引，直接在真实数据上标注。
            </div>
          </div>
          <SituationSpecularButton
            size="sm"
            variant="secondary"
            className="shrink-0"
            onClick={() => setWelcomeOpen(true)}
          >
            <RotateCcw className="size-3" strokeWidth={1.6} />
            重看引导
          </SituationSpecularButton>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">数据目录 ~/.cbr</Badge>
          <Badge tone="neutral">密钥本地加密</Badge>
        </div>
      </Surface>

      {msg && !notifyCfg ? <Alert tone="danger">{msg.text}</Alert> : null}
    </div>
  );
};
