import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-gold text-ink hover:bg-gold-strong font-semibold',
  outline: 'border border-white/15 text-white/85 hover:border-white/35 hover:text-white',
  ghost: 'text-white/70 hover:bg-white/[0.06] hover:text-white',
  danger: 'border border-red-400/40 text-red-300 hover:bg-red-500/10 hover:border-red-400/70',
};
const SIZES: Record<Size, string> = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm' };

export function buttonClass(variant: Variant = 'primary', size: Size = 'md', extra = '') {
  return (
    `inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap transition select-none ` +
    `disabled:pointer-events-none disabled:opacity-40 ${VARIANTS[variant]} ${SIZES[size]} ${extra}`
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}
