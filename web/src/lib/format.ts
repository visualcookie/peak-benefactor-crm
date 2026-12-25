import { berlinDay as berlinDayOf } from '../../../src/domain/rules.ts';
import type { Approval, Category, SaleStatus, Tuning } from './api.ts';

export const money = (n: number) => `${n.toLocaleString('de-DE')} $`;

/** Tenths of a percent → "22,5 %". */
export const percent = (tenths: number) => `${(tenths / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;

export const date = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', {
    timeZone: 'Europe/Berlin',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Time left until `iso`: "31 h", "40 min"; null once it has passed. */
export function timeLeft(iso: string, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return null;
  return ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`;
}

/** The calendar day in Berlin as YYYY-MM-DD, to compare with date inputs. */
export const berlinDay = (iso: string) => berlinDayOf(new Date(iso));

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dm = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`;

/** ISO calendar week of a Monday given as YYYY-MM-DD. */
export function isoWeek(weekStart: string): number {
  const thursday = day(weekStart);
  thursday.setUTCDate(thursday.getUTCDate() + 3); // the Thursday decides the year
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.ceil(((thursday.getTime() - jan1) / 86_400_000 + 1) / 7);
}

/** "21.12.–27.12.2026" */
export function weekRange(weekStart: string): string {
  const start = day(weekStart);
  const end = day(weekStart);
  end.setUTCDate(end.getUTCDate() + 6);
  return `${dm(start)}–${dm(end)}${end.getUTCFullYear()}`;
}

/** The status as in the sheet. Every sale is paid; "Ausgeliefert" stands alone. */
export const STATUS: Record<SaleStatus, string> = {
  reserved: 'Reserviert',
  paid: 'Bezahlt',
  ordered: 'Bezahlt, Bestellt',
  port: 'Bezahlt, Am Hafen',
  dealer: 'Bezahlt, Am Autohaus',
  delivered: 'Ausgeliefert',
};
/** The step alone, for the buttons that move a sale on. */
export const STEP: Record<SaleStatus, string> = {
  reserved: 'Reserviert',
  paid: 'Bezahlt',
  ordered: 'Bestellt',
  port: 'Am Hafen',
  dealer: 'Am Autohaus',
  delivered: 'Ausgeliefert',
};
export const APPROVAL: Record<Approval, string> = {
  none: '',
  pending: 'Wartet auf Freigabe',
  approved: 'Freigegeben',
  rejected: 'Abgelehnt',
};
export const CATEGORY: Record<Category, string> = {
  core: 'Kernmodell',
  upscale: 'Gehoben',
  top: 'Topmodell',
  none: 'Ohne Kategorie',
  special: 'Sondermodell',
  exchange: 'Börse',
};
export const TUNING: Record<Tuning, string> = {
  stock: 'Serie',
  stage1: 'Stufe 1',
  stage2: 'Stufe 2',
  stage3: 'Stufe 3',
  stage4: 'Stufe 4',
};
export const ROLE = { sales: 'Verkauf', management: 'Leitung' } as const;
