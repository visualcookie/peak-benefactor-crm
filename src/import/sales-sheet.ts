// Reads a CSV export of the sheet tab "Kundenkartei Gesamt" or "Kundenkartei Archiv" (the sales).
// Columns are found by header name, so title rows above the header and the formula columns do not matter.
import { fixPhone, isTrue, type Problem, parseCsv, parseDay, parseMoney } from './cars-sheet.js';

export type SaleStatus = 'paid' | 'ordered' | 'delivered';

export interface SaleRow {
  line: number; // line in the CSV file, for messages
  customer: string;
  car: string;
  plate: string;
  phone: string;
  date: string | null; // YYYY-MM-DD
  status: SaleStatus;
  seller: string; // '' if empty
  salePrice: number | null;
  /** Sonder-EK Preis if Sonder-EK is ticked, else "Einkauf (EK)". */
  costPrice: number | null;
  note: string;
  settled: boolean; // Buchhaltung ERFOLGT
  showroomSale: boolean; // the note mentions Aussteller or Lagerfahrzeug
}

/** The parts of a status cell, without Finanzierung, in a fixed order: "Bezahlt, Bestellt" = "Bestellt, Bezahlt". */
const statusKey = (cell: string) =>
  [
    ...new Set(
      cell
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p && p !== 'Finanzierung'),
    ),
  ]
    .sort()
    .join(', ');

const STATUSES: Record<string, SaleStatus> = {
  [statusKey('Ausgeliefert')]: 'delivered',
  [statusKey('Bestellt, Bezahlt')]: 'ordered',
  [statusKey('Bezahlt')]: 'paid',
};

/** "Ausgeliefert, Finanzierung" → "Ausgeliefert": the Finanzierung part is dropped; the order of the parts is free. */
const statusOf = (cell: string) => STATUSES[statusKey(cell)];

export function parseSalesCsv(text: string): { sales: SaleRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);
  const headerIndex = table.findIndex(
    (r) => find(r, 'Kunde') >= 0 && find(r, 'Fahrzeug') >= 0 && find(r, 'VK Preis') >= 0,
  );
  if (headerIndex < 0) {
    throw new Error(
      'Kopfzeile mit „Kunde“, „Fahrzeug“ und „VK Preis“ nicht gefunden. Ist das der Reiter „Kundenkartei Gesamt“?',
    );
  }
  const header = table[headerIndex];
  const col = (name: string) => find(header, name);
  const idx = {
    customer: col('Kunde'),
    car: col('Fahrzeug'),
    plate: col('Kennzeichen'),
    phone: col('Telefon'),
    date: col('Datum'),
    status: col('Status'),
    seller: col('Verkäufer'),
    price: col('VK Preis'),
    special: col('Sonder-EK'),
    specialPrice: col('Sonder-EK Preis'),
    note: col('Bemerkung'),
    books: col('Buchhaltung'),
    cost: col('Einkauf (EK)'),
  };

  const sales: SaleRow[] = [];
  const problems: Problem[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const line = i + 1;
    const cell = (c: number) => (c < 0 ? '' : (table[i][c] ?? '').trim());
    const customer = cell(idx.customer);
    const car = cell(idx.car);
    if (!customer && !car) continue;
    const fail = (reason: string, kept = false) => problems.push({ line, name: customer || car, reason, kept });

    const statusCell = cell(idx.status);
    const status = statusOf(statusCell);
    if (!status) {
      fail(`Status „${statusCell}“ ist unbekannt, Zeile übersprungen.`);
      continue;
    }

    const money = (c: number, label: string) => {
      const value = parseMoney(cell(c));
      if (value !== null && Number.isNaN(value)) {
        fail(`${label} „${cell(c)}“ ist keine ganze Zahl.`, true);
        return null;
      }
      return value;
    };
    const dateCell = cell(idx.date);
    const date = dateCell ? parseDay(dateCell) : null;
    if (dateCell && !date) fail(`Datum „${dateCell}“ ist nicht lesbar.`, true);

    const note = cell(idx.note);
    sales.push({
      line,
      customer,
      car,
      plate: cell(idx.plate).toUpperCase(),
      phone: fixPhone(cell(idx.phone)),
      date,
      status,
      seller: cell(idx.seller),
      salePrice: money(idx.price, 'VK Preis'),
      costPrice: isTrue(cell(idx.special))
        ? money(idx.specialPrice, 'Sonder-EK Preis')
        : money(idx.cost, 'Einkauf (EK)'),
      note,
      settled: cell(idx.books).toUpperCase() === 'ERFOLGT',
      showroomSale: /aussteller|lagerfahrzeug/i.test(note),
    });
  }
  return { sales, problems };
}
