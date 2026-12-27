import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { RANK_LABEL } from '../../../src/domain/rules.ts';
import { api, type Member, type Role } from '../lib/api.ts';
import { ROLE } from '../lib/format.ts';
import { deleteQuestion } from '../lib/profile.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { Select, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { DeleteIcon, InviteIcon, LockIcon, PhoneIcon, TeamIcon, UnlockIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: 'sales', label: ROLE.sales },
  { value: 'management', label: ROLE.management },
];

/** Team: for management the accounts (invite, lock), for salesmen the phone list. */
export function Team() {
  const { user: me } = useSession();
  const management = isManagement(me);
  const { data, error, isLoading } = useQuery(apiQuery<Member[]>('users'));
  const invite = useAct();
  const lock = useAct();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('sales');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await invite.act(
      () => api('users', 'POST', { name: name.trim(), email: email.trim(), role }),
      `Einladung an ${email.trim()} verschickt.`,
    );
    if (ok) {
      setName('');
      setEmail('');
      setRole('sales');
    }
  };

  const toggle = async (u: Member) => {
    const active = u.active !== false;
    if (active && !(await confirm(`${u.name} sperren?`, { danger: true, confirmLabel: 'Sperren' }))) return;
    await lock.act(
      () => api(`users/${u.id}`, 'PATCH', { active: !active }),
      active ? `${u.name} gesperrt.` : `${u.name} entsperrt.`,
    );
  };

  const remove = async (u: Member) => {
    if (!(await confirm(deleteQuestion(u.name), { danger: true, confirmLabel: 'Löschen' }))) return;
    await lock.act(() => api(`users/${u.id}`, 'DELETE'), `${u.name} gelöscht.`);
  };

  return (
    <>
      <PageHeader title="Team" subtitle={management ? 'Mitarbeiter einladen und Zugänge verwalten' : 'Telefonliste'} />

      {management && (
        <form
          onSubmit={submit}
          className={`${panel} mb-8 grid gap-4 p-4 md:grid-cols-[1fr_1fr_12rem_auto] md:items-end`}
        >
          <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          <TextField
            label="E-Mail"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
          />
          <Select label="Rolle" value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
          <Button type="submit" icon={InviteIcon} disabled={invite.busy || !name.trim() || !email.trim()}>
            Einladen
          </Button>
        </form>
      )}

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty text="Noch niemand im Team." icon={TeamIcon} />
      ) : (
        <ul className={`${panel} divide-y divide-white/[0.06]`}>
          {data.map((u) => {
            const active = u.active !== false;
            // Salesmen may open only their own profile.
            const linked = management || u.id === me.id;
            return (
              <li key={u.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${active ? '' : 'opacity-60'}`}>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2">
                    {linked ? (
                      <Link
                        to="/team/$id"
                        params={{ id: String(u.id) }}
                        className="underline-offset-4 hover:text-gold hover:underline"
                      >
                        {u.name}
                      </Link>
                    ) : (
                      u.name
                    )}
                    {u.id === me.id && <span className="text-xs text-white/40">(du)</span>}
                  </p>
                  {management && u.email && <p className="truncate text-xs text-white/45">{u.email}</p>}
                </div>
                {u.rank && <span className="w-28 text-sm text-white/60">{RANK_LABEL[u.rank]}</span>}
                {u.phone ? (
                  <a
                    href={`tel:${u.phone}`}
                    className="inline-flex items-center gap-1.5 tabular-nums text-sm text-white/70 hover:text-gold"
                  >
                    <Icon icon={PhoneIcon} size={14} className="text-white/40" />
                    {u.phone}
                  </a>
                ) : (
                  <span className="text-sm text-white/30">Keine Telefonnummer</span>
                )}
                <Badge tone={u.role === 'management' ? 'gold' : 'neutral'}>{ROLE[u.role]}</Badge>
                <Badge tone={active ? 'green' : 'red'}>{active ? 'Aktiv' : 'Gesperrt'}</Badge>
                {management && (active || !u.email?.endsWith('@benefactor.invalid')) && (
                  <Button
                    size="sm"
                    variant={active ? 'danger' : 'outline'}
                    icon={active ? LockIcon : UnlockIcon}
                    disabled={lock.busy}
                    onClick={() => toggle(u)}
                  >
                    {active ? 'Sperren' : 'Entsperren'}
                  </Button>
                )}
                {management && !active && !u.email?.endsWith('@benefactor.invalid') && (
                  <Button size="sm" variant="danger" icon={DeleteIcon} disabled={lock.busy} onClick={() => remove(u)}>
                    Löschen
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
