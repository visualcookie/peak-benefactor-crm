// Reads a CSV export of the sheet tab "Auswertung 2.0": the weekly block under the row "Woche ab".
// Rows are found by their label in column A (not by number); the monthly block above is ignored.
import { type Problem, parseCsv, parseDay } from './cars-sheet.js';

export interface AuswertungWeek {
  weekStart: string; // YYYY-MM-DD, the Monday
  revenue: number;
  cost: number;
  provision: number;
  personal: number;
  rent: number;
  expenses: number;
  result: number;
}

/** Label without the leading minus sign (the sheet writes "− Miete") and without the "(25 %)" style suffix. */
const labelOf = (cell: string) =>
  cell
    .trim()
    .replace(/^[−–—-]\s*/, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .toLowerCase();

const ROWS = {
  revenue: 'umsatz',
  cost: 'einkauf',
  provision: 'provision',
  personal: 'personal',
  rent: 'miete',
  expenses: 'spesen gesamt',
  result: 'betriebsergebnis',
} as const;

export function parseAuswertungCsv(text: string): { weeks: AuswertungWeek[]; problems: Problem[] } {
  const table = parseCsv(text);
  const head = table.findIndex((r) => r[0]?.trim() === 'Woche ab');
  if (head < 0) throw new Error('Zeile „Woche ab“ nicht gefunden. Ist das der Reiter „Auswertung 2.0“?');
  const rowOf: Partial<Record<keyof typeof ROWS, string[]>> = {};
  for (const row of table.slice(head + 1)) {
    const label = labelOf(row[0] ?? '');
    for (const [key, wanted] of Object.entries(ROWS) as [keyof typeof ROWS, string][]) {
      if (label === wanted && !rowOf[key]) rowOf[key] = row;
    }
  }
  const missing = (Object.keys(ROWS) as (keyof typeof ROWS)[]).filter((k) => !rowOf[k]);
  if (missing.length) throw new Error(`Auswertung 2.0: Zeilen fehlen unter „Woche ab“: ${missing.join(', ')}.`);

  const weeks: AuswertungWeek[] = [];
  const problems: Problem[] = [];
  table[head].forEach((cell, i) => {
    if (i === 0 || !cell.trim()) return;
    const weekStart = parseDay(cell);
    if (!weekStart) {
      problems.push({
        line: head + 1,
        name: cell,
        reason: `Datum „${cell}“ in „Woche ab“ ist nicht lesbar, Spalte übersprungen.`,
      });
      return;
    }
    const value = (key: keyof typeof ROWS) => {
      const raw = (rowOf[key]![i] ?? '').trim().replace(/[$\s]/g, '');
      return raw === '' ? 0 : Number(raw);
    };
    const week = {
      weekStart,
      revenue: value('revenue'),
      cost: value('cost'),
      provision: value('provision'),
      personal: value('personal'),
      rent: value('rent'),
      expenses: value('expenses'),
      result: value('result'),
    };
    if (Object.values(week).some((v) => typeof v === 'number' && !Number.isFinite(v))) {
      problems.push({ line: head + 1, name: weekStart, reason: 'Eine Zahl ist nicht lesbar, Woche übersprungen.' });
      return;
    }
    weeks.push(week);
  });
  return { weeks, problems };
}
