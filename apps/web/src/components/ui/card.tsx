import type * as React from 'react';
import { cn } from '../../lib/utils';

function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card"
      className={cn(
        'flex flex-col rounded-[var(--ds-radius-card,12px)] border border-[var(--ds-color-border-subtle,var(--border))] bg-card text-card-foreground shadow-[var(--ds-shadow-subtle,0_1px_3px_rgb(31_35_40/4%))]',
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn('flex items-center justify-between gap-2', className)}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <h2
      data-slot="card-title"
      className={cn(
        'font-[family-name:var(--ds-font-ui)] text-[length:var(--ds-text-section-size,16px)] leading-[var(--ds-text-section-leading,24px)] font-[var(--ds-text-section-weight,500)] tracking-[var(--ds-letter-spacing-heading,0.003em)] text-[var(--ds-color-heading,var(--card-foreground))]',
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="card-description"
      className={cn(
        'text-[length:var(--ds-text-meta-size,12px)] leading-[var(--ds-text-meta-leading,18px)] text-[var(--ds-color-text-muted,var(--muted-foreground))]',
        className,
      )}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="card-action" className={cn('flex shrink-0 items-center gap-2', className)} {...props} />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('min-h-0 flex-1', className)} {...props} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-footer"
      className={cn('flex items-center justify-between gap-2', className)}
      {...props}
    />
  );
}

export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle };
