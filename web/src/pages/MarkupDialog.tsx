import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { Button } from '../ui/Button.tsx';
import { NumberField } from '../ui/fields.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';

/** Edits the shop-wide Katalogaufschlag (stored in tenths of a percent). */
export function MarkupDialog({
  open,
  onOpenChange,
  markup,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  markup: number;
}) {
  const [value, setValue] = useState<number | null>(markup / 10);
  const { act, busy } = useAct();

  useEffect(() => {
    if (open) setValue(markup / 10);
  }, [open, markup]);

  const invalid = value === null || value < 0 || value > 1000;
  const save = async () => {
    if (invalid) return;
    const ok = await act(
      () => api('settings', 'PUT', { catalogMarkup: Math.round(value * 10) }),
      'Katalogaufschlag gespeichert.',
    );
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Katalogaufschlag"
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
          label="Aufschlag auf den EK"
          value={value}
          onValueChange={setValue}
          min={0}
          max={1000}
          step={0.1}
          format={{ maximumFractionDigits: 1 }}
          suffix="%"
          required
          error={value === null ? 'Bitte einen Wert eingeben.' : undefined}
          hint="VK Katalog = EK + Aufschlag, aufgerundet auf 10.000 $. Gilt für Kernmodell, Gehoben und Topmodell."
        />
      </form>
    </Dialog>
  );
}
