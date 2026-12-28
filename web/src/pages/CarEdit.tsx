import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import {
  catalogPrice,
  DEFAULT_CATALOG_MARKUP,
  orderOnly,
  SALE_TO,
  SALE_TO_LABEL,
  type SaleTo,
  unitOnly,
  weekPrice,
} from '../../../src/domain/rules.ts';
import { ApiError, api, type CatalogCar, type Category, type Settings, uploadImage } from '../lib/api.ts';
import { costLabel } from '../lib/carGroups.ts';
import { CATEGORY, money, percent } from '../lib/format.ts';
import { apiQuery, refresh } from '../lib/query.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, CarImage, Checkbox, ErrorState, Loading, PageHeader, Switch } from '../ui/display.tsx';
import { NumberField, Select, TextArea, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CheckIcon, DeleteIcon, ImageUploadIcon, ShowroomIcon } from '../ui/icons.ts';
import { toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { label as labelClass, panel } from '../ui/styles.ts';
import { GroupBadge } from './CarCard.tsx';
import { checkImageFile, ImageCropDialog } from './ImageCropDialog.tsx';
import { ShowroomUnits } from './ShowroomUnits.tsx';

interface Form {
  name: string;
  maker: string;
  klass: string;
  category: Category;
  /** A Benefactor van: shown to sellers as the group "Van" (a Börse car stays Börse). */
  van: boolean;
  /** Verkauf an: stored for any car, edited for vans. */
  saleTo: SaleTo;
  /** Vans only: can be ordered "mit Panel" (a panel sale is Nur Gewerbe). */
  panelOption: boolean;
  /** The name to spawn the car with in the game. */
  spawnName: string;
  costPrice: number | null;
  /** Percent as typed (22.5), not tenths. */
  margin: number | null;
  businessPrice: number | null;
  note: string;
}
type FieldErrors = Partial<Record<keyof Form, string>>;

const EMPTY: Form = {
  name: '',
  maker: '',
  klass: '',
  category: 'core',
  van: false,
  saleTo: 'all',
  panelOption: false,
  spawnName: '',
  costPrice: null,
  margin: 0,
  businessPrice: null,
  note: '',
};
const SALE_TO_OPTIONS = SALE_TO.map((value) => ({ value, label: SALE_TO_LABEL[value] }));
// `none` stays in the database for old placeholder cars but is no longer a choice.
const CATEGORY_OPTIONS = (Object.keys(CATEGORY) as Category[])
  .filter((value) => value !== 'none')
  .map((value) => ({ value, label: CATEGORY[value] }));

const fromCar = (car: CatalogCar): Form => ({
  name: car.name,
  maker: car.maker,
  klass: car.klass,
  category: car.category,
  van: car.van,
  saleTo: car.saleTo,
  panelOption: car.panelOption,
  spawnName: car.spawnName ?? '',
  costPrice: car.costPrice ?? null,
  margin: car.margin === undefined ? null : car.margin / 10,
  businessPrice: car.businessPrice,
  note: car.note,
});

function validate(f: Form): FieldErrors {
  const errors: FieldErrors = {};
  if (!f.name.trim()) errors.name = 'Bitte einen Namen eingeben.';
  if (f.category === 'none') errors.category = 'Bitte eine Kategorie wählen.';
  // A Börse car's purchase price is its Startgebot.
  const exchange = f.category === 'exchange';
  if (f.costPrice === null) errors.costPrice = exchange ? 'Bitte das Startgebot eingeben.' : 'Bitte den EK eingeben.';
  else if (f.costPrice < 0)
    errors.costPrice = exchange ? 'Das Startgebot darf nicht negativ sein.' : 'Der EK darf nicht negativ sein.';
  if (f.margin === null) errors.margin = 'Bitte eine Marge eingeben.';
  else if (f.margin < 0 || f.margin > 1000) errors.margin = 'Die Marge muss zwischen 0 und 1.000 % liegen.';
  if (f.businessPrice !== null && f.businessPrice < 0) errors.businessPrice = 'Der Preis darf nicht negativ sein.';
  if (f.note.length > 500) errors.note = 'Höchstens 500 Zeichen.';
  if (f.spawnName.trim().length > 50) errors.spawnName = 'Höchstens 50 Zeichen.';
  return errors;
}

export function CarEdit() {
  const { id: idParam } = useParams({ strict: false });
  const id = idParam === undefined ? null : Number(idParam);
  const isNew = id === null;
  const navigate = useNavigate();
  const router = useRouter();
  // Opened from the list: back returns there (group and search kept, the browser's back button agrees).
  const fromList = useLocation({ select: (l) => l.state.fromList });
  const toList = (replace = false) => {
    if (fromList) router.history.back();
    else navigate({ to: '/fahrzeuge', replace });
  };

  const { data: cars, error: loadError, isLoading } = useQuery(apiQuery<CatalogCar[]>(isNew ? null : 'catalog'));
  const { data: settings } = useQuery(apiQuery<Settings>('settings'));
  const markup = settings?.catalogMarkup ?? DEFAULT_CATALOG_MARKUP;
  const car = id === null ? undefined : cars?.find((c) => c.id === id);

  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  // The form is filled once per car, so a refresh() does not overwrite what is being typed.
  const filledFor = useRef<number | 'new' | null>(null);

  useEffect(() => {
    if (isNew) {
      if (filledFor.current !== 'new') {
        filledFor.current = 'new';
        setForm(EMPTY);
        setErrors({});
        setServerError('');
      }
    } else if (car && filledFor.current !== car.id) {
      filledFor.current = car.id;
      setForm(fromCar(car));
      setErrors({});
      setServerError('');
    }
  }, [isNew, car]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    if (Object.values(found).some(Boolean) || saving) return;
    const body = {
      name: form.name.trim(),
      maker: form.maker.trim(),
      klass: form.klass.trim(),
      category: form.category,
      van: form.van,
      saleTo: form.saleTo,
      panelOption: orderOnly(form.category, form.van) && form.panelOption,
      spawnName: form.spawnName.trim(),
      costPrice: Math.round(form.costPrice!),
      margin: Math.round(form.margin! * 10),
      businessPrice: form.businessPrice === null ? null : Math.round(form.businessPrice),
      note: form.note,
    };
    setSaving(true);
    setServerError('');
    try {
      if (isNew) {
        const created = await api<{ id: number; restored: boolean }>('cars', 'POST', body);
        toast.success(created.restored ? 'Entferntes Fahrzeug mit diesem Namen wiederhergestellt.' : 'Gespeichert.');
        refresh();
        navigate({ to: '/fahrzeuge/$id', params: { id: String(created.id) }, replace: true });
      } else {
        await api(`cars/${id}`, 'PUT', body);
        toast.success('Gespeichert.');
        refresh();
      }
    } catch (err) {
      const message = (err as Error).message;
      setServerError(message);
      if (err instanceof ApiError && err.status === 409) setErrors((x) => ({ ...x, name: message }));
    } finally {
      setSaving(false);
    }
  };

  const confirm = useConfirm();
  const remove = async () => {
    if (
      !car ||
      !(await confirm(`„${car.name}“ entfernen? Bestehende Verkäufe bleiben erhalten.`, {
        confirmLabel: 'Entfernen',
        danger: true,
      }))
    )
      return;
    try {
      await api(`cars/${car.id}`, 'DELETE');
      toast.success(`${car.name} entfernt.`);
      refresh();
      toList(true);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const back = (
    <Link
      to="/fahrzeuge"
      onClick={(e) => {
        if (!fromList) return;
        e.preventDefault();
        toList();
      }}
      className="text-sm text-white/55 hover:text-gold"
    >
      ← Alle Fahrzeuge
    </Link>
  );

  if (!isNew) {
    if (id === null || !Number.isInteger(id))
      return (
        <>
          {back}
          <div className="mt-4">
            <ErrorState text="Fahrzeug nicht gefunden." />
          </div>
        </>
      );
    if (loadError)
      return (
        <>
          {back}
          <div className="mt-4">
            <ErrorState text={loadError.message} />
          </div>
        </>
      );
    if (isLoading || !cars)
      return (
        <>
          {back}
          <Loading />
        </>
      );
    if (!car)
      return (
        <>
          {back}
          <div className="mt-4">
            <ErrorState text="Fahrzeug nicht gefunden." />
          </div>
        </>
      );
  }

  const cost = form.costPrice ?? 0;
  const liveWeek =
    form.costPrice !== null && form.margin !== null ? weekPrice(Math.round(cost), Math.round(form.margin * 10)) : null;
  const liveCatalog = form.costPrice !== null ? catalogPrice(Math.round(cost), form.category, markup) : null;
  const only = unitOnly(form.category, form.van);
  /** A van: only ever ordered (no quota, no showroom units), at VK Woche. */
  const order = orderOnly(form.category, form.van);
  const exchange = form.category === 'exchange';
  /** An existing car never becomes a Sondermodell or Börse car: it is deleted and created new (the API refuses it). */
  const unitCategory = (c: Category) => c === 'special' || c === 'exchange';
  const categoryOptions = isNew
    ? CATEGORY_OPTIONS
    : CATEGORY_OPTIONS.filter((o) => !unitCategory(o.value) || o.value === car!.category);
  const categoryLocked = !isNew && !unitCategory(car!.category);
  /** A Sondermodell van without "Van" would be a Sondermodell: also refused for an existing car. */
  const vanLocked = !isNew && unitOnly(form.category, false) && !unitOnly(car!.category, car!.van);
  /** Verkauf an matters for the vans (a Börse car has no Gewerbepreis); a set value stays visible to change it back. */
  const showSaleTo = (form.van && !exchange) || form.saleTo !== 'all';

  return (
    <>
      <div className="mb-3">{back}</div>
      <PageHeader
        title={isNew ? 'Neues Fahrzeug' : car!.name}
        subtitle={
          isNew ? 'Ein Bild kann nach dem Speichern hinzugefügt werden.' : `${car!.maker} · ${CATEGORY[car!.category]}`
        }
        actions={
          car && (
            <div className="flex gap-1">
              <GroupBadge car={car} />
              {car.inWeek && <Badge tone="gold">Woche</Badge>}
              {car.units.length > 0 && (
                <Badge tone="green">
                  <Icon icon={ShowroomIcon} size={12} />
                  Aussteller ×{car.units.length}
                </Badge>
              )}
              {car.heldUnits.length > 0 && <Badge tone="neutral">Nicht zum Verkauf ×{car.heldUnits.length}</Badge>}
            </div>
          )
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <form onSubmit={save} noValidate className={`${panel} p-5`}>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Name"
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  error={errors.name}
                  className="sm:col-span-2"
                  required
                  autoFocus={isNew}
                />
                <TextField
                  label="Hersteller"
                  value={form.maker}
                  onChange={(e) => set('maker', e.target.value)}
                  error={errors.maker}
                />
                <TextField
                  label="Klasse"
                  value={form.klass}
                  onChange={(e) => set('klass', e.target.value)}
                  error={errors.klass}
                />
                <div className="flex flex-col gap-2.5">
                  <Select
                    label="Kategorie"
                    value={form.category === 'none' ? null : form.category}
                    onValueChange={(v) => set('category', v)}
                    options={categoryOptions}
                    placeholder="Bitte wählen"
                    error={errors.category}
                    hint={
                      only
                        ? 'Nur als Aussteller verkaufbar: kein Kontingent, kein Restock, keine Bestellung.'
                        : order
                          ? 'Van: nur auf Bestellung, ohne Kontingent, auch außerhalb der Woche. Keine Aussteller.'
                          : categoryLocked
                            ? 'Sondermodell und Börse nur beim Anlegen eines neuen Fahrzeugs.'
                            : undefined
                    }
                  />
                  <Switch checked={form.van} onCheckedChange={(c) => set('van', c)}>
                    <span>
                      Van
                      <span className="block text-[11px] text-white/40">
                        {exchange
                          ? 'Börsenfahrzeuge bleiben für Verkäufer „Börse“.'
                          : vanLocked
                            ? 'Muss ein Van bleiben: ohne „Van“ wäre es ein Sondermodell, das geht nur beim Anlegen.'
                            : 'Verkäufer sehen das Fahrzeug in der Gruppe „Van“. Nur auf Bestellung.'}
                      </span>
                    </span>
                  </Switch>
                  {order && (
                    <Checkbox
                      checked={form.panelOption}
                      onCheckedChange={(c) => set('panelOption', c)}
                      name="panelOption"
                    >
                      <span>
                        Mit Panel bestellbar
                        <span className="block text-[11px] text-white/40">
                          Ein Verkauf mit Panel ist nur für Gewerbe.
                        </span>
                      </span>
                    </Checkbox>
                  )}
                </div>
                <TextField
                  label="Spawnname"
                  value={form.spawnName}
                  onChange={(e) => set('spawnName', e.target.value)}
                  error={errors.spawnName}
                  maxLength={50}
                  autoComplete="off"
                />
                <NumberField
                  label={costLabel(form.category)}
                  value={form.costPrice}
                  onValueChange={(v) => set('costPrice', v)}
                  min={0}
                  step={1000}
                  suffix="$"
                  error={errors.costPrice}
                  required
                />
                <NumberField
                  label="Marge"
                  value={form.margin}
                  onValueChange={(v) => set('margin', v)}
                  min={0}
                  max={1000}
                  step={0.1}
                  format={{ maximumFractionDigits: 1 }}
                  suffix="%"
                  error={errors.margin}
                  required
                />
                <NumberField
                  label="VK Gewerbe"
                  value={form.businessPrice}
                  onValueChange={(v) => set('businessPrice', v)}
                  min={0}
                  step={1000}
                  suffix="$"
                  error={errors.businessPrice}
                  hint="Optional. Leer = kein Gewerbepreis."
                  className={showSaleTo ? undefined : 'sm:col-span-2'}
                />
                {showSaleTo && (
                  <Select
                    label="Verkauf an"
                    value={form.saleTo}
                    onValueChange={(v) => set('saleTo', v)}
                    options={SALE_TO_OPTIONS}
                    hint={
                      form.saleTo === 'business'
                        ? 'Privat nur als Ausnahme mit Grund und Freigabe der Leitung.'
                        : 'Der Verkäufer wählt Privat oder Gewerbe.'
                    }
                  />
                )}
                <TextArea
                  label="Notiz"
                  value={form.note}
                  onChange={(e) => set('note', e.target.value)}
                  error={errors.note}
                  maxLength={500}
                  className="sm:col-span-2"
                />
              </div>

              <aside
                className="flex flex-col gap-3 self-start rounded-[4px] border border-gold/25 bg-gold/[0.04] p-4"
                aria-live="polite"
              >
                <span className={labelClass}>Preise</span>
                <div>
                  <div className="text-xs text-white/50">VK Woche</div>
                  <div className="font-display text-3xl text-white tabular-nums">
                    {liveWeek === null ? '—' : money(liveWeek)}
                  </div>
                  <div className="text-[11px] text-white/40">
                    {form.category === 'exchange'
                      ? 'Richtwert. Jedes Börsenfahrzeug hat eigenes Startgebot und eigene Marge.'
                      : form.category === 'special' && !order
                        ? 'Richtwert. Jeder Aussteller: eigener EK + diese Marge.'
                        : 'EK + Marge, aufgerundet auf 1.000 $'}
                  </div>
                </div>
                {only || order ? (
                  <p className="rounded-[3px] border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/75">
                    {only ? 'Nur als Aussteller verkaufbar' : 'Nur auf Bestellung, zum VK Woche'}
                  </p>
                ) : (
                  <div>
                    <div className="text-xs text-white/50">VK Katalog</div>
                    <div className="font-display text-3xl text-white tabular-nums">
                      {liveCatalog === null ? '—' : money(liveCatalog)}
                    </div>
                    <div className="text-[11px] text-white/40">EK + {percent(markup)}, aufgerundet auf 10.000 $</div>
                  </div>
                )}
              </aside>
            </div>

            {serverError && (
              <div className="mt-4">
                <ErrorState text={serverError} />
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              {car && (
                <Button
                  variant="danger"
                  icon={DeleteIcon}
                  onClick={() => void remove()}
                  disabled={saving}
                  className="mr-auto"
                >
                  Fahrzeug entfernen
                </Button>
              )}
              <Button variant="ghost" onClick={() => toList()}>
                Zurück
              </Button>
              <Button type="submit" icon={isNew ? AddIcon : CheckIcon} disabled={saving}>
                {saving ? 'Speichert …' : isNew ? 'Anlegen' : 'Speichern'}
              </Button>
            </div>
          </form>
        </div>

        {car && (
          <div className="flex flex-col gap-6">
            <PictureArea car={car} />
            {/* Vans are only ordered: no units to add (old ones can still be removed). */}
            {(!orderOnly(car.category, car.van) || car.units.length + car.heldUnits.length > 0) && (
              <ShowroomUnits car={car} />
            )}
          </div>
        )}
      </div>
    </>
  );
}

function PictureArea({ car }: { car: CatalogCar }) {
  // The file stays after closing, so the crop dialog fades out with the picture still in it.
  const [file, setFile] = useState<File | null>(null);
  const [cropping, setCropping] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const { act, busy } = useAct();

  const pick = (f: File | undefined | null) => {
    if (f && checkImageFile(f)) {
      setFile(f);
      setCropping(true);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files[0]);
  };

  const upload = async (blob: Blob) => {
    const ok = await act(() => uploadImage(car.id, blob), 'Bild gespeichert.');
    if (ok) setCropping(false);
  };

  const remove = async () => {
    if (!(await confirm(`Bild von ${car.name} entfernen?`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await act(() => api(`cars/${car.id}/image`, 'DELETE'), 'Bild entfernt.');
  };

  return (
    <section className={`${panel} p-5`}>
      <h2 className="mb-3 text-2xl">Bild</h2>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop zone for files; the buttons inside do the same by keyboard */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`relative overflow-hidden rounded-[4px] border transition ${over ? 'border-gold ring-2 ring-gold/40' : 'border-white/10'}`}
      >
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="block w-full cursor-pointer"
          aria-label="Bild auswählen"
        >
          <CarImage car={car} />
        </button>
        {over && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/60 text-sm font-semibold text-gold">
            Bild hier ablegen
          </div>
        )}
      </div>
      <p className="mt-2 text-xs text-white/40">
        Klicken oder ein Bild hierher ziehen (WebP, JPEG oder PNG, max. 8 MB).
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={ImageUploadIcon}
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          Bild ersetzen
        </Button>
        {car.imageUrl && (
          <Button variant="danger" size="sm" icon={DeleteIcon} onClick={() => void remove()} disabled={busy}>
            Bild entfernen
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/webp,image/jpeg,image/png"
        className="hidden"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <ImageCropDialog file={file} open={cropping} onClose={() => setCropping(false)} onDone={upload} />
    </section>
  );
}
