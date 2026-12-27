import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, type Customer, type CustomerDetail } from '../lib/api.ts';
import { apiQuery } from '../lib/query.ts';
import { Button } from '../ui/Button.tsx';
import { MergeIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { CustomerField, nameKey } from './CustomerField.tsx';

/**
 * Management: merges this client into another one, which is kept. The sales and the Merkliste entry
 * move over, this client is deleted; then the kept client's page opens.
 */
export function MergeDialog({ customer, onClose }: { customer: CustomerDetail; onClose: () => void }) {
  const customers = useQuery(apiQuery<Customer[]>('customers'));
  const others = (customers.data ?? []).filter((c) => c.id !== customer.id);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const { act, busy } = useAct();
  const navigate = useNavigate();
  const target = others.find((c) => nameKey(c.name) === nameKey(name));

  const n = customer.sales.length;
  const moving = `${n} ${n === 1 ? 'Verkauf' : 'Verkäufe'}${customer.wish ? ' und der Merkliste-Eintrag' : ''}`;
  const combined = !!customer.wish && !!target?.hasWish;
  const verb = n === 1 && !customer.wish ? 'wechselt' : 'wechseln';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return setError('Bitte einen bestehenden Kunden wählen.');
    const ok = await act(
      () => api(`customers/${customer.id}/merge`, 'POST', { intoId: target.id }),
      'Kunden zusammengeführt.',
    );
    if (!ok) return;
    // The client page stays mounted for the new id, so close first.
    onClose();
    navigate({ to: '/kunden/$id', params: { id: String(target.id) }, replace: true });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Kunden zusammenführen">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <CustomerField
          label="Behalten wird"
          value={name}
          customers={others}
          error={error}
          newHint="Kein bestehender Kunde mit diesem Namen."
          onValueChange={(v) => {
            setName(v);
            setError('');
          }}
        />
        {target && (
          <p className="text-sm text-white/75">
            {moving} {verb} zu {target.name}. {customer.name} wird gelöscht.
            {combined && ' Die Fahrzeuge beider Merkliste-Einträge werden zusammengelegt.'}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" variant="danger" icon={MergeIcon} disabled={busy || !target}>
            Zusammenführen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
