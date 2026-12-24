import { useState, type FormEvent } from 'react';
import { api, useApi, type Role, type User } from '../lib/api.ts';
import { ROLE } from '../lib/format.ts';
import { useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Badge, Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { Select, TextField } from '../ui/fields.tsx';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: 'sales', label: ROLE.sales },
  { value: 'management', label: ROLE.management },
];

export function Team() {
  const { user: me } = useSession();
  const { data, error, loading } = useApi<User[]>('users');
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
    if (ok) { setName(''); setEmail(''); setRole('sales'); }
  };

  const toggle = async (u: User) => {
    const active = u.active !== false;
    if (active && !(await confirm(`${u.name} sperren?`, { danger: true, confirmLabel: 'Sperren' }))) return;
    await lock.act(() => api(`users/${u.id}`, 'PATCH', { active: !active }), active ? `${u.name} gesperrt.` : `${u.name} entsperrt.`);
  };

  return (
    <>
      <PageHeader title="Team" subtitle="Mitarbeiter einladen und Zugänge verwalten" />

      <form onSubmit={submit} className={`${panel} mb-8 grid gap-4 p-4 md:grid-cols-[1fr_1fr_12rem_auto] md:items-end`}>
        <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <TextField label="E-Mail" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        <Select label="Rolle" value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
        <Button type="submit" disabled={invite.busy || !name.trim() || !email.trim()}>Einladen</Button>
      </form>

      {error ? <ErrorState text={error} />
        : loading || !data ? <Loading />
        : data.length === 0 ? <Empty text="Noch niemand im Team." />
        : (
          <ul className={`${panel} divide-y divide-white/[0.06]`}>
            {data.map((u) => {
              const active = u.active !== false;
              return (
                <li key={u.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${active ? '' : 'opacity-60'}`}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                      {u.name}
                      {u.id === me.id && <span className="text-xs text-white/40">(du)</span>}
                    </p>
                    <p className="truncate text-xs text-white/45">{u.email}</p>
                  </div>
                  <Badge tone={u.role === 'management' ? 'gold' : 'neutral'}>{ROLE[u.role]}</Badge>
                  <Badge tone={active ? 'green' : 'red'}>{active ? 'Aktiv' : 'Gesperrt'}</Badge>
                  {(active || !u.email.endsWith('@benefactor.invalid')) && (
                    <Button size="sm" variant={active ? 'danger' : 'outline'} disabled={lock.busy} onClick={() => toggle(u)}>
                      {active ? 'Sperren' : 'Entsperren'}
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
