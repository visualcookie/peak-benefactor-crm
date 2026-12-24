import { Combobox } from '@base-ui/react/combobox';
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { WISH_STATUSES } from '../../../src/domain/rules.ts';
import { api, ApiError, useApi, type CatalogCar, type Customer, type Wish, type WishStatus } from '../lib/api.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { NumberField, Select, TextArea, TextField, Wrapper } from '../ui/fields.tsx';
import { Dialog, toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { input, label as labelClass } from '../ui/styles.ts';
import { CustomerField, nameKey } from './CustomerField.tsx';
import { STATUS_LABEL } from './WishParts.tsx';

interface CarOption { id: number; name: string }

/** One wished car: type to search the catalogue; empty = none. */
function CarPick({ label, value, onValueChange, options, required }: {
  label: string; value: CarOption | null; onValueChange: (car: CarOption | null) => void;
  options: CarOption[]; required?: boolean;
}) {
  return (
    <Wrapper label={label}>
      <Combobox.Root items={options} value={value} onValueChange={(v) => onValueChange(v)}
        itemToStringLabel={(c: CarOption) => c.name} isItemEqualToValue={(a: CarOption, b: CarOption) => a.id === b.id}>
        <div className="relative">
          <Combobox.Input required={required} placeholder={required ? 'Fahrzeug suchen' : 'Optional'}
            className={`${input} ${value ? 'pr-9' : ''}`} />
          {value && (
            <Combobox.Clear aria-label={`${label} leeren`}
              className="absolute inset-y-0 right-2 flex items-center px-1 text-white/40 hover:text-white">×</Combobox.Clear>
          )}
        </div>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} className="z-50 outline-none">
            <Combobox.Popup className="max-h-72 w-[var(--anchor-width)] overflow-y-auto rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
              <Combobox.Empty className="px-3 py-2 text-sm text-white/45 empty:hidden">Kein Fahrzeug gefunden.</Combobox.Empty>
              <Combobox.List>
                {(c: CarOption) => (
                  <Combobox.Item key={c.id} value={c}
                    className="flex cursor-default items-center gap-2 rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white">
                    <Combobox.ItemIndicator className="w-3 text-gold">✓</Combobox.ItemIndicator>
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

interface Errors { customerName?: string; cars?: string }

/**
 * Creates or edits a Merkliste entry. With `wish` it edits; with `customer` it creates one for that
 * client (customer fixed); with neither the customer is typed or picked as on the sale form.
 */
export function WishDialog({ wish, customer, onClose }: {
  wish?: Wish; customer?: { id: number; name: string }; onClose: () => void;
}) {
  const { user } = useSession();
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const editing = wish !== undefined;
  const fixed = wish ? { id: wish.customerId, name: wish.customerName } : customer;

  const catalog = useApi<CatalogCar[]>('catalog?all=1');
  const customers = useApi<Customer[]>(fixed ? null : 'customers');
  const cars = useMemo(() => (catalog.data ?? [])
    .map((c) => ({ id: c.id, name: c.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de')), [catalog.data]);

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  /** The phone number taken over from a known customer, so picking another one replaces it. */
  const [filledPhone, setFilledPhone] = useState('');
  // An entry's cars, also one removed from the catalogue since (kept by name until it is replaced).
  const [picks, setPicks] = useState<(CarOption | null)[]>(() =>
    [0, 1, 2].map((i) => wish?.cars[i] ? { id: wish.cars[i].id, name: wish.cars[i].name } : null));
  const [budget, setBudget] = useState<number | null>(wish?.budget ?? null);
  const [status, setStatus] = useState<WishStatus>(wish?.status ?? 'open');
  const [callbackOn, setCallbackOn] = useState(wish?.callbackOn ?? '');
  const [note, setNote] = useState(wish?.note ?? '');
  const [errors, setErrors] = useState<Errors>({});

  /** Each pick offers the cars not chosen in another one. */
  const optionsFor = (i: number) => {
    const taken = new Set(picks.filter((p, j) => p && j !== i).map((p) => p!.id));
    const own = picks[i];
    const list = cars.filter((c) => !taken.has(c.id));
    return own && !list.some((c) => c.id === own.id) ? [own, ...list] : list;
  };
  const setPick = (i: number, car: CarOption | null) => {
    setPicks((p) => p.map((x, j) => (j === i ? car : x)));
    setErrors((e) => ({ ...e, cars: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (!fixed && !customerName.trim()) next.customerName = 'Bitte den Kunden angeben.';
    const chosen = picks.filter((p): p is CarOption => p !== null);
    const carIds = chosen.map((p) => p.id);
    // Unchanged cars are not sent, so an entry keeps a car removed from the catalogue since; a changed
    // list must name catalogue cars only. An imported entry without cars can be edited as it is; a new entry
    // or a changed list needs at least one car.
    const changed = !wish || carIds.join() !== wish.cars.map((c) => c.id).join();
    const gone = changed && catalog.data ? chosen.filter((p) => !cars.some((c) => c.id === p.id)) : [];
    if (changed && carIds.length === 0) next.cars = 'Bitte mindestens ein Wunschauto angeben.';
    else if (gone.length) next.cars = `Nicht mehr im Katalog: ${gone.map((p) => p.name).join(', ')}. Bitte entfernen oder ersetzen.`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    let conflict = false;
    const ok = await act(async () => {
      if (wish) {
        await api(`merkliste/${wish.id}`, 'PATCH', { carIds: changed ? carIds : undefined, budget, status, callbackOn: callbackOn || null, note: note.trim() });
        toast.success('Eintrag gespeichert.');
        return;
      }
      try {
        await api('merkliste', 'POST', {
          customerId: fixed?.id ?? customers.data?.find((c) => nameKey(c.name) === nameKey(customerName))?.id,
          customerName: fixed?.name ?? customerName.trim(),
          phone: fixed ? undefined : phone.trim(),
          carIds,
          budget: budget ?? undefined,
          callbackOn: callbackOn || undefined,
          note: note.trim(),
        });
        toast.success('Auf die Merkliste gesetzt.');
      } catch (err) {
        // One entry per client: the message goes on the customer field instead of a toast.
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        conflict = true;
        setErrors({ customerName: err.message });
      }
    });
    if (ok && !conflict) onClose();
  };

  const remove = async () => {
    if (!wish) return;
    const sure = await confirm(`Eintrag von „${wish.customerName}“ löschen? Sonst lieber „Abgesagt“ setzen.`, { confirmLabel: 'Löschen', danger: true });
    if (sure && (await act(() => api(`merkliste/${wish.id}`, 'DELETE'), 'Eintrag gelöscht.'))) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={editing ? 'Merkliste bearbeiten' : 'Auf die Merkliste'}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {fixed ? (
          <div className="flex flex-col gap-1.5">
            <span className={labelClass}>Kunde</span>
            <p className="text-sm text-white">
              <Link to={`/kunden/${fixed.id}`} className="hover:text-gold">{fixed.name}</Link>
              {wish?.phone && <span className="text-white/50"> · {wish.phone}</span>}
            </p>
            {errors.customerName && <p className="text-xs text-red-300">{errors.customerName}</p>}
          </div>
        ) : (
          <>
            <CustomerField value={customerName} customers={customers.data ?? []} error={errors.customerName}
              onValueChange={(name, match) => {
                setCustomerName(name);
                setErrors((x) => ({ ...x, customerName: undefined }));
                // A known customer brings their phone number, unless one was typed by hand.
                if (match && (!phone || phone === filledPhone)) { setPhone(match.phone); setFilledPhone(match.phone); }
              }} />
            <TextField label="Telefon" name="phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="off" />
          </>
        )}

        <fieldset className="flex flex-col gap-3">
          <legend className={`${labelClass} mb-1.5`}>Wunschautos</legend>
          {[0, 1, 2].map((i) => (
            <CarPick key={i} label={`Wunschauto ${i + 1}`} value={picks[i]} onValueChange={(c) => setPick(i, c)}
              options={optionsFor(i)} required={i === 0} />
          ))}
          {errors.cars && <p className="text-xs text-red-300">{errors.cars}</p>}
          {catalog.error && <p className="text-xs text-red-300">{catalog.error}</p>}
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <NumberField label="Budget" value={budget} onValueChange={setBudget} min={0} suffix="$" placeholder="Optional" />
          <TextField label="Rückruf am" type="date" value={callbackOn} onChange={(e) => setCallbackOn(e.target.value)} />
        </div>
        {editing && (
          <Select label="Status" value={status} onValueChange={setStatus}
            options={WISH_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
        )}
        <TextArea label="Notiz" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />

        <div className="mt-2 flex items-center gap-2">
          {editing && isManagement(user) && (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove()}>Löschen</Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" disabled={busy}>Speichern</Button>
        </div>
      </form>
    </Dialog>
  );
}
