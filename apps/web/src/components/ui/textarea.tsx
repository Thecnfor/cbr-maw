import type * as React from 'react';
import { cn } from '../../lib/utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex min-h-[76px] w-full rounded-[var(--ds-radius-panel,10px)] border border-[var(--ds-color-border-control,#d1d9e0)] bg-[var(--ds-color-surface,#ffffff)] px-3 py-2 text-[length:var(--ds-text-action-size,13px)] leading-[20px] text-[var(--ds-color-text,#1f2328)] transition-colors',
        'placeholder:text-[var(--ds-color-placeholder,#656d76)]',
        'hover:border-[var(--ds-color-accent,#0969da)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-focus-color,#0969da)]',
        'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
