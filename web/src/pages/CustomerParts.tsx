import { useState, type FormEvent } from 'react';
import { api, type CustomerDetail as Detail } from '../lib/api.ts';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/display.tsx';
import { TextArea, TextField } from '../ui/fields.tsx';
import { CheckIcon, DeleteIcon, SellIcon } from '../ui/icons.ts';
import { Dialog, useAct, useConfirm } from '../ui/overlays.tsx';
import { SalesTable } from './SalesTable.tsx';

/** A customer's cars: every sale, from all sellers, with status and Gewinn. */
export function CustomerSales({ customer, management }: { customer: Detail; management: boolean }) {
  return customer.sales.length === 0 ? (
    <Empty text="Noch keine Verkäufe." icon={SellIcon} />
  ) : (
    <SalesTable sales={customer.sales} management={management} showCustomer={false} showProfit />
  );
}

/** Management: removes the customer from the list. Their sales stay, with the name, unlinked. */
export function DeleteCustomerButton({ customer, onDeleted }: { customer: Detail; onDeleted: () => void }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const remove = async () => {
    const sales = customer.sales.length;
    const ok = await confirm(
      `Kunde „${customer.name}“ löschen? ${sales ? `${sales === 1 ? 'Der Verkauf bleibt' : `Die ${sales} Verkäufe bleiben`} erhalten, nur ohne Verknüpfung.` : ''}${customer.hasWish ? `${sales ? ' Gelöscht werden' : ' Gelöscht wird'} der Kunde und der Merkliste-Eintrag.` : ''}`.trim(),
      { confirmLabel: 'Löschen', danger: true },
    );
    if (ok && (await act(() => api(`customers/${customer.id}`, 'DELETE'), 'Kunde gelöscht.'))) onDeleted();
  };
  return (
    <Button size="sm" variant="danger" icon={DeleteIcon} disabled={busy} onClick={() => void remove()}>
      Löschen
    </Button>
  );
}

/** Name, phone and note of a customer. Anyone may edit them; names stay unique. */
export function EditDialog({ customer, onClose }: { customer: Detail; onClose: () => void }) {
  const { act, busy } = useAct();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [note, setNote] = useState(customer.note);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Bitte einen Namen angeben.');
    const ok = await act(() => api(`customers/${customer.id}`, 'PATCH', { name, phone, note }), 'Kunde gespeichert.');
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Kunde bearbeiten">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField
          label="Name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          maxLength={100}
          required
          autoFocus
          error={error}
        />
        <TextField label="Telefon" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} />
        <TextArea
          label="Notiz"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="z. B. Stammkunde, bevorzugt SUVs"
        />
        <div className="mt-2 flex justify-end gap-2">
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
