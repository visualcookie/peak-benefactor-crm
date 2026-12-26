import { Field } from '@base-ui/react/field';
import { NumberField as BaseNumberField } from '@base-ui/react/number-field';
import { Select as BaseSelect } from '@base-ui/react/select';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import { CheckIcon, ChevronDownIcon, SearchIcon } from './icons.ts';
import { input, label as labelClass } from './styles.ts';

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  className?: string;
}

/** Label, hint and error around any control (Base UI Field). */
export function Wrapper({ label, error, hint, className = '', children }: FieldProps & { children: ReactNode }) {
  return (
    <Field.Root invalid={Boolean(error)} className={`flex flex-col gap-1.5 ${className}`}>
      <Field.Label className={labelClass}>{label}</Field.Label>
      {children}
      {hint && !error && <Field.Description className="text-xs text-white/45">{hint}</Field.Description>}
      {error && <p className="text-xs text-red-300">{error}</p>}
    </Field.Root>
  );
}

/** Text input with label. Extra props go to the <input>. */
export function TextField({
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Wrapper label={label} error={error} hint={hint} className={className}>
      <Field.Control className={input} {...props} />
    </Wrapper>
  );
}

export function TextArea({
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Wrapper label={label} error={error} hint={hint} className={className}>
      {/* Props go to Field.Control (as in TextField), which renders a textarea and links the label. */}
      <Field.Control
        render={<textarea />}
        className={`${input} h-24 py-2`}
        {...(props as unknown as InputHTMLAttributes<HTMLInputElement>)}
      />
    </Wrapper>
  );
}

interface NumberProps extends FieldProps {
  value: number | null;
  onValueChange: (value: number | null) => void;
  /** Called on blur, Enter or a step, with the final value. */
  onValueCommitted?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  /** e.g. { maximumFractionDigits: 1 } for a percent with one decimal. */
  format?: Intl.NumberFormatOptions;
  suffix?: string;
  placeholder?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
}

/** German number input (1.000,5). Empty = null. */
export function NumberField({
  label,
  error,
  hint,
  className,
  value,
  onValueChange,
  onValueCommitted,
  min,
  max,
  step = 1,
  format,
  suffix,
  placeholder,
  name,
  required,
  disabled,
}: NumberProps) {
  return (
    <Wrapper label={label} error={error} hint={hint} className={className}>
      <BaseNumberField.Root
        value={value}
        onValueChange={(v) => onValueChange(v)}
        onValueCommitted={onValueCommitted ? (v) => onValueCommitted(v) : undefined}
        min={min}
        max={max}
        step={step}
        format={format ?? { maximumFractionDigits: 0 }}
        locale="de-DE"
        name={name}
        required={required}
        disabled={disabled}
      >
        <BaseNumberField.Group className="relative">
          <BaseNumberField.Input
            placeholder={placeholder}
            className={`${input} tabular-nums ${suffix ? 'pr-10' : ''}`}
          />
          {suffix && (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-white/40">
              {suffix}
            </span>
          )}
        </BaseNumberField.Group>
      </BaseNumberField.Root>
    </Wrapper>
  );
}

export interface Option<T extends string> {
  value: T;
  label: string;
}

export function Select<T extends string>({
  label,
  error,
  hint,
  className,
  value,
  onValueChange,
  options,
  disabled,
  placeholder,
}: FieldProps & {
  /** null shows the placeholder, for a stored value that is no longer a choice. */
  value: T | null;
  onValueChange: (value: T) => void;
  options: Option<T>[];
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Wrapper label={label} error={error} hint={hint} className={className}>
      <BaseSelect.Root
        items={options}
        value={value}
        disabled={disabled}
        onValueChange={(v) => v !== null && onValueChange(v as T)}
      >
        <BaseSelect.Trigger
          className={`${input} flex items-center justify-between text-left data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60`}
        >
          <BaseSelect.Value placeholder={<span className="text-white/35">{placeholder ?? 'Bitte wählen'}</span>} />
          <BaseSelect.Icon className="text-white/40">
            <Icon icon={ChevronDownIcon} size={14} />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
        <BaseSelect.Portal>
          <BaseSelect.Positioner sideOffset={4} className="z-50 outline-none">
            <BaseSelect.Popup className="min-w-[var(--anchor-width)] rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
              <BaseSelect.List>
                {options.map((o) => (
                  <BaseSelect.Item
                    key={o.value}
                    value={o.value}
                    className="flex cursor-default items-center gap-2 rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white"
                  >
                    <BaseSelect.ItemIndicator className="w-3 text-gold">
                      <Icon icon={CheckIcon} size={12} />
                    </BaseSelect.ItemIndicator>
                    <BaseSelect.ItemText>{o.label}</BaseSelect.ItemText>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
    </Wrapper>
  );
}

/** Magnifier at the left of a search input that has `pl-9`. */
export function SearchMark() {
  return <Icon icon={SearchIcon} className="pointer-events-none absolute inset-y-0 left-3 my-auto text-white/35" />;
}

/** Search box without a label, for list headers. `className` sizes the box. */
export function SearchInput({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={`relative ${className}`}>
      <SearchMark />
      <input type="search" placeholder="Suchen…" {...props} className={`${input} pl-9`} />
    </div>
  );
}
