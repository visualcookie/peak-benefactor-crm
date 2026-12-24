import { useState } from 'react';
import { unitOnly, weekPrice } from '../../../src/domain/rules.ts';
import type { CatalogCar, ShowroomUnit } from '../lib/api.ts';
import { money, TUNING } from '../lib/format.ts';
import { NumberField } from '../ui/fields.tsx';

/** A Sondermodell or Börse car without a free unit: it cannot be sold (no restock, no order). */
export const soldOut = (car: CatalogCar) => unitOnly(car.category) && car.units.length === 0;

/** The lowest VK of the car's free units, and whether the units differ in price ("ab"). */
export function unitPriceRange(car: CatalogCar): { from: number; varies: boolean } | null {
  if (car.units.length === 0) return null;
  const prices = car.units.map((u) => u.listPrice);
  const from = Math.min(...prices);
  return { from, varies: prices.some((p) => p !== from) };
}

/** "ab 120.000 $" when the units differ, else the one price. */
export const unitPriceText = (range: { from: number; varies: boolean }) =>
  `${range.varies ? 'ab ' : ''}${money(range.from)}`;

/** The Kennzeichen as a small plate; existing units may not have one yet. */
export function PlateTag({ plate }: { plate: string }) {
  if (!plate) return <span className="text-xs text-white/40">ohne Kennzeichen</span>;
  return (
    <span className="rounded-[3px] border border-white/15 bg-white/[0.04] px-1.5 py-px font-mono text-[11px] tracking-wider text-white/75">
      {plate}
    </span>
  );
}

/** A unit bought second-hand (Ankauf); shaped like the "Restock" tag in the sales table. */
export function AnkaufTag() {
  return <span className="rounded-full border border-sky-400/30 px-1.5 text-[10px] uppercase tracking-wider text-sky-200/80">Ankauf</span>;
}

/** Kennzeichen, Tuningstand and the Ankauf tag of a unit, in one line. */
export function UnitTags({ unit }: { unit: ShowroomUnit }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <PlateTag plate={unit.plate} />
      <span className="text-xs text-white/60">{TUNING[unit.tuning]}</span>
      {unit.usedPurchase && <AnkaufTag />}
    </span>
  );
}

/**
 * The lowest margin (tenths of a percent) whose VK reaches `price` (prices round up to 1,000,
 * see weekPrice), so typing a VK gives the margin that sells at it; null without an EK.
 */
export function marginFor(costPrice: number, price: number): number | null {
  if (costPrice <= 0) return null;
  const exact = Math.floor(((price - costPrice) * 1000) / costPrice);
  return weekPrice(costPrice, exact) < price ? exact + 1 : exact;
}

/**
 * Marge in percent and VK of a unit, kept in step (like Rabatt and Verkaufspreis in the sale form):
 * typing the margin sets the VK, typing a VK shows the margin it means. The VK snaps to the price the
 * margin gives (rounded up to 1,000) when the field is left. `margin` is in percent as typed (22.5).
 */
export function MarginPriceFields({ costPrice, margin, onMarginChange, error }: {
  costPrice: number | null; margin: number | null; onMarginChange: (margin: number | null) => void; error?: string;
}) {
  // A VK being typed; undefined = show the VK of the margin.
  const [typed, setTyped] = useState<number | null | undefined>(undefined);
  const computed = costPrice !== null && margin !== null ? weekPrice(Math.round(costPrice), Math.round(margin * 10)) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <NumberField label="Marge" value={margin} min={0} max={1000} step={0.1}
          format={{ maximumFractionDigits: 1 }} suffix="%" name="unitMargin" required error={error}
          onValueChange={(v) => { setTyped(undefined); onMarginChange(v); }} />
        <NumberField label="VK" value={typed === undefined ? computed : typed} min={0} step={1000} suffix="$" name="unitPrice"
          onValueChange={(v) => {
            setTyped(v);
            const tenths = v === null || costPrice === null ? null : marginFor(Math.round(costPrice), v);
            onMarginChange(tenths === null ? null : tenths / 10);
          }}
          onValueCommitted={() => setTyped(undefined)} />
      </div>
      <p className="text-xs text-white/45">EK + Marge, aufgerundet auf 1.000 $</p>
    </div>
  );
}
