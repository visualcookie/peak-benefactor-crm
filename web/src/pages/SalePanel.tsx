import { Dialog } from '@base-ui/react/dialog';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { DISCOUNT_APPROVAL_FROM, discountedPrice, unitOnly } from '../../../src/domain/rules.ts';
import { api, useApi, type CatalogCar, type Customer, type SaleStatus, type ShowroomUnit } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { CarImage, Checkbox, Empty, Loading, Switch } from '../ui/display.tsx';
import { TextArea, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CarIcon, CheckIcon, CloseIcon } from '../ui/icons.ts';
import { toast, useAct } from '../ui/overlays.tsx';
import { PriceFields } from './PriceFields.tsx';
import { CustomerField, nameKey } from './CustomerField.tsx';
import { label as labelClass, panel } from '../ui/styles.ts';
import { CarBadges, orderable } from './CarCard.tsx';
import { soldOut, UnitTags, unitPriceRange, unitPriceText } from './UnitParts.tsx';

const NEW = 'new';

interface Props {
  /** undefined: not loaded yet (loading) or not found / not sellable. */
  car: CatalogCar | undefined;
  /** The unit picked in the grid (a Börse card stands for one unit); null: the form's default. */
  unitId?: number | null;
  loading: boolean;
  onClose: () => void;
}

