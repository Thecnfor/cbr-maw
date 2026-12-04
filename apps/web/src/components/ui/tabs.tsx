import { Tabs as TabsPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../lib/utils';

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn('flex flex-col', className)} {...props} />;
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'inline-flex items-center justify-center rounded-[var(--ds-radius-button,8px)] border border-[var(--ds-color-border-subtle,#d8dee4)] bg-[var(--ds-color-canvas,#f6f8fa)] p-0.5 text-[var(--ds-color-text-muted,#59636e)]',
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex flex-1 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-[6px] px-2 py-0.5 font-[family-name:var(--ds-font-ui)] text-[12px] font-medium transition-all',
        'text-[var(--ds-color-text-inactive,#656d76)] hover:text-[var(--ds-color-heading,#1f2328)]',
        'data-[state=active]:bg-[var(--ds-color-surface,#ffffff)] data-[state=active]:text-[var(--ds-color-heading,#1f2328)] data-[state=active]:shadow-[0_1px_2px_rgb(31_35_40/8%)]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-focus-color,#0969da)]',
        'disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('min-h-0 flex-1 outline-none', className)}
      {...props}
    />
  );
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
