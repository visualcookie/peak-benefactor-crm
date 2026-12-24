// Reads a CSV export of the sheet tab "Reservierungen 2.0" (the Merkliste). Columns are found by header name,
// so title and counter rows above the header and extra columns (Aktion, Verfügbarkeit, Wartet seit) do not matter.
import { parseCsv, parseMoney, type Problem } from './cars-sheet.js';
import type { WishStatus } from '../domain/rules.js';

export interface WishRow {
  line: number; // line in the CSV file, for messages
  createdAt: string | null; // ISO timestamp, midnight UTC
  customer: string;
  phone: string;
  cars: string[];
  budget: number | null;
  seller: string;
  status: WishStatus;
  callbackOn: string | null; // YYYY-MM-DD
  note: string;
}

const STATUSES: Record<string, WishStatus> = {
  '': 'open', Offen: 'open', Kontaktiert: 'contacted', Verkauft: 'sold', Abgesagt: 'cancelled',
};

/** "24.12.2026" or "2026-12-24" as YYYY-MM-DD; null if it is not a real date. */
function parseDay(cell: string): string | null {
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(cell);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell);
  const [y, m, d] = de ? [de[3], de[2], de[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!y || !m || !d) return null;
  const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? null : day;
}

export function parseWishesCsv(text: string): { rows: WishRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);
  const headerIndex = table.findIndex((r) => find(r, 'Kunde') >= 0 && find(r, 'Wunschauto 1') >= 0);
  if (headerIndex < 0) {
    throw new Error('Kopfzeile mit „Kunde“ und „Wunschauto 1“ nicht gefunden. Ist das der Reiter „Reservierungen 2.0“?');
  }
  const header = table[headerIndex];
  const col = (name: string) => find(header, name);
  const idx = {
    date: col('Datum'), customer: col('Kunde'), phone: col('Telefon'), budget: col('Budget'),
    seller: col('Verkäufer'), status: col('Status'), callback: col('Rückruf am'), note: col('Notiz'),
    cars: ['Wunschauto 1', 'Wunschauto 2', 'Wunschauto 3'].map(col),
  };

  const rows: WishRow[] = [];
  const problems: Problem[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const line = i + 1;
    const cell = (c: number) => (c < 0 ? '' : (table[i][c] ?? '').trim());
    const customer = cell(idx.customer);
    if (!customer) continue;
    const fail = (reason: string) => problems.push({ line, name: customer, reason });

    let phone = cell(idx.phone);
    if (/^\d{9}$/.test(phone)) phone = `0${phone}`;

    const statusCell = cell(idx.status);
    let status = STATUSES[statusCell];
    if (!status) { fail(`Status „${statusCell}“ ist unbekannt, als „Offen“ gelesen.`); status = 'open'; }

    const dateCell = cell(idx.date);
    let createdAt: string | null = null;
    if (dateCell) {
      const day = parseDay(dateCell);
      if (day) createdAt = `${day}T00:00:00.000Z`;
      else fail(`Datum „${dateCell}“ ist nicht lesbar.`);
    }
    const callbackCell = cell(idx.callback);
    let callbackOn: string | null = null;
    if (callbackCell) {
      callbackOn = parseDay(callbackCell);
      if (!callbackOn) fail(`Rückruf am „${callbackCell}“ ist nicht lesbar.`);
    }

    const budgetCell = cell(idx.budget);
    let budget = parseMoney(budgetCell);
    if (budget !== null && Number.isNaN(budget)) { fail(`Budget „${budgetCell}“ ist keine ganze Zahl.`); budget = null; }

    rows.push({
      line, createdAt, customer, phone,
      cars: idx.cars.map(cell).filter(Boolean),
      budget, seller: cell(idx.seller), status, callbackOn, note: cell(idx.note),
    });
  }
  return { rows, problems };
}
