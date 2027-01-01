import type { AuthSessionState } from '@cbr-maw/contracts';
import { Alert, Button, Select, Spinner } from '@cbr-maw/design-system';
import { LogIn, LogOut } from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { desktopBridge } from '../../lib/desktop';
import { authErrorHint, workspaceRoleLabel } from '../../lib/labels';

export const AuthSettings: React.FC = () => {
  const auth = desktopBridge()?.auth;
  const [state, setState] = useState<AuthSessionState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!auth) return;
    let active = true;
    void auth.getState().then((next) => {
      if (active) setState(next);
    });
    const unsubscribe = auth.subscribe((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [auth]);

  if (!auth) return null;

  const run = async (action: 'login' | 'logout') => {
    setBusy(true);
    try {
      const next = await auth[action]();
      if (next) setState(next);
    } finally {
      setBusy(false);
    }
  };

  const signedIn = state?.status === 'ready' && state.workspace;

  return (
    <section className="space-y-2">
      <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
        统一账号与空间
      </h3>
      <div className="rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)] px-4 py-3.5">
        <div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
          <div className="min-w-0">
            <div className="text-dense font-medium text-[var(--text-primary)]">
              {signedIn
                ? state.user?.displayName || state.user?.email || state.user?.id
                : '使用 rak 统一账号登录'}
            </div>
            <div className="mt-0.5 text-meta text-[var(--text-tertiary)]">
              {signedIn
                ? `当前空间：${state.workspace?.name} · ${workspaceRoleLabel(state.workspace?.role)}`
                : state?.status === 'authenticating'
                  ? '请在系统浏览器完成登录…'
                  : state?.status === 'expired'
                    ? '登录已过期，请重新登录。'
                    : '登录后按当前空间校验 CBR 产品权限；不会在桌面保存账号密码。'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {state?.status === 'authenticating' || busy ? <Spinner className="size-3.5" /> : null}
            {signedIn ? (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run('logout')}>
                <LogOut className="size-3.5" strokeWidth={1.6} />
                退出
              </Button>
            ) : (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run('login')}>
                <LogIn className="size-3.5" strokeWidth={1.6} />
                统一登录
              </Button>
            )}
          </div>
        </div>

        {signedIn && state?.workspace && state.workspaces.length > 1 ? (
          <div className="mt-3 max-w-sm">
            <Select
              ariaLabel="当前研究空间"
              value={state.workspace.id}
              size="sm"
              options={state.workspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
                hint: workspace.type === 'personal' ? '个人空间' : '团队空间',
              }))}
              onValueChange={async (workspaceId) => {
                setBusy(true);
                try {
                  const next = await auth.selectWorkspace(workspaceId);
                  if (next) setState(next);
                } finally {
                  setBusy(false);
                }
              }}
            />
          </div>
        ) : null}

        {state?.status === 'error' && state.error ? (
          <div className="mt-3">
            <Alert tone="danger">{authErrorHint(state.error)}</Alert>
          </div>
        ) : null}
      </div>
    </section>
  );
};
