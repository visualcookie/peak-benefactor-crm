// Reads a CSV export of the sheet tab "Spesen". Columns are found by header name ("Datum" … "Bemerkung").
// Rows without a Datum do not count in the sheet and are skipped silently.
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../domain/rules.js';
import { isTrue, type Problem, parseCsv, parseDay, parseMoney } from './cars-sheet.js';

export interface SpesenRow {
  line: number; // line in the CSV file, for messages
  day: string; // YYYY-MM-DD
  category: ExpenseCategory;
  description: string;
  amount: number;
  /** A member's name; null = Firmenkasse (or empty). */
  paidBy: string | null;
  reimbursed: boolean;
  note: string;
}

export function parseSpesenCsv(text: string): { rows: SpesenRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const headerIndex = table.findIndex(
    (r) => r.some((c) => c.trim() === 'Datum') && r.some((c) => c.trim() === 'Betrag'),
  );
  if (headerIndex < 0)
    throw new Error('Kopfzeile mit „Datum“ und „Betrag“ nicht gefunden. Ist das der Reiter „Spesen“?');
  const header = table[headerIndex].map((c) => c.trim());
  const col = (name: string) => header.indexOf(name);
  const [dayCol, categoryCol, descriptionCol, amountCol, paidByCol, reimbursedCol, noteCol] = [
    'Datum',
    'Kategorie',
    'Beschreibung',
    'Betrag',
    'Bezahlt von',
    'Erstattet',
    'Bemerkung',
  ].map(col);
  if ([categoryCol, descriptionCol, paidByCol, reimbursedCol].some((c) => c < 0))
    throw new Error('Spalten „Kategorie“, „Beschreibung“, „Bezahlt von“ und „Erstattet“ fehlen im Reiter „Spesen“.');
  const cell = (row: string[], i: number) => (i < 0 ? '' : (row[i] ?? '').trim());

  const rows: SpesenRow[] = [];
  const problems: Problem[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const row = table[i];
    const line = i + 1;
    const dayText = cell(row, dayCol);
    if (!dayText) continue;
    const description = cell(row, descriptionCol);
    const name = description || cell(row, categoryCol) || '(ohne Beschreibung)';
    const day = parseDay(dayText);
    if (!day) {
      problems.push({ line, name, reason: `Datum „${dayText}“ ist nicht lesbar, Zeile übersprungen.` });
      continue;
    }
    const amount = parseMoney(cell(row, amountCol));
    if (amount === null || !Number.isInteger(amount) || amount <= 0) {
      problems.push({
        line,
        name,
        reason: `Betrag „${cell(row, amountCol)}“ ist leer oder nicht lesbar, Zeile übersprungen.`,
      });
      continue;
    }
    const categoryText = cell(row, categoryCol);
    let category = EXPENSE_CATEGORIES.find((c) => c === categoryText);
    if (!category) {
      problems.push({
        line,
        name,
        reason: `Kategorie „${categoryText}“ ist unbekannt, als Sonstiges übernommen.`,
        kept: true,
      });
      category = 'Sonstiges';
    }
    const paidBy = cell(row, paidByCol);
    rows.push({
      line,
      day,
      category,
      description: description || category,
      amount,
      paidBy: !paidBy || paidBy.toLowerCase() === 'firmenkasse' ? null : paidBy,
      reimbursed: isTrue(cell(row, reimbursedCol)),
      note: cell(row, noteCol),
    });
  }
  return { rows, problems };
}
