import type { AblationFlags } from '@cbr-maw/contracts';
import { Button, Popover, PopoverContent, PopoverTrigger, Select, Switch } from '@cbr-maw/design-system';
import { SlidersHorizontal } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';

interface AblationPopoverProps {
  flags: Partial<AblationFlags>;
  onChange: (patch: Partial<AblationFlags>) => void;
}

const MODULE_SWITCHES: Array<{ key: keyof AblationFlags; label: string }> = [
  { key: 'enable_mi_memory', label: '历史记忆检索' },
  { key: 'enable_llr_reflection', label: '短中长期归因' },
  { key: 'enable_hlr_reflection', label: '历史复盘' },
  { key: 'enable_cross_validation', label: '交叉核验' },
  { key: 'enable_conflict_resolution', label: '分歧协调' },
  { key: 'enable_regulatory_feedback', label: '监管反馈' },
];

const AUTONOMY_OPTIONS = [
  { value: 'autonomous', label: '自主查证' },
  { value: 'guided', label: '人工引导' },
  { value: 'strict_paper', label: '标准流程' },
];

const HITL_OPTIONS = [
  { value: 'on_conflict_or_error', label: '分歧或异常时暂停' },
  { value: 'every_stage', label: '每步暂停' },
  { value: 'off', label: '全自动' },
];

export const AblationPopover: React.FC<AblationPopoverProps> = ({ flags, onChange }) => {
  const [open, setOpen] = useState(false);
  const isOn = (key: keyof AblationFlags) => flags[key] !== false;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm">
          <SlidersHorizontal className="size-3.5" />
          分析选项
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="w-[264px] p-3">
        <div className="mb-2 text-dense font-semibold text-[var(--text-primary)]">分析范围</div>

        <div className="mb-2.5 space-y-1">
          <span className="block text-meta text-[var(--text-tertiary)]">分析方式</span>
          <Select
            size="sm"
            ariaLabel="分析方式"
            value={flags.autonomy ?? 'autonomous'}
            options={AUTONOMY_OPTIONS}
            onValueChange={(value) => onChange({ autonomy: value as AblationFlags['autonomy'] })}
          />
        </div>

        <div className="mb-2.5 space-y-1">
          <span className="block text-meta text-[var(--text-tertiary)]">人工确认</span>
          <Select
            size="sm"
            ariaLabel="人工确认"
            value={flags.hitl_policy ?? 'on_conflict_or_error'}
            options={HITL_OPTIONS}
            onValueChange={(value) => onChange({ hitl_policy: value as AblationFlags['hitl_policy'] })}
          />
        </div>

        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          {MODULE_SWITCHES.map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-2 text-meta">
              <span className="text-[var(--text-secondary)]">{item.label}</span>
              <Switch
                checked={isOn(item.key)}
                onCheckedChange={(checked) => onChange({ [item.key]: checked })}
                label={item.label}
              />
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
};
