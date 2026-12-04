import type * as React from 'react';
import { cn } from '../../lib/utils';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        'animate-pulse rounded-[var(--ds-radius-panel,12px)] bg-[var(--ds-color-selected-bg,#ebebf5)]',
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
