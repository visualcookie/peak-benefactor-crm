import { Menu } from '@base-ui/react/menu';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { EXPENSE_CATEGORIES } from '../../../src/domain/rules.ts';
import { api, type Expense, type Member } from '../lib/api.ts';
import {
  EXPENSE_STATUS_LABEL,
  type ExpenseFilters,
  expenseTiles,
  filterExpenses,
  kwLabel,
  mayChange,
  mondayOf,
} from '../lib/expenses.ts';
import { date, money } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, Checkbox, Empty, ErrorState, Loading, PageHeader, StatCard, type Tone } from '../ui/display.tsx';
import { Select, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CheckIcon, ExpenseIcon, IbanIcon, MoreIcon } from '../ui/icons.ts';
import { Dialog, useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { ExpenseDialog } from './ExpenseDialog.tsx';

const ALL = 'alle';
const TONE: Record<Expense['status'], Tone> = {
  company: 'neutral',
  open: 'amber',
  reimbursed: 'green',
  rejected: 'red',
};
const MENU_ITEM =
  'flex cursor-default items-center rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white';

/** Spesen: everyone enters and sees running costs; management reimburses the members who paid. */
export function Expenses() {
  const { user } = useSession();
  const management = isManagement(user);
  const navigate = useNavigate();
  const { data, error, isLoading } = useQuery(apiQuery<Expense[]>('expenses'));
  const { data: members } = useQuery(apiQuery<Member[]>(management ? 'users' : null));
  const filters: ExpenseFilters = useSearch({ from: '/app/spesen' });
  const setFilter = (next: ExpenseFilters) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...next }), replace: true, resetScroll: false });
  const [dialog, setDialog] = useState<{ expense?: Expense } | null>(null);
  const [rejecting, setRejecting] = useState<Expense | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const { act, busy } = useAct();
  const confirm = useConfirm();

  const list = data ?? [];
  const tiles = useMemo(() => expenseTiles(list, new Date()), [list]);
  const shown = useMemo(() => filterExpenses(list, filters), [list, filters]);

  const weeks = [...new Set(list.map((x) => mondayOf(x.day)))].sort().reverse();
  const months = [...new Set(list.map((x) => x.day.slice(0, 7)))].sort().reverse();
  const payers = new Map<number, string>();
  for (const x of list) if (x.paidBy) payers.set(x.paidBy.id, x.paidBy.name);
  const withAll = (options: { value: string; label: string }[], label: string) => [{ value: ALL, label }, ...options];
  const pick = (key: keyof ExpenseFilters) => (v: string) => setFilter({ [key]: v === ALL ? undefined : v });

  const showIban = management && filters.status === 'open';
  const canSelect = (x: Expense) => management && x.status === 'open';
  const selectedRows = shown.filter((x) => selected.includes(x.id) && canSelect(x));
  const selectedSum = selectedRows.reduce((sum, x) => sum + x.amount, 0);
  const selectable = shown.filter(canSelect);

  const reimburse = async () => {
    const text =
      selectedRows.length === 1
        ? `Eine Ausgabe über ${money(selectedSum)} als erstattet markieren?`
        : `${selectedRows.length} Ausgaben über ${money(selectedSum)} als erstattet markieren?`;
    if (!(await confirm(text, { confirmLabel: 'Erstattet' }))) return;
    const ok = await act(
      () => api('expenses/reimburse', 'POST', { ids: selectedRows.map((x) => x.id) }),
      'Als erstattet markiert.',
    );
    if (ok) setSelected([]);
  };

  const remove = async (x: Expense) => {
    if (
      !(await confirm(`Ausgabe „${x.description}“ (${money(x.amount)}) löschen?`, {
        danger: true,
        confirmLabel: 'Löschen',
      }))
    )
      return;
    await act(() => api(`expenses/${x.id}`, 'DELETE'), 'Ausgabe gelöscht.');
  };

  return (
    <>
      <PageHeader
        title="Spesen"
        subtitle="Laufende Kosten. Wer aus eigener Tasche zahlt, bekommt den Betrag von der Leitung zurück."
        actions={
          <Button icon={AddIcon} onClick={() => setDialog({})}>
            Neue Ausgabe
          </Button>
        }
      />

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Diese Woche" value={money(tiles.week)} />
            <StatCard label="Dieser Monat" value={money(tiles.month)} />
            <StatCard label="Noch zu erstatten" value={money(tiles.open)} hint="Offene Ausgaben von allen" />
            <div className={`${panel} px-5 py-4`}>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/45">
                Dieser Monat nach Kategorie
              </p>
              {tiles.byCategoryThisMonth.length === 0 ? (
                <p className="mt-2 text-sm text-white/40">Noch keine Ausgaben.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {tiles.byCategoryThisMonth.map((c) => (
                    <li key={c.category} className="flex justify-between gap-3">
                      <span className="truncate text-white/70">{c.category}</span>
                      <span className="tabular-nums">{money(c.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Select
              label="KW"
              value={filters.kw ?? ALL}
              onValueChange={pick('kw')}
              options={withAll(
                weeks.map((w) => ({ value: w, label: kwLabel(w) })),
                'Alle',
              )}
            />
            <Select
              label="Monat"
              value={filters.monat ?? ALL}
              onValueChange={pick('monat')}
              options={withAll(
                months.map((m) => ({
                  value: m,
                  label: new Date(`${m}-01T00:00:00Z`).toLocaleDateString('de-DE', {
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  }),
                })),
                'Alle',
              )}
            />
            <Select
              label="Kategorie"
              value={filters.kategorie ?? ALL}
              onValueChange={pick('kategorie')}
              options={withAll(
                EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c })),
                'Alle',
              )}
            />
            <Select
              label="Person"
              value={filters.person ?? ALL}
              onValueChange={pick('person')}
              options={withAll(
                [
                  { value: 'firma', label: 'Firmenkasse' },
                  ...[...payers].map(([id, name]) => ({ value: String(id), label: name })),
                ],
                'Alle',
              )}
            />
            <Select
              label="Status"
              value={filters.status ?? ALL}
              onValueChange={pick('status')}
              options={withAll(
                [
                  { value: 'company', label: EXPENSE_STATUS_LABEL.company },
                  { value: 'open', label: management ? 'Zu erstatten' : EXPENSE_STATUS_LABEL.open },
                  { value: 'reimbursed', label: EXPENSE_STATUS_LABEL.reimbursed },
                  { value: 'rejected', label: EXPENSE_STATUS_LABEL.rejected },
                ],
                'Alle',
              )}
            />
          </div>

          {management && selectedRows.length > 0 && (
            <div className={`${panel} mb-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
              <p className="text-sm">
                {selectedRows.length} ausgewählt, zusammen{' '}
                <span className="tabular-nums text-gold">{money(selectedSum)}</span>
              </p>
              <Button icon={CheckIcon} disabled={busy} onClick={reimburse}>
                Erstattet
              </Button>
            </div>
          )}

          {shown.length === 0 ? (
            <Empty
              text={list.length === 0 ? 'Noch keine Ausgaben.' : 'Keine Ausgaben für diese Filter.'}
              icon={ExpenseIcon}
            />
          ) : (
            <div className={`${panel} overflow-x-auto`}>
              <table className={table}>
                <thead>
                  <tr>
                    {management && (
                      <th className={`${th} w-10`}>
                        <span className="sr-only">Auswahl</span>
                        {selectable.length > 0 && (
                          <Checkbox
                            checked={selectable.every((x) => selected.includes(x.id))}
                            onCheckedChange={(c) => setSelected(c ? selectable.map((x) => x.id) : [])}
                          >
                            <span className="sr-only">Alle offenen auswählen</span>
                          </Checkbox>
                        )}
                      </th>
                    )}
                    <th className={th}>Datum</th>
                    <th className={th}>Kategorie</th>
                    <th className={th}>Beschreibung</th>
                    <th className={`${th} text-right`}>Betrag</th>
                    <th className={th}>Bezahlt von</th>
                    {showIban && <th className={th}>IBAN</th>}
                    <th className={th}>Status</th>
                    <th className={`${th} w-10`}>
                      <span className="sr-only">Aktionen</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => {
                    const change = mayChange(x, management);
                    const canReject = management && x.status === 'open';
                    const canReopen = management && x.status === 'rejected';
                    return (
                      <tr key={x.id} className={row}>
                        {management && (
                          <td className={td}>
                            {canSelect(x) && (
                              <Checkbox
                                checked={selected.includes(x.id)}
                                onCheckedChange={(c) =>
                                  setSelected((s) => (c ? [...s, x.id] : s.filter((id) => id !== x.id)))
                                }
                              >
                                <span className="sr-only">{`${x.description} auswählen`}</span>
                              </Checkbox>
                            )}
                          </td>
                        )}
                        <td className={`${td} whitespace-nowrap tabular-nums`}>{date(`${x.day}T12:00:00Z`)}</td>
                        <td className={td}>{x.category}</td>
                        <td className={td}>
                          {x.description}
                          {x.note && <p className="text-xs text-white/45">{x.note}</p>}
                        </td>
                        <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(x.amount)}</td>
                        <td className={td}>{x.paidBy ? x.paidBy.name : 'Firmenkasse'}</td>
                        {showIban && (
                          <td className={`${td} whitespace-nowrap tabular-nums`}>
                            <span className="inline-flex items-center gap-1 text-xs text-white/60">
                              <Icon icon={IbanIcon} size={14} className="text-white/40" />
                              {x.paidBy?.iban ? x.paidBy.iban : 'IBAN fehlt'}
                            </span>
                          </td>
                        )}
                        <td className={td}>
                          <Badge tone={TONE[x.status]}>{EXPENSE_STATUS_LABEL[x.status]}</Badge>
                          {x.status === 'rejected' && x.rejectReason && (
                            <p className="mt-1 text-xs text-red-300">{x.rejectReason}</p>
                          )}
                        </td>
                        <td className={td}>
                          {(change || canReject || canReopen) && (
                            <Menu.Root>
                              <Menu.Trigger
                                aria-label={`Aktionen für ${x.description}`}
                                className="flex h-8 w-8 items-center justify-center rounded-full text-white/60 hover:bg-white/[0.06] hover:text-white"
                              >
                                <Icon icon={MoreIcon} size={16} />
                              </Menu.Trigger>
                              <Menu.Portal>
                                <Menu.Positioner align="end" sideOffset={4} className="z-50 outline-none">
                                  <Menu.Popup className="min-w-40 rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
                                    {change && (
                                      <Menu.Item className={MENU_ITEM} onClick={() => setDialog({ expense: x })}>
                                        Bearbeiten
                                      </Menu.Item>
                                    )}
                                    {canReject && (
                                      <Menu.Item className={MENU_ITEM} onClick={() => setRejecting(x)}>
                                        Ablehnen
                                      </Menu.Item>
                                    )}
                                    {canReopen && (
                                      <Menu.Item
                                        className={MENU_ITEM}
                                        onClick={() =>
                                          void act(() => api(`expenses/${x.id}/reopen`, 'POST'), 'Wieder geöffnet.')
                                        }
                                      >
                                        Wieder öffnen
                                      </Menu.Item>
                                    )}
                                    {change && (
                                      <Menu.Item className={`${MENU_ITEM} text-red-300`} onClick={() => void remove(x)}>
                                        Löschen
                                      </Menu.Item>
                                    )}
                                  </Menu.Popup>
                                </Menu.Positioner>
                              </Menu.Portal>
                            </Menu.Root>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <ExpenseDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        expense={dialog?.expense}
        management={management}
        members={members ?? []}
      />
      <RejectDialog expense={rejecting} onClose={() => setRejecting(null)} />
    </>
  );
}

/** Management refuses an open entry with a reason the member sees. */
function RejectDialog({ expense, onClose }: { expense: Expense | null; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { act, busy } = useAct();
  const save = async () => {
    if (!expense || !reason.trim()) return;
    const ok = await act(
      () => api(`expenses/${expense.id}/reject`, 'PATCH', { reason: reason.trim() }),
      'Ausgabe abgelehnt.',
    );
    if (ok) {
      setReason('');
      onClose();
    }
  };
  return (
    <Dialog
      open={expense !== null}
      onOpenChange={(o) => {
        if (!o) {
          setReason('');
          onClose();
        }
      }}
      title="Ausgabe ablehnen"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button variant="danger" onClick={save} disabled={busy || !reason.trim()}>
            Ablehnen
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Grund"
          required
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoComplete="off"
          hint="Der Grund ist für alle sichtbar. Die Ausgabe zählt dann nicht als Kosten."
        />
      </form>
    </Dialog>
  );
}
