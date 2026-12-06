import type { MonitorConfig, NotifyConfig } from '@cbr-maw/contracts';
import {
  Alert,
  Button,
  Field,
  formatTokenCount,
  Label,
  SegmentedControl,
  Select,
  Spinner,
  Switch,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { Bell, CheckCircle2, Clock, Gauge, Send, Webhook } from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { orpcClient } from '../../lib/orpc';

type NotifyFormat = NotifyConfig['webhookFormat'];

const SettingRow: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex flex-col gap-2.5 px-4 py-3.5 @md:flex-row @md:items-center @md:justify-between @md:gap-6">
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
  const { data: monitor } = useQuery({
    queryKey: ['monitor'],
    queryFn: () => orpcClient.monitor.state(),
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
        const cfg = (await orpcClient.monitor.notifyGet()) as NotifyConfig;
        setNotifyCfg(cfg);
      } catch {
        setNotifyCfg(null);
      }
    })();
  }, []);

  const saveMonitor = async (patch: Partial<MonitorConfig>) => {
    if (!monitorCfg) return;
    setMonitorCfg({ ...monitorCfg, ...patch });
    try {
      const res = await orpcClient.monitor.configUpdate(patch as Record<string, unknown>);
      if (res?.config) setMsg({ ok: true, text: '监测设置已自动保存' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const saveNotify = async (patch: Partial<NotifyConfig>) => {
    if (!notifyCfg) return;
    setNotifyCfg({ ...notifyCfg, ...patch });
    try {
      await orpcClient.monitor.notifyUpdate(patch as Record<string, unknown>);
      setMsg({ ok: true, text: '告警设置已自动保存' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const data = await orpcClient.monitor.notifyTest();
      setMsg({
        ok: data.ok,
        text: data.ok
          ? '测试通知已发送（原生 / Webhook）'
          : (data.skippedReason ?? (data.errors?.join('；') || '发送失败')),
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      {msg ? (
        msg.ok ? (
          <div className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2 text-meta text-[var(--ok-ink)]">
            <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.7} />
            <span>{msg.text}</span>
          </div>
        ) : (
          <Alert tone="danger">{msg.text}</Alert>
        )
      ) : null}

      <section className="space-y-2">
        <div className="px-1">
          <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
            <Clock className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
            监测节奏
          </div>
          <p className="mt-0.5 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
            早间巡检到点自动运行；应用未打开时下次启动补跑。盘中新数据先做 1
            秒快速筛查，跨档才升级为完整研判。
          </p>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
          {monitorCfg ? (
            <>
              <SettingRow label="早间巡检" hint="默认 08:00，开盘前完成">
                <div className="flex items-center gap-2.5">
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
              </SettingRow>

              <SettingRow label="盘中数据驱动" hint="有新观测时先运行快速筛查，跨档才升级">
                <Switch
                  label="盘中数据驱动开关"
                  checked={monitorCfg.intradayEnabled}
                  onCheckedChange={(v) => void saveMonitor({ intradayEnabled: v })}
                />
              </SettingRow>

              <SettingRow label="冷却时间" hint="两次完整研判的最小间隔，避免反复消耗 token">
                <div className="flex items-center gap-1.5">
                  <Field
                    type="number"
                    min={5}
                    max={720}
                    aria-label="冷却时间（分钟）"
                    value={monitorCfg.cooldownMinutes}
                    onChange={(e) =>
                      setMonitorCfg({ ...monitorCfg, cooldownMinutes: Number(e.target.value) })
                    }
                    onBlur={(e) => void saveMonitor({ cooldownMinutes: Number(e.target.value) })}
                    className="w-20 py-1 font-mono-code text-dense"
                  />
                  <span className="text-meta text-[var(--text-tertiary)]">分钟</span>
                </div>
              </SettingRow>

              <SettingRow label="每日完整研判上限" hint="达到上限后只保留快速筛查，并在时间线留痕">
                <div className="flex items-center gap-1.5">
                  <Field
                    type="number"
                    min={1}
                    max={48}
                    aria-label="每日完整研判上限（次）"
                    value={monitorCfg.maxFullRunsPerDay}
                    onChange={(e) =>
                      setMonitorCfg({ ...monitorCfg, maxFullRunsPerDay: Number(e.target.value) })
                    }
                    onBlur={(e) => void saveMonitor({ maxFullRunsPerDay: Number(e.target.value) })}
                    className="w-20 py-1 font-mono-code text-dense"
                  />
                  <span className="text-meta text-[var(--text-tertiary)]">次</span>
                </div>
              </SettingRow>

              <SettingRow label="每日 token 预算" hint="0 表示不限制；超限后只保留快速筛查">
                <div className="flex items-center gap-1.5">
                  <Field
                    type="number"
                    min={0}
                    step={10000}
                    aria-label="每日 token 预算"
                    value={monitorCfg.dailyTokenBudget}
                    onChange={(e) =>
                      setMonitorCfg({ ...monitorCfg, dailyTokenBudget: Number(e.target.value) })
                    }
                    onBlur={(e) => void saveMonitor({ dailyTokenBudget: Number(e.target.value) })}
                    className="w-28 py-1 font-mono-code text-dense"
                  />
                  <span className="text-meta text-[var(--text-tertiary)]">tokens</span>
                </div>
              </SettingRow>

              <div className="flex items-center gap-1.5 bg-[var(--surface-inset)]/50 px-4 py-2 text-meta tabular-nums text-[var(--text-tertiary)]">
                <Gauge className="size-3.5" strokeWidth={1.6} />
                <span>
                  今日已用 {monitor?.state?.fullRunsToday ?? 0} 次完整研判，累计{' '}
                  {formatTokenCount(monitor?.state?.tokensToday ?? 0)} tokens
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 px-4 py-4 text-dense text-[var(--text-tertiary)]">
              <Spinner />
              正在读取监测配置…
            </div>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="px-1">
          <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
            <Bell className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
            告警触达
          </div>
          <p className="mt-0.5 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
            只发送实质变化：等级跨档、主体行动变更、新增未决冲突、概率跨 5pp。
          </p>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
          {notifyCfg ? (
            <>
              <SettingRow label="系统原生通知" hint="桌面端直接弹出，无需额外配置">
                <Switch
                  label="系统原生通知开关"
                  checked={notifyCfg.nativeEnabled}
                  onCheckedChange={(v) => void saveNotify({ nativeEnabled: v })}
                />
              </SettingRow>

              <SettingRow label="通知最低等级" hint="低于该等级的变化仅在应用内展示">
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
              </SettingRow>

              <SettingRow label="极高风险要求确认" hint="确认前托盘持续标记，并写入审计链">
                <Switch
                  label="极高风险确认开关"
                  checked={notifyCfg.requireAckForCritical}
                  onCheckedChange={(v) => void saveNotify({ requireAckForCritical: v })}
                />
              </SettingRow>

              <div className="px-4 py-3.5">
                <Label htmlFor="webhook-url" className="mb-1.5 flex items-center gap-1.5">
                  <Webhook className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
                  Webhook 地址
                </Label>
                <div className="flex flex-col gap-2 @md:flex-row @md:items-center">
                  <Field
                    id="webhook-url"
                    value={notifyCfg.webhookUrl}
                    onChange={(e) => setNotifyCfg({ ...notifyCfg, webhookUrl: e.target.value })}
                    onBlur={(e) => void saveNotify({ webhookUrl: e.target.value })}
                    placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…"
                    spellCheck={false}
                    className="flex-1 font-mono-code text-meta"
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

              <SettingRow label="连通性测试" hint="向已启用的原生通知或 Webhook 发送一条测试消息">
                <Button size="sm" variant="secondary" onClick={() => void sendTest()} loading={testing}>
                  <Send className="size-3.5" strokeWidth={1.6} />
                  {testing ? '发送中…' : '发送测试通知'}
                </Button>
              </SettingRow>
            </>
          ) : (
            <div className="flex items-center gap-2 px-4 py-4 text-dense text-[var(--text-tertiary)]">
              <Spinner />
              正在读取告警配置…
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
