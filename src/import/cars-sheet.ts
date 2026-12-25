// Reads a CSV export of the sheet tab "Gesamtsortiment 2.0". Pure, no imports, so the tests run without a build.

import type { Category, SaleTo, Tuning } from '../domain/rules.js';

export interface SheetCar {
  line: number; // line in the CSV file, for messages
  name: string;
  maker: string;
  klass: string;
  category: Category;
  costPrice: number;
  /** Tenths of a percent (22.5 % = 225). */
  margin: number;
  /** VK Woche as the sheet shows it, only to compare with the calculated one. Null when the column is missing or empty. */
  sheetWeekPrice: number | null;
  businessPrice: number | null;
  /** From "Kundentyp": "Nur Gewerbe" → business, anything else ("Privat + Gewerbe", empty) → all. */
  saleTo: SaleTo;
  note: string;
  // Not stored on the car (weekly catalogue and showroom units are separate), only reported.
  inWeek: boolean;
  inShowroom: boolean;
  /** Units in the showroom: the "Anzahl" number, 1 when only "Aussteller" is ticked, else 0. */
  unitCount: number;
  tuning: Tuning;
}

export interface Problem {
  line: number;
  name: string;
  reason: string;
  /** The row was imported anyway, with a stand-in value (listed as patched, not as skipped). */
  kept?: boolean;
}

const CATEGORIES: Record<string, Category> = {
  Kernmodell: 'core',
  Gehoben: 'upscale',
  Topmodell: 'top',
  // special and exchange are sold only as units we own; Gewerbe has no weekly quota.
  Sondermodell: 'special',
  Gewerbe: 'none',
  Börse: 'exchange',
};

/** RFC 4180 CSV. Detects ',' (Google Sheets) or ';' (German Excel) from the header line. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '');
  const firstLines = text.split(/\r?\n/, 12).join('\n');
  const sep = (firstLines.match(/;/g)?.length ?? 0) > (firstLines.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Whole dollars as shown by the sheet: "130000", "130.000$", "130,000 $", "130000.0".
 * Returns null for an empty cell and NaN for anything else.
 */
export function parseMoney(cell: string): number | null {
  const s = cell.replace(/[$\s ]/g, '');
  if (s === '') return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  if (/^\d+[.,]0+$/.test(s)) return Number(s.split(/[.,]/)[0]);
  return NaN;
}

/**
 * A percentage as tenths of a percent: "22,5" → 225, "22.5" → 225, "20" → 200, "22,5 %" → 225.
 * Returns null for an empty cell and NaN for anything else (also more than one decimal).
 */
export function parsePercent(cell: string): number | null {
  const s = cell.replace(/[%\s ]/g, '');
  if (s === '') return null;
  const m = s.match(/^(\d+)(?:[.,](\d))?0*$/);
  if (!m) return NaN;
  return Number(m[1]) * 10 + Number(m[2] ?? 0);
}

/** Leading whole number of a cell such as "60 kg" or "4". */
const leadingInt = (cell: string) => {
  const m = cell.trim().match(/^\d+/);
  return m ? Number(m[0]) : null;
};

export const isTrue = (cell: string) => ['true', 'wahr', 'ja', 'x', '1'].includes(cell.trim().toLowerCase());

/** "24.12.2026" or "2026-12-24" as YYYY-MM-DD; null if it is not a real date. */
export function parseDay(cell: string): string | null {
  cell = cell.trim();
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(cell);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell);
  const [y, m, d] = de ? [de[3], de[2], de[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!y || !m || !d) return null;
  const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? null : day;
}

/** A 9-digit phone lost its leading zero in the sheet. The import steps bring it into the one format (formatPhone). */
export const fixPhone = (phone: string) => (/^\d{9}$/.test(phone) ? `0${phone}` : phone);

/** "Stufe1"–"Stufe4" (also "Stufe 4") are tuning stages; anything else ("Optik", empty) is stock. */
export function parseTuning(cell: string): Tuning {
  const m = /^stufe\s*([1-4])$/i.exec(cell.trim());
  return m ? (`stage${m[1]}` as Tuning) : 'stock';
}

function noteFor(seats: number | null, trunk: number | null, customerType: string) {
  const parts: string[] = [];
  if (seats) parts.push(`${seats} ${seats === 1 ? 'Sitz' : 'Sitze'}`);
  if (trunk) parts.push(`${trunk} kg Kofferraum`);
  if (customerType) parts.push(customerType);
  return parts.join(' · ');
}

const REQUIRED = ['Fahrzeug', 'Hersteller', 'Klasse', 'Kategorie', 'EK', 'Marge %'] as const;
const MAX_MARGIN = 10_000; // same limit as the car API

export function readCars(rows: string[][]): { cars: SheetCar[]; problems: Problem[] } {
  const headerIndex = rows.findIndex((r) => r.some((c) => c.trim() === 'Fahrzeug') && r.some((c) => c.trim() === 'EK'));
  if (headerIndex < 0) {
    throw new Error('Kopfzeile mit „Fahrzeug“ und „EK“ nicht gefunden. Ist das der Reiter „Gesamtsortiment 2.0“?');
  }
  const header = rows[headerIndex].map((c) => c.trim());
  const col = (name: string) => header.indexOf(name);
  const missing = REQUIRED.filter((name) => col(name) < 0);
  if (missing.length) throw new Error(`Spalten fehlen: ${missing.join(', ')}`);

  const cars: SheetCar[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const line = i + 1;
    const cell = (name: string) => (col(name) >= 0 ? (rows[i][col(name)] ?? '').trim() : '');
    const name = cell('Fahrzeug');
    if (!name) continue; // empty template rows

    const fail = (reason: string) => problems.push({ line, name, reason });
    if (seen.has(name.toLowerCase())) {
      fail('Fahrzeug steht doppelt in der Liste.');
      continue;
    }

    const category = CATEGORIES[cell('Kategorie')];
    const costPrice = parseMoney(cell('EK'));
    const margin = parsePercent(cell('Marge %'));
    const sheetWeekPrice = parseMoney(cell('VK Woche'));
    const businessPrice = parseMoney(cell('VK Gewerbe'));

    if (!cell('Hersteller') || !cell('Klasse')) {
      fail('Hersteller oder Klasse fehlt.');
      continue;
    }
    if (!category) {
      fail(`Unbekannte Kategorie „${cell('Kategorie')}“.`);
      continue;
    }
    if (costPrice === null || Number.isNaN(costPrice)) {
      fail(`EK „${cell('EK')}“ ist keine ganze Zahl.`);
      continue;
    }
    if (margin === null) {
      fail('Marge fehlt.');
      continue;
    }
    if (Number.isNaN(margin) || margin > MAX_MARGIN) {
      fail(`Marge „${cell('Marge %')}“ ist keine Prozentzahl mit höchstens einer Nachkommastelle.`);
      continue;
    }
    if (Number.isNaN(sheetWeekPrice)) {
      fail(`VK Woche „${cell('VK Woche')}“ ist keine ganze Zahl.`);
      continue;
    }
    if (Number.isNaN(businessPrice)) {
      fail(`VK Gewerbe „${cell('VK Gewerbe')}“ ist keine ganze Zahl.`);
      continue;
    }

    seen.add(name.toLowerCase());
    const inShowroom = isTrue(cell('Aussteller'));
    cars.push({
      line,
      name,
      maker: cell('Hersteller'),
      klass: cell('Klasse'),
      category,
      costPrice,
      margin,
      sheetWeekPrice,
      businessPrice,
      saleTo: cell('Kundentyp').toLowerCase() === 'nur gewerbe' ? 'business' : 'all',
      note: noteFor(leadingInt(cell('Sitze')), leadingInt(cell('Kofferraum')), cell('Kundentyp')),
      inWeek: isTrue(cell('Woche')),
      inShowroom,
      unitCount: leadingInt(cell('Anzahl')) ?? (inShowroom ? 1 : 0),
      tuning: parseTuning(cell('Tuning')),
    });
  }
  return { cars, problems };
}
