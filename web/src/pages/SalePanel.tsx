import { Dialog } from '@base-ui/react/dialog';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useRef, useState } from 'react';
import {
  businessOnly,
  carGroup,
  DISCOUNT_APPROVAL_FROM,
  discountedPrice,
  EXCEPTION_REASON_MAX,
  EXCEPTION_REASON_MISSING,
  orderOnly,
  type SaleStatus,
  unitOnly,
} from '../../../src/domain/rules.ts';
import { api, type CatalogCar, type Customer, type ShowroomUnit } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { CarImage, Checkbox, Empty, Loading, Switch } from '../ui/display.tsx';
import { TextArea, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CarIcon, CheckIcon, CloseIcon } from '../ui/icons.ts';
import { toast, useAct } from '../ui/overlays.tsx';
import { label as labelClass, panel } from '../ui/styles.ts';
import { CarBadges, GroupBadge, orderable } from './CarCard.tsx';
import { CustomerField, nameKey } from './CustomerField.tsx';
import { PriceFields } from './PriceFields.tsx';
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
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60 transition-opacity duration-200 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 lg:bg-black/40" />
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
              {car && (
                <Dialog.Description className="flex flex-wrap items-center gap-2 text-sm text-white/50">
                  {car.maker}
                  <GroupBadge car={car} />
                </Dialog.Description>
              )}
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
  const only = unitOnly(car.category, car.van);
  /** A van: only ordered (never a unit), put on hold instead of reserved. */
  const order = orderOnly(car.category, car.van);
  const range = only ? unitPriceRange(car) : null;
  /** The units that can be sold here: none for a van. */
  const units = order ? [] : car.units;
  const picked = units.find((u) => u.id === unitId);
  const [unit, setUnit] = useState<string>(
    picked ? String(picked.id) : only && units.length > 0 ? String(units[0].id) : NEW,
  );
  const unitById = (value: string) => units.find((u) => String(u.id) === value);
  /** The price the sale starts from, also the base of the discount rule. A unit sells at its own VK. */
  // A restock adds its share to the business price as well (the list price already has it).
  const basePrice = (b: boolean, u: ShowroomUnit | undefined) =>
    b && car.businessPrice !== null
      ? car.businessPrice + (car.restock && !u ? car.restockShare : 0)
      : u
        ? u.listPrice
        : car.listPrice;
  /** A Gewerbepreis can be chosen (Börse cars have none). */
  const hasBusinessPrice = car.businessPrice !== null && car.category !== 'exchange';
  /** A van ordered "mit Panel" (cars with panelOption): Nur Gewerbe. */
  const [withPanel, setWithPanel] = useState(false);
  /** Nur Gewerbe (the car, or a panel sale): Gewerbe is preselected, Privat is an exception with a Grund. */
  const onlyBusiness = businessOnly(car, withPanel);
  const startsBusiness = hasBusinessPrice && onlyBusiness;
  const [business, setBusiness] = useState(startsBusiness);
  /**
   * A van (or a Nur-Gewerbe car) has two prices: VK Woche for private customers, VK Gewerbe for a business.
   * The seller must pick one.
   */
  const asksKind = hasBusinessPrice && (carGroup(car) === 'van' || car.saleTo === 'business');
  const [kindChosen, setKindChosen] = useState(startsBusiness);
  const [licenceShown, setLicenceShown] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');
  const [price, setPrice] = useState<number | null>(() => basePrice(startsBusiness, unitById(unit)));
  /** Rabatt in percent. Typing it sets the price; editing the price by hand updates it. */
  const [discount, setDiscount] = useState<number | null>(0);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  /** The phone number taken over from a known customer, so picking another one replaces it. */
  const [filledPhone, setFilledPhone] = useState('');
  const customers = useQuery(apiQuery<Customer[]>('customers'));
  const [plate, setPlate] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{
    customerName?: string;
    price?: string;
    licence?: string;
    kind?: string;
    reason?: string;
    plate?: string;
    unit?: string;
  }>({});

  const chosen = unitById(unit);
  const sellsUnit = chosen !== undefined;
  const base = basePrice(business, chosen);

  /** A new base price (unit or business price chosen) keeps the discount already given. */
  const rebase = (newBase: number) => setPrice(discountedPrice(newBase, discount ?? 0));
  const chooseUnit = (value: string) => {
    setUnit(value);
    setErrors((x) => ({ ...x, plate: undefined }));
    rebase(basePrice(business, unitById(value)));
  };
  const choosePanel = (on: boolean) => {
    setWithPanel(on);
    // Ticking "mit Panel" makes the sale Nur Gewerbe: Gewerbe is preselected, also over an earlier Privat.
    // A car that is Nur Gewerbe anyway keeps what was picked.
    if (on && hasBusinessPrice && !business && car.saleTo !== 'business') {
      setKindChosen(true);
      setErrors((x) => ({ ...x, kind: undefined }));
      chooseBusiness(true);
    }
  };
  const chooseBusiness = (on: boolean) => {
    setBusiness(on);
    if (!on) setLicenceShown(false);
    rebase(basePrice(on, chosen));
  };
  const chooseKind = (kind: 'private' | 'business') => {
    setKindChosen(true);
    setErrors((x) => ({ ...x, kind: undefined, licence: undefined }));
    chooseBusiness(kind === 'business');
  };

  /** Units added before the Kennzeichen was asked for have none yet: then it is entered here, as before. */
  const asksPlate = sellsUnit && !chosen.plate;
  const discounted = price !== null && price <= base * (1 - DISCOUNT_APPROVAL_FROM);
  /** Privat for a Nur-Gewerbe car (or panel sale): an exception that needs a Grund and the Leitung's approval. */
  const exception = onlyBusiness && !business && (kindChosen || !asksKind);
  // A unit sale needs no approval in the system (agreed in RP or the SMS group); only the discount rule
  // and the Privat exception ask.
  const needsApproval = !management && (discounted || exception);
  /**
   * Paid now, or reserved for 48 h. A sale that needs approval is always a reservation. A van is always paid at
   * the sale: the API puts it on hold while the Freigabe is pending.
   */
  const [payment, setPayment] = useState<'paid' | 'later'>('paid');
  const later = !order && (needsApproval || payment === 'later');
  /** A showroom unit is already in our garage; anything else still has to be ordered. */
  const status: SaleStatus = later ? 'reserved' : sellsUnit ? 'dealer' : 'paid';
  const newOrderHint = only
    ? ''
    : order
      ? 'Van: Bestellung ohne Kontingent, die Leitung bestellt alle 2 Tage.'
      : !car.inWeek && car.units.length === 0
        ? 'Auf Anfrage: Bestellung außerhalb des Wochensortiments.'
        : car.restock
          ? `Restock: Kontingent erschöpft · inkl. ${money(car.restockShare)} Restock-Anteil.`
          : !orderable(car)
            ? 'Lagerfahrzeug: Bestellung ohne Kontingent.'
            : '';

  const licenceField = () => (
    <>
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
    </>
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!customerName.trim()) next.customerName = 'Bitte den Kunden angeben.';
    if (price === null) next.price = 'Bitte einen Preis angeben.';
    if (only && !sellsUnit) next.unit = 'Bitte ein Fahrzeug wählen.';
    if (asksPlate && !plate.trim()) next.plate = 'Bitte das Kennzeichen angeben.';
    if (asksKind && !kindChosen) next.kind = 'Bitte Privat oder Gewerbe wählen.';
    if (business && !licenceShown) next.licence = 'Der Gewerbeschein muss gezeigt werden.';
    if (exception && !exceptionReason.trim()) next.reason = EXCEPTION_REASON_MISSING;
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
        exceptionReason: exception ? exceptionReason.trim() : undefined,
        panel: withPanel || undefined,
      });
      saleId = result.id;
      toast.success(
        result.approval === 'pending' ? 'Gespeichert. Wartet auf Freigabe der Leitung.' : 'Verkauf gespeichert.',
      );
    });
    if (ok) navigate({ to: '/', replace: true, state: { highlightSale: saleId } });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="overflow-hidden rounded-[4px] border border-white/10">
        <CarImage car={car} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* The group is in the header. */}
        <CarBadges car={car} group={false} />
        <span className="text-sm text-white/50">
          Listenpreis{' '}
          <span className="font-semibold tabular-nums text-gold">
            {range ? unitPriceText(range) : money(car.listPrice)}
          </span>
        </span>
      </div>
      {car.note && <p className={`${panel} whitespace-pre-line px-3.5 py-2.5 text-sm text-white/75`}>{car.note}</p>}

      {only && units.length === 1 && (
        <div className={`${panel} flex flex-col gap-1.5 px-3.5 py-3`}>
          <span className={labelClass}>Fahrzeug</span>
          <UnitDetail unit={car.units[0]} />
        </div>
      )}
      {!only && units.length === 1 && (
        <div className={`${panel} flex flex-col gap-1.5 px-3.5 py-3`}>
          <Checkbox checked={sellsUnit} onCheckedChange={(c) => chooseUnit(c ? String(car.units[0].id) : NEW)}>
            Aussteller verkaufen
          </Checkbox>
          <div className="pl-7">
            <UnitDetail unit={car.units[0]} />
          </div>
        </div>
      )}
      {units.length > 1 && (
        <UnitChoice car={car} value={unit} onValueChange={chooseUnit} newHint={newOrderHint} withNew={!only} />
      )}
      {errors.unit && <p className="text-xs text-red-300">{errors.unit}</p>}
      {units.length <= 1 && newOrderHint && !sellsUnit && <p className="text-xs text-white/45">{newOrderHint}</p>}

      {car.panelOption && order && (
        <div className={`${panel} flex flex-col gap-1.5 px-3.5 py-3`}>
          <Checkbox checked={withPanel} onCheckedChange={choosePanel} name="panel">
            mit Panel <span className="text-white/45">(nur Gewerbe)</span>
          </Checkbox>
        </div>
      )}

      {asksKind && car.businessPrice !== null ? (
        <div className="flex flex-col gap-2">
          <CardChoice
            id="kind-choice"
            label="Kunde"
            value={kindChosen ? (business ? 'business' : 'private') : null}
            onValueChange={chooseKind}
            options={[
              {
                value: 'private',
                title: onlyBusiness ? 'Privat (Ausnahme)' : 'Privat',
                detail: `VK Woche · ${money(basePrice(false, chosen))}`,
              },
              { value: 'business', title: 'Gewerbe', detail: `VK Gewerbe · ${money(basePrice(true, chosen))}` },
            ]}
          />
          {errors.kind && <p className="text-xs text-red-300">{errors.kind}</p>}
          {business && (
            <div className="rounded-[4px] border border-gold/30 bg-gold/10 px-3.5 py-2.5">
              <p className="mb-2 text-sm text-gold">Gewerbe: nach dem Gewerbeschein fragen.</p>
              {licenceField()}
            </div>
          )}
        </div>
      ) : (
        car.businessPrice !== null &&
        car.category !== 'exchange' && (
          <div className={`${panel} flex flex-col gap-2.5 px-3.5 py-3`}>
            <Switch checked={business} onCheckedChange={chooseBusiness}>
              Gewerbepreis <span className="tabular-nums text-white/45">{money(car.businessPrice)}</span>
            </Switch>
            {business && <div className="pl-12">{licenceField()}</div>}
          </div>
        )
      )}

      {exception && (
        <div className="flex flex-col gap-2 rounded-[4px] border border-gold/30 bg-gold/10 px-3.5 py-2.5">
          <p className="text-sm text-gold">
            {withPanel && car.saleTo !== 'business' ? 'Mit Panel: nur für Gewerbe.' : 'Nur für Gewerbe.'} Privat ist
            eine Ausnahme und braucht die Freigabe der Leitung.
          </p>
          <TextArea
            label="Grund für die Ausnahme"
            name="exceptionReason"
            value={exceptionReason}
            onChange={(e) => {
              setExceptionReason(e.target.value);
              setErrors((x) => ({ ...x, reason: undefined }));
            }}
            maxLength={EXCEPTION_REASON_MAX}
            required
            error={errors.reason}
          />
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
      {!order && <PaymentChoice value={later ? 'later' : 'paid'} onValueChange={setPayment} forced={needsApproval} />}
      <TextArea label="Notiz" name="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />

      {needsApproval && (
        <p className="rounded-[4px] border border-gold/30 bg-gold/10 px-3.5 py-2.5 text-sm text-gold">
          {[discounted && 'Rabatt ab 10 %', exception && 'Privat trotz „Nur Gewerbe“'].filter(Boolean).join(' und ')}:{' '}
          {order
            ? 'Wartet auf Freigabe: der Van ist so lange zurückgestellt. Wird sie abgelehnt, bekommt der Kunde sein Geld zurück.'
            : 'das Fahrzeug wird reserviert und wartet auf Freigabe der Leitung. Danach den Kunden kontaktieren und die Zahlung erhalten.'}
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

/** Paid now or reserved for 48 h (not for vans: they are paid at the sale). A sale that needs approval can only be reserved. */
function PaymentChoice({
  value,
  onValueChange,
  forced,
}: {
  value: 'paid' | 'later';
  onValueChange: (v: 'paid' | 'later') => void;
  forced: boolean;
}) {
  return (
    <CardChoice
      id="payment-choice"
      label="Zahlung"
      value={value}
      onValueChange={onValueChange}
      options={[
        {
          value: 'paid',
          title: 'Bezahlt',
          detail: forced ? 'Erst nach der Freigabe möglich' : 'Der Kunde zahlt jetzt',
          disabled: forced,
        },
        {
          value: 'later',
          title: 'Reservieren · 48 h',
          detail: forced ? 'Wartet auf Freigabe, danach Zahlung' : 'Zahlung später · verlängern nur durch die Leitung',
        },
      ]}
    />
  );
}

/** Two options as cards side by side; `value` null: none picked yet. */
function CardChoice<T extends string>({
  id,
  label,
  value,
  onValueChange,
  options,
}: {
  id: string;
  label: string;
  value: T | null;
  onValueChange: (v: T) => void;
  options: { value: T; title: string; detail: string; disabled?: boolean }[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className={labelClass}>
        {label}
      </span>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={(v) => onValueChange(v as T)}
        className="grid grid-cols-2 gap-2"
      >
        {options.map((o) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI radio inside the label is the input
          <label
            key={o.value}
            className={`flex items-start gap-3 rounded-[4px] border border-white/10 px-3.5 py-3 transition has-[[data-checked]]:border-gold/60 has-[[data-checked]]:bg-gold/[0.07] ${
              o.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-white/[0.03]'
            }`}
          >
            <Radio.Root
              value={o.value}
              disabled={o.disabled}
              className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/30 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold data-[checked]:border-gold"
            >
              <Radio.Indicator className="size-2 rounded-full bg-gold data-[unchecked]:hidden" />
            </Radio.Root>
            <span className="flex flex-col">
              <span className="text-sm text-white/90">{o.title}</span>
              <span className="text-xs leading-snug tabular-nums text-white/45">{o.detail}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}
