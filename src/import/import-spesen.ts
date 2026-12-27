// Imports the Spesen and the past Grundgehalt (KW 46-52/2026) of the sheet, and sets rank and last day of the members.
// Usage: npm run import:spesen -- <folder with spesen.csv, auswertung.csv, stammdaten.csv, kundenkartei-gesamt.csv> --db <file> [--dry-run]
// Writes directly to the database (no activity log). Refuses to run twice. Part of `import:all`.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, gte, lte } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Database } from '../db/database.js';
import { expenses, payoutLines, payouts, sales, users } from '../db/schema.js';
import { buildReport, isoWeek, REPORT_START } from '../domain/report.js';
import { berlinDay, type ExpenseStatus, type Rank, weekStart } from '../domain/rules.js';
import { SettingsService } from '../settings.service.js';
import { isStandIn } from '../users/users.service.js';
import { type AuswertungWeek, parseAuswertungCsv } from './auswertung-sheet.js';
import { isMain } from './cli.js';
import { parseDashboardCsv, type TeamMember } from './dashboard-sheet.js';
import { FILES, FORMER, resolveTarget } from './import-all.js';
import { parseSalesCsv } from './sales-sheet.js';
import { parseSpesenCsv, type SpesenRow } from './spesen-sheet.js';
import { parseStaffCsv, type StaffRow } from './staff-sheet.js';

/**
 * Why the target database cannot be used, or null. It must exist (a mistyped path must not create an empty one) and,
 * in a dry run, already have all migrations: a trial run never changes the target, the real run may migrate it.
 */
export async function targetProblem(path: string, dryRun: boolean): Promise<string | null> {
  if (!existsSync(path)) return `Die Datenbank ${path} gibt es nicht. Bitte den Pfad bei --db prüfen.`;
  if (!dryRun) return null;
  const db = drizzle(`file:${path.replaceAll('\\', '/')}`);
  try {
    const journal = JSON.parse(readFileSync(join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8')) as {
      entries: unknown[];
    };
    const table = await db.$client.execute("SELECT name FROM sqlite_master WHERE name = '__drizzle_migrations'");
    const applied = table.rows.length
      ? Number((await db.$client.execute('SELECT count(*) AS n FROM __drizzle_migrations')).rows[0].n)
      : 0;
    return applied < journal.entries.length
      ? 'Die Datenbank ist noch nicht auf dem neuen Stand. Zuerst die neue App einmal starten.'
      : null;
  } finally {
    db.$client.close();
  }
}

/** The KW the past Grundgehalt is carried over for: Monday 2026-11-09 (KW 46) to Monday 2026-12-21 (KW 52). */
export const HISTORY_WEEKS = Array.from({ length: 7 }, (_, i) => addDays(REPORT_START, i * 7));
/** The last KW with Miete in the sheet: from KW 52 on there is none. */
const LAST_RENT_WEEK = '2026-12-14';

function addDays(day: string, n: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/** Sunday 20:00 Berlin time of the KW starting `monday`, as an ISO instant. */
function sundayEvening(monday: string): string {
  const sunday = addDays(monday, 6);
  const guess = new Date(`${sunday}T20:00:00Z`);
  const offset = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'shortOffset' })
    .formatToParts(guess)
    .find((p) => p.type === 'timeZoneName')!.value; // "GMT+1"
  const hours = Number(/GMT([+-]\d+)/.exec(offset)?.[1] ?? 0);
  return new Date(guess.getTime() - hours * 3_600_000).toISOString();
}

export interface SpesenInput {
  spesen: SpesenRow[];
  staff: StaffRow[];
  /** The current team from the Dashboard tab (as the sheet's "− Personal" takes it). */
  team: TeamMember[];
  /** The weekly block of "Auswertung 2.0"; without it nothing is compared and no Miete is imported. */
  auswertung?: AuswertungWeek[];
  /** Seller names (as in the sheet) per KW start, from the sales of Kundenkartei Gesamt. */
  salesByWeek: Record<string, string[]>;
}

class DryRun extends Error {}

const dollars = (n: number) => `${new Intl.NumberFormat('de-DE').format(n)} $`;

/** Seller names per KW start of the sales sheet (rows without a date are left out). */
export function salesByWeekOf(rows: { date: string | null; seller: string }[]): Record<string, string[]> {
  const out: Record<string, Set<string>> = {};
  for (const r of rows) {
    if (!r.date) continue;
    const week = weekStart(new Date(`${r.date}T11:00:00.000Z`));
    out[week] ??= new Set();
    out[week].add(r.seller);
  }
  return Object.fromEntries(Object.entries(out).map(([week, names]) => [week, [...names]]));
}

/**
 * Writes rank and last day of the members, the Spesen, the Miete of KW 46-51 and one historic payout (Grundgehalt
 * lines only) per KW 46-52, all in one transaction, then compares the result per KW with the sheet. With dryRun
 * everything is rolled back after the report was made. Throws (nothing written) when it ran before.
 */
export async function runSpesen(
  db: Database,
  input: SpesenInput,
  { dryRun = false, now = new Date() }: { dryRun?: boolean; now?: Date } = {},
): Promise<{ lines: string[]; mismatches: number }> {
  const lines: string[] = [];
  let mismatches = 0;
  const nowIso = now.toISOString();
  try {
    await db.transaction(async (tx) => {
      if ((await tx.select({ id: expenses.id }).from(expenses).limit(1)).length)
        throw new Error(
          'Es gibt schon Spesen in der Datenbank. Der Import läuft nur einmal, nichts wurde gespeichert.',
        );
      const history = await tx
        .select({ id: payoutLines.id })
        .from(payoutLines)
        .where(
          and(
            eq(payoutLines.kind, 'base'),
            gte(payoutLines.weekStart, HISTORY_WEEKS[0]),
            lte(payoutLines.weekStart, HISTORY_WEEKS[HISTORY_WEEKS.length - 1]),
          ),
        )
        .limit(1);
      if (history.length)
        throw new Error(
          'Es gibt schon Grundgehalt für KW 46-52. Der Import läuft nur einmal, nichts wurde gespeichert.',
        );

      const people = await tx.select().from(users);
      // Members by name; a deleted account (newest first wins) only when no active one has the name, so a former
      // member keeps their own Letzter Tag, Grundgehalt lines and Spesen instead of landing on "Ehemalige".
      const byName = new Map<string, (typeof people)[number]>();
      for (const p of [...people].sort(
        (a, b) => (a.deletedAt === null ? 1 : 0) - (b.deletedAt === null ? 1 : 0) || a.id - b.id,
      )) {
        byName.set(p.name.toLowerCase(), p);
      }
      let former = people.find((p) => p.deletedAt === null && p.email === FORMER.email);
      const formerAccount = async () => {
        former ??= (
          await tx
            .insert(users)
            .values({ ...FORMER, role: 'sales', rank: 'angestellt', active: false })
            .returning()
        )[0];
        return former;
      };
      const manager = people
        .filter((p) => p.role === 'management' && p.deletedAt === null && !isStandIn(p.email))
        .sort((a, b) => a.id - b.id)[0];
      if (!manager) throw new Error('Es gibt kein Mitglied der Leitung, dem der Import zugeschrieben werden kann.');

      const teamRank = new Map(input.team.map((t) => [t.name.trim().toLowerCase(), t.rank]));
      // 1. Rank and last day of the members.
      let updated = 0;
      const missingMembers: string[] = [];
      for (const s of input.staff) {
        const member = byName.get(s.name.toLowerCase());
        if (!member) {
          missingMembers.push(s.name);
          continue;
        }
        await tx
          .update(users)
          .set({
            rank: teamRank.get(s.name.toLowerCase()) ?? s.rank,
            // A deleted member without a last day in the sheet keeps the one deleting (or the migration) gave them.
            employedUntil: s.lastDay ?? (member.deletedAt === null ? null : member.employedUntil),
          })
          .where(eq(users.id, member.id));
        updated++;
      }
      lines.push(`Mitglieder mit Rang und letztem Tag: ${updated}`);
      for (const name of missingMembers) lines.push(`  ${name}: nicht in der Datenbank, übersprungen`);

      // 2. Spesen.
      let unknownPayers = 0;
      for (const row of input.spesen) {
        let paidBy: number | null = null;
        let description = row.description;
        if (row.paidBy !== null) {
          const member = byName.get(row.paidBy.toLowerCase());
          if (member) paidBy = member.id;
          else {
            paidBy = (await formerAccount()).id;
            description = `${row.paidBy}: ${description}`;
            unknownPayers++;
          }
        }
        const status: ExpenseStatus = paidBy === null ? 'company' : row.reimbursed ? 'reimbursed' : 'open';
        await tx.insert(expenses).values({
          day: row.day,
          category: row.category,
          description,
          amount: row.amount,
          paidBy,
          status,
          note: row.note,
          reimbursedAt: status === 'reimbursed' ? nowIso : null,
          reimbursedBy: status === 'reimbursed' ? manager.id : null,
          createdBy: manager.id,
          createdAt: nowIso,
        });
      }
      lines.push(
        `Spesen: ${input.spesen.length}${unknownPayers ? ` (${unknownPayers} von Unbekannten, auf „Ehemalige“)` : ''}`,
      );

      // 3. Miete of KW 46-51 as Spesen of the Firmenkasse.
      let rentRows = 0;
      for (const week of input.auswertung ?? []) {
        if (week.weekStart < REPORT_START || week.weekStart > LAST_RENT_WEEK || week.rent <= 0) continue;
        await tx.insert(expenses).values({
          day: week.weekStart,
          category: 'Miete & Gebühren',
          description: 'Miete',
          amount: week.rent,
          paidBy: null,
          status: 'company',
          note: `Aus der Liste, ${isoWeek(week.weekStart).label}`,
          createdBy: manager.id,
          createdAt: nowIso,
        });
        rentRows++;
      }
      lines.push(`Miete (KW 46-51): ${rentRows}`);

      // 4. Past Grundgehalt, one payout per KW, calculated as the sheet's row "− Personal".
      const rates = await new SettingsService(tx as unknown as Database).salaryRates();
      const staffByName = new Map(input.staff.map((s) => [s.name.trim().toLowerCase(), s]));
      let payoutCount = 0;
      for (const week of HISTORY_WEEKS) {
        const due = new Map<string, { name: string; rank: Rank }>();
        // The current team (Dashboard; rank from there), then leavers whose last day is on or after the Monday.
        for (const t of input.team) {
          const key = t.name.trim().toLowerCase();
          due.set(key, { name: staffByName.get(key)?.name ?? t.name.trim(), rank: t.rank });
        }
        for (const s of input.staff) {
          const key = s.name.trim().toLowerCase();
          if (s.lastDay !== null && s.lastDay >= week && !due.has(key)) due.set(key, { name: s.name, rank: s.rank });
        }
        for (const seller of input.salesByWeek[week] ?? []) {
          const name = seller.trim();
          if (!name || name.toLowerCase() === 'unbekannt') continue;
          const key = name.toLowerCase();
          if (due.has(key)) continue;
          due.set(key, { name: staffByName.get(key)?.name ?? name, rank: staffByName.get(key)?.rank ?? 'angestellt' });
        }
        if (!due.size) continue;
        const [payout] = await tx
          .insert(payouts)
          .values({ createdAt: sundayEvening(week), createdBy: manager.id, pool: 0, weekStart: week })
          .returning();
        for (const [key, person] of due) {
          const account = byName.get(key) ?? (await formerAccount());
          await tx.insert(payoutLines).values({
            payoutId: payout.id,
            userId: account.id,
            name: person.name,
            kind: 'base',
            weekStart: week,
            amount: rates[person.rank],
            note: '',
          });
        }
        payoutCount++;
      }
      lines.push(`Auszahlungen mit Grundgehalt (KW 46-52): ${payoutCount}`);

      // 5. Compare with the sheet.
      if (!input.auswertung) {
        lines.push('Kein Reiter „Auswertung 2.0“ gegeben, kein Abgleich.');
      } else {
        const result = await compare(tx as unknown as Database, input.auswertung, berlinDay(now));
        lines.push(...result.lines);
        mismatches = result.mismatches;
      }
      if (dryRun) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return { lines, mismatches };
}

/** The app's result per KW (buildReport over the database) against the sheet's weekly block, KW 46-52. */
async function compare(db: Database, auswertung: AuswertungWeek[], today: string) {
  const saleRows = await db.select().from(sales);
  const payoutRows = await db.select().from(payouts);
  const lineRows = await db.select().from(payoutLines);
  const expenseRows = await db.select().from(expenses);
  const people = await db.select().from(users);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const rates = await new SettingsService(db).salaryRates();
  const report = buildReport(
    {
      sales: saleRows.map((s) => ({
        id: s.id,
        payoutId: s.payoutId,
        salePrice: s.salePrice,
        costPrice: s.costPrice,
        status: s.status,
        approval: s.approval,
        paidAt: s.paidAt,
        createdAt: s.createdAt,
        seller: s.sellerName || names.get(s.sellerId) || '?',
      })),
      payouts: payoutRows.map((p) => ({
        id: p.id,
        weekStart: p.weekStart,
        lines: lineRows
          .filter((l) => l.payoutId === p.id)
          .map((l) => ({ kind: l.kind, weekStart: l.weekStart, amount: l.amount, userId: l.userId })),
      })),
      expenses: expenseRows.map((e) => ({ day: e.day, category: e.category, amount: e.amount, status: e.status })),
      members: people
        .filter((p) => !(p.deletedAt === null && isStandIn(p.email)))
        .map((p) => ({
          rank: p.rank,
          employedFrom: p.employedFrom,
          employedUntil: p.employedUntil,
          deleted: Boolean(p.deletedAt),
        })),
      rates,
      from: REPORT_START,
      freeUnits: [],
    },
    'week',
    today,
  );

  const lines = ['', 'Abgleich je KW mit „Auswertung 2.0“ (Liste / App)'];
  let mismatches = 0;
  const sheetByWeek = new Map(auswertung.map((w) => [w.weekStart, w]));
  for (const week of HISTORY_WEEKS) {
    const label = isoWeek(week).label;
    const sheet = sheetByWeek.get(week);
    const period = report.periods.find((p) => p.key === week);
    if (!sheet || !period) {
      lines.push(`  ${label}: ${sheet ? 'nicht im Bericht der App' : 'nicht in der Liste'}`);
      continue;
    }
    const app = {
      Umsatz: period.revenue,
      EK: period.cost,
      Provision: period.provision,
      Personal: period.base + period.bonus,
      Spesen: period.expenses,
      Ergebnis: period.result,
    };
    // The sheet's "Spesen gesamt" has no Miete; the app holds Miete as Spesen (KW 46-51).
    const expected = {
      Umsatz: sheet.revenue,
      EK: sheet.cost,
      Provision: sheet.provision,
      Personal: sheet.personal,
      Spesen: sheet.expenses + sheet.rent,
      Ergebnis: sheet.result,
    };
    // KW 52 has no Miete any more: the app is higher in Ergebnis, lower in Spesen, by exactly the sheet's Miete.
    const noRent = week > LAST_RENT_WEEK;
    const diffs: string[] = [];
    let unexpected = false;
    for (const key of Object.keys(app) as (keyof typeof app)[]) {
      if (app[key] === expected[key]) continue;
      const rentOnly =
        noRent &&
        ((key === 'Spesen' && expected[key] - app[key] === sheet.rent) ||
          (key === 'Ergebnis' && app[key] - expected[key] === sheet.rent));
      if (!rentOnly) unexpected = true;
      diffs.push(
        `${key} ${dollars(expected[key])} / ${dollars(app[key])}${rentOnly ? ' (erwartet: die Liste hat für diese KW noch Miete, die App keine)' : ''}`,
      );
    }
    if (!diffs.length) lines.push(`  ${label}: stimmt überein`);
    else {
      lines.push(`  ${unexpected ? 'ABWEICHUNG ' : ''}${label}: ${diffs.join('; ')}`);
      if (unexpected) mismatches++;
    }
  }
  return { lines, mismatches };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dbAt = args.indexOf('--db');
  const dbArg = dbAt >= 0 ? args[dbAt + 1] : undefined;
  const folder = args.find((a, i) => !a.startsWith('--') && (dbAt < 0 || i !== dbAt + 1));
  if (!folder) {
    console.error('Aufruf: npm run import:spesen -- <Ordner mit den CSV-Dateien> --db <Datei> [--dry-run]');
    process.exit(2);
  }
  if (!dbArg) {
    console.error('Bitte die Datenbank mit --db <Datei> angeben. Der Import läuft nie ohne ausdrückliche Zieldatei.');
    process.exit(2);
  }
  const target = resolveTarget(dbArg, process.env);
  if ('refused' in target) {
    console.error(target.refused);
    process.exit(2);
  }
  const path = (key: keyof typeof FILES) => join(folder, FILES[key]);
  for (const key of ['spesen', 'dashboard', 'staff', 'sales'] as const) {
    if (!existsSync(path(key))) {
      console.error(
        `Datei fehlt: ${path(key)}${key === 'dashboard' ? ' (Reiter „Dashboard“, python -I scripts/export-sheet.py)' : ''}`,
      );
      process.exit(2);
    }
  }

  const problem = await targetProblem(target.path, dryRun);
  if (problem) {
    console.error(problem);
    process.exit(2);
  }

  const spesen = parseSpesenCsv(readFileSync(path('spesen'), 'utf8'));
  const staff = parseStaffCsv(readFileSync(path('staff'), 'utf8'));
  const auswertung = existsSync(path('auswertung'))
    ? parseAuswertungCsv(readFileSync(path('auswertung'), 'utf8'))
    : null;
  const dashboard = parseDashboardCsv(readFileSync(path('dashboard'), 'utf8'));
  const salesSheet = parseSalesCsv(readFileSync(path('sales'), 'utf8'));

  const db = drizzle(`file:${target.path.replaceAll('\\', '/')}`);
  if (!dryRun) await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });
  try {
    const { lines, mismatches } = await runSpesen(
      db,
      {
        spesen: spesen.rows,
        staff: staff.staff,
        team: dashboard.team,
        auswertung: auswertung?.weeks,
        salesByWeek: salesByWeekOf(salesSheet.sales),
      },
      { dryRun },
    );
    console.log(`Zieldatenbank: ${target.path}`);
    console.log(dryRun ? 'Probelauf, nichts gespeichert.\n' : '');
    for (const line of lines) console.log(line);
    const problems = [...spesen.problems, ...dashboard.problems, ...(auswertung?.problems ?? [])];
    if (problems.length) {
      console.log(`\nHinweise: ${problems.length}`);
      for (const p of problems) console.log(`  Zeile ${p.line} „${p.name}“: ${p.reason}`);
    }
    process.exitCode = mismatches ? 1 : 0;
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
  db.$client.close();
}
