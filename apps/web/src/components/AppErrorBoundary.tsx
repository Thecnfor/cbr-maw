import { AlertTriangle, RotateCcw } from 'lucide-react';
import React from 'react';
import { SituationSpecularButton } from './SituationSpecularButton';

/**
 * 渲染期兜底。路由层的 404 / 加载失败由 TanStack Router 的 errorComponent 处理，
 * 这里只负责"组件树整个炸掉"时不让用户看到白屏。
 */
interface State {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // 本地优先应用没有远端上报，至少保证控制台能看到完整栈。
    console.error('[cbr] 渲染失败', error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center gap-4 bg-[var(--surface-sunken)] px-8 text-center">
        <AlertTriangle className="size-8 text-[var(--warn-ink)]" strokeWidth={1.5} />
        <div>
          <h1 className="text-subtitle font-semibold text-[var(--text-primary)]">界面遇到未处理的错误</h1>
          <p className="mt-2 max-w-[60ch] text-dense leading-relaxed text-[var(--text-tertiary)]">
            {error.message || '未知错误'}
          </p>
        </div>
        <SituationSpecularButton variant="primary" onClick={() => window.location.reload()}>
          <RotateCcw className="size-4" strokeWidth={1.8} />
          重新加载
        </SituationSpecularButton>
      </div>
    );
  }
}
