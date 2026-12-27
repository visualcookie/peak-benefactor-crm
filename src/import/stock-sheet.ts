// Readers for the week ("Wochensortiment 2.0") and the showroom units ("Lager Kapital").

import type { Tuning } from '../domain/rules.js';
import { type Problem, parseCsv, parseMoney, parseTuning } from './cars-sheet.js';

export interface WeekRow {
  line: number; // line in the CSV file, for messages
  name: string;
  quota: number;
}

export interface UnitRow {
  line: number;
  name: string;
  costPrice: number | null;
  tuning: Tuning;
}

const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);

/** Only the first "Wochensortiment" block: the tab holds a second copy of the columns to the right and a "Lagerfahrzeuge" block below. */
export function parseWeekCsv(text: string): {
  week: WeekRow[];
  leftBySheet: Map<string, number>;
  problems: Problem[];
} {
  const table = parseCsv(text);
  const headerIndex = table.findIndex((r) => find(r, 'Fahrzeugname') >= 0 && find(r, 'Wochen-Kontingent') >= 0);
  if (headerIndex < 0) {
    throw new Error(
      'Kopfzeile mit „Fahrzeugname“ und „Wochen-Kontingent“ nicht gefunden. Ist das der Reiter „Wochensortiment 2.0“?',
    );
  }
  const header = table[headerIndex];
  const nameCol = find(header, 'Fahrzeugname');
  const quotaCol = find(header, 'Wochen-Kontingent');
  const leftCol = find(header, 'Noch bestellbar');

  const week: WeekRow[] = [];
  const leftBySheet = new Map<string, number>();
  const problems: Problem[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const line = i + 1;
    const name = (table[i][nameCol] ?? '').trim();
    if (!name || name === 'Lagerfahrzeuge') break; // end of the block
    const quota = parseMoney((table[i][quotaCol] ?? '').trim());
    if (quota === null || Number.isNaN(quota)) {
      problems.push({ line, name, reason: `Wochen-Kontingent „${table[i][quotaCol] ?? ''}“ ist keine ganze Zahl.` });
      continue;
    }
    week.push({ line, name, quota });
    const left = leftCol < 0 ? null : parseMoney((table[i][leftCol] ?? '').trim());
    if (left !== null && !Number.isNaN(left)) leftBySheet.set(name, left);
  }
  return { week, leftBySheet, problems };
}

export function parseStockCsv(text: string): { units: UnitRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const headerIndex = table.findIndex((r) => find(r, 'Fahrzeugname') >= 0 && find(r, 'EK / Ausstellerpreis') >= 0);
  if (headerIndex < 0) {
    throw new Error(
      'Kopfzeile mit „Fahrzeugname“ und „EK / Ausstellerpreis“ nicht gefunden. Ist das der Reiter „Lager Kapital“?',
    );
  }
  const header = table[headerIndex];
  const nameCol = find(header, 'Fahrzeugname');
  const costCol = find(header, 'EK / Ausstellerpreis');
  const tuningCol = find(header, 'Tuning');

  const units: UnitRow[] = [];
  const problems: Problem[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const line = i + 1;
    const name = (table[i][nameCol] ?? '').trim();
    if (!name) continue;
    let costPrice = parseMoney((table[i][costCol] ?? '').trim());
    if (costPrice !== null && Number.isNaN(costPrice)) {
      problems.push({ line, name, reason: `EK „${table[i][costCol]}“ ist keine ganze Zahl.` });
      costPrice = null;
    }
    units.push({ line, name, costPrice, tuning: parseTuning(tuningCol < 0 ? '' : (table[i][tuningCol] ?? '')) });
  }
  return { units, problems };
}