/** The sale form as a panel on the right (full-width sheet below lg). Escape closes it. */
export function SalePanel({ car, unitId = null, loading, onClose }: Props) {
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] transition-opacity data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 lg:bg-black/40" />
        <Dialog.Popup
          ref={popupRef}
          initialFocus={() => popupRef.current?.querySelector<HTMLElement>('input[name="customerName"]') ?? true}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-white/10 bg-panel shadow-2xl shadow-black/60 outline-none transition-transform duration-200 data-[starting-style]:translate-x-full data-[ending-style]:translate-x-full lg:w-[32rem]"
        >
          <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
            <div className="min-w-0">
              <Dialog.Title className="truncate font-display text-3xl leading-tight text-white">
                {car?.name ?? 'Verkaufen'}
              </Dialog.Title>
              {car && <Dialog.Description className="text-sm text-white/50">{car.maker}</Dialog.Description>}
            </div>
            <Dialog.Close className="mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs text-white/75 transition hover:border-white/35 hover:text-white">
              <Icon icon={CloseIcon} size={14} />
              Schließen <span className="ml-1 text-white/35">Esc</span>
            </Dialog.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-5">
            {car && soldOut(car) ? (
              <Empty text="Ausverkauft: kein freies Fahrzeug vorhanden." icon={CarIcon} />
            ) : car ? (
              <SaleForm key={`${car.id}-${unitId}`} car={car} unitId={unitId} />
            ) : loading ? (
              <Loading />
            ) : (
              <Empty text="Dieses Fahrzeug ist nicht verfügbar." icon={CarIcon} />
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** After saving it goes to the Dashboard, where the new sale pulses (router state `highlightSale`). */
function SaleForm({ car, unitId }: { car: CatalogCar; unitId: number | null }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const management = isManagement(user);
  const { act, busy } = useAct();

  /** Sondermodell or Börse: only a unit can be sold, each at its own VK. */
  const only = unitOnly(car.category);
  const range = only ? unitPriceRange(car) : null;
  const picked = car.units.find((u) => u.id === unitId);
  const [unit, setUnit] = useState<string>(
    picked ? String(picked.id) : only && car.units.length > 0 ? String(car.units[0].id) : NEW,
  );
  const [business, setBusiness] = useState(false);
  const [licenceShown, setLicenceShown] = useState(false);
  const unitById = (value: string) => car.units.find((u) => String(u.id) === value);
  const [price, setPrice] = useState<number | null>(unitById(unit)?.listPrice ?? car.listPrice);
  /** Rabatt in percent. Typing it sets the price; editing the price by hand updates it. */
  const [discount, setDiscount] = useState<number | null>(0);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  /** The phone number taken over from a known customer, so picking another one replaces it. */
  const [filledPhone, setFilledPhone] = useState('');
  const customers = useApi<Customer[]>('customers');
  const [plate, setPlate] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{
    customerName?: string;
    price?: string;
    licence?: string;
    plate?: string;
    unit?: string;
  }>({});

  const chosen = unitById(unit);
  const sellsUnit = chosen !== undefined;
  /** The price the sale starts from, also the base of the discount rule. A unit sells at its own VK. */
  // A restock adds its share to the business price as well (the list price already has it).
  const basePrice = (b: boolean, u: ShowroomUnit | undefined) =>
    b && car.businessPrice !== null
      ? car.businessPrice + (car.restock && !u ? car.restockShare : 0)
      : u
        ? u.listPrice
        : car.listPrice;
  const base = basePrice(business, chosen);

  /** A new base price (unit or business price chosen) keeps the discount already given. */
  const rebase = (newBase: number) => setPrice(discountedPrice(newBase, discount ?? 0));
  const chooseUnit = (value: string) => {
    setUnit(value);
    setErrors((x) => ({ ...x, plate: undefined }));
    rebase(basePrice(business, unitById(value)));
  };
  const chooseBusiness = (on: boolean) => {
    setBusiness(on);
    if (!on) setLicenceShown(false);
    rebase(basePrice(on, chosen));
  };

  /** Units added before the Kennzeichen was asked for have none yet: then it is entered here, as before. */
  const asksPlate = sellsUnit && !chosen.plate;
  const discounted = price !== null && price <= base * (1 - DISCOUNT_APPROVAL_FROM);
  // A unit sale needs no approval in the system (agreed in RP or the SMS group); only the discount rule asks.
  const needsApproval = !management && discounted;
  /** Paid now, or reserved for 48 h. A sale that needs approval is always a reservation. */
  const [payment, setPayment] = useState<'paid' | 'reserved'>('paid');
  const reserved = needsApproval || payment === 'reserved';
  /** A showroom unit is already in our garage; anything else still has to be ordered. */
  const status: SaleStatus = reserved ? 'reserved' : sellsUnit ? 'dealer' : 'paid';
  const newOrderHint = only
    ? ''
    : !car.inWeek && car.units.length === 0
      ? 'Auf Anfrage: Bestellung außerhalb des Wochensortiments.'
      : car.restock
        ? `Restock: Kontingent erschöpft · inkl. ${money(car.restockShare)} Restock-Anteil.`
        : !orderable(car)
          ? 'Lagerfahrzeug: Bestellung ohne Kontingent.'
          : '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!customerName.trim()) next.customerName = 'Bitte den Kunden angeben.';
    if (price === null) next.price = 'Bitte einen Preis angeben.';
    if (only && !sellsUnit) next.unit = 'Bitte ein Fahrzeug wählen.';
    if (asksPlate && !plate.trim()) next.plate = 'Bitte das Kennzeichen angeben.';
    if (business && !licenceShown) next.licence = 'Der Gewerbeschein muss gezeigt werden.';
    setErrors(next);
    if (Object.keys(next).length > 0 || price === null) return;

    let saleId: number | undefined;
    const ok = await act(async () => {
      const result = await api<{ id: number; approval: string }>('sales', 'POST', {
        carId: car.id,
        showroomUnitId: chosen?.id,
        customerId: customers.data?.find((c) => nameKey(c.name) === nameKey(customerName))?.id,
        customerName: customerName.trim(),
        phone: phone.trim(),
        // A unit's own Kennzeichen is taken over by the API.
        plate: asksPlate ? plate.trim() : '',
        note: note.trim(),
        salePrice: price,
        status,
        businessPrice: business || undefined,
        licenceShown: business ? licenceShown : undefined,
      });
      saleId = result.id;
      toast.success(
        result.approval === 'pending' ? 'Gespeichert. Wartet auf Freigabe der Leitung.' : 'Verkauf gespeichert.',
      );
    });
    if (ok) navigate('/', { replace: true, state: { highlightSale: saleId } });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="overflow-hidden rounded-[4px] border border-white/10">
        <CarImage car={car} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CarBadges car={car} />
        <span className="text-sm text-white/50">
          Listenpreis{' '}
          <span className="font-semibold tabular-nums text-gold">
            {range ? unitPriceText(range) : money(car.listPrice)}
          </span>
        </span>
      </div>
      {car.note && <p className={`${panel} whitespace-pre-line px-3.5 py-2.5 text-sm text-white/75`}>{car.note}</p>}

      {only && car.units.length === 1 && (
        <div className={`${panel} flex flex-col gap-1.5 px-3.5 py-3`}>
          <span className={labelClass}>Fahrzeug</span>
          <UnitDetail unit={car.units[0]} />
        </div>
      )}
      {!only && car.units.length === 1 && (
        <div className={`${panel} flex flex-col gap-1.5 px-3.5 py-3`}>
          <Checkbox checked={sellsUnit} onCheckedChange={(c) => chooseUnit(c ? String(car.units[0].id) : NEW)}>
            Aussteller verkaufen
          </Checkbox>
          <div className="pl-7">
            <UnitDetail unit={car.units[0]} />
          </div>
        </div>
      )}
      {car.units.length > 1 && (
        <UnitChoice car={car} value={unit} onValueChange={chooseUnit} newHint={newOrderHint} withNew={!only} />
      )}
      {errors.unit && <p className="text-xs text-red-300">{errors.unit}</p>}
      {car.units.length <= 1 && newOrderHint && !sellsUnit && <p className="text-xs text-white/45">{newOrderHint}</p>}

      {car.businessPrice !== null && car.category !== 'exchange' && (
        <div className={`${panel} flex flex-col gap-2.5 px-3.5 py-3`}>
          <Switch checked={business} onCheckedChange={chooseBusiness}>
            Gewerbepreis <span className="tabular-nums text-white/45">{money(car.businessPrice)}</span>
          </Switch>
          {business && (
            <div className="pl-12">
              <Checkbox
                checked={licenceShown}
                onCheckedChange={(c) => {
                  setLicenceShown(c);
                  setErrors((x) => ({ ...x, licence: undefined }));
                }}
              >
                Gewerbeschein wurde gezeigt
              </Checkbox>
              {errors.licence && <p className="mt-1 text-xs text-red-300">{errors.licence}</p>}
            </div>
          )}
        </div>
      )}

      <PriceFields
        base={base}
        price={price}
        discount={discount}
        management={management}
        error={errors.price}
        onChange={(p, d) => {
          setPrice(p);
          setDiscount(d);
          setErrors((x) => ({ ...x, price: undefined }));
        }}
      />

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
      {/* A car still to be ordered gets its Kennzeichen on pickup at the port; a showroom unit has one (older units may not). */}
      <div className={asksPlate ? 'grid grid-cols-2 gap-3' : ''}>
        <TextField
          label="Telefon"
          name="phone"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          maxLength={30}
          autoComplete="off"
        />
        {asksPlate && (
          <TextField
            label="Kennzeichen"
            name="plate"
            value={plate}
            onChange={(e) => setPlate(e.target.value)}
            maxLength={20}
            autoComplete="off"
            required
            error={errors.plate}
          />
        )}
      </div>
      <PaymentChoice value={reserved ? 'reserved' : 'paid'} onValueChange={setPayment} forced={needsApproval} />
      <TextArea label="Notiz" name="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />

      {needsApproval && (
        <p className="rounded-[4px] border border-gold/30 bg-gold/10 px-3.5 py-2.5 text-sm text-gold">
          Rabatt ab 10 %: das Fahrzeug wird reserviert und wartet auf Freigabe der Leitung. Danach den Kunden
          kontaktieren und die Zahlung erhalten.
        </p>
      )}

      <div className="sticky -bottom-5 -mx-5 -mb-5 flex justify-end gap-2 border-t border-white/10 bg-panel px-5 py-4">
        <Dialog.Close render={<Button variant="ghost" />}>Abbrechen</Dialog.Close>
        <Button type="submit" icon={CheckIcon} disabled={busy}>
          {busy ? 'Speichert …' : 'Verkauf speichern'}
        </Button>
      </div>
    </form>
  );
}

/** Kennzeichen, Tuningstand, Ankauf and the unit's own VK. */
function UnitDetail({ unit }: { unit: ShowroomUnit }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <UnitTags unit={unit} />
        <span className="text-sm font-semibold tabular-nums text-gold">VK {money(unit.listPrice)}</span>
      </span>
      <span className="text-xs text-white/45">Gekauft am {date(unit.boughtAt)}</span>
    </span>
  );
}

