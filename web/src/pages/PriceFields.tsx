import { DISCOUNT_APPROVAL_FROM, discountedPrice, discountPercent } from '../../../src/domain/rules.ts';
import { money } from '../lib/format.ts';
import { NumberField } from '../ui/fields.tsx';

/**
 * Rabatt in percent and Verkaufspreis, kept in step: typing the percent sets the price, editing the
 * price by hand shows the percent it means. Used by the sale form and when asking again after a rejection.
 */
export function PriceFields({
  base,
  price,
  discount,
  onChange,
  error,
  management,
}: {
  base: number;
  price: number | null;
  discount: number | null;
  onChange: (price: number | null, discount: number | null) => void;
  error?: string;
  management: boolean;
}) {
  const discounted = price !== null && price <= base * (1 - DISCOUNT_APPROVAL_FROM);
  return (
    <div>
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <NumberField
          label="Rabatt"
          value={discount}
          min={0}
          max={100}
          step={1}
          format={{ maximumFractionDigits: 1 }}
          suffix="%"
          name="discount"
          onValueChange={(v) => onChange(discountedPrice(base, v ?? 0), v)}
        />
        <NumberField
          label="Verkaufspreis"
          value={price}
          min={0}
          step={1000}
          suffix="$"
          name="salePrice"
          required
          error={error}
          onValueChange={(v) => onChange(v, v === null ? null : discountPercent(base, v))}
        />
      </div>
      <p className="mt-1.5 text-xs text-white/45">
        Ausgangspreis {money(base)}
        {price !== null && price > base && ' · über Ausgangspreis'}
        {!management && !discounted && ` · ab ${DISCOUNT_APPROVAL_FROM * 100} % Rabatt mit Freigabe der Leitung`}
      </p>
    </div>
  );
}
