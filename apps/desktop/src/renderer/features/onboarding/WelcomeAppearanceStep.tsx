import type { MarketColorConvention } from '@cbr-maw/contracts';
import { formatSignedChange, Select } from '@cbr-maw/design-system';
import { Check, TrendingDown, TrendingUp } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type React from 'react';
import type { ThemePreference } from '../../store/ui';

interface WelcomeAppearanceStepProps {
  themePreference: ThemePreference;
  onSelectTheme: (pref: ThemePreference) => void;
  colorConvention: MarketColorConvention;
  onSelectConvention: (c: MarketColorConvention) => void;
}

const THEME_OPTIONS: ReadonlyArray<{ id: ThemePreference; label: string }> = [
  { id: 'dark', label: '暗色' },
  { id: 'light', label: '浅色' },
  { id: 'system', label: '跟随系统' },
];

const CONVENTION_OPTIONS: ReadonlyArray<{
  value: MarketColorConvention;
  label: string;
  hint: string;
}> = [
  { value: 'cn', label: '红涨绿跌', hint: '中国惯例' },
  { value: 'intl', label: '绿涨红跌', hint: '国际惯例' },
  { value: 'mono', label: '单色', hint: '无障碍' },
];

/** 主题缩略窗格：由 tokens.css 的 `[data-theme-preview]` 驱动。 */
const MiniWorkspaceWindow: React.FC<{ previewTheme: 'dark' | 'light' }> = ({ previewTheme }) => (
  <div
    data-theme-preview={previewTheme}
    className="flex h-full w-full overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface-sunken)] text-[var(--text-primary)]"
  >
    <div className="flex w-[27%] shrink-0 flex-col gap-1.5 border-r border-[var(--border-subtle)] bg-[var(--surface-base)] p-2">
      <div className="h-1.5 w-8 rounded-full bg-[var(--border-strong)]" />
      <div className="mt-1 h-1 w-10 rounded-full bg-[var(--border-default)]" />
      <div className="h-1 w-8 rounded-full bg-[var(--border-default)]" />
      <div className="h-1 w-9 rounded-full bg-[var(--border-subtle)]" />
    </div>

    <div className="flex min-w-0 flex-1 flex-col justify-between bg-[var(--surface-inset)] p-2">
      <div className="flex items-center justify-end gap-1">
        <span className="size-1.5 rounded-full bg-[var(--ok-solid)]" />
        <span className="size-1.5 rounded-full bg-[var(--info-solid)]" />
        <span className="size-1.5 rounded-full bg-[var(--border-strong)]" />
      </div>

      <svg viewBox="0 0 80 22" fill="none" className="h-5 w-full opacity-85" aria-hidden>
        <path
          d="M2 18 L16 14 L28 16 L42 9 L56 11 L78 4"
          stroke="var(--info-solid)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <span className="h-1 w-6 rounded-full bg-[var(--role-regulator-ink)]" />
          <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
        </div>
        <div className="flex items-center gap-1">
          <span className="h-1 w-7 rounded-full bg-[var(--role-institution-ink)]" />
          <span className="h-1 w-5 rounded-full bg-[var(--ok-solid)]" />
        </div>
        <div className="flex items-center gap-1">
          <span className="h-1 w-8 rounded-full bg-[var(--role-investor-ink)]" />
          <span className="h-1 w-4 rounded-full bg-[var(--warn-solid)]" />
        </div>
      </div>
    </div>
  </div>
);

const ThemePreviewCard: React.FC<{
  id: ThemePreference;
  label: string;
  selected: boolean;
  onSelect: () => void;
}> = ({ id, label, selected, onSelect }) => {
  const reduce = useReducedMotion();
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`group relative flex flex-col overflow-hidden rounded-lg border text-left transition-[border-color,background-color] duration-[var(--dur-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
        selected
          ? 'border-[var(--accent-primary)] bg-[var(--surface-elevated)]'
          : 'border-[var(--border-default)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)]'
      }`}
    >
      {selected && !reduce ? (
        <motion.span
          layoutId="welcome-theme-ring"
          aria-hidden
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-inset ring-[var(--accent-primary)]"
        />
      ) : null}

      <div className="aspect-[16/10] w-full p-2 pb-1.5">
        {id === 'system' ? (
          <div className="relative h-full w-full overflow-hidden rounded-md border border-[var(--border-subtle)]">
            <div className="absolute inset-0 [clip-path:inset(0_50%_0_0)]">
              <MiniWorkspaceWindow previewTheme="dark" />
            </div>
            <div className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
              <MiniWorkspaceWindow previewTheme="light" />
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--border-strong)]"
            />
          </div>
        ) : (
          <MiniWorkspaceWindow previewTheme={id} />
        )}
      </div>

      <div
        className={`flex items-center justify-between px-3 py-2 text-dense font-medium transition-colors duration-[var(--dur-fast)] ${
          selected
            ? 'bg-[var(--accent-primary)] text-[var(--accent-ink)]'
            : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
        }`}
      >
        <span>{label}</span>
        {selected ? <Check className="size-3.5 shrink-0" strokeWidth={2.2} aria-hidden /> : null}
      </div>
    </button>
  );
};

/** 涨跌样例：趋势图标 + 数字，红绿随约定切换，与下拉选项共用。 */
const ConventionSample: React.FC<{ convention: MarketColorConvention }> = ({ convention }) => {
  const up = formatSignedChange(2.4, convention, '%');
  const down = formatSignedChange(-1.15, convention, '%');
  return (
    <span className="flex items-center gap-2.5 font-mono-code text-meta tabular-nums">
      <span className={`flex items-center gap-1 ${up.colorClass}`}>
        <TrendingUp className="size-3 shrink-0" strokeWidth={1.8} aria-hidden />
        {up.text.replace(/^[▲▼—]\s*/, '')}
      </span>
      <span className={`flex items-center gap-1 ${down.colorClass}`}>
        <TrendingDown className="size-3 shrink-0" strokeWidth={1.8} aria-hidden />
        {down.text.replace(/^[▲▼—]\s*/, '')}
      </span>
    </span>
  );
};

export const WelcomeAppearanceStep: React.FC<WelcomeAppearanceStepProps> = ({
  themePreference,
  onSelectTheme,
  colorConvention,
  onSelectConvention,
}) => (
  <div className="@container w-full text-left">
    <fieldset aria-label="外观主题" className="m-0 border-0 p-0">
      <div className="mb-2.5 text-meta text-[var(--text-tertiary)]">主题</div>
      <div className="grid w-full grid-cols-1 gap-3 @lg:grid-cols-3 @lg:gap-4">
        {THEME_OPTIONS.map((opt) => (
          <ThemePreviewCard
            key={opt.id}
            id={opt.id}
            label={opt.label}
            selected={themePreference === opt.id}
            onSelect={() => onSelectTheme(opt.id)}
          />
        ))}
      </div>
    </fieldset>

    <fieldset aria-label="涨跌配色" className="m-0 mt-6 border-0 p-0 @lg:mt-10">
      <div className="mb-2 text-meta text-[var(--text-tertiary)]">涨跌配色</div>
      <div className="flex justify-center">
        <Select
          value={colorConvention}
          onValueChange={(v) => onSelectConvention(v as MarketColorConvention)}
          ariaLabel="选择涨跌配色"
          className="h-9"
          options={CONVENTION_OPTIONS.map((opt) => ({
            ...opt,
            preview: <ConventionSample convention={opt.value} />,
          }))}
          preview={<ConventionSample convention={colorConvention} />}
        />
      </div>
    </fieldset>
  </div>
);
