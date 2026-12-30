import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { ACTIVITY_AREAS, type ActivityArea, RANK_LABEL, RANKS, type Rank } from '../../../src/domain/rules.ts';
import {
  type Activity,
  ApiError,
  api,
  type Figures,
  type ProfileApproval,
  type Profile as ProfileData,
  type ProfilePayout,
  type Role,
} from '../lib/api.ts';
import { approvalDate } from '../lib/documents.ts';
import { kwLabel } from '../lib/expenses.ts';
import { money, ROLE } from '../lib/format.ts';
import { AREA_LABEL, activityTime, deleteQuestion } from '../lib/profile.ts';
import { apiQuery, queryClient, refresh } from '../lib/query.ts';
import { isManagement, meQuery, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, Checkbox, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { Select, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CheckIcon, DeleteIcon, IbanIcon, LockIcon, PhoneIcon, UnlockIcon } from '../ui/icons.ts';
import { toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, table, td, th } from '../ui/styles.ts';
import { NotFound } from './NotFound.tsx';
import { PAYOUT_KIND } from './PayoutHistory.tsx';

const PAGE_SIZE = 50;
const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: 'sales', label: ROLE.sales },
  { value: 'management', label: ROLE.management },
];
const RANK_OPTIONS = RANKS.map((r) => ({ value: r, label: RANK_LABEL[r] }));
const isStandIn = (email: string) => email.endsWith('@benefactor.invalid');

/** "Mein Profil" (/profil) and a member's profile (/team/:id): contact, figures and timeline. */
export function Profile() {
  const { id: param } = useParams({ strict: false });
  const { user: me } = useSession();
  const id = param === undefined ? me.id : Number(param);
  const valid = Number.isInteger(id) && id > 0;
  const { data, error, isLoading } = useQuery(apiQuery<ProfileData>(valid ? `users/${id}/profile` : null));

  if (!valid) return <NotFound />;
  if (error)
    return error instanceof ApiError && error.status === 404 ? <NotFound /> : <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;

  const own = data.user.id === me.id;
  const management = isManagement(me);
  const { user } = data;

  return (
    <>
      {param !== undefined && (
        <p className="mb-2 text-sm">
          <Link to="/team" className="text-white/50 hover:text-gold">
            ← Team
          </Link>
        </p>
      )}
      <PageHeader
        title={user.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={user.role === 'management' ? 'gold' : 'neutral'}>{ROLE[user.role]}</Badge>
            {!user.active && <Badge tone="red">Gesperrt</Badge>}
            {user.itFirm && <Badge tone="gold">IT-Firma</Badge>}
            {own && <span>Mein Profil</span>}
          </span>
        }
      />

      <div className="mb-8 grid gap-6 lg:grid-cols-2">
        <section className={`${panel} p-4`}>
          <h2 className="mb-4 font-display text-2xl">Angaben</h2>
          {/* Keyed on the saved values, so the form starts over after a reload. */}
          <Details
            key={`${user.name}|${user.email}|${user.role}|${user.phone}|${user.iban}|${user.active}|${user.rank}|${user.employedFrom}|${user.employedUntil}|${user.itFirm}`}
            data={data}
            mode={management && !isStandIn(user.email) ? 'management' : own ? 'own' : 'read'}
            own={own}
          />
        </section>
        <section className={panel}>
          <h2 className="px-4 pt-4 font-display text-2xl">Zahlen</h2>
          <FigureTable week={data.figures.week} total={data.figures.total} pickups={management} />
        </section>
      </div>

      {(own || management) && <Payouts payouts={data.payouts} />}

      <Approvals approvals={data.approvals} />

      <Timeline key={id} userId={id} first={data.activities} />
    </>
  );
}

type Mode = 'management' | 'own' | 'read';

