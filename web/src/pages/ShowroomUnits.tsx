import { useId, useState } from 'react';
import { orderOnly, unitOnly, unitPrice } from '../../../src/domain/rules.ts';
import { api, type CatalogCar, type ShowroomUnit } from '../lib/api.ts';
import { costLabel } from '../lib/carGroups.ts';
import { date, money } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox, Empty } from '../ui/display.tsx';
import { AddIcon, CheckIcon, DeleteIcon, EditIcon, ShowroomIcon } from '../ui/icons.ts';
import { Dialog, useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';
import { type UnitDraft, type UnitErrors, UnitFields, UnitTags, unitBody, validateUnit } from './UnitParts.tsx';

/**
 * What a unit sells at: Sondermodelle from its own EK and the model's margin, regular cars at the model's
 * VK Woche. Börse units set their own margin in the form.
 */
const previewPrice = (car: CatalogCar, draft: UnitDraft) =>
  draft.cost === null
    ? null
    : unitOnly(car.category, car.van)
      ? unitPrice({ costPrice: Math.round(draft.cost), margin: null }, car)
      : car.weekPrice;

/**
 * The car's free showroom units (Aussteller): add, edit and remove. Each has a Kennzeichen and a Tuningstand; one
 * marked "Nicht zum Verkauf" stays listed but is never offered.
 */
export function ShowroomUnits({ car }: { car: CatalogCar }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const only = unitOnly(car.category, car.van);
  /** A van is only ordered: its old units can be removed, no new ones added. */
  const order = orderOnly(car.category, car.van);
  const exchange = car.category === 'exchange';
  const fresh = (): UnitDraft => ({
    cost: car.costPrice ?? null,
    plate: '',
    tuning: 'stock',
    usedPurchase: false,
    notForSale: false,
    margin: car.margin / 10,
  });
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<UnitDraft>(fresh);
  const [errors, setErrors] = useState<UnitErrors>({});
  // The unit being edited stays after closing, so the dialog fades out with its fields. `run` counts the
  // openings: each one starts a fresh form, also for the same unit.
  const [editing, setEditing] = useState<{ unit: ShowroomUnit; run: number } | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const set = <K extends keyof UnitDraft>(key: K, value: UnitDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => (key in e ? { ...e, [key]: undefined } : e));
  };

  const startAdding = () => {
    setDraft(fresh());
    setErrors({});
    setAdding(true);
  };

  const add = async () => {
    const found = validateUnit(draft, exchange);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const ok = await act(() => api('showroom', 'POST', unitBody(car.id, draft, exchange)), 'Aussteller hinzugefügt.');
    if (ok) setAdding(false);
  };

  const remove = async (unitId: number, label: string) => {
    if (!(await confirm(`Aussteller ${label} entfernen?`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await act(() => api(`showroom/${unitId}`, 'DELETE'), 'Aussteller entfernt.');
  };

  const preview = previewPrice(car, draft);
  /** Units kept by management are listed after the ones for sale. */
  const all = [...car.units, ...car.heldUnits];

  return (
    <section className={`${panel} p-5`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl">Aussteller</h2>
          <p className="text-xs text-white/45">
            {exchange
              ? 'Nur als Aussteller verkaufbar: jedes Fahrzeug mit eigenem Startgebot und VK.'
              : only
                ? 'Nur als Aussteller verkaufbar: jedes Fahrzeug mit eigenem EK und VK.'
                : 'Freie Fahrzeuge im Showroom, ohne Kontingent bestellbar.'}
          </p>
        </div>
        {!adding && !order && (
          <Button variant="outline" size="sm" icon={AddIcon} onClick={startAdding}>
            Aussteller hinzufügen
          </Button>
        )}
      </div>

      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          noValidate
          className="mb-4 flex flex-col gap-3 rounded-[4px] border border-gold/25 bg-gold/[0.04] p-3"
        >
          <UnitFields
            draft={draft}
            set={set}
            errors={errors}
            exchange={exchange}
            preview={preview}
            previewHint={only ? 'EK + Marge des Modells' : 'VK Woche des Modells'}
            costLabel={costLabel(car.category)}
            costHint={draft.usedPurchase ? 'Bei Ankauf: der Ankaufspreis.' : undefined}
          />
          <Checkbox checked={draft.usedPurchase} onCheckedChange={(c) => set('usedPurchase', c)} name="usedPurchase">
            Ankauf (gebraucht)
          </Checkbox>
          <Checkbox checked={draft.notForSale} onCheckedChange={(c) => set('notForSale', c)} name="notForSale">
            Nicht zum Verkauf (wird nicht angeboten)
          </Checkbox>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
              Abbrechen
            </Button>
            <Button type="submit" icon={AddIcon} disabled={busy}>
              Hinzufügen
            </Button>
          </div>
        </form>
      )}

      {all.length === 0 ? (
        <Empty text="Kein freier Aussteller." icon={ShowroomIcon} />
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {all.map((unit) => (
            <li key={unit.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
              <span className="flex min-w-0 flex-col gap-1">
                <UnitTags unit={unit} />
                <span className="text-[11px] text-white/40">Gekauft am {date(unit.boughtAt)}</span>
              </span>
              <span className="ml-auto flex flex-col items-end text-xs tabular-nums">
                <span className="text-white/50">
                  {costLabel(car.category)} {unit.costPrice === undefined ? '—' : money(unit.costPrice)}
                </span>
                <span className="text-sm text-white">VK {money(unit.listPrice)}</span>
              </span>
              {unit.removable === false ? (
                <span className="text-xs text-white/45" title="Ein Verkauf verweist auf diesen Aussteller.">
                  Mit Verkauf verknüpft
                </span>
              ) : (
                <span className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    icon={EditIcon}
                    disabled={busy}
                    onClick={() => {
                      setEditing((e) => ({ unit, run: (e?.run ?? 0) + 1 }));
                      setEditOpen(true);
                    }}
                  >
                    Bearbeiten
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={DeleteIcon}
                    disabled={busy}
                    onClick={() => void remove(unit.id, unit.plate || `vom ${date(unit.boughtAt)}`)}
                  >
                    Entfernen
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <UnitEditDialog
          key={editing.run}
          car={car}
          unit={editing.unit}
          open={editOpen}
          onClose={() => setEditOpen(false)}
        />
      )}
    </section>
  );
}

/** Edits a free unit: Kennzeichen, Tuningstand, EK (Börse: Startgebot), the Börse margin, the Ankauf and Panel flags, Nicht zum Verkauf. */
function UnitEditDialog({
  car,
  unit,
  open,
  onClose,
}: {
  car: CatalogCar;
  unit: ShowroomUnit;
  open: boolean;
  onClose: () => void;
}) {
  const { act, busy } = useAct();
  const exchange = car.category === 'exchange';
  const formId = useId();
  const [draft, setDraft] = useState<UnitDraft>(() => ({
    cost: unit.costPrice ?? null,
    plate: unit.plate,
    tuning: unit.tuning,
    usedPurchase: unit.usedPurchase,
    notForSale: unit.notForSale,
    margin: (unit.margin ?? car.margin) / 10,
  }));
  const [errors, setErrors] = useState<UnitErrors>({});

  const set = <K extends keyof UnitDraft>(key: K, value: UnitDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => (key in e ? { ...e, [key]: undefined } : e));
  };

  const save = async () => {
    const found = validateUnit(draft, exchange);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const { carId: _, ...body } = unitBody(car.id, draft, exchange);
    const ok = await act(() => api(`showroom/${unit.id}`, 'PATCH', body), 'Aussteller gespeichert.');
    if (ok) onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Aussteller ${unit.plate || `vom ${date(unit.boughtAt)}`} bearbeiten`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} icon={CheckIcon} disabled={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
        className="flex flex-col gap-3"
      >
        <UnitFields
          draft={draft}
          set={set}
          errors={errors}
          exchange={exchange}
          preview={previewPrice(car, draft)}
          previewHint={unitOnly(car.category, car.van) ? 'EK + Marge des Modells' : 'VK Woche des Modells'}
          costLabel={costLabel(car.category)}
          costHint={draft.usedPurchase ? 'Bei Ankauf: der Ankaufspreis.' : undefined}
        />
        <Checkbox checked={draft.usedPurchase} onCheckedChange={(c) => set('usedPurchase', c)} name="usedPurchase">
          Ankauf (gebraucht)
        </Checkbox>
        <Checkbox checked={draft.notForSale} onCheckedChange={(c) => set('notForSale', c)} name="notForSale">
          Nicht zum Verkauf (wird nicht angeboten)
        </Checkbox>
      </form>
    </Dialog>
  );
}
