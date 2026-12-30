import { Popover } from '@base-ui/react/popover';
import { type FormEvent, useState } from 'react';
import {
  discountPercent,
  paidStatus,
  SALE_STATUSES,
  type SaleStatus,
  unitSaleStatus,
  unpaid,
} from '../../../src/domain/rules.ts';
import { api, type Sale } from '../lib/api.ts';
import { dateTime, money, STATUS, STEP, timeLeft, VAN_REFUND } from '../lib/format.ts';
import { useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CheckIcon, ExtendIcon, ForwardIcon } from '../ui/icons.ts';
import { Dialog, useAct, useConfirm } from '../ui/overlays.tsx';
import { PriceFields } from './PriceFields.tsx';

/** The action that moves a sale on: what just happened, not where the car goes. */
const ACTION: Partial<Record<SaleStatus, string>> = {
  reserved: 'Zahlung erhalten',
  paid: 'Wurde bestellt',
  ordered: 'Ist am Hafen angekommen',
  port: 'Vom Hafen abgeholt',
  dealer: 'An Kunden übergeben',
};

/** One colour per step, so the column can be scanned. */
const TONE: Record<SaleStatus, string> = {
  reserved: 'bg-violet-300',
  onHold: 'bg-indigo-300',
  paid: 'bg-white/45',
  ordered: 'bg-sky-300',
  port: 'bg-amber-300',
  dealer: 'bg-gold',
  delivered: 'bg-emerald-300',
};

/** A reservation (or van on hold) that is over: rejected by the Leitung or run out. The car is free again. */
export const isClosed = (s: Sale) => unpaid(s.status) && (s.approval === 'rejected' || s.reservationExpired);

/**
 * The delivery status of a sale as one chip. It opens a timeline with the next step as the main
 * action; an earlier step sets the status back. "Vom Hafen abgeholt" asks for the Kennzeichen.
 */