function Details({ data, mode, own }: { data: ProfileData; mode: Mode; own: boolean }) {
  const { user } = data;
  const confirm = useConfirm();
  const lock = useAct();
  const navigate = useNavigate();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<Role>(user.role);
  const [rank, setRank] = useState<Rank>(user.rank ?? 'angestellt');
  const [employedFrom, setEmployedFrom] = useState(user.employedFrom ?? '');
  const [employedUntil, setEmployedUntil] = useState(user.employedUntil ?? '');
  const [itFirm, setItFirm] = useState(Boolean(user.itFirm));
  const [phone, setPhone] = useState(user.phone);
  const [iban, setIban] = useState(user.iban);
  const [ibanError, setIbanError] = useState('');
  const [busy, setBusy] = useState(false);

  if (mode === 'read') {
    return (
      <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-white/45">Telefon</dt>
        <dd className="flex items-center gap-1.5">
          <Icon icon={PhoneIcon} size={14} className="text-white/40" />
          {user.phone || '–'}
        </dd>
        <dt className="text-white/45">IBAN</dt>
        <dd className="flex items-center gap-1.5 tabular-nums">
          <Icon icon={IbanIcon} size={14} className="text-white/40" />
          {user.iban || '–'}
        </dd>
      </dl>
    );
  }

  const changed =
    phone !== user.phone ||
    iban !== user.iban ||
    (mode === 'management' &&
      (name.trim() !== user.name ||
        email.trim() !== user.email ||
        role !== user.role ||
        rank !== user.rank ||
        employedFrom !== (user.employedFrom ?? '') ||
        employedUntil !== (user.employedUntil ?? '') ||
        itFirm !== Boolean(user.itFirm)));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setIbanError('');
    try {
      if (mode === 'management') {
        await api(`users/${user.id}`, 'PATCH', {
          name: name.trim(),
          email: email.trim(),
          phone,
          iban,
          ...(own ? {} : { role, rank }),
          employedFrom: employedFrom || null,
          employedUntil: employedUntil || null,
          itFirm,
        });
      } else {
        await api('profile', 'PATCH', { phone, iban });
      }
      toast.success('Gespeichert.');
      refresh();
      // The sidebar shows the session's name.
      if (own && mode === 'management' && name.trim() !== user.name)
        void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    } catch (err) {
      const message = (err as Error).message;
      if (err instanceof ApiError && message.startsWith('IBAN')) setIbanError(message);
      else toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    if (user.active && !(await confirm(`${user.name} sperren?`, { danger: true, confirmLabel: 'Sperren' }))) return;
    await lock.act(
      () => api(`users/${user.id}`, 'PATCH', { active: !user.active }),
      user.active ? `${user.name} gesperrt.` : `${user.name} entsperrt.`,
    );
  };

  const remove = async () => {
    if (!(await confirm(deleteQuestion(user.name), { danger: true, confirmLabel: 'Löschen' }))) return;
    try {
      await api(`users/${user.id}`, 'DELETE');
      toast.success(`${user.name} gelöscht.`);
      // Away first: the profile is gone (404) once the data reloads.
      await navigate({ to: '/team', replace: true });
      refresh();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
      {mode === 'management' ? (
        <>
          <TextField
            label="Name"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
          <Select
            label="Rolle"
            value={role}
            onValueChange={setRole}
            options={ROLE_OPTIONS}
            disabled={own}
            hint={own ? 'Die eigene Rolle kann nicht geändert werden.' : undefined}
          />
        </>
      ) : (
        <>
          <TextField label="Name" value={user.name} readOnly disabled />
          <TextField label="Rolle" value={ROLE[user.role]} readOnly disabled />
        </>
      )}
      {mode === 'management' && (
        <TextField
          label="E-Mail"
          type="email"
          required
          maxLength={200}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
          className="sm:col-span-2"
        />
      )}
      {mode === 'management' && (
        <>
          <Select
            label="Rang"
            value={rank}
            onValueChange={setRank}
            options={RANK_OPTIONS}
            disabled={own}
            hint={own ? 'Der eigene Rang kann nicht geändert werden.' : 'Bestimmt das wöchentliche Grundgehalt.'}
          />
          <div className="grid grid-cols-2 gap-4">
            <TextField
              label="Eingestellt am"
              type="date"
              value={employedFrom}
              onChange={(e) => setEmployedFrom(e.target.value)}
            />
            <TextField
              label="Ausgeschieden am"
              type="date"
              value={employedUntil}
              onChange={(e) => setEmployedUntil(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Checkbox checked={itFirm} onCheckedChange={setItFirm}>
              IT-Firma (externes Konto)
            </Checkbox>
            <p className="mt-1 text-xs text-white/45">
              Spricht im Support als die IT-Firma. Nicht im Team für Verkäufer, nicht in der Auszahlung, kein
              Grundgehalt.
            </p>
          </div>
        </>
      )}
      {mode !== 'management' && own && (
        <TextField label="E-Mail" value={user.email} readOnly disabled className="sm:col-span-2" />
      )}
      <TextField
        label="Telefon"
        type="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        autoComplete="off"
        placeholder="015-433-6060"
      />
      <TextField
        label="IBAN"
        inputMode="numeric"
        value={iban}
        error={ibanError}
        hint="5 oder 6 Ziffern"
        onChange={(e) => {
          setIban(e.target.value);
          setIbanError('');
        }}
        autoComplete="off"
      />
      <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
        {mode === 'management' && !own && (
          <Button
            type="button"
            variant={user.active ? 'danger' : 'outline'}
            icon={user.active ? LockIcon : UnlockIcon}
            disabled={lock.busy}
            onClick={toggle}
          >
            {user.active ? 'Sperren' : 'Entsperren'}
          </Button>
        )}
        {mode === 'management' && !own && !user.active && (
          <Button type="button" variant="danger" icon={DeleteIcon} disabled={lock.busy} onClick={remove}>
            Löschen
          </Button>
        )}
        <Button type="submit" icon={CheckIcon} disabled={busy || !changed || (mode === 'management' && !name.trim())}>
          Speichern
        </Button>
      </div>
    </form>
  );
}

/** The member's payout lines (Grundgehalt, Provision, Bonus), newest first. */
function Payouts({ payouts }: { payouts: ProfilePayout[] }) {
  return (
    <section className={`${panel} mb-8`}>
      <h2 className="px-4 pt-4 font-display text-2xl">Auszahlungen</h2>
      {payouts.length === 0 ? (
        <p className="px-4 py-4 text-sm text-white/45">Noch nichts ausgezahlt.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>KW</th>
                <th className={th}>Art</th>
                <th className={`${th} text-right`}>Betrag</th>
                <th className={th}>Notiz</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a read-only list in a fixed order
                <tr key={i}>
                  <td className={td}>{kwLabel(p.weekStart)}</td>
                  <td className={td}>{PAYOUT_KIND[p.kind]}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(p.amount)}</td>
                  <td className={`${td} text-white/60`}>{p.note || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The member's document approvals (also older versions), newest first. Not current: an older version, or the
 * document needs no approval any more. */
function Approvals({ approvals }: { approvals: ProfileApproval[] }) {
  return (
    <section className={`${panel} mb-8`}>
      <h2 className="px-4 pt-4 font-display text-2xl">Zustimmungen</h2>
      {approvals.length === 0 ? (
        <p className="px-4 py-4 text-sm text-white/45">Noch keinem Dokument zugestimmt.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Dokument</th>
                <th className={th}>Fassung</th>
                <th className={th}>Zugestimmt am</th>
              </tr>
            </thead>
            <tbody>
              {approvals.map((a) => (
                <tr key={`${a.documentId}|${a.version}`}>
                  <td className={td}>
                    <Link
                      to="/dokumente/$id"
                      params={{ id: String(a.documentId) }}
                      className="underline-offset-4 hover:text-gold hover:underline"
                    >
                      {a.title}
                    </Link>
                  </td>
                  <td className={`${td} tabular-nums`}>
                    {a.version}{' '}
                    {!a.current && (
                      <Badge tone="neutral" className="ml-1">
                        nicht mehr aktuell
                      </Badge>
                    )}
                  </td>
                  <td className={`${td} tabular-nums text-white/70`}>{approvalDate(a.approvedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FigureTable({ week, total, pickups }: { week: Figures; total: Figures; pickups: boolean }) {
  const rows: [string, (f: Figures) => string | number][] = [
    ['Verkäufe', (f) => f.sales],
    ['Umsatz', (f) => money(f.revenue)],
    ['Ausgezahlt', (f) => money(f.paidOut)],
    ['Merkliste-Kontakte', (f) => f.contacts],
    ['Merkliste-Einträge', (f) => f.wishes],
    ...(pickups ? [['Abholungen am Hafen', (f: Figures) => f.pickups] as [string, (f: Figures) => number]] : []),
  ];
  return (
    <table className={`${table} mt-2`}>
      <thead>
        <tr>
          <th className={th}>
            <span className="sr-only">Kennzahl</span>
          </th>
          <th className={`${th} text-right`}>Diese Woche</th>
          <th className={`${th} text-right`}>Gesamt</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <td className={`${td} text-white/60`}>{label}</td>
            <td className={`${td} text-right tabular-nums`}>{value(week)}</td>
            <td className={`${td} text-right tabular-nums`}>{value(total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type AreaFilter = 'all' | ActivityArea;
const AREA_OPTIONS = [
  { value: 'all' as AreaFilter, label: 'Alle' },
  ...ACTIVITY_AREAS.map((a) => ({ value: a as AreaFilter, label: AREA_LABEL[a] })),
];

/** "Aktivitäten": the first page comes with the profile; a filter loads its own first page. */
function Timeline({ userId, first }: { userId: number; first: Activity[] }) {
  const [area, setArea] = useState<AreaFilter>('all');
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl">Aktivitäten</h2>
        <Segmented label="Bereich" value={area} onValueChange={setArea} options={AREA_OPTIONS} />
      </div>
      {area === 'all' ? (
        <Pages key={`all|${first[0]?.id ?? 0}|${first.length}`} userId={userId} area="all" first={first} />
      ) : (
        // Keyed on the area, so a filter never shows the previous area's data or cursor.
        <Filtered key={area} userId={userId} area={area} />
      )}
    </section>
  );
}

function Filtered({ userId, area }: { userId: number; area: ActivityArea }) {
  const { data, error } = useQuery(apiQuery<Activity[]>(`users/${userId}/activities?area=${area}`));
  if (error) return <ErrorState text={error.message} />;
  if (!data) return <Loading />;
  // Keyed on the first page, so loaded pages start over when it reloads.
  return <Pages key={`${area}|${data[0]?.id ?? 0}|${data.length}`} userId={userId} area={area} first={data} />;
}

function Pages({ userId, area, first }: { userId: number; area: AreaFilter; first: Activity[] }) {
  const navigate = useNavigate();
  const [more, setMore] = useState<Activity[]>([]);
  const [last, setLast] = useState(first.length);
  const [busy, setBusy] = useState(false);
  const entries = [...first, ...more];

  const loadMore = async () => {
    const before = entries[entries.length - 1]?.id;
    if (busy || before === undefined) return;
    setBusy(true);
    try {
      const page = await api<Activity[]>(
        `users/${userId}/activities?before=${before}${area === 'all' ? '' : `&area=${area}`}`,
      );
      setMore((m) => [...m, ...page]);
      setLast(page.length);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (entries.length === 0) return <Empty text="Noch keine Aktivitäten." />;
  return (
    <>
      <ul className={`${panel} divide-y divide-white/[0.06]`}>
        {entries.map((a) => (
          <li key={a.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
            <span className="w-24 shrink-0 tabular-nums text-white/45">{activityTime(a.at)}</span>
            <span className="min-w-0 flex-1 text-white/80">
              {a.link ? (
                <a
                  href={a.link}
                  onClick={(e) => {
                    // A server-given path: a plain click navigates inside the app, other clicks keep the browser's way.
                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    void navigate({ href: a.link! });
                  }}
                  className="hover:text-gold hover:underline underline-offset-4"
                >
                  {a.text}
                </a>
              ) : (
                a.text
              )}
            </span>
            <span className="text-xs text-white/35">{AREA_LABEL[a.area]}</span>
          </li>
        ))}
      </ul>
      {last >= PAGE_SIZE && (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" disabled={busy} onClick={loadMore}>
            Mehr laden
          </Button>
        </div>
      )}
    </>
  );
}
