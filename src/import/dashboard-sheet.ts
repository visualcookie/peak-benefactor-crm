// Reads a CSV export of the sheet tab "Dashboard": the current team, names in column A and Rang in column C of rows 2-9
// (as the sheet's "− Personal" formula reads them). Empty names, "OFFEN" and rows without a rank are skipped.
import type { Rank } from '../domain/rules.js';
import { type Problem, parseCsv } from './cars-sheet.js';
import { RANK_TEXT } from './staff-sheet.js';

export interface TeamMember {
  line: number;
  name: string;
  rank: Rank;
}

export function parseDashboardCsv(text: string): { team: TeamMember[]; problems: Problem[] } {
  const table = parseCsv(text);
  const team: TeamMember[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  for (let i = 1; i <= 8 && i < table.length; i++) {
    const name = (table[i][0] ?? '').trim();
    const rankText = (table[i][2] ?? '').trim();
    if (!name || name.toUpperCase() === 'OFFEN' || !rankText) continue;
    const rank = RANK_TEXT[rankText.toLowerCase()];
    if (!rank) {
      problems.push({
        line: i + 1,
        name,
        reason: `Rang „${rankText}“ im Dashboard ist unbekannt, Zeile übersprungen.`,
      });
      continue;
    }
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    team.push({ line: i + 1, name, rank });
  }
  return { team, problems };
}
