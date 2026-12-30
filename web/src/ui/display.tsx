import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import type { ReactNode } from 'react';
import { Icon, type IconType } from './Icon.tsx';
import { CheckIcon, EmptyIcon, ErrorIcon } from './icons.ts';

export type Tone = 'gold' | 'green' | 'red' | 'blue' | 'violet' | 'amber' | 'neutral';
const TONES: Record<Tone, string> = {
  gold: 'border-gold/40 bg-gold/10 text-gold',
  green: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  red: 'border-red-400/30 bg-red-400/10 text-red-300',
  blue: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  violet: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
  amber: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  neutral: 'border-white/15 bg-white/[0.04] text-white/60',
};

export function Badge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-4xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-white/50">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Loading({ text = 'Lädt …' }: { text?: string }) {
  return (
    <p className="px-2 py-10 text-center text-sm text-white/40" role="status">
      {text}
    </p>
  );
}

/** Nothing to show. `icon` defaults to an empty tray; pass one that fits the list. */
export function Empty({ text, icon = EmptyIcon, children }: { text: string; icon?: IconType; children?: ReactNode }) {
  return (
    <div className="rounded-[4px] border border-dashed border-white/10 px-4 py-10 text-center text-sm text-white/45">
      <Icon icon={icon} size={22} className="mx-auto mb-3 block text-white/25" />
      {text}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function ErrorState({ text }: { text: string }) {
  return (
    <p
      className="flex items-start gap-2.5 rounded-[4px] border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
      role="alert"
    >
      <Icon icon={ErrorIcon} size={20} className="text-red-300/70" />
      <span>{text}</span>
    </p>
  );
}

/** 16:9 car picture, or a placeholder with the maker's name. */
export function CarImage({
  car,
  className = '',
}: {
  car: { imageUrl: string | null; name: string; maker: string };
  className?: string;
}) {
  if (car.imageUrl) {
    return (
      <img
        src={car.imageUrl}
        alt={car.name}
        loading="lazy"
        draggable={false}
        className={`aspect-video w-full object-cover ${className}`}
      />
    );
  }
  return (
    <div
      className={`@container flex aspect-video w-full flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-white/[0.06] to-white/[0.01] ${className}`}
    >
      <span className="max-w-full truncate px-1 font-display text-[clamp(0.6rem,12cqw,1.125rem)] text-white/40">
        {car.maker}
      </span>
      <span className="text-[clamp(0.4rem,6cqw,0.625rem)] uppercase tracking-[0.2em] text-white/25">Bild folgt</span>
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/** One-of-many filter (not navigation). */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  label,
}: {
  value: T;
  onValueChange: (v: T) => void;
  options: SegmentOption<T>[];
  label: string;
}) {
  return (
    <ToggleGroup
      value={[value]}
      onValueChange={(v) => v[0] && onValueChange(v[0] as T)}
      aria-label={label}
      className="inline-flex flex-wrap gap-1 rounded-full border border-white/10 bg-black/30 p-1"
    >
      {options.map((o) => (
        <Toggle
          key={o.value}
          value={o.value}
          className="rounded-full px-3 py-1.5 text-xs text-white/60 transition hover:text-white data-[pressed]:bg-gold data-[pressed]:font-semibold data-[pressed]:text-ink"
        >
          {o.label}
          {o.count !== undefined && <span className="ml-1.5 opacity-60">{o.count}</span>}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

export function Checkbox({
  checked,
  onCheckedChange,
  children,
  name,
}: {
  checked: boolean;
  onCheckedChange: (c: boolean) => void;
  children: ReactNode;
  name?: string;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI control inside the label is the input
    <label className="flex cursor-pointer items-center gap-2.5 text-sm text-white/80">
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={(c) => onCheckedChange(c)}
        name={name}
        className="flex size-[18px] items-center justify-center rounded-[3px] border border-white/25 bg-black/30 data-[checked]:border-gold data-[checked]:bg-gold"
      >
        <BaseCheckbox.Indicator className="text-ink">
          <Icon icon={CheckIcon} size={14} />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      {children}
    </label>
  );
}

/**
 * The picture in a table row: always 80 × 45 px. A width in percent (CarImage's w-full) would let the table squeeze
 * it away on a narrow window; the fixed box keeps it.
 */
export function CarThumbnail({ car }: { car: { imageUrl: string | null; name: string; maker: string } }) {
  return (
    <div className="w-20 shrink-0 overflow-hidden rounded-[3px]">
      <CarImage car={car} />
    </div>
  );
}

/** Next to the name of a member management deleted (their sales stay). */
export function DeletedBadge() {
  return (
    <Badge tone="red" className="ml-2 align-middle">
      Gelöscht
    </Badge>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  children,
}: {
  checked: boolean;
  onCheckedChange: (c: boolean) => void;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI control inside the label is the input
    <label className="flex cursor-pointer items-center gap-3 text-sm text-white/80">
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={(c) => onCheckedChange(c)}
        className="inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-white/20 bg-white/10 p-px transition data-[checked]:border-gold data-[checked]:bg-gold/80"
      >
        {/* Track 36 × 20 px with a 1 px border and 1 px padding: the 16 px thumb moves 16 px. */}
        <BaseSwitch.Thumb className="block size-4 rounded-full bg-white shadow transition-transform data-[checked]:translate-x-4" />
      </BaseSwitch.Root>
      {children}
    </label>
  );
}

/** A grey bar standing in for text while it loads (give it a height and width). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-[3px] bg-white/[0.07] ${className}`} />;
}

/** A number with a label, for page summaries. */
export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-[4px] border border-white/10 bg-white/[0.025] px-5 py-4">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/45">{label}</p>
      <p className="mt-2 font-display text-3xl text-white tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-white/40">{hint}</p>}
    </div>
  );
}
