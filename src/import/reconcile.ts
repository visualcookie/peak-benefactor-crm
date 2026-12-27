// Builds the report of `npm run import:all`: the trial database compared with the sheet. Pure, so it is tested alone.
// Mismatches (counted, exit code 1) are marked "ABWEICHUNG"; patched rows, rows kept with a stand-in value, pool and Bestellungen are only listed.

export interface ReconcileInput {
  /** Rows per step, e.g. ["Verkäufe", 519]. */
  counts: [string, number][];
  sales: { sheet: number; imported: number };
  /** Sums of the sale price by "YYYY-MM". */
  revenueByMonth: { sheet: Record<string, number>; db: Record<string, number> };
  /** Sums of the sale price by seller name; names are compared ignoring case. */
  revenueBySeller: { sheet: Record<string, number>; db: Record<string, number> };
  /** Purchases per client: Kunden tab against the sales in the database. */
  purchases: { name: string; sheet: number; db: number }[];
  /** This week: "Noch bestellbar" in the sheet against quotaLeft in the app; null = car missing on that side. */
  week: { name: string; sheet: number | null; app: number | null }[];
  units: { name: string; count: number }[];
  /** Ticked "Aussteller" in Gesamtsortiment but not in Lager Kapital, and the other way round. */
  showroomOnlyTicked: string[];
  showroomOnlyInStock: string[];
  pool: { pool: number; sellers: number; openSales: number };
  patched: { line: number; customer: string; reasons: string[] }[];
  /** Rows not imported (unreadable, or their car is unknown). */
  skipped: { file: string; line: number; name: string; reason: string; kept?: boolean }[];
  /** Bestellungen rows not in the Kundenkartei; null when bestellungen.csv was not given. */
  ordersNotInArchive: { line: number; customer: string; car: string }[] | null;
  /** Spesen and past Grundgehalt (import:spesen): its lines and mismatches; null without the Spesen tab. */
  spesen?: { lines: string[]; mismatches: number } | null;
  /** Output of the single imports (cars, Börse, Merkliste). */
  details: { title: string; lines: string[] }[];
}

const MARK = 'ABWEICHUNG';
const dollars = (n: number) => `${new Intl.NumberFormat('de-DE').format(n)} $`;

export function reconcile(input: ReconcileInput): { lines: string[]; mismatches: number } {
  const lines: string[] = [];
  let mismatches = 0;
  const flag = (text: string) => {
    mismatches++;
    lines.push(`  ${MARK} ${text}`);
  };
  const section = (title: string) => lines.push('', title);

  lines.push('Probeimport: Abgleich mit der Liste');
  section('Anzahl je Schritt');
  for (const [label, n] of input.counts) lines.push(`  ${label}: ${n}`);

  section('Verkäufe (Liste / Datenbank)');
  const { sheet, imported } = input.sales;
  if (sheet === imported) lines.push(`  ${sheet} / ${imported}`);
  else flag(`Verkäufe: Liste ${sheet}, Datenbank ${imported}`);

  const compareSums = (
    title: string,
    sheetSums: Record<string, number>,
    dbSums: Record<string, number>,
    foldCase: boolean,
  ) => {
    section(`${title} (Liste / Datenbank)`);
    const key = (k: string) => (foldCase ? k.toLowerCase() : k);
    const rows = new Map<string, { label: string; sheet: number; db: number }>();
    const add = (sums: Record<string, number>, side: 'sheet' | 'db') => {
      for (const [label, value] of Object.entries(sums)) {
        const row = rows.get(key(label)) ?? { label, sheet: 0, db: 0 };
        row[side] += value;
        rows.set(key(label), row);
      }
    };
    add(sheetSums, 'sheet');
    add(dbSums, 'db');
    for (const row of [...rows.values()].sort((a, b) => a.label.localeCompare(b.label, 'de'))) {
      if (row.sheet === row.db) lines.push(`  ${row.label}: ${dollars(row.sheet)}`);
      else flag(`${row.label}: Liste ${dollars(row.sheet)}, Datenbank ${dollars(row.db)}`);
    }
  };
  compareSums('Umsatz je Monat', input.revenueByMonth.sheet, input.revenueByMonth.db, false);
  compareSums('Umsatz je Verkäufer', input.revenueBySeller.sheet, input.revenueBySeller.db, true);

  section('Gekaufte Fahrzeuge je Kunde (nur Abweichungen; Reiter Kunden / Datenbank)');
  const clientDiffs = input.purchases.filter((p) => p.sheet !== p.db);
  if (!clientDiffs.length) lines.push('  alle gleich');
  for (const p of clientDiffs) flag(`${p.name}: Liste ${p.sheet}, Datenbank ${p.db}`);

  section('Diese Woche: noch bestellbar (Liste / App)');
  for (const w of input.week) {
    const show = (n: number | null) => (n === null ? 'fehlt' : String(n));
    if (w.sheet === w.app) lines.push(`  ${w.name}: ${show(w.sheet)}`);
    else flag(`${w.name}: Liste ${show(w.sheet)}, App ${show(w.app)}`);
  }

  section('Aussteller je Fahrzeug (aus Lager Kapital)');
  for (const u of input.units) lines.push(`  ${u.name}: ${u.count}`);
  for (const name of input.showroomOnlyTicked)
    flag(`${name}: in Gesamtsortiment als Aussteller markiert, fehlt in Lager Kapital`);
  for (const name of input.showroomOnlyInStock)
    flag(`${name}: in Lager Kapital, in Gesamtsortiment nicht als Aussteller markiert`);

  section('Provisionstopf (wie GET /api/provision)');
  lines.push(
    `  Topf: ${dollars(input.pool.pool)} aus ${input.pool.openSales} offenen Verkäufen, ${input.pool.sellers} Verkäufer`,
  );

  const notImported = input.skipped.filter((s) => !s.kept);
  section(`Nicht übernommen: ${notImported.length}`);
  for (const s of notImported) flag(`${s.file} Zeile ${s.line} „${s.name}“: ${s.reason}`);

  const kept = input.skipped.filter((s) => s.kept);
  section(`Übernommen mit Ersatzwert: ${kept.length}`);
  for (const s of kept) lines.push(`  ${s.file} Zeile ${s.line} „${s.name}“: ${s.reason}`);

  section(`Ergänzte Verkäufe: ${input.patched.length}`);
  for (const p of input.patched) lines.push(`  Zeile ${p.line} „${p.customer}“: ${p.reasons.join(', ')}`);

  if (input.ordersNotInArchive) {
    section(`Bestellungen, die nicht in der Kundenkartei stehen: ${input.ordersNotInArchive.length}`);
    for (const o of input.ordersNotInArchive)
      lines.push(`  Zeile ${o.line} „${o.customer}“: ${o.car || '(kein Fahrzeug)'}`);
  }

  if (input.spesen) {
    section('Spesen und Grundgehalt (import:spesen)');
    lines.push(...input.spesen.lines.map((l) => (l ? `  ${l}` : l)).filter((l, i) => !(i === 0 && l === '')));
    mismatches += input.spesen.mismatches;
  }

  for (const d of input.details) {
    section(`Ausgabe ${d.title}`);
    for (const line of d.lines)
      lines.push(
        ...line
          .replace(/^\n/, '')
          .split('\n')
          .map((l) => (l ? `  ${l}` : l)),
      );
  }

  lines.push('', mismatches ? `Abweichungen: ${mismatches}` : 'Keine Abweichungen.');
  return { lines, mismatches };
}
