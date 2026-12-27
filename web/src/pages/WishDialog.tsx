import { Combobox } from '@base-ui/react/combobox';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { WISH_STATUSES } from '../../../src/domain/rules.ts';
import { api, type CatalogCar, type Category, type Customer, type Wish, type WishStatus } from '../lib/api.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { carPatches, contactText, OUTCOME_LABEL, STATUS_LABEL } from '../lib/wishes.ts';
import { Button } from '../ui/Button.tsx';
import { NumberField, Select, TextArea, TextField, Wrapper } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CheckIcon, CloseIcon, DeleteIcon } from '../ui/icons.ts';
import { Dialog, toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { input, label as labelClass } from '../ui/styles.ts';
import { CustomerField, nameKey } from './CustomerField.tsx';

/** A sale takes a car off the list, so "Verkauft" is not offered; an old sold row still shows its status. */
const statusOptions = (current: WishStatus) =>
  WISH_STATUSES.filter((s) => s !== 'sold' || current === 'sold').map((s) => ({ value: s, label: STATUS_LABEL[s] }));

interface CarOption {
  id: number;
  name: string;
  category: Category;
}

/** One wished car: type to search the catalogue; empty = none (the row's remove button takes the field away). */
function CarPick({
  label,
  value,
  onValueChange,
  options,
  required,
}: {
  label: string;
  value: CarOption | null;
  onValueChange: (car: CarOption | null) => void;
  options: CarOption[];
  required?: boolean;
}) {
  return (
    <Wrapper label={label}>
      <Combobox.Root
        items={options}
        value={value}
        onValueChange={(v) => onValueChange(v)}
        itemToStringLabel={(c: CarOption) => c.name}
        isItemEqualToValue={(a: CarOption, b: CarOption) => a.id === b.id}
      >
        <div className="relative">
          <Combobox.Input required={required} placeholder="Fahrzeug suchen" className={input} />
        </div>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} className="z-50 outline-none">
            <Combobox.Popup className="max-h-72 w-[var(--anchor-width)] overflow-y-auto rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
              <Combobox.Empty className="px-3 py-2 text-sm text-white/45 empty:hidden">
                Kein Fahrzeug gefunden.
              </Combobox.Empty>
              <Combobox.List>
                {(c: CarOption) => (
                  <Combobox.Item
                    key={c.id}
                    value={c}
                    className="flex cursor-default items-center gap-2 rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white"
                  >
                    <Combobox.ItemIndicator className="w-3 text-gold">
                      <Icon icon={CheckIcon} size={12} />
                    </Combobox.ItemIndicator>
                    {c.name}
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </Wrapper>
  );
}

interface Errors {
  customerName?: string;
  cars?: string;
}

/**
 * Creates or edits a Merkliste entry. With `wish` it edits; with `customer` it creates one for that
 * client (customer fixed); with neither the customer is typed or picked as on the sale form.
 */
export function WishDialog({
  wish,
  customer,
  onClose,
}: {
  wish?: Wish;
  customer?: { id: number; name: string };
  onClose: () => void;
}) {
  const { user } = useSession();
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const editing = wish !== undefined;
  const fixed = wish ? { id: wish.customerId, name: wish.customerName } : customer;

  const catalog = useQuery(apiQuery<CatalogCar[]>('catalog?all=1'));
  const customers = useQuery(apiQuery<Customer[]>(fixed ? null : 'customers'));
  const cars = useMemo(
    () =>
      (catalog.data ?? [])
        .map((c) => ({ id: c.id, name: c.name, category: c.category }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [catalog.data],
  );

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  /** The phone number taken over from a known customer, so picking another one replaces it. */
  const [filledPhone, setFilledPhone] = useState('');
  // An entry's cars, also one removed from the catalogue since (kept by name until it is replaced); any number,
  // one empty field to start. key keeps each field's input when one above is removed.
  const [picks, setPicks] = useState<{ key: number; car: CarOption | null }[]>(() => {
    const saved = (wish?.cars ?? []).map((c, key) => ({
      key,
      car: { id: c.id, name: c.name, category: c.category } as CarOption | null,
    }));
    return saved.length ? saved : [{ key: 0, car: null }];
  });
  const addPick = () => setPicks((p) => [...p, { key: Math.max(...p.map((x) => x.key)) + 1, car: null }]);
  const removePick = (i: number) => {
    setPicks((p) => (p.length > 1 ? p.filter((_, j) => j !== i) : [{ key: p[0].key + 1, car: null }]));
    setErrors((e) => ({ ...e, cars: undefined }));
  };
  /** The budget per Börse car, by car id, so it stays with the car when the picks move. */
  const [budgets, setBudgets] = useState<Map<number, number | null>>(
    () => new Map(wish?.cars.map((c) => [c.id, c.budget])),
  );
  const budgetOf = (carId: number) => budgets.get(carId) ?? null;
  /** Status and callback ('' = none) of the entry's saved cars, by car id; a newly added car has none. */
  const [states, setStates] = useState<Map<number, { status: WishStatus; callbackOn: string }>>(
    () => new Map(wish?.cars.map((c) => [c.id, { status: c.status, callbackOn: c.callbackOn ?? '' }])),
  );
  const setState = (carId: number, change: Partial<{ status: WishStatus; callbackOn: string }>) =>
    setStates((s) => {
      const was = s.get(carId);
      return was ? new Map(s).set(carId, { ...was, ...change }) : s;
    });
  const [note, setNote] = useState(wish?.note ?? '');
  const [errors, setErrors] = useState<Errors>({});

  /** Each pick offers the cars not chosen in another one. */
  const optionsFor = (i: number) => {
    const taken = new Set(picks.filter((p, j) => p.car && j !== i).map((p) => p.car!.id));
    const own = picks[i].car;
    const list = cars.filter((c) => !taken.has(c.id));
    return own && !list.some((c) => c.id === own.id) ? [own, ...list] : list;
  };
  const setPick = (i: number, car: CarOption | null) => {
    setPicks((p) => p.map((x, j) => (j === i ? { ...x, car } : x)));
    setErrors((e) => ({ ...e, cars: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (!fixed && !customerName.trim()) next.customerName = 'Bitte den Kunden angeben.';
    const chosen = picks.map((p) => p.car).filter((c): c is CarOption => c !== null);
    const carIds = chosen.map((p) => p.id);
    // An unchanged list is not sent, so an entry keeps a car removed from the catalogue since; its changed
    // Börse budgets go per car (that works for a removed car too). A changed list must name catalogue cars
    // only. An imported entry without cars can be edited as it is; a new entry or a changed list needs a car.
    const changed = !wish || carIds.join() !== wish.cars.map((c) => c.id).join();
    // Status, callback and (list unchanged) budget of the saved cars that stay: one PATCH per changed car.
    const edits = new Map([...states].map(([id, s]) => [id, { ...s, budget: budgetOf(id) }]));
    const patches = wish ? carPatches(wish.cars, carIds, edits, !changed) : [];
    const list = chosen.map((p) =>
      p.category === 'exchange' ? { carId: p.id, budget: budgetOf(p.id) } : { carId: p.id },
    );
    const gone = changed && catalog.data ? chosen.filter((p) => !cars.some((c) => c.id === p.id)) : [];
    if (changed && carIds.length === 0) next.cars = 'Bitte mindestens ein Wunschauto angeben.';
    else if (gone.length)
      next.cars = `Nicht mehr im Katalog: ${gone.map((p) => p.name).join(', ')}. Bitte entfernen oder ersetzen.`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const ok = await act(async () => {
      if (wish) {
        await api(`merkliste/${wish.id}`, 'PATCH', { cars: changed ? list : undefined, note: note.trim() });
        for (const p of patches) await api(`merkliste/${wish.id}/cars/${p.carId}`, 'PATCH', p.changes);
        toast.success('Eintrag gespeichert.');
        return;
      }
      // A client who has an entry already gets the cars added to it; ones already listed are skipped.
      const { added } = await api<{ id: number; added: number }>('merkliste', 'POST', {
        customerId: fixed?.id ?? customers.data?.find((c) => nameKey(c.name) === nameKey(customerName))?.id,
        customerName: fixed?.name ?? customerName.trim(),
        phone: fixed ? undefined : phone.trim(),
        cars: list,
        note: note.trim(),
      });
      toast.success(
        added === 0
          ? 'Diese Autos stehen schon auf der Merkliste.'
          : added === 1
            ? '1 Auto auf die Merkliste gesetzt.'
            : `${added} Autos auf die Merkliste gesetzt.`,
      );
    });
    if (ok) onClose();
  };

  const remove = async () => {
    if (!wish) return;
    const sure = await confirm(`Eintrag von „${wish.customerName}“ löschen? Sonst lieber „Abgesagt“ setzen.`, {
      confirmLabel: 'Löschen',
      danger: true,
    });
    if (sure && (await act(() => api(`merkliste/${wish.id}`, 'DELETE'), 'Eintrag gelöscht.'))) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={editing ? 'Merkliste bearbeiten' : 'Auf die Merkliste'}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {fixed ? (
          <div className="flex flex-col gap-1.5">
            <span className={labelClass}>Kunde</span>
            <p className="text-sm text-white">
              <Link to="/kunden/$id" params={{ id: String(fixed.id) }} className="hover:text-gold">
                {fixed.name}
              </Link>
              {wish?.phone && <span className="text-white/50"> · {wish.phone}</span>}
            </p>
            {errors.customerName && <p className="text-xs text-red-300">{errors.customerName}</p>}
          </div>
        ) : (
          <>
            <CustomerField
              value={customerName}
              customers={customers.data ?? []}
              error={errors.customerName}
              onValueChange={(name, match) => {
                setCustomerName(name);
                setErrors((x) => ({ ...x, customerName: undefined }));
                // A known customer brings their phone number, unless one was typed by hand.
                if (match && (!phone || phone === filledPhone)) {
                  setPhone(match.phone);
                  setFilledPhone(match.phone);
                }
              }}
            />
            <TextField
              label="Telefon"
              name="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={30}
              autoComplete="off"
            />
          </>
        )}

        <fieldset className="flex flex-col gap-3">
          <legend className={`${labelClass} mb-1.5`}>Wunschautos</legend>
          {picks.map(({ key, car: pick }, i) => {
            const exchange = pick?.category === 'exchange';
            // Only a saved car of the entry has its own status and callback here; a new one starts open.
            const state = pick ? states.get(pick.id) : undefined;
            return (
              <div key={key} className="flex flex-col gap-2">
                <div
                  className={`grid items-end gap-2 ${exchange ? 'grid-cols-[1fr_9rem_auto]' : 'grid-cols-[1fr_auto]'}`}
                >
                  <CarPick
                    label={`Wunschauto ${i + 1}`}
                    value={pick}
                    onValueChange={(c) => setPick(i, c)}
                    options={optionsFor(i)}
                    required={i === 0}
                  />
                  {exchange && (
                    <NumberField
                      label="Budget"
                      value={budgetOf(pick.id)}
                      min={0}
                      suffix="$"
                      placeholder="Optional"
                      onValueChange={(v) => setBudgets((b) => new Map(b).set(pick.id, v))}
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    icon={CloseIcon}
                    aria-label={`Wunschauto ${i + 1} entfernen`}
                    disabled={picks.length === 1 && !pick}
                    onClick={() => removePick(i)}
                    className="mb-1"
                  />
                </div>
                {pick && state && (
                  <div className="grid grid-cols-2 items-start gap-3">
                    <Select
                      label="Status"
                      value={state.status}
                      onValueChange={(v) => setState(pick.id, { status: v })}
                      options={statusOptions(state.status)}
                    />
                    <TextField
                      label="Rückruf am"
                      type="date"
                      value={state.callbackOn}
                      onChange={(e) => setState(pick.id, { callbackOn: e.target.value })}
                    />
                  </div>
                )}
              </div>
            );
          })}
          <div>
            <Button variant="outline" size="sm" icon={AddIcon} onClick={addPick}>
              Weiteres Auto
            </Button>
          </div>
          {errors.cars && <p className="text-xs text-red-300">{errors.cars}</p>}
          {catalog.error && <p className="text-xs text-red-300">{catalog.error.message}</p>}
        </fieldset>

        <TextArea label="Notiz" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />

        {wish && wish.contacts.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className={labelClass}>Verlauf</span>
            <ol className="max-h-48 overflow-y-auto rounded-[4px] border border-white/10 text-sm">
              {wish.contacts.map((c) => (
                <li key={c.id} className="border-b border-white/[0.06] px-3 py-2 last:border-b-0">
                  <span className="text-white/80">{contactText(c)}</span>
                  <span className="text-white/35"> · </span>
                  <span className="text-white/70">{OUTCOME_LABEL[c.outcome]}</span>
                  <span className="text-white/35"> · </span>
                  <span className="text-white/55">{c.carName}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="mt-2 flex items-center gap-2">
          {editing && isManagement(user) && (
            <Button variant="danger" size="sm" icon={DeleteIcon} disabled={busy} onClick={() => void remove()}>
              Löschen
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" icon={CheckIcon} disabled={busy}>
            Speichern
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
