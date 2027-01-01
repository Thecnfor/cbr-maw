import { Badge, Button, type Tone } from '@cbr-maw/design-system';
import { ExternalLink } from 'lucide-react';
import type React from 'react';
import { desktopBridge, type UpdateState } from '../../lib/desktop';
import { updateErrorHint } from '../../lib/labels';
import { useUpdaterState } from '../../lib/updater';

const Row: React.FC<{ label: string; hint: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex flex-col gap-2.5 px-4 py-3.5 @md:flex-row @md:items-center @md:justify-between @md:gap-6">
    <div className="min-w-0">
      <div className="text-dense font-medium text-[var(--text-primary)]">{label}</div>
      <div className="mt-0.5 text-meta leading-relaxed text-pretty break-words text-[var(--text-tertiary)]">
        {hint}
      </div>
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

function installKindLabel(kind: UpdateState['installKind']): string {
  switch (kind) {
    case 'nsis':
      return 'Windows 安装版';
    case 'appimage':
      return 'Linux AppImage';
    case 'deb':
      return 'Linux deb';
    case 'pacman':
      return 'Linux pacman';
    case 'manual':
      return '手动下载安装';
    case 'dev':
      return '开发模式';
  }
}

function statusHint(state: UpdateState): string {
  switch (state.phase) {
    case 'disabled':
      return '开发模式不检查更新，打包安装后生效。';
    case 'manual':
      return state.latestVersion
        ? `发现新版本 v${state.latestVersion}，请前往 GitHub Release 下载安装包。`
        : '当前安装形态不支持应用内自动更新，请前往 GitHub Release 下载安装包。';
    case 'idle':
      return '启动后会自动检查，也可以立即手动检查。';
    case 'checking':
      return '正在检查 GitHub Release…';
    case 'available':
      return state.installKind === 'manual'
        ? `发现新版本 v${state.latestVersion}，请前往 GitHub Release 下载。`
        : `发现新版本 v${state.latestVersion}，正在准备下载。`;
    case 'downloading':
      return `正在下载 v${state.latestVersion}（${state.progress?.percent ?? 0}%）`;
    case 'downloaded':
      return state.installKind === 'deb' || state.installKind === 'pacman'
        ? `新版本 v${state.latestVersion} 已下载，安装时需要系统授权。`
        : `新版本 v${state.latestVersion} 已下载，重启后完成安装。`;
    case 'up-to-date':
      return '已是最新版本。';
    case 'error':
      return updateErrorHint(state.error);
  }
}

function statusBadge(state: UpdateState): { tone: Tone; label: string } {
  switch (state.phase) {
    case 'disabled':
      return { tone: 'neutral', label: '开发模式' };
    case 'manual':
      return {
        tone: state.latestVersion ? 'info' : 'neutral',
        label: state.latestVersion ? '有新版本' : '手动下载',
      };
    case 'idle':
      return { tone: 'neutral', label: '待检查' };
    case 'checking':
      return { tone: 'info', label: '检查中' };
    case 'available':
      return { tone: 'info', label: '有新版本' };
    case 'downloading':
      return { tone: 'info', label: '下载中' };
    case 'downloaded':
      return { tone: 'ok', label: '待安装' };
    case 'up-to-date':
      return { tone: 'ok', label: '已是最新' };
    case 'error':
      return { tone: 'danger', label: '更新失败' };
  }
}

export const UpdateSettings: React.FC = () => {
  const state = useUpdaterState();
  const updater = desktopBridge()?.updater;
  if (!state || !updater) return null;

  const badge = statusBadge(state);
  const busy = state.phase === 'checking' || state.phase === 'downloading';
  const showCheck = state.phase !== 'disabled' && state.phase !== 'downloaded';
  const showInstall = state.phase === 'downloaded';
  const showRelease =
    state.phase === 'error' ||
    state.phase === 'manual' ||
    (state.installKind === 'manual' && state.phase === 'available');

  return (
    <section className="space-y-2">
      <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
        软件更新
      </h3>
      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
        <Row label="当前版本" hint={installKindLabel(state.installKind)}>
          <span className="font-mono-code text-dense tabular-nums text-[var(--text-secondary)]">
            v{state.currentVersion}
          </span>
        </Row>
        <Row label="更新状态" hint={statusHint(state)}>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {state.phase === 'downloading' && state.progress ? (
              <div
                role="progressbar"
                aria-label="更新下载进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={state.progress.percent}
                className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-inset)]"
              >
                <div
                  className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-[var(--dur-base)]"
                  style={{ width: `${state.progress.percent}%` }}
                />
              </div>
            ) : null}
            <Badge tone={badge.tone}>{badge.label}</Badge>
            {showCheck ? (
              <Button
                variant="secondary"
                size="sm"
                loading={busy}
                disabled={state.phase === 'downloading'}
                onClick={() => void updater.check()}
              >
                {state.phase === 'error' ? '重试' : state.phase === 'downloading' ? '下载中' : '检查更新'}
              </Button>
            ) : null}
            {showInstall ? (
              <Button variant="secondary" size="sm" onClick={() => void updater.install()}>
                {state.installKind === 'deb' || state.installKind === 'pacman' ? '立即安装' : '立即重启安装'}
              </Button>
            ) : null}
            {showRelease ? (
              <Button variant="ghost" size="sm" onClick={() => void updater.openRelease()}>
                <ExternalLink className="size-3.5" strokeWidth={1.6} />
                Release 页
              </Button>
            ) : null}
          </div>
        </Row>
      </div>
    </section>
  );
};
