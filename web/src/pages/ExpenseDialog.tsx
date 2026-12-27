import { useEffect, useState } from 'react';
import { EXPENSE_CATEGORIES } from '../../../src/domain/rules.ts';
import { api, type Expense, type Member } from '../lib/api.ts';
import { EXPENSES_FROM } from '../lib/expenses.ts';
import { berlinDay } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { NumberField, Select, TextField } from '../ui/fields.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';

const CATEGORY_OPTIONS = EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }));
const COMPANY = 'firma';

/**
 * Enters or edits a Spesen entry (`expense` set = edit). A seller always pays themselves; management chooses the
 * payer (Firmenkasse or a member).
 */
export function ExpenseDialog({
  open,
  onOpenChange,
  expense,
  management,
  members,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense?: Expense;
  management: boolean;
  members: Member[];
}) {
  const [day, setDay] = useState('');
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [payer, setPayer] = useState(COMPANY);
  const [note, setNote] = useState('');
  const { act, busy } = useAct();
  const today = berlinDay(new Date().toISOString());

  useEffect(() => {
    if (!open) return;
    setDay(expense?.day ?? today);
    setCategory(expense?.category ?? EXPENSE_CATEGORIES[0]);
    setDescription(expense?.description ?? '');
    setAmount(expense?.amount ?? null);
    setPayer(expense ? (expense.paidBy ? String(expense.paidBy.id) : COMPANY) : COMPANY);
    setNote(expense?.note ?? '');
  }, [open, expense, today]);

  const payerOptions = [
    { value: COMPANY, label: 'Firmenkasse' },
    ...members.filter((m) => m.active || String(m.id) === payer).map((m) => ({ value: String(m.id), label: m.name })),
  ];
  const invalid = !day || day < EXPENSES_FROM || day > today || !description.trim() || amount === null || amount < 1;

  const save = async () => {
    if (invalid || amount === null) return;
    const body: Record<string, unknown> = { day, category, description: description.trim(), amount, note: note.trim() };
    if (management) body.paidBy = payer === COMPANY ? null : Number(payer);
    const ok = await act(
      () => (expense ? api(`expenses/${expense.id}`, 'PATCH', body) : api('expenses', 'POST', body)),
      expense ? 'Ausgabe gespeichert.' : 'Ausgabe eingetragen.',
    );
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={expense ? 'Ausgabe bearbeiten' : 'Neue Ausgabe'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button icon={CheckIcon} onClick={save} disabled={busy || invalid}>
            Speichern
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="flex flex-col gap-3"
      >
        <p className="text-xs text-white/50">
          Nicht hier eintragen: Gehälter, Provision, Einkauf von Fahrzeugen (auch Aussteller) und Restock-Kosten.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label="Datum"
            type="date"
            required
            min={EXPENSES_FROM}
            max={today}
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
          <NumberField
            label="Betrag"
            value={amount}
            onValueChange={setAmount}
            min={1}
            max={100_000_000}
            step={100}
            suffix="$"
            required
          />
        </div>
        <Select label="Kategorie" value={category} onValueChange={setCategory} options={CATEGORY_OPTIONS} />
        <TextField
          label="Beschreibung"
          required
          maxLength={200}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          autoComplete="off"
        />
        {management ? (
          <Select label="Bezahlt von" value={payer} onValueChange={setPayer} options={payerOptions} />
        ) : (
          <p className="text-sm text-white/60">Bezahlt von dir. Die Leitung erstattet den Betrag.</p>
        )}
        <TextField
          label="Bemerkung (optional)"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          autoComplete="off"
        />
      </form>
    </Dialog>
  );
}
