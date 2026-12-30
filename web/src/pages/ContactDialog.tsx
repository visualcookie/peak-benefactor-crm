import { type FormEvent, type ReactNode, useState } from 'react';
import { berlinDay, type ContactChannel, type ContactOutcome } from '../../../src/domain/rules.ts';
import { api, type Wish, type WishCar } from '../lib/api.ts';
import { addDays } from '../lib/wishes.ts';
import { Button } from '../ui/Button.tsx';
import { TextField } from '../ui/fields.tsx';
import type { IconType } from '../ui/Icon.tsx';
import { CheckIcon, CloseIcon, PhoneIcon, SmsIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { label as labelClass } from '../ui/styles.ts';

/** One question with its answers as buttons; the chosen one is gold. */
function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | null;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: IconType }[];
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset legend cannot be laid out as this flex column
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className={labelClass}>{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            size="sm"
            variant={value === o.value ? 'primary' : 'outline'}
            icon={o.icon}
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * "Kontaktiert" on one car: Telefon (reached: wait on, with an optional callback in 3 days by default, or no interest; not
 * reached: a callback, tomorrow by default) or SMS (the car waits 48 h for an answer).
 */
export function ContactDialog({ wish, car, onClose }: { wish: Wish; car: WishCar; onClose: () => void }) {
  const { act, busy } = useAct();
  const [channel, setChannel] = useState<ContactChannel | null>(null);
  const [reached, setReached] = useState<'yes' | 'no' | null>(null);
  const [result, setResult] = useState<'waiting' | 'no_interest' | null>(null);
  const [waitDay, setWaitDay] = useState(() => addDays(berlinDay(), 3));
  const [callbackDay, setCallbackDay] = useState(() => addDays(berlinDay(), 1));
  const [error, setError] = useState('');

  const outcome: ContactOutcome | null =
    channel === 'sms'
      ? 'sms_sent'
      : channel === 'phone' && reached === 'no'
        ? 'no_answer'
        : channel === 'phone' && reached === 'yes'
          ? result
          : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!channel || !outcome) return;
    if (outcome === 'no_answer' && !callbackDay) {
      setError('Bitte den Rückruf angeben.');
      return;
    }
    const callbackOn = outcome === 'no_answer' ? callbackDay : outcome === 'waiting' ? waitDay || null : undefined;
    const ok = await act(
      () => api(`merkliste/${wish.id}/cars/${car.id}/contacts`, 'POST', { channel, outcome, callbackOn }),
      `${wish.customerName}: kontaktiert.`,
    );
    if (ok) onClose();
  };

  let step: ReactNode = null;
  if (channel === 'sms') {
    step = <p className="text-sm text-white/60">Ohne Antwort innerhalb von 48 Stunden wird das Fahrzeug abgesagt.</p>;
  } else if (channel === 'phone') {
    step = (
      <>
        <Choice
          label="Erreicht?"
          value={reached}
          onChange={(v) => {
            setReached(v);
            setError('');
          }}
          options={[
            { value: 'yes', label: 'Ja', icon: CheckIcon },
            { value: 'no', label: 'Nein', icon: CloseIcon },
          ]}
        />
        {reached === 'yes' && (
          <Choice
            label="Ergebnis"
            value={result}
            onChange={setResult}
            options={[
              { value: 'waiting', label: 'Will weiter warten' },
              { value: 'no_interest', label: 'Kein Interesse' },
            ]}
          />
        )}
        {reached === 'yes' && result === 'waiting' && (
          <TextField
            label="Nächster Rückruf"
            type="date"
            value={waitDay}
            onChange={(e) => setWaitDay(e.target.value)}
            hint="Optional. Ohne Datum steht das Auto wieder unter „Jetzt anrufen“, sobald es verfügbar ist (ist es schon da, also sofort)."
          />
        )}
        {reached === 'no' && (
          <TextField
            label="Rückruf am"
            type="date"
            required
            value={callbackDay}
            error={error}
            onChange={(e) => {
              setCallbackDay(e.target.value);
              setError('');
            }}
          />
        )}
      </>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${wish.customerName} kontaktiert`}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p className="-mt-2 text-sm text-white/60">
          {car.name}
          {wish.phone && <span className="text-white/40"> · {wish.phone}</span>}
        </p>
        <Choice
          label="Wie?"
          value={channel}
          onChange={(v) => {
            setChannel(v);
            setError('');
          }}
          options={[
            { value: 'phone', label: 'Telefon', icon: PhoneIcon },
            { value: 'sms', label: 'SMS', icon: SmsIcon },
          ]}
        />
        {step}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" icon={channel === 'sms' ? SmsIcon : CheckIcon} disabled={busy || !outcome}>
            {channel === 'sms' ? 'SMS geschickt' : 'Speichern'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
