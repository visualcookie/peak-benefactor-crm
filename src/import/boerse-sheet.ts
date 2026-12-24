// Reads a CSV export of the sheet tab "Autobörse". Columns are found by header name: the
// "Händler Release" column is sometimes empty and its header has a line break.
import { parseCsv, parseMoney, type Problem } from './cars-sheet.js';

export interface BoerseCar {
  line: number; // line in the CSV file, for messages
  name: string;
  maker: string;
  spawnName: string;
  costPrice: number;
}

const REQUIRED = ['Fahrzeugname', 'Hersteller', 'Spawnname', 'Preis EK'] as const;

export function parseBoerseCsv(text: string): { cars: BoerseCar[]; problems: Problem[] } {
  const rows = parseCsv(text);
  const headerIndex = rows.findIndex((r) => r.some((c) => c.trim() === 'Fahrzeugname') && r.some((c) => c.trim() === 'Preis EK'));
  if (headerIndex < 0) {
    throw new Error('Kopfzeile mit „Fahrzeugname“ und „Preis EK“ nicht gefunden. Ist das der Reiter „Autobörse“?');
  }
  const header = rows[headerIndex].map((c) => c.trim());
  const col = (name: string) => header.indexOf(name);
  const missing = REQUIRED.filter((name) => col(name) < 0);
  if (missing.length) throw new Error(`Spalten fehlen: ${missing.join(', ')}`);

  const cars: BoerseCar[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const line = i + 1;
    const cell = (name: string) => (rows[i][col(name)] ?? '').trim();
    if (rows[i].every((c) => !c.trim())) continue; // blank lines
    const name = cell('Fahrzeugname');
    const fail = (reason: string) => problems.push({ line, name, reason });

    if (!name) { fail('Fahrzeugname fehlt.'); continue; }
    if (seen.has(name.toLowerCase())) { fail('Fahrzeug steht doppelt in der Liste.'); continue; }
    const costPrice = parseMoney(cell('Preis EK'));
    if (costPrice === null || Number.isNaN(costPrice)) { fail(`Preis EK „${cell('Preis EK')}“ ist keine ganze Zahl.`); continue; }
    if (!cell('Hersteller')) { fail('Hersteller fehlt.'); continue; }

    seen.add(name.toLowerCase());
    cars.push({ line, name, maker: cell('Hersteller'), spawnName: cell('Spawnname'), costPrice });
  }
  return { cars, problems };
}
