import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconType } from './Icon.tsx';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-gold text-ink hover:bg-gold-strong font-semibold',
  outline: 'border border-white/15 text-white/85 hover:border-white/35 hover:text-white',
  ghost: 'text-white/70 hover:bg-white/[0.06] hover:text-white',
  danger: 'border border-red-400/40 text-red-300 hover:bg-red-500/10 hover:border-red-400/70',
};
const SIZES: Record<Size, string> = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm' };
/** Square buttons with only an icon. */
const ICON_ONLY: Record<Size, string> = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm' };
/** Icon size that goes with each button size (also for links styled with buttonClass). */
export const BUTTON_ICON: Record<Size, number> = { sm: 14, md: 16 };

export function buttonClass(variant: Variant = 'primary', size: Size = 'md', extra = '', iconOnly = false) {
  return (
    `inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap transition select-none ` +
    `disabled:pointer-events-none disabled:opacity-40 ${VARIANTS[variant]} ${(iconOnly ? ICON_ONLY : SIZES)[size]} ${extra}`
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  /** Drawn before the text. */
  icon?: IconType;
} & (
    | { iconOnly?: false }
    /** Only the icon, in a square button; the label is read out and shown as a tooltip. */
    | { iconOnly: true; icon: IconType; 'aria-label': string }
  );

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  icon,
  iconOnly = false,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className, iconOnly)}
      title={iconOnly ? props['aria-label'] : undefined}
      {...props}
    >
      {icon && <Icon icon={icon} size={BUTTON_ICON[size]} />}
      {!iconOnly && children}
    </button>
  );
}
