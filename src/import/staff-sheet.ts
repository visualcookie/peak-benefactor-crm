// Reads a CSV export of the sheet tab "Stammdaten": the staff list "Personalliste Aktuell + Ehemalige".
// Other columns on the tab (car names) are ignored.
import type { Rank } from '../domain/rules.js';
import { type Problem, parseCsv, parseDay } from './cars-sheet.js';

export interface StaffRow {
  line: number; // line in the CSV file, for messages
  name: string;
  role: 'sales' | 'management';
  active: boolean;
  email: string;
  rank: Rank;
  /** "Letzter Tag" as YYYY-MM-DD; null while still in the team (or when the cell is not readable). */
  lastDay: string | null;
}

export const RANK_TEXT: Record<string, Rank> = {
  ceo: 'ceo',
  leitung: 'leitung',
  'stellv. leitung': 'stellv_leitung',
  'stellv leitung': 'stellv_leitung',
  it: 'it',
  angestellt: 'angestellt',
  praktikant: 'praktikant',
};

/**
 * "Katelyn <3" → "katelyn": lower case, letters and digits kept, other runs become "-", ends trimmed.
 * The heart "<3" is dropped first, otherwise its digit would stay ("katelyn-3").
 */
export const staffEmail = (name: string) =>
  `${name
    .toLowerCase()
    .replaceAll('<3', ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')}@benefactor.test`;

export function parseStaffCsv(text: string): { staff: StaffRow[]; problems: Problem[] } {
  const table = parseCsv(text);
  const headerIndex = table.findIndex((r) => r[0]?.trim() === 'Personalliste Aktuell + Ehemalige');
  if (headerIndex < 0) {
    throw new Error('Kopfzeile „Personalliste Aktuell + Ehemalige“ nicht gefunden. Ist das der Reiter „Stammdaten“?');
  }
  const header = table[headerIndex].map((c) => c.trim());
  const rank = header.indexOf('Rang');
  const lastDay = header.indexOf('Letzter Tag');
  if (rank < 0 || lastDay < 0) throw new Error('Spalten „Rang“ und „Letzter Tag“ fehlen.');

  const staff: StaffRow[] = [];
  const problems: Problem[] = [];
  const emails = new Set<string>();
  for (let i = headerIndex + 1; i < table.length; i++) {
    const line = i + 1;
    const name = (table[i][0] ?? '').trim();
    if (!name) continue;
    const email = staffEmail(name);
    if (email === '@benefactor.test') {
      problems.push({ line, name, reason: 'Aus dem Namen lässt sich keine E-Mail-Adresse bilden.' });
      continue;
    }
    if (emails.has(email)) {
      problems.push({ line, name, reason: `E-Mail ${email} gibt es schon, Name übersprungen.` });
      continue;
    }
    emails.add(email);
    const last = (table[i][lastDay] ?? '').trim();
    if (last && !parseDay(last))
      problems.push({
        line,
        name,
        reason: `Letzter Tag „${last}“ ist nicht lesbar, als ausgeschieden gelesen.`,
        kept: true,
      });
    const rankCell = (table[i][rank] ?? '').trim().toLowerCase();
    const known = RANK_TEXT[rankCell];
    if (!known && rankCell)
      problems.push({
        line,
        name,
        reason: `Rang „${table[i][rank].trim()}“ ist unbekannt, als Angestellt gelesen.`,
        kept: true,
      });
    staff.push({
      line,
      name,
      email,
      role: rankCell === 'ceo' || rankCell === 'leitung' ? 'management' : 'sales',
      active: !last,
      rank: known ?? 'angestellt',
      lastDay: last ? parseDay(last) : null,
    });
  }
  return { staff, problems };
}
