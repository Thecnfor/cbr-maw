import { Button } from '@cbr-maw/design-system';
import type React from 'react';
import { useState } from 'react';
import { desktopBridge } from '../lib/desktop';
import { useUpdaterState } from '../lib/updater';

/** 全局更新提示条：下载完成待安装或检查失败时出现，可忽略。 */
export const UpdateBanner: React.FC = () => {
  const state = useUpdaterState();
  const bridge = desktopBridge();
  const [dismissed, setDismissed] = useState<string | null>(null);

  const key =
    state?.phase === 'downloaded'
      ? `downloaded:${state.latestVersion ?? ''}`
      : state?.phase === 'error'
        ? `error:${state.checkedAt ?? 0}:${state.error ?? ''}`
        : null;
  if (!state || !key || key === dismissed || !bridge?.updater) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-9 shrink-0 flex-wrap items-center justify-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-dense text-[var(--text-secondary)]"
    >
      {state.phase === 'downloaded' ? (
        <>
          <span className="text-[var(--text-primary)]">新版本 v{state.latestVersion ?? ''} 已下载</span>
          <Button variant="primary" size="sm" onClick={() => void bridge.updater?.install()}>
            {state.installKind === 'deb' || state.installKind === 'pacman' ? '立即安装' : '立即重启安装'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDismissed(key)}>
            稍后
          </Button>
        </>
      ) : (
        <>
          <span className="text-[var(--text-primary)]">检查更新失败</span>
          <Button variant="secondary" size="sm" onClick={() => void bridge.updater?.openRelease()}>
            打开 Release 页
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDismissed(key)}>
            忽略
          </Button>
        </>
      )}
    </div>
  );
};
