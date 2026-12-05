import type { CSSProperties, Ref } from 'react';
import { cn } from '../lib/utils';
import { useUiStore } from '../store/ui';
import SpecularButton, { type SpecularButtonProps } from './SpecularButton';

export type SituationSpecularButtonVariant =
  | 'primary'
  | 'secondary'
  | 'destructive'
  | 'danger'
  | 'ghost'
  | 'outline';

export type SituationSpecularButtonSize = 'default' | 'sm' | 'md' | 'lg';

export interface SituationSpecularButtonProps
  extends Omit<
    SpecularButtonProps,
    'size' | 'tint' | 'tintOpacity' | 'textColor' | 'lineColor' | 'baseColor'
  > {
  variant?: SituationSpecularButtonVariant;
  size?: SituationSpecularButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const SIZE_CLASSES: Record<SituationSpecularButtonSize, string> = {
  default:
    'h-8 px-3 gap-1.5 text-[length:var(--ds-text-action-size,13px)] leading-[var(--ds-text-action-leading,22px)] font-[var(--ds-text-action-weight,500)] max-md:min-h-[44px] max-md:px-4',
  md: 'h-8 px-3 gap-1.5 text-[length:var(--ds-text-action-size,13px)] leading-[var(--ds-text-action-leading,22px)] font-[var(--ds-text-action-weight,500)] max-md:min-h-[44px] max-md:px-4',
  sm: 'h-7 px-2.5 gap-1.5 text-[12px] leading-[18px] font-medium max-md:min-h-[44px] max-md:px-3.5',
  lg: 'h-10 px-4 gap-2 text-[14px] leading-[22px] font-medium',
};

interface PaletteSpec {
  tint: string;
  tintOpacity: number;
  textColor: string;
  lineColor: string;
  baseColor: string;
  defaultIdle: number;
  defaultIntensity: number;
  defaultGlow: number;
  shadow: string;
}

function resolvePalette(variant: SituationSpecularButtonVariant, isDark: boolean): PaletteSpec {
  if (variant === 'primary') {
    return isDark
      ? {
          tint: '#238636',
          tintOpacity: 0.96,
          textColor: '#ffffff',
          lineColor: '#4ade80',
          baseColor: '#2ea043',
          defaultIdle: 0.4,
          defaultIntensity: 1.05,
          defaultGlow: 1,
          shadow: '0 1px 2px rgb(0 0 0 / 35%)',
        }
      : {
          tint: '#1f883d',
          tintOpacity: 0.96,
          textColor: '#ffffff',
          lineColor: '#4ade80',
          baseColor: '#166534',
          defaultIdle: 0.4,
          defaultIntensity: 1.05,
          defaultGlow: 1,
          shadow: '0 1px 2px rgb(31 35 40 / 8%)',
        };
  }

  if (variant === 'destructive' || variant === 'danger') {
    return isDark
      ? {
          tint: '#da3633',
          tintOpacity: 0.92,
          textColor: '#ffffff',
          lineColor: '#ffffff',
          baseColor: '#f85149',
          defaultIdle: 0.3,
          defaultIntensity: 0.95,
          defaultGlow: 0.85,
          shadow: '0 1px 2px rgb(0 0 0 / 35%)',
        }
      : {
          tint: '#cf222e',
          tintOpacity: 0.94,
          textColor: '#ffffff',
          lineColor: '#ffffff',
          baseColor: '#a40e26',
          defaultIdle: 0.3,
          defaultIntensity: 0.95,
          defaultGlow: 0.85,
          shadow: '0 1px 2px rgb(31 35 40 / 8%)',
        };
  }

  if (variant === 'ghost') {
    return isDark
      ? {
          tint: '#ffffff',
          tintOpacity: 0.03,
          textColor: '#d4d4d8',
          lineColor: '#ffffff',
          baseColor: '#27272a',
          defaultIdle: 0.12,
          defaultIntensity: 0.78,
          defaultGlow: 0.65,
          shadow: 'none',
        }
      : {
          tint: '#1f2328',
          tintOpacity: 0.04,
          textColor: '#424a53',
          lineColor: '#ffffff',
          baseColor: '#afb8c1',
          defaultIdle: 0.12,
          defaultIntensity: 0.78,
          defaultGlow: 0.55,
          shadow: 'none',
        };
  }

  if (variant === 'outline') {
    return isDark
      ? {
          tint: '#0a0a0a',
          tintOpacity: 0.88,
          textColor: '#eaeaea',
          lineColor: '#ffffff',
          baseColor: '#52525b',
          defaultIdle: 0.2,
          defaultIntensity: 0.85,
          defaultGlow: 0.75,
          shadow: '0 1px 2px rgb(0 0 0 / 24%)',
        }
      : {
          tint: '#f6f8fa',
          tintOpacity: 0.92,
          textColor: '#424a53',
          lineColor: '#ffffff',
          baseColor: '#8c959f',
          defaultIdle: 0.18,
          defaultIntensity: 0.82,
          defaultGlow: 0.65,
          shadow: '0 1px 0 rgb(31 35 40 / 4%)',
        };
  }

  return isDark
    ? {
        tint: '#161b22',
        tintOpacity: 0.88,
        textColor: '#fafafa',
        lineColor: '#ffffff',
        baseColor: '#52525b',
        defaultIdle: 0.22,
        defaultIntensity: 0.88,
        defaultGlow: 0.8,
        shadow: '0 1px 2px rgb(0 0 0 / 28%)',
      }
    : {
        tint: '#eaeef2',
        tintOpacity: 0.94,
        textColor: '#1f2328',
        lineColor: '#ffffff',
        baseColor: '#8c959f',
        defaultIdle: 0.2,
        defaultIntensity: 0.85,
        defaultGlow: 0.7,
        shadow: '0 1px 0 rgb(31 35 40 / 4%)',
      };
}

/**
 * 全站通用的 SpecularButton 主题封装，
 * 同步 GitHub Primer / Geist 明暗双色令牌并保留单视图主操作唯一层级。
 */
export function SituationSpecularButton({
  variant = 'primary',
  size = 'default',
  loading = false,
  disabled,
  radius = 8,
  blur,
  intensity,
  idleIntensity,
  shineSize = 14,
  shineFade = 36,
  thickness = 1.15,
  glow,
  proximity = 180,
  className,
  style,
  ...rest
}: SituationSpecularButtonProps) {
  const isDark = useUiStore((s) => s.theme === 'dark');
  const palette = resolvePalette(variant, isDark);
  const isInteractivePointer = variant === 'primary' || variant === 'destructive' || variant === 'danger';

  return (
    <SpecularButton
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-slot="button"
      data-variant={variant}
      size="sm"
      radius={radius}
      blur={blur ?? (variant === 'ghost' ? 0 : isDark ? 6 : 0)}
      tint={palette.tint}
      tintOpacity={palette.tintOpacity}
      textColor={palette.textColor}
      lineColor={palette.lineColor}
      baseColor={palette.baseColor}
      intensity={intensity ?? palette.defaultIntensity}
      idleIntensity={idleIntensity ?? palette.defaultIdle}
      shineSize={shineSize}
      shineFade={shineFade}
      thickness={thickness}
      glow={glow ?? palette.defaultGlow}
      proximity={proximity}
      className={cn(
        'shrink-0 select-none whitespace-nowrap font-[family-name:var(--ds-font-ui)] active:scale-[0.985]',
        isInteractivePointer ? 'cursor-pointer' : 'cursor-default',
        variant === 'ghost' && 'hover:text-[var(--ds-color-heading,var(--text-primary))]',
        SIZE_CLASSES[size],
        className,
      )}
      style={
        {
          boxShadow: palette.shadow,
          ...style,
        } as CSSProperties
      }
    />
  );
}
