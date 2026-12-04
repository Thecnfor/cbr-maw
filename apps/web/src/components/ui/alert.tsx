import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils';

const alertVariants = cva(
  'relative flex w-full items-center gap-3 rounded-[var(--ds-radius-panel,10px)] border px-3 py-2 text-[length:var(--ds-text-action-size,13px)] leading-[var(--ds-text-action-leading,22px)] shadow-[var(--ds-shadow-subtle,0_1px_3px_rgb(31_35_40/4%))]',
  {
    variants: {
      variant: {
        default:
          'border-[var(--ds-color-border-control,#d1d9e0)] bg-[var(--ds-color-canvas,#f6f8fa)] text-[var(--ds-color-text,#1f2328)]',
        warning:
          'border-[var(--ds-color-badge-orange-border,rgb(188_76_0/28%))] bg-[var(--ds-color-badge-orange-bg,#fff1e5)] text-[var(--ds-color-heading,#1f2328)]',
        purple:
          'border-[var(--ds-color-badge-purple-border,rgb(130_80_223/28%))] bg-[var(--ds-color-badge-purple-bg,#fbefff)] text-[var(--ds-color-heading,#1f2328)]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div data-slot="alert" role="alert" className={cn(alertVariants({ variant }), className)} {...props} />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-title"
      className={cn('font-medium tracking-tight text-[var(--ds-color-heading,#0b0b0f)]', className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('text-[12px] text-[var(--ds-color-text-muted,#6b6b80)]', className)}
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle };
