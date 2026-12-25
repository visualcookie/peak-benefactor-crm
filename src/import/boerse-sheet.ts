// Reads a CSV export of the sheet tab "Autobörse". Columns are found by header name, so title,
// note and summary rows above the header and extra columns do not matter. Two header versions
// exist: "Fahrzeugname … Preis EK" (until 2026-12-24) and "Fahrzeug … EK" (from then on).
import { parseCsv, parseMoney, type Problem } from './cars-sheet.js';

export interface BoerseCar {
  line: number; // line in the CSV file, for messages
  name: string;
  maker: string;
  spawnName: string;
  costPrice: number;
}

/** Each column with the header names it may have. */
const COLUMNS = {
  name: ['Fahrzeugname', 'Fahrzeug'],
  maker: ['Hersteller'],
  spawnName: ['Spawnname'],
  costPrice: ['Preis EK', 'EK'],
} as const;
type Column = keyof typeof COLUMNS;

export function parseBoerseCsv(text: string): { cars: BoerseCar[]; problems: Problem[] } {
  const rows = parseCsv(text);
  const find = (header: string[], column: Column) =>
    header.findIndex((c) => (COLUMNS[column] as readonly string[]).includes(c.trim()));
  const headerIndex = rows.findIndex((r) => find(r, 'name') >= 0 && find(r, 'costPrice') >= 0);
  if (headerIndex < 0) {
    throw new Error('Kopfzeile mit „Fahrzeug“ und „EK“ nicht gefunden. Ist das der Reiter „Autobörse“?');
  }
  const index = Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).map((column) => [column, find(rows[headerIndex], column)]),
  ) as Record<Column, number>;
  const missing = (Object.keys(COLUMNS) as Column[]).filter((column) => index[column] < 0);
  if (missing.length) throw new Error(`Spalten fehlen: ${missing.map((c) => COLUMNS[c][0]).join(', ')}`);

  const cars: BoerseCar[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const line = i + 1;
    const cell = (column: Column) => (rows[i][index[column]] ?? '').trim();
    if (rows[i].every((c) => !c.trim())) continue; // blank lines
    const name = cell('name');
    const fail = (reason: string) => problems.push({ line, name, reason });

    if (!name) {
      fail('Fahrzeugname fehlt.');
      continue;
    }
    if (seen.has(name.toLowerCase())) {
      fail('Fahrzeug steht doppelt in der Liste.');
      continue;
    }
    const costPrice = parseMoney(cell('costPrice'));
    if (costPrice === null || Number.isNaN(costPrice)) {
      fail(`EK „${cell('costPrice')}“ ist keine ganze Zahl.`);
      continue;
    }
    if (!cell('maker')) {
      fail('Hersteller fehlt.');
      continue;
    }

    seen.add(name.toLowerCase());
    cars.push({ line, name, maker: cell('maker'), spawnName: cell('spawnName'), costPrice });
  }
  return { cars, problems };
}
