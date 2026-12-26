// Pure Merkliste helpers. No browser globals: test/wishes-web.test.ts runs them in Node.
import {
  berlinDay,
  SMS_NO_ANSWER,
  type ContactChannel,
  type ContactOutcome,
  type WishStatus,
} from '../../../src/domain/rules.ts';
import type { Wish, WishCar, WishContact, WishList } from './api.ts';

export const STATUS_LABEL: Record<WishStatus, string> = {
  open: 'Offen',
  contacted: 'Kontaktiert',
  sold: 'Verkauft',
  cancelled: 'Abgesagt',
};

export const CHANNEL_LABEL: Record<ContactChannel, string> = { phone: 'Telefon', sms: 'SMS' };

export const OUTCOME_LABEL: Record<ContactOutcome, string> = {
  waiting: 'Will weiter warten',
  no_interest: 'Kein Interesse',
  no_answer: 'Nicht erreicht',
  sms_sent: 'SMS geschickt',
  sms_answered: 'SMS beantwortet',
};

/** The car's status, with the reason when the SMS rule cancelled it. */
export function carStatusText(c: Pick<WishCar, 'status' | 'cancelReason'>): string {
  if (c.status === 'cancelled' && c.cancelReason === SMS_NO_ANSWER) return 'Abgesagt – keine Antwort';
  return STATUS_LABEL[c.status];
}

/** "Brian · SMS · 24.12." (Berlin day of the contact). */
export function contactText(c: { userName: string; channel: ContactChannel; at: string }): string {
  const [, month, day] = berlinDay(new Date(c.at)).split('-');
  return `${c.userName} · ${CHANNEL_LABEL[c.channel]} · ${day}.${month}.`;
}

/** The newest contact about one car of the entry, or null. */
export function lastContact(wish: Wish, carId: number): WishContact | null {
  let last: WishContact | null = null;
  for (const c of wish.contacts) {
    if (c.carId === carId && (last === null || c.at > last.at || (c.at === last.at && c.id > last.id))) last = c;
  }
  return last;
}

/** Due cars of all entries (the whole team's calls). */
export const dueCount = (list: WishList): number =>
  list.entries.reduce((n, w) => n + w.cars.filter((c) => c.due !== null).length, 0);

/** Why the car is due: its callback day has come, or it is available. */
export function carDueText(c: Pick<WishCar, 'name' | 'due'>): string {
  if (c.due === 'callback') return 'Rückruf fällig';
  return c.due === 'available' ? `${c.name} ist da` : '';
}

/** A YYYY-MM-DD day n days later. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A car's fields as edited in the entry dialog; `callbackOn` '' = none. */
export interface CarEdit {
  status: WishStatus;
  callbackOn: string;
  budget: number | null;
}
export type CarPatch = { status?: WishStatus; callbackOn?: string | null; budget?: number | null };

/**
 * The per-car PATCH bodies for the cars of the entry that are still chosen, only with the fields that
 * changed. Budgets only for Börse cars and only when `withBudget` (a changed car list carries them itself).
 * Cars not in `before` (newly added) get none.
 */
export function carPatches(
  before: Pick<WishCar, 'id' | 'category' | 'status' | 'callbackOn' | 'budget'>[],
  chosen: number[],
  edits: ReadonlyMap<number, CarEdit>,
  withBudget: boolean,
): { carId: number; changes: CarPatch }[] {
  const out: { carId: number; changes: CarPatch }[] = [];
  for (const carId of chosen) {
    const was = before.find((c) => c.id === carId);
    const edit = edits.get(carId);
    if (!was || !edit) continue;
    const changes: CarPatch = {};
    if (edit.status !== was.status) changes.status = edit.status;
    const callbackOn = edit.callbackOn || null;
    if (callbackOn !== was.callbackOn) changes.callbackOn = callbackOn;
    if (withBudget && was.category === 'exchange' && edit.budget !== was.budget) changes.budget = edit.budget;
    if (Object.keys(changes).length) out.push({ carId, changes });
  }
  return out;
}

/** YYYY-MM-DD → "24.12.2026". */
export const dayText = (day: string) => day.split('-').reverse().join('.');

/**
 * Whether an entry matches the Merkliste search: the client name, the wished cars' names or the phone,
 * ignoring case (like the Kunden search, which does not fold umlauts either). The phone also matches by
 * digits alone from three on, so "0154" finds "015-433-6060". An empty query matches everything.
 */
export function wishMatches(wish: Pick<Wish, 'customerName' | 'phone' | 'cars'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, '');
  return (
    wish.customerName.toLowerCase().includes(q) ||
    wish.phone.toLowerCase().includes(q) ||
    (digits.length >= 3 && wish.phone.replace(/\D/g, '').includes(digits)) ||
    wish.cars.some((c) => c.name.toLowerCase().includes(q))
  );
}