/** Pick a unit, or (regular cars only) a new order. */
function UnitChoice({
  car,
  value,
  onValueChange,
  newHint,
  withNew,
}: {
  car: CatalogCar;
  value: string;
  onValueChange: (v: string) => void;
  newHint: string;
  withNew: boolean;
}) {
  const options = [
    ...(withNew
      ? [
          {
            value: NEW,
            title: 'Neu bestellen',
            detail: <>{newHint || `Aus dem Wochensortiment · ${money(car.listPrice)}`}</>,
          },
        ]
      : []),
    ...car.units.map((u) => ({ value: String(u.id), title: null, detail: <UnitDetail unit={u} /> })),
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <span id="unit-choice" className={labelClass}>
        Fahrzeug
      </span>
      <RadioGroup
        aria-labelledby="unit-choice"
        value={value}
        onValueChange={(v) => onValueChange(String(v))}
        className="flex flex-col overflow-hidden rounded-[4px] border border-white/10"
      >
        {options.map((o) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI radio inside the label is the input
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-3 border-b border-white/[0.06] px-3.5 py-2.5 transition last:border-b-0 hover:bg-white/[0.03] has-[[data-checked]]:bg-gold/[0.07]"
          >
            <Radio.Root
              value={o.value}
              className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/30 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold data-[checked]:border-gold"
            >
              <Radio.Indicator className="size-2 rounded-full bg-gold data-[unchecked]:hidden" />
            </Radio.Root>
            <span className="flex flex-1 flex-col">
              {o.title && <span className="text-sm text-white/85">{o.title}</span>}
              <span className="text-xs text-white/45">{o.detail}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}

/** Paid now or reserved for 48 h, as two cards. A sale that needs approval can only be reserved. */
function PaymentChoice({
  value,
  onValueChange,
  forced,
}: {
  value: 'paid' | 'reserved';
  onValueChange: (v: 'paid' | 'reserved') => void;
  forced: boolean;
}) {
  const options = [
    {
      value: 'paid' as const,
      title: 'Bezahlt',
      detail: forced ? 'Erst nach der Freigabe möglich' : 'Der Kunde zahlt jetzt',
    },
    {
      value: 'reserved' as const,
      title: 'Reservieren · 48 h',
      detail: forced ? 'Wartet auf Freigabe, danach Zahlung' : 'Zahlung später · verlängern nur durch die Leitung',
    },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <span id="payment-choice" className={labelClass}>
        Zahlung
      </span>
      <RadioGroup
        aria-labelledby="payment-choice"
        value={value}
        onValueChange={(v) => onValueChange(v as 'paid' | 'reserved')}
        className="grid grid-cols-2 gap-2"
      >
        {options.map((o) => {
          const disabled = forced && o.value === 'paid';
          return (
            // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI radio inside the label is the input
            <label
              key={o.value}
              className={`flex items-start gap-3 rounded-[4px] border border-white/10 px-3.5 py-3 transition has-[[data-checked]]:border-gold/60 has-[[data-checked]]:bg-gold/[0.07] ${
                disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-white/[0.03]'
              }`}
            >
              <Radio.Root
                value={o.value}
                disabled={disabled}
                className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/30 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold data-[checked]:border-gold"
              >
                <Radio.Indicator className="size-2 rounded-full bg-gold data-[unchecked]:hidden" />
              </Radio.Root>
              <span className="flex flex-col">
                <span className="text-sm text-white/90">{o.title}</span>
                <span className="text-xs leading-snug text-white/45">{o.detail}</span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
    </div>
  );
}
