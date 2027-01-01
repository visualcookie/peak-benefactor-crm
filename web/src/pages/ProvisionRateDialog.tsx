import { useEffect, useState } from 'react';
import { weekStart } from '../../../src/domain/rules.ts';
import { api } from '../lib/api.ts';
import { kwLabel } from '../lib/expenses.ts';
import { Button } from '../ui/Button.tsx';
import { NumberField } from '../ui/fields.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';

/** Sets the Provision rate (tenths of a percent) for the running KW and the later ones; past KW keep theirs. */
export function ProvisionRateDialog({
  open,
  onOpenChange,
  rate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rate: number;
}) {
  const [value, setValue] = useState<number | null>(rate / 10);
  const { act, busy } = useAct();

  useEffect(() => {
    if (open) setValue(rate / 10);
  }, [open, rate]);

  const invalid = value === null || value < 0 || value > 100;
  const save = async () => {
    if (invalid) return;
    const tenths = Math.round(value * 10);
    if (tenths === rate) return onOpenChange(false);
    const ok = await act(() => api('settings', 'PUT', { provisionRate: tenths }), 'Provisionssatz gespeichert.');
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Provisionssatz"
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
        <NumberField
          label="Anteil am Gewinn für den Topf"
          value={value}
          onValueChange={setValue}
          min={0}
          max={100}
          step={0.1}
          format={{ maximumFractionDigits: 1 }}
          suffix="%"
          required
          error={value === null ? 'Bitte einen Wert eingeben.' : undefined}
          hint={`Gilt ab ${kwLabel(weekStart())} und für alle folgenden KW. Verkäufe früherer KW behalten ihren Satz.`}
        />
      </form>
    </Dialog>
  );
}
