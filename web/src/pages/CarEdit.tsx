import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { catalogPrice, DEFAULT_CATALOG_MARKUP, unitOnly, weekPrice } from '../../../src/domain/rules.ts';
import {
  api,
  ApiError,
  refresh,
  uploadImage,
  useApi,
  type CatalogCar,
  type Category,
  type Settings,
} from '../lib/api.ts';
import { CATEGORY, money, percent } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, CarImage, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { NumberField, Select, TextArea, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CheckIcon, DeleteIcon, ImageUploadIcon, ShowroomIcon } from '../ui/icons.ts';
import { toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { label as labelClass, panel } from '../ui/styles.ts';
import { checkImageFile, ImageCropDialog } from './ImageCropDialog.tsx';
import { ShowroomUnits } from './ShowroomUnits.tsx';

interface Form {
  name: string;
  maker: string;
  klass: string;
  category: Category;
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
  spawnName: '',
  costPrice: null,
  margin: 0,
  businessPrice: null,
  note: '',
};
const CATEGORY_OPTIONS = (Object.keys(CATEGORY) as Category[]).map((value) => ({ value, label: CATEGORY[value] }));

const fromCar = (car: CatalogCar): Form => ({
  name: car.name,
  maker: car.maker,
  klass: car.klass,
  category: car.category,
  spawnName: car.spawnName ?? '',
  costPrice: car.costPrice ?? null,
  margin: car.margin === undefined ? null : car.margin / 10,
  businessPrice: car.businessPrice,
  note: car.note,
});

function validate(f: Form): FieldErrors {
  const errors: FieldErrors = {};
  if (!f.name.trim()) errors.name = 'Bitte einen Namen eingeben.';
  if (f.costPrice === null) errors.costPrice = 'Bitte den EK eingeben.';
  else if (f.costPrice < 0) errors.costPrice = 'Der EK darf nicht negativ sein.';
  if (f.margin === null) errors.margin = 'Bitte eine Marge eingeben.';
  else if (f.margin < 0 || f.margin > 1000) errors.margin = 'Die Marge muss zwischen 0 und 1.000 % liegen.';
  if (f.businessPrice !== null && f.businessPrice < 0) errors.businessPrice = 'Der Preis darf nicht negativ sein.';
  if (f.note.length > 500) errors.note = 'Höchstens 500 Zeichen.';
  if (f.spawnName.trim().length > 50) errors.spawnName = 'Höchstens 50 Zeichen.';
  return errors;
}

export function CarEdit() {
  const { id: idParam } = useParams();
  const id = idParam === undefined ? null : Number(idParam);
  const isNew = id === null;
  const navigate = useNavigate();

  const { data: cars, error: loadError, loading } = useApi<CatalogCar[]>(isNew ? null : 'catalog');
  const { data: settings } = useApi<Settings>('settings');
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
        navigate(`/fahrzeuge/${created.id}`, { replace: true });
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
      navigate('/fahrzeuge', { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const back = (
    <Link to="/fahrzeuge" className="text-sm text-white/55 hover:text-gold">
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
            <ErrorState text={loadError} />
          </div>
        </>
      );
    if (loading || !cars)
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
  const only = unitOnly(form.category);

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
              {car.inWeek && <Badge tone="gold">Woche</Badge>}
              {car.units.length > 0 && (
                <Badge tone="blue">
                  <Icon icon={ShowroomIcon} size={12} />
                  Aussteller ×{car.units.length}
                </Badge>
              )}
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
                <Select
                  label="Kategorie"
                  value={form.category}
                  onValueChange={(v) => set('category', v)}
                  options={CATEGORY_OPTIONS}
                  hint={
                    only ? 'Nur als Aussteller verkaufbar: kein Kontingent, kein Restock, keine Bestellung.' : undefined
                  }
                />
                <TextField
                  label="Spawnname"
                  value={form.spawnName}
                  onChange={(e) => set('spawnName', e.target.value)}
                  error={errors.spawnName}
                  maxLength={50}
                  autoComplete="off"
                />
                <NumberField
                  label="EK"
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
                  className="sm:col-span-2"
                />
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
                      ? 'Richtwert. Jedes Börsenfahrzeug hat eigenen EK und eigene Marge.'
                      : form.category === 'special'
                        ? 'Richtwert. Jeder Aussteller: eigener EK + diese Marge.'
                        : 'EK + Marge, aufgerundet auf 1.000 $'}
                  </div>
                </div>
                {only ? (
                  <p className="rounded-[3px] border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/75">
                    Nur als Aussteller verkaufbar
                  </p>
                ) : (
                  <div>
                    <div className="text-xs text-white/50">VK Katalog</div>
                    <div className="font-display text-3xl text-white tabular-nums">
                      {liveCatalog === null ? '—' : money(liveCatalog)}
                    </div>
                    <div className="text-[11px] text-white/40">
                      {form.category === 'none'
                        ? 'Ohne Kategorie kein Katalogpreis.'
                        : `EK + ${percent(markup)}, aufgerundet auf 10.000 $`}
                    </div>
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
              <Button variant="ghost" onClick={() => navigate('/fahrzeuge')}>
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
            <ShowroomUnits car={car} />
          </div>
        )}
      </div>
    </>
  );
}

function PictureArea({ car }: { car: CatalogCar }) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const { act, busy } = useAct();

  const pick = (f: File | undefined | null) => {
    if (f && checkImageFile(f)) setFile(f);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files[0]);
  };

  const upload = async (blob: Blob) => {
    const ok = await act(() => uploadImage(car.id, blob), 'Bild gespeichert.');
    if (ok) setFile(null);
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
      <ImageCropDialog file={file} open={file !== null} onClose={() => setFile(null)} onDone={upload} />
    </section>
  );
}
