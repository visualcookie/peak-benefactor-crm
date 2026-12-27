import { useEffect, useState } from 'react';
import { RANK_LABEL, RANKS, type Rank } from '../../../src/domain/rules.ts';
import { api } from '../lib/api.ts';
import { Button } from '../ui/Button.tsx';
import { NumberField } from '../ui/fields.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';

const SALARY_MAX = 1_000_000;

/** Edits the weekly Grundgehalt per rank (whole dollars). */
export function SalaryRatesDialog({
  open,
  onOpenChange,
  rates,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rates: Record<Rank, number>;
}) {
  const [values, setValues] = useState<Record<Rank, number | null>>(rates);
  const { act, busy } = useAct();

  useEffect(() => {
    if (open) setValues(rates);
  }, [open, rates]);

  const invalid = RANKS.some(
    (r) => values[r] === null || (values[r] as number) < 0 || (values[r] as number) > SALARY_MAX,
  );
  const save = async () => {
    if (invalid) return;
    // Only the changed rates go over the wire.
    const changed = Object.fromEntries(RANKS.filter((r) => values[r] !== rates[r]).map((r) => [r, values[r]]));
    if (Object.keys(changed).length === 0) return onOpenChange(false);
    const ok = await act(() => api('settings', 'PUT', { salaryRates: changed }), 'Gehälter gespeichert.');
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Wöchentliches Grundgehalt"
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
        {RANKS.map((r) => (
          <NumberField
            key={r}
            label={RANK_LABEL[r]}
            value={values[r]}
            onValueChange={(v) => setValues((x) => ({ ...x, [r]: v }))}
            min={0}
            max={SALARY_MAX}
            step={100}
            suffix="$"
            required
            error={values[r] === null ? 'Bitte einen Wert eingeben.' : undefined}
          />
        ))}
        <p className="text-xs text-white/45">
          Gilt für alle künftigen Auszahlungen; bereits bezahlte Wochen ändern sich nicht.
        </p>
      </form>
    </Dialog>
  );
}
