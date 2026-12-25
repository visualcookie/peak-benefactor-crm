import { useState } from 'react';
import { berlinDay, wishOpen } from '../../../src/domain/rules.ts';
import { api, type Wish, type WishCar } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { carStatusText, contactText, dayText, lastContact, OUTCOME_LABEL } from '../lib/wishes.ts';
import { Button } from '../ui/Button.tsx';
import { Badge } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CancelIcon, DateIcon, DeleteIcon, PhoneIcon, SmsIcon, WaitingIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { ContactDialog } from './ContactDialog.tsx';

const STATUS_TONE = { open: 'gold', contacted: 'blue', sold: 'green', cancelled: 'neutral' } as const;

/** "heute", "1 Tag", "12 Tage" since the entry was made (Berlin days). */
export function waitingText(createdAt: string, today = berlinDay()) {
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${berlinDay(new Date(createdAt))}T00:00:00Z`)) / 86_400_000,
  );
  return days <= 0 ? 'heute' : days === 1 ? '1 Tag' : `${days} Tage`;
}

/** The last contact about the car: "Brian · SMS · 24.12." with its outcome. */
export function LastContact({ wish, carId }: { wish: Wish; carId: number }) {
  const last = lastContact(wish, carId);
  if (!last) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-white/45">
      <Icon icon={last.channel === 'sms' ? SmsIcon : PhoneIcon} size={14} />
      Zuletzt {contactText(last)} ({OUTCOME_LABEL[last.outcome]})
    </span>
  );
}

/**
 * The actions on an open car: "Antwort erhalten" (only while an SMS answer is awaited), "Abgesagt" and
 * "Kontaktiert", which `onContact` opens the contact dialog for. A cancelled or sold car can be taken off ("Entfernen").
 */
export function CarActions({ wish, car, onContact }: { wish: Wish; car: WishCar; onContact: () => void }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const path = `merkliste/${wish.id}/cars/${car.id}`;
  if (car.status === 'cancelled' || car.status === 'sold') {
    const last = wish.cars.length === 1;
    const remove = async () => {
      const text = last
        ? `${car.name} von der Merkliste von ${wish.customerName} entfernen? Es ist das letzte Auto, der Eintrag wird gelöscht.`
        : `${car.name} von der Merkliste von ${wish.customerName} entfernen?`;
      if (!(await confirm(text, { confirmLabel: 'Entfernen', danger: true }))) return;
      await act(
        () => api(path, 'DELETE'),
        last ? `${wish.customerName}: Eintrag gelöscht.` : `${wish.customerName}: ${car.name} entfernt.`,
      );
    };
    return (
      <Button size="sm" variant="ghost" icon={DeleteIcon} disabled={busy} onClick={() => void remove()}>
        Entfernen
      </Button>
    );
  }
  if (!wishOpen(car.status)) return null;
  const answered = () =>
    act(
      () => api(`${path}/contacts`, 'POST', { channel: 'sms', outcome: 'sms_answered' }),
      `${wish.customerName}: Antwort erhalten.`,
    );
  const cancel = async () => {
    if (!(await confirm(`${car.name} für ${wish.customerName} absagen?`, { confirmLabel: 'Absagen', danger: true })))
      return;
    await act(() => api(path, 'PATCH', { status: 'cancelled' }), `${wish.customerName}: ${car.name} abgesagt.`);
  };
  return (
    <span className="flex flex-wrap gap-2">
      {car.smsSentAt !== null && (
        <Button size="sm" variant="outline" icon={SmsIcon} disabled={busy} onClick={() => void answered()}>
          Antwort erhalten
        </Button>
      )}
      <Button size="sm" variant="outline" icon={CancelIcon} disabled={busy} onClick={() => void cancel()}>
        Abgesagt
      </Button>
      <Button size="sm" icon={PhoneIcon} disabled={busy} onClick={onContact}>
        Kontaktiert
      </Button>
    </span>
  );
}

/**
 * Each wished car of the entry with its own state: the name (gold with "da" when available), status,
 * budget (Börse only), callback, last contact and, while it is open, its actions.
 */
export function WishCarRows({ wish }: { wish: Wish }) {
  const [contacting, setContacting] = useState<number | null>(null);
  const contactingCar = wish.cars.find((c) => c.id === contacting);
  if (wish.cars.length === 0) return <span className="text-white/40">Keine Wunschautos</span>;
  return (
    <>
      <ul className="flex flex-col divide-y divide-white/[0.06]">
        {wish.cars.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 first:pt-0 last:pb-0">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className={`font-medium ${c.available ? 'text-gold' : 'text-white/85'}`}>{c.name}</span>
                {c.available && <Badge tone="gold">da</Badge>}
                <Badge tone={STATUS_TONE[c.status]}>{carStatusText(c)}</Badge>
                {c.smsSentAt !== null && (
                  <span className="inline-flex items-center gap-1 text-xs text-white/50">
                    <Icon icon={WaitingIcon} size={14} />
                    wartet auf SMS-Antwort
                  </span>
                )}
              </span>
              <span className="flex flex-wrap gap-x-3 text-xs text-white/55">
                {c.category === 'exchange' && (
                  <span className="tabular-nums">Budget {c.budget === null ? '—' : money(c.budget)}</span>
                )}
                {c.callbackOn && (
                  <span
                    className={`inline-flex items-center gap-1 tabular-nums ${c.due === 'callback' ? 'text-gold' : ''}`}
                  >
                    <Icon icon={DateIcon} size={14} />
                    Rückruf {dayText(c.callbackOn)}
                  </span>
                )}
                <LastContact wish={wish} carId={c.id} />
              </span>
            </span>
            <span className="ml-auto">
              <CarActions wish={wish} car={c} onContact={() => setContacting(c.id)} />
            </span>
          </li>
        ))}
      </ul>
      {contactingCar && (
        <ContactDialog key={contactingCar.id} wish={wish} car={contactingCar} onClose={() => setContacting(null)} />
      )}
    </>
  );
}
