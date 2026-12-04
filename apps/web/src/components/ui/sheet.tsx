import { X } from 'lucide-react';
import { Dialog as SheetPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../lib/utils';

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-[rgb(31_35_40/32%)] backdrop-blur-[1px]',
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = 'right',
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left';
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          'fixed z-50 flex flex-col bg-[var(--ds-color-surface,#ffffff)] text-[var(--ds-color-text,#1f2328)] shadow-[0_12px_40px_rgb(31_35_40/14%)] outline-none transition ease-in-out',
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:duration-300',
          side === 'right' &&
            'inset-y-0 right-0 h-dvh w-[min(540px,94vw)] border-l border-[var(--ds-color-border-control,#d1d9e0)] data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right max-md:w-screen',
          side === 'left' &&
            'inset-y-0 left-0 h-dvh w-[min(540px,94vw)] border-r border-[var(--ds-color-border-control,#d1d9e0)] data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left',
          className,
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.Close
          aria-label="关闭抽屉"
          className="absolute top-4 right-4 inline-flex size-8 cursor-pointer items-center justify-center rounded-[var(--ds-radius-button,8px)] border border-[var(--ds-color-border-subtle,#d8dee4)] bg-[var(--ds-color-surface,#ffffff)] text-[var(--ds-color-text-muted,#59636e)] transition-colors hover:bg-[var(--ds-color-selected-bg,#eaeef2)] hover:text-[var(--ds-color-heading,#1f2328)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-focus-color,#0969da)] max-md:size-[44px]"
        >
          <X className="size-4" />
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn(
        'flex shrink-0 flex-col justify-center gap-1 border-b border-[var(--ds-color-border-subtle,#ededf3)] px-5 py-3 pr-14',
        className,
      )}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        'mt-auto flex shrink-0 items-center justify-between gap-2 border-t border-[var(--ds-color-border-subtle,#ededf3)] bg-[var(--ds-color-canvas,#f6f6fc)] px-5 py-2.5',
        className,
      )}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        'font-[family-name:var(--ds-font-ui)] text-[16px] leading-6 font-semibold text-[var(--ds-color-heading,#0b0b0f)]',
        className,
      )}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-[12px] leading-[18px] text-[var(--ds-color-text-muted,#6b6b80)]', className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
};
