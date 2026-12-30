import { useEffect, useState } from 'react';
import { TICKET_TYPE_LABEL, TICKET_TYPES, type TicketType } from '../../../src/domain/rules.ts';
import { api } from '../lib/api.ts';
import { Button } from '../ui/Button.tsx';
import { Select, TextArea, TextField } from '../ui/fields.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';

const TYPE_OPTIONS = TICKET_TYPES.map((t) => ({ value: t, label: TICKET_TYPE_LABEL[t] }));
const HINT: Record<TicketType, string> = {
  bug: 'Was hast du gemacht, was ist passiert, und was hättest du erwartet?',
  change: 'Was soll anders werden, und warum?',
  idea: 'Was wäre neu, und wem hilft es?',
};

/** Reports a ticket. Editing happens in place in TicketView. */
export function TicketDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (id: number) => void;
}) {
  const [type, setType] = useState<TicketType>('bug');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const { act, busy } = useAct();

  useEffect(() => {
    if (!open) return;
    setType('bug');
    setTitle('');
    setBody('');
  }, [open]);

  const invalid = !title.trim() || !body.trim();

  const save = async () => {
    if (invalid) return;
    const data = { type, title: title.trim(), body: body.trim() };
    let created: number | null = null;
    const ok = await act(async () => {
      created = (await api<{ id: number }>('support', 'POST', data)).id;
    }, 'Ticket gemeldet. Danke!');
    if (!ok) return;
    onOpenChange(false);
    if (created !== null) onCreated?.(created);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Ticket melden"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button icon={CheckIcon} onClick={save} disabled={busy || invalid}>
            Melden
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
        <Select label="Art" value={type} onValueChange={setType} options={TYPE_OPTIONS} />
        <TextField
          label="Titel"
          required
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="off"
        />
        <TextArea
          label="Beschreibung"
          required
          maxLength={5000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          hint={HINT[type]}
          className="[&_textarea]:h-40"
        />
      </form>
    </Dialog>
  );
}
