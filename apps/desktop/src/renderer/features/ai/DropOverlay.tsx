import { FilePlus2 } from 'lucide-react';
import type React from 'react';

export const DropOverlay: React.FC<{ visible: boolean }> = ({ visible }) => {
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-2 z-[var(--z-modal)] flex items-center justify-center rounded-xl border border-dashed border-[var(--accent-primary)] bg-[var(--surface-overlay)]/92 shadow-[var(--shadow-e2)]"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex size-10 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
          <FilePlus2 className="size-5" strokeWidth={1.5} />
        </span>
        <span className="text-body font-medium text-[var(--text-primary)]">松开即可添加附件</span>
        <span className="text-meta text-[var(--text-tertiary)]">先暂存到输入框，发送后再读取和入库</span>
      </div>
    </div>
  );
};
