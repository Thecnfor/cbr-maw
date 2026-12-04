import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-[family-name:var(--ds-font-ui)] text-[length:var(--ds-text-meta-size,12px)] leading-[var(--ds-text-meta-leading,18px)] font-[var(--ds-text-meta-weight,500)] transition-colors',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-[var(--ds-color-accent-subtle,#ddf4ff)] text-[var(--ds-color-accent,#0969da)]',
        secondary:
          'border-[var(--ds-color-border-subtle,#d8dee4)] bg-[var(--ds-color-canvas,#f6f8fa)] text-[var(--ds-color-text-secondary,#424a53)]',
        outline:
          'border-[var(--ds-color-border-control,#d1d9e0)] bg-[var(--ds-color-surface,#ffffff)] text-[var(--ds-color-text-secondary,#424a53)]',
        green:
          'border-transparent bg-[var(--ds-color-badge-green-bg,#dafbe1)] text-[var(--ds-color-badge-green,#1a7f37)]',
        purple:
          'border-transparent bg-[var(--ds-color-badge-purple-bg,#fbefff)] text-[var(--ds-color-badge-purple,#8250df)]',
        orange:
          'border-transparent bg-[var(--ds-color-badge-orange-bg,#fff1e5)] text-[var(--ds-color-badge-orange,#bc4c00)]',
        destructive:
          'border-transparent bg-[var(--ds-color-badge-danger-bg,#ffebe9)] text-[var(--ds-color-badge-danger,#cf222e)]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';
  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