export function SaleStatusCell({ sale, management }: { sale: Sale; management: boolean }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'pickup' | 'price' | null>(null);
  // Sales that started paid never were reserved: their timeline leaves that step out. A van shows
  // "Zurückgestellt" while it is on hold (its sale keeps no trace of it once paid). A showroom unit is already at
  // the dealership: no Bezahlt, Bestellt or Am Hafen (only an older sale still shows the one it is at).
  const unit = sale.showroomUnitId !== null;
  const steps = SALE_STATUSES.filter(
    (s) =>
      (s !== 'reserved' || sale.reservedUntil !== null) &&
      (s !== 'onHold' || sale.status === 'onHold') &&
      (!unit || unitSaleStatus(s) || s === sale.status),
  );
  const current = steps.indexOf(sale.status);
  const reserved = sale.status === 'reserved';
  /** Not paid yet: reserved, or a van on hold (paid at the sale, waiting for the Freigabe). */
  const waiting = unpaid(sale.status);
  /** A van on hold moves on only by the Freigabe (it then is paid): nothing to click here. */
  const onHold = sale.status === 'onHold';
  const expired = sale.reservationExpired;
  const rejected = waiting && sale.approval === 'rejected';
  // Everyone sees every sale; only its seller (or management) asks again with a new price.
  const { user } = useSession();
  const mayReprice = management || sale.sellerId === user.id;
  const closed = isClosed(sale);
  // A rejection ends the reservation: no countdown, only the time left to ask again.
  const left = reserved && !rejected && sale.reservedUntil ? timeLeft(sale.reservedUntil) : null;
  const urgent = left !== null && Date.parse(sale.reservedUntil!) - Date.now() < 6 * 3_600_000;
  const next = onHold ? undefined : waiting ? paidStatus(sale.showroomUnitId !== null) : steps[current + 1];
  /** A paid van: a reminder (not a block) that the actual order goes through the server support. */
  const orderHint = sale.orderOnly && sale.status === 'paid';
  /** Why the next step cannot be taken yet, if so. */
  const blocked = !waiting
    ? null
    : expired
      ? 'Reservierung abgelaufen – das Fahrzeug ist wieder frei. Dafür ist ein neuer Verkauf nötig.'
      : sale.approval === 'pending'
        ? onHold
          ? 'Wartet auf Freigabe der Leitung. Der Van ist bezahlt und so lange zurückgestellt; mit der Freigabe ist er „Bezahlt“.'
          : 'Wartet auf Freigabe der Leitung. Danach den Kunden kontaktieren.'
        : rejected
          ? reserved
            ? 'Von der Leitung abgelehnt. Die Reservierung ist aufgehoben, das Fahrzeug wieder frei.'
            : VAN_REFUND
          : null;

  const save = (status: SaleStatus, plate?: string) =>
    act(() => api(`sales/${sale.id}/status`, 'PATCH', { status, plate }), `Status: ${STATUS[status]}`);
  const forward = () => {
    setOpen(false);
    if (!next) return;
    // A showroom unit is not picked up at the port (an older unit sale may still be at Bestellt or Am Hafen).
    if (next === 'dealer' && !waiting && sale.showroomUnitId === null) setDialog('pickup');
    else void save(next);
  };
  const back = async (status: SaleStatus) => {
    setOpen(false);
    if (await confirm(`Status auf „${STATUS[status]}“ zurücksetzen?`, { confirmLabel: 'Zurücksetzen' }))
      await save(status);
  };
  const extend = () => act(() => api(`sales/${sale.id}/extend`, 'POST'), 'Reservierung um 48 h verlängert.');

  const chipLabel = expired
    ? 'Abgelaufen'
    : rejected
      ? 'Abgelehnt'
      : left
        ? `Reserviert · noch ${left}`
        : // A paid van waits for management's order with the server support.
          sale.orderOnly && sale.status === 'paid'
          ? `${STEP.paid} · zu bestellen`
          : STEP[sale.status];
  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          disabled={busy}
          aria-label={`Status: ${chipLabel}. Ändern`}
          className={`group inline-flex h-8 items-center gap-2.5 rounded-full border bg-white/[0.03] pl-3 pr-2.5 text-xs transition hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-gold data-[popup-open]:border-gold/60 disabled:opacity-40 ${
            closed
              ? 'border-dashed border-white/15 text-white/45 hover:border-white/30'
              : urgent
                ? 'border-red-400/40 text-red-200'
                : 'border-white/12 text-white/85 hover:border-white/25'
          }`}
        >
          <span className="flex gap-0.5" aria-hidden>
            {steps.map((step, i) => (
              <span
                key={step}
                className={`h-1.5 w-2.5 rounded-full ${
                  closed ? 'bg-white/12' : i <= current ? TONE[sale.status] : 'bg-white/12'
                }`}
              />
            ))}
          </span>
          <span className="whitespace-nowrap">{chipLabel}</span>
          <span className="text-white/40 transition group-data-[popup-open]:rotate-180" aria-hidden>
            ▾
          </span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-40 outline-none">
            <Popover.Popup className="w-76 rounded-[6px] border border-white/12 bg-panel p-4 shadow-2xl shadow-black/60 outline-none transition data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:opacity-0">
              <Popover.Title className="text-[11px] font-body font-semibold uppercase tracking-[0.18em] text-white/45">
                Status · {sale.carName}
              </Popover.Title>
              <ol className="mt-3">
                {steps.map((step, i) => (
                  <Step
                    key={step}
                    step={step}
                    last={i === steps.length - 1}
                    state={i < current ? 'done' : i === current ? 'current' : 'todo'}
                    // Nothing goes back to Reserviert or Zurückgestellt; they have nothing before them.
                    onReset={unpaid(step) ? undefined : () => void back(step)}
                    note={
                      unpaid(step) && i === current
                        ? expired
                          ? 'abgelaufen'
                          : rejected
                            ? 'abgelehnt'
                            : left
                              ? `noch ${left}`
                              : undefined
                        : undefined
                    }
                  />
                ))}
              </ol>
              {management && sale.pickedUpByName && sale.pickedUpAt && (
                <p className="mt-3 rounded-[4px] bg-white/[0.04] px-3 py-2 text-xs text-white/55">
                  Abgeholt von <span className="text-white/85">{sale.pickedUpByName}</span> ·{' '}
                  {dateTime(sale.pickedUpAt)}
                </p>
              )}
              {sale.payoutId && <p className="mt-2 text-xs text-white/40">Provision bereits abgerechnet.</p>}
              {blocked && (
                <p className={`mt-3 text-xs ${expired || (rejected && onHold) ? 'text-red-200' : 'text-white/60'}`}>
                  {blocked}
                </p>
              )}
              {orderHint && (
                <p className="mt-3 text-xs text-white/60">Vans bestellt die Leitung manuell beim Server-Support.</p>
              )}
              {rejected && !expired && mayReprice && (
                <>
                  <Button
                    variant="outline"
                    className="mt-3 w-full justify-center"
                    onClick={() => {
                      setOpen(false);
                      setDialog('price');
                    }}
                  >
                    Neuen Preis anfragen
                  </Button>
                  {sale.reservedUntil && (
                    <p className="mt-1.5 text-center text-[11px] text-white/40">
                      möglich bis {dateTime(sale.reservedUntil)}
                    </p>
                  )}
                </>
              )}
              {next && !blocked && (
                <Button className="mt-4 w-full justify-center" icon={ForwardIcon} onClick={forward}>
                  {ACTION[sale.status]}
                </Button>
              )}
              {!next && !onHold && (
                <p className="mt-4 text-center text-xs text-emerald-300/80">Beim Kunden – abgeschlossen.</p>
              )}
              {management && reserved && !closed && sale.reservedUntil && (
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs text-white/50">
                  <span>Bis {dateTime(sale.reservedUntil)}</span>
                  <Button size="sm" variant="ghost" icon={ExtendIcon} disabled={busy} onClick={() => void extend()}>
                    +48 h
                  </Button>
                </div>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {dialog === 'pickup' && (
        <PickupDialog
          sale={sale}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={async (plate) => {
            if (await save('dealer', plate)) setDialog(null);
          }}
        />
      )}
      {dialog === 'price' && <RepriceDialog sale={sale} management={management} onClose={() => setDialog(null)} />}
    </>
  );
}

/** After a rejection: a new price for the same reservation, sent to the Leitung again if needed. */
function RepriceDialog({ sale, management, onClose }: { sale: Sale; management: boolean; onClose: () => void }) {
  const { act, busy } = useAct();
  const [price, setPrice] = useState<number | null>(sale.salePrice);
  const [discount, setDiscount] = useState<number | null>(discountPercent(sale.listPrice, sale.salePrice));
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (price === null) return setError('Bitte einen Preis angeben.');
    if (await act(() => api(`sales/${sale.id}/price`, 'PATCH', { salePrice: price }), 'Neuer Preis gespeichert.'))
      onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Neuer Preis – ${sale.carName}`}>
      <form onSubmit={submit} noValidate>
        <p className="mb-4 text-sm text-white/60">
          Für {sale.customerName}. Abgelehnt wurden {money(sale.salePrice)}.{' '}
          {sale.status === 'onHold'
            ? 'Der Verkauf bleibt zurückgestellt'
            : 'Das Fahrzeug wird wieder für 48 h reserviert'}
          ; ab 10 % Rabatt geht die Anfrage erneut an die Leitung.
        </p>
        <PriceFields
          base={sale.listPrice}
          price={price}
          discount={discount}
          management={management}
          error={error}
          onChange={(p, d) => {
            setPrice(p);
            setDiscount(d);
            setError('');
          }}
        />
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" disabled={busy}>
            Neu anfragen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A row of the timeline. A finished step can be clicked to go back to it. */
function Step({
  step,
  state,
  last,
  onReset,
  note,
}: {
  step: SaleStatus;
  state: 'done' | 'current' | 'todo';
  last: boolean;
  onReset?: () => void;
  note?: string;
}) {
  const marker = {
    done: (
      <span className="flex size-5 items-center justify-center rounded-full bg-gold/20 text-gold">
        <Icon icon={CheckIcon} size={12} />
      </span>
    ),
    current: (
      <span className="flex size-5 items-center justify-center rounded-full border-2 border-gold">
        <span className="size-2 rounded-full bg-gold" />
      </span>
    ),
    todo: <span className="size-5 rounded-full border border-white/20" />,
  }[state];
  const label = (
    <>
      <span className="relative flex flex-col items-center self-stretch">
        {marker}
        {!last && <span className={`w-px flex-1 ${state === 'done' ? 'bg-gold/40' : 'bg-white/12'}`} />}
      </span>
      <span className={`pb-3 pt-0.5 text-sm ${state === 'todo' ? 'text-white/40' : 'text-white'}`}>
        {STEP[step]}
        {state === 'current' && (
          <span className="ml-2 text-[11px] uppercase tracking-wider text-gold">{note ?? 'aktuell'}</span>
        )}
      </span>
    </>
  );
  return (
    <li>
      {state === 'done' && onReset ? (
        <button
          type="button"
          onClick={onReset}
          title="Auf diesen Schritt zurücksetzen"
          className="group flex w-full items-start gap-3 rounded-[3px] text-left focus-visible:outline-2 focus-visible:outline-gold"
        >
          {label}
          <span className="ml-auto pt-1 text-[11px] text-white/0 transition group-hover:text-white/45 group-focus-visible:text-white/45">
            zurücksetzen
          </span>
        </button>
      ) : (
        <div className="flex items-start gap-3">{label}</div>
      )}
    </li>
  );
}

function PickupDialog({
  sale,
  busy,
  onClose,
  onSave,
}: {
  sale: Sale;
  busy: boolean;
  onClose: () => void;
  onSave: (plate: string) => void;
}) {
  const [plate, setPlate] = useState(sale.plate);
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!plate.trim()) return setError('Bitte das Kennzeichen angeben.');
    onSave(plate.trim());
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Abgeholt – ${sale.carName}`}>
      <form onSubmit={submit} noValidate>
        <p className="mb-4 text-sm text-white/60">Für {sale.customerName}. Das Fahrzeug steht danach im Autohaus.</p>
        <TextField
          label="Kennzeichen"
          value={plate}
          onChange={(e) => {
            setPlate(e.target.value);
            setError('');
          }}
          maxLength={20}
          autoFocus
          autoComplete="off"
          required
          error={error}
        />
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" disabled={busy}>
            Ins Autohaus
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
