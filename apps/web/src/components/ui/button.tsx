import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--ds-radius-button,8px)] font-[family-name:var(--ds-font-ui)] text-[length:var(--ds-text-action-size,13px)] leading-[var(--ds-text-action-leading,22px)] font-[var(--ds-text-action-weight,500)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-focus-color,var(--ring))] disabled:pointer-events-none disabled:opacity-50 active:scale-[0.985]',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--ds-color-cta-border,rgb(31_35_40/15%))] bg-[var(--ds-color-cta,#1f883d)] text-white shadow-[0_1px_0_rgb(31_35_40/4%)] hover:bg-[var(--ds-color-cta-hover,#1a7f37)]',
        secondary:
          'border border-[var(--ds-color-border-control,#d1d9e0)] bg-[var(--ds-color-canvas,#f6f8fa)] text-[var(--ds-color-heading,#1f2328)] shadow-[0_1px_0_rgb(31_35_40/4%)] hover:bg-[var(--ds-color-selected-bg,#eaeef2)]',
        outline:
          'border border-[var(--ds-color-border-control,#d1d9e0)] bg-[var(--ds-color-surface,#ffffff)] text-[var(--ds-color-text-secondary,#424a53)] shadow-[0_1px_0_rgb(31_35_40/4%)] hover:bg-[var(--ds-color-canvas,#f6f8fa)] hover:text-[var(--ds-color-heading,#1f2328)]',
        ghost:
          'text-[var(--ds-color-text-secondary,#424a53)] hover:bg-[var(--ds-color-selected-bg,#eaeef2)] hover:text-[var(--ds-color-heading,#1f2328)]',
        destructive:
          'border border-[var(--ds-color-cta-border,rgb(31_35_40/15%))] bg-[var(--ds-color-danger-emphasis,var(--ds-color-badge-danger,#cf222e))] text-white shadow-[0_1px_0_rgb(31_35_40/4%)] hover:bg-[#a40e26]',
        link: 'h-auto px-0 text-[var(--ds-color-accent,#0969da)] underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-8 px-3 max-md:min-h-[44px] max-md:px-4',
        sm: 'h-7 px-2.5 text-[12px] max-md:min-h-[44px] max-md:px-3.5',
        xs: 'h-6 px-2 text-[12px] max-md:min-h-[36px]',
        lg: 'h-10 px-4',
        icon: 'size-8 max-md:size-[44px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  type = 'button',
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      {...(asChild ? {} : { type })}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
