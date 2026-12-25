import { useState } from 'react';
import { TUNINGS, unitOnly, weekPrice, type Tuning } from '../../../src/domain/rules.ts';
import type { CatalogCar, ShowroomUnit } from '../lib/api.ts';
import { money, TUNING } from '../lib/format.ts';
import { Checkbox } from '../ui/display.tsx';
import { NumberField, Select, TextField } from '../ui/fields.tsx';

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
  return (
    <span className="rounded-full border border-sky-400/30 px-1.5 text-[10px] uppercase tracking-wider text-sky-200/80">
      Ankauf
    </span>
  );
}

/** A van unit "mit Panel" (sold Nur Gewerbe); shaped like the Ankauf tag. */
export function PanelTag() {
  return (
    <span className="rounded-full border border-gold/35 px-1.5 text-[10px] uppercase tracking-wider text-gold/85">
      mit Panel
    </span>
  );
}

/** Kennzeichen, Tuningstand and the Ankauf and Panel tags of a unit, in one line. */
export function UnitTags({ unit }: { unit: ShowroomUnit }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <PlateTag plate={unit.plate} />
      <span className="text-xs text-white/60">{TUNING[unit.tuning]}</span>
      {unit.usedPurchase && <AnkaufTag />}
      {unit.panel && <PanelTag />}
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
 * Marge in percent and VK of a Börse unit (priced from its Startgebot), kept in step (like Rabatt and Verkaufspreis in the sale form):
 * typing the margin sets the VK, typing a VK shows the margin it means. The VK snaps to the price the
 * margin gives (rounded up to 1,000) when the field is left. `margin` is in percent as typed (22.5).
 */
export function MarginPriceFields({
  costPrice,
  margin,
  onMarginChange,
  error,
}: {
  costPrice: number | null;
  margin: number | null;
  onMarginChange: (margin: number | null) => void;
  error?: string;
}) {
  // A VK being typed; undefined = show the VK of the margin.
  const [typed, setTyped] = useState<number | null | undefined>(undefined);
  const computed =
    costPrice !== null && margin !== null ? weekPrice(Math.round(costPrice), Math.round(margin * 10)) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <NumberField
          label="Marge"
          value={margin}
          min={0}
          max={1000}
          step={0.1}
          format={{ maximumFractionDigits: 1 }}
          suffix="%"
          name="unitMargin"
          required
          error={error}
          onValueChange={(v) => {
            setTyped(undefined);
            onMarginChange(v);
          }}
        />
        <NumberField
          label="VK"
          value={typed === undefined ? computed : typed}
          min={0}
          step={1000}
          suffix="$"
          name="unitPrice"
          onValueChange={(v) => {
            setTyped(v);
            const tenths = v === null || costPrice === null ? null : marginFor(Math.round(costPrice), v);
            onMarginChange(tenths === null ? null : tenths / 10);
          }}
          onValueCommitted={() => setTyped(undefined)}
        />
      </div>
      <p className="text-xs text-white/45">Startgebot + Marge, aufgerundet auf 1.000 $</p>
    </div>
  );
}

const TUNING_OPTIONS = TUNINGS.map((value) => ({ value, label: TUNING[value] }));
/** Kennzeichen as stored by the API (upper case, at most 12 characters). */
const PLATE_MAX = 12;

/** The form values of a new showroom unit (Aussteller, Ankauf or Ersteigert). */
export interface UnitDraft {
  cost: number | null;
  plate: string;
  tuning: Tuning;
  usedPurchase: boolean;
  /** Vans only: the unit has the panel (sold Nur Gewerbe). */
  panel: boolean;
  /** Börse only: the unit's own margin in percent as typed (22.5). */
  margin: number | null;
}
export type UnitErrors = Partial<Record<'cost' | 'plate' | 'margin', string>>;

export function validateUnit(d: UnitDraft, exchange: boolean): UnitErrors {
  const errors: UnitErrors = {};
  // A Börse unit's purchase price is its Startgebot.
  if (d.cost === null) errors.cost = exchange ? 'Bitte das Startgebot eingeben.' : 'Bitte einen EK eingeben.';
  else if (d.cost < 0)
    errors.cost = exchange ? 'Das Startgebot darf nicht negativ sein.' : 'Der EK darf nicht negativ sein.';
  if (!d.plate.trim()) errors.plate = 'Bitte das Kennzeichen angeben.';
  if (exchange) {
    if (d.margin === null) errors.margin = 'Bitte eine Marge angeben.';
    else if (d.margin < 0) errors.margin = 'Der VK liegt unter dem Startgebot.';
    else if (d.margin > 1000) errors.margin = 'Höchstens 1.000 %.';
  }
  return errors;
}

/** The request body of POST /api/showroom for a validated draft. */
export const unitBody = (carId: number, d: UnitDraft, exchange: boolean) => ({
  carId,
  costPrice: Math.round(d.cost!),
  plate: d.plate.trim().toUpperCase(),
  tuning: d.tuning,
  margin: exchange ? Math.round(d.margin! * 10) : undefined,
  usedPurchase: d.usedPurchase,
  panel: d.panel,
});

/**
 * EK (Börse: Startgebot), Kennzeichen and Tuningstand of a new unit; Börse units add the linked Marge and VK,
 * other units show the VK `preview` the model's rules give. Vans add the "mit Panel" checkbox.
 */
export function UnitFields({
  draft,
  set,
  errors,
  exchange,
  preview,
  previewHint,
  costLabel,
  costHint,
  van = false,
}: {
  draft: UnitDraft;
  set: <K extends keyof UnitDraft>(key: K, value: UnitDraft[K]) => void;
  errors: UnitErrors;
  exchange: boolean;
  preview?: number | null;
  previewHint?: string;
  costLabel: string;
  costHint?: string;
  /** The car is a van: the unit may come "mit Panel". */
  van?: boolean;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <NumberField
          label={costLabel}
          value={draft.cost}
          onValueChange={(v) => set('cost', v)}
          min={0}
          step={1000}
          suffix="$"
          error={errors.cost}
          required
          hint={costHint}
        />
        <TextField
          label="Kennzeichen"
          name="unitPlate"
          value={draft.plate}
          maxLength={PLATE_MAX}
          autoComplete="off"
          required
          onChange={(e) => set('plate', e.target.value.toUpperCase())}
          error={errors.plate}
        />
        <Select
          label="Tuningstand"
          value={draft.tuning}
          onValueChange={(v) => set('tuning', v)}
          options={TUNING_OPTIONS}
        />
        {!exchange && (
          <div className="flex flex-col justify-end gap-0.5 pb-1">
            <span className="text-xs text-white/50">VK</span>
            <span className="font-semibold tabular-nums text-white">{preview == null ? '—' : money(preview)}</span>
            {previewHint && <span className="text-[11px] text-white/40">{previewHint}</span>}
          </div>
        )}
      </div>
      {exchange && (
        <MarginPriceFields
          costPrice={draft.cost}
          margin={draft.margin}
          error={errors.margin}
          onMarginChange={(m) => set('margin', m)}
        />
      )}
      {van && (
        <Checkbox checked={draft.panel} onCheckedChange={(c) => set('panel', c)} name="panel">
          mit Panel <span className="text-white/45">(nur Gewerbe, Privat nur als Ausnahme)</span>
        </Checkbox>
      )}
    </>
  );
}
