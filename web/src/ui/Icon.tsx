import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';

export type IconType = IconSvgElement;

/**
 * A Hugeicons icon in the text colour. Without `label` it is decoration (hidden from screen readers);
 * with `label` it stands for that word.
 */
export function Icon({
  icon,
  size = 16,
  className = '',
  label,
}: {
  icon: IconType;
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <HugeiconsIcon
      icon={icon}
      size={size}
      strokeWidth={1.5}
      color="currentColor"
      className={`shrink-0 ${className}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    />
  );
}
