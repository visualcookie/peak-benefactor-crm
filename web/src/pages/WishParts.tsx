import { berlinDay } from '../../../src/domain/rules.ts';
import type { Wish, WishStatus } from '../lib/api.ts';
import { Badge } from '../ui/display.tsx';

export const STATUS_LABEL: Record<WishStatus, string> = {
  open: 'Offen', contacted: 'Kontaktiert', sold: 'Verkauft', cancelled: 'Abgesagt',
};
const STATUS_TONE = { open: 'gold', contacted: 'blue', sold: 'green', cancelled: 'neutral' } as const;

export function WishStatusBadge({ status }: { status: WishStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** Why the client should be called now: the callback day has come, or the first available wished car. */
export function dueText(w: Wish) {
  if (w.due === 'callback') return 'Rückruf fällig';
  const car = w.cars.find((c) => c.available);
  return car ? `${car.name} ist da` : '';
}

/** A YYYY-MM-DD day n days later. */
export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM-DD → "24.12.2026". */
export const dayText = (day: string) => day.split('-').reverse().join('.');

/** "heute", "1 Tag", "12 Tage" since the entry was made (Berlin days). */
export function waitingText(createdAt: string, today = berlinDay()) {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${berlinDay(new Date(createdAt))}T00:00:00Z`)) / 86_400_000);
  return days <= 0 ? 'heute' : days === 1 ? '1 Tag' : `${days} Tage`;
}

/** The wished cars in order; an available one is gold. */
export function WishCars({ wish }: { wish: Wish }) {
  if (wish.cars.length === 0) return <span className="text-white/40">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {wish.cars.map((c) => (
        <Badge key={c.id} tone={c.available ? 'gold' : 'neutral'}>
          {c.name}{c.available && <span className="sr-only"> (da)</span>}
        </Badge>
      ))}
    </span>
  );
}
