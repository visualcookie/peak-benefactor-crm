// Reads a CSV export of the sheet tab "Kunden" (name, phone and the purchase count). Extra columns and notes are ignored.
import { fixPhone, type Problem, parseCsv, parseMoney } from './cars-sheet.js';

export interface ClientRow {
  line: number; // line in the CSV file, for messages
  name: string;
  phone: string;
  /** "Anzahl gekaufte Fahrzeuge" as the sheet counts it (only compared in the import report); null when empty or missing. */
  purchases: number | null;
}

export function parseClientsCsv(text: string): { clients: ClientRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);
  const headerIndex = table.findIndex((r) => find(r, 'Name') >= 0 && find(r, 'Telefonnummer') >= 0);
  if (headerIndex < 0)
    throw new Error('Kopfzeile mit „Name“ und „Telefonnummer“ nicht gefunden. Ist das der Reiter „Kunden“?');
  const nameCol = find(table[headerIndex], 'Name');
  const phoneCol = find(table[headerIndex], 'Telefonnummer');
  const countCol = find(table[headerIndex], 'Anzahl gekaufte Fahrzeuge');

  const clients: ClientRow[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const name = (table[i][nameCol] ?? '').trim();
    if (!name) continue;
    const count = countCol < 0 ? null : parseMoney((table[i][countCol] ?? '').trim());
    clients.push({
      line: i + 1,
      name,
      phone: fixPhone((table[i][phoneCol] ?? '').trim()),
      purchases: count === null || Number.isNaN(count) ? null : count,
    });
  }
  return { clients, problems: [] };
}
