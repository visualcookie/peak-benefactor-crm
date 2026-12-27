import { Autocomplete } from '@base-ui/react/autocomplete';
import { Link } from '@tanstack/react-router';
import type { Customer } from '../lib/api.ts';
import { date, money, openSalesText } from '../lib/format.ts';
import { Wrapper } from '../ui/fields.tsx';
import { input } from '../ui/styles.ts';

/** How names are compared, as on the server: "  vera LOYAL " is Vera Loyal. */
export const nameKey = (name: string) => name.trim().toLowerCase();

/** One line about a known customer: how loyal they are, to judge a Rabatt. */
export function loyalty(c: Customer) {
  if (c.purchases === 0) return openSalesText(c) || 'Noch kein Kauf';
  const parts = [`${c.purchases} ${c.purchases === 1 ? 'Kauf' : 'Käufe'}`, money(c.revenue)];
  if (c.avgDiscount) parts.push(`Ø ${c.avgDiscount.toLocaleString('de-DE')} % Rabatt`);
  if (c.lastPurchase) parts.push(`zuletzt ${date(c.lastPurchase)}`);
  return parts.join(' · ');
}

/**
 * The customer of a sale: type a name, pick a known customer from the suggestions, or keep a new name
 * (created when the sale is saved). An exact name match is that customer, as on the server.
 */
export function CustomerField({
  value,
  onValueChange,
  customers,
  error,
  label = 'Kunde',
  newHint = 'Neuer Kunde – wird beim Speichern angelegt.',
}: {
  value: string;
  onValueChange: (name: string, match: Customer | undefined) => void;
  customers: Customer[];
  error?: string;
  /** The hint for a name that is no known customer. */
  label?: string;
  newHint?: string;
}) {
  const match = customers.find((c) => c.name.length > 0 && nameKey(c.name) === nameKey(value));
  const hint = match ? (
    <>
      Bestandskunde · {loyalty(match)} ·{' '}
      <Link to="/kunden/$id" params={{ id: String(match.id) }} target="_blank" className="text-gold hover:underline">
        Kundenseite
      </Link>
    </>
  ) : value.trim() ? (
    newHint
  ) : undefined;

  return (
    <Wrapper label={label} error={error} hint={hint}>
      <Autocomplete.Root
        items={customers}
        value={value}
        itemToStringValue={(c: Customer) => c.name}
        onValueChange={(v) =>
          onValueChange(
            v,
            customers.find((c) => nameKey(c.name) === nameKey(v)),
          )
        }
      >
        <Autocomplete.Input
          name="customerName"
          required
          maxLength={100}
          autoComplete="off"
          className={input}
          placeholder="Name eingeben oder Bestandskunden wählen"
        />
        <Autocomplete.Portal>
          <Autocomplete.Positioner sideOffset={4} className="z-50 outline-none">
            <Autocomplete.Popup className="max-h-72 w-[var(--anchor-width)] overflow-y-auto rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50 empty:hidden">
              <Autocomplete.List>
                {(c: Customer) => (
                  <Autocomplete.Item
                    key={c.id}
                    value={c}
                    className="flex cursor-default flex-col rounded-[3px] px-3 py-2 outline-none select-none data-[highlighted]:bg-white/[0.07]"
                  >
                    <span className="text-sm text-white">{c.name}</span>
                    <span className="text-xs text-white/45">{[c.phone, loyalty(c)].filter(Boolean).join(' · ')}</span>
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
    </Wrapper>
  );
}
