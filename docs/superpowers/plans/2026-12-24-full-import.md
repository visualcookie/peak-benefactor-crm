# Full Sheet Import (Trial Run) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command builds a trial database `data/probe.db` from the sheet's CSV exports and prints a
reconciliation report against the sheet. The trial database holds staff, clients, week, units, all 519
sales and the Merkliste.

**Architecture:**
- **Data model.** A new column `sales.sellerName` and one deactivated stand-in account, "Ehemalige", carry
  former sellers.
- **Parsers.** Pure parsers, one per sheet tab, live in `src/import/` next to the existing ones and have
  unit tests.
- **Orchestrator.** `src/import/import-all.ts` rebuilds the DB file. It runs the existing car, Börse and
  Merkliste import logic, then the new steps, and prints the report.

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, node:test; Python + openpyxl for the CSV export
helper.

**Spec:** `docs/superpowers/specs/2026-12-24-full-import-design.md`

## Global Constraints

- German UI and report text, English code. Relative imports in `src/` end in `.js`. No Prisma.
- **Never write to `data/benefactor.db` or the `.env` `DATABASE_URL` database** unless `--db` names it
  explicitly. The default target is `data/probe.db`, which is deleted and rebuilt on each run.
- Migrations come from `npm run db:generate`, never by hand.
- Status mapping: "Ausgeliefert" → delivered, "Bestellt, Bezahlt" → ordered, "Bezahlt" → paid.
  "Finanzierung" parts are dropped.
- Stand-in account: name "Ehemalige", email `ehemalige@benefactor.invalid`, role sales, `active` false.
- Staff emails: `<name>@benefactor.test`. The name is made lower case, its letters and digits are kept,
  other runs become `-`, and leading and trailing `-` are trimmed ("Katelyn <3" → `katelyn`).
- **Do not commit.** The user checks before committing, so skip every commit step.

## Review Focus

- **Running `import:all` twice in a row** gives the same database and the same report. The file is
  rebuilt, not appended to. Test it in Task 3 (the dry-run step runs it twice).
- **A sale whose seller is in Stammdaten but marked as a leaver (Gerd)** belongs to Gerd's own deactivated
  account, not to "Ehemalige". Test it in Task 2 (the staff parser) and in the Task 3 report check.
- **Archived sales never reach the pool:** the trial DB's `GET /api/provision` pool is the open sale's
  share only. Test it in Task 3 (the report prints the pool).
- **A sale created in the app after the import** gets `sellerName` = its seller's name. Test it in Task 1.
- **A `--db` that equals the `.env` database without being named explicitly** is refused. Test it in
  Task 3.

---

### Task 1: `sales.sellerName`

**Files:**
- Modify: `src/db/schema.ts`, `src/sales.service.ts`
- Create: `drizzle/0010_*.sql` (generated)
- Test: `test/api.test.ts`

**Interfaces:**
- Produces: column `sellerName: text('seller_name').notNull().default('')` on `sales`.
  - `SalesService.create` sets it to `user.name`.
  - `SalesService.list` returns `sellerName: sale.sellerName || users.name`.
  - The web type `Sale.sellerName: string` is unchanged.

- [ ] **Step 1: Write failing tests** in `test/api.test.ts` (new `describe('seller name')`):
  - `a new sale stores its seller's name`: anna sells. Read the row's `seller_name` through the test's
    libSQL client (`createClient` is already imported) and expect it to equal Anna's name.
  - `a stored seller name wins over the account name in the list`: set `seller_name = 'Hank'` on a sale
    with the client. `GET /api/sales` shows `sellerName` 'Hank' for it.
- [ ] **Step 2: Run them and check they fail.** Run `npm test`. They fail because the column is missing.
- [ ] **Step 3: Add the column and generate the migration.** Run `npm run db:generate`.
- [ ] **Step 4: Set and read `sellerName`.** Set it in `create` and read it in `list`.
- [ ] **Step 5: Run the tests and check they pass.** Run `npm test`. All pass (154 + 2).

---

### Task 2: Parsers for Stammdaten, Kunden, Kundenkartei, week and units

**Files:**
- Create: `src/import/staff-sheet.ts`, `src/import/clients-sheet.ts`, `src/import/sales-sheet.ts`,
  `src/import/stock-sheet.ts`
- Test: `test/staff-sheet.test.ts`, `test/clients-sheet.test.ts`, `test/sales-sheet.test.ts`,
  `test/stock-sheet.test.ts`

**Interfaces:**
- Consumes: `parseCsv`, `parseMoney`, `Problem` from `./cars-sheet.js`. Follow the header-by-name style of
  `boerse-sheet.ts` and `wishes-sheet.ts`, and copy their date parsing (`DD.MM.YYYY` or `YYYY-MM-DD`) and
  9-digit phone fix from `wishes-sheet.ts`. If you reuse them, move them into a shared helper in
  `cars-sheet.ts` rather than duplicating them.
- Produces:
  - `parseStaffCsv(text) → { staff: { line; name; role: 'sales'|'management'; active: boolean; email }[]; problems }`
    - The header is "Personalliste Aktuell + Ehemalige" / "Rang" / "Letzter Tag".
    - Rang "Ceo" or "Leitung" → management, else sales. A set "Letzter Tag" → `active` false.
    - The email follows the Global Constraints rule. Two names with the same email are a problem, and the
      second is dropped.
  - `parseClientsCsv(text) → { clients: { line; name; phone }[]; problems }`
    - The header is "Name" / "Telefonnummer". Rows without a name are skipped, and the phone gets the
      9-digit fix.
  - `parseSalesCsv(text) → { sales: SaleRow[]; problems }`. The header contains "Kunde", "Fahrzeug" and
    "VK Preis".

    ```ts
    SaleRow = { line; customer; car; plate; phone; date: string | null /* YYYY-MM-DD */;
      status: 'paid'|'ordered'|'delivered'; seller: string /* '' if empty */; salePrice: number | null;
      costPrice: number | null /* Sonder-EK Preis if Sonder-EK ticked, else "Einkauf (EK)" */;
      note; settled: boolean /* Buchhaltung ERFOLGT */; showroomSale: boolean /* note mentions Aussteller or Lagerfahrzeug, any case */ }
    ```

    - An unknown status is a problem, and the row is skipped.
    - The plate is upper case.
    - The "Sonder-EK" tick is true for "TRUE", "WAHR" or "x".
  - `parseWeekCsv(text) → { week: { line; name; quota: number }[]; problems }`
    - It reads the "Wochensortiment" block of Wochensortiment 2.0: the first header row with
      "Fahrzeugname" and "Wochen-Kontingent", up to the next block title row ("Lagerfahrzeuge" or an empty
      name).
    - Also returned: `leftBySheet: Map<name, number>` from "Noch bestellbar", for the report.
  - `parseStockCsv(text) → { units: { line; name; costPrice: number | null; tuning: Tuning }[]; problems }`
    - It reads the Lager Kapital tab ("Fahrzeugname", "EK / Ausstellerpreis", "Tuning").
    - Tuning "Stufe1"–"Stufe4" (also "Stufe 4") → stage1–4, else stock.
- Gesamtsortiment's "Woche", "Aussteller", "Anzahl" and "Tuning" columns: check whether
  `parseCarsCsv` in `cars-sheet.ts` already returns `inShowroom`. If so, extend it to also return
  `inWeek` (the "Woche" tick), `unitCount` (the "Anzahl" number, default 1 when "Aussteller" is ticked)
  and `tuning` (mapped as above). Keep the existing `import:cars` behaviour unchanged, and keep its tests
  passing.

- [ ] **Step 1: Write failing tests** for each parser. Use small CSVs built from the real header rows
  quoted in the spec research:
  - `staff`: Gerd/Ceo/24.12.2026 → management, inactive, `gerd@benefactor.test`; "Katelyn <3"/Angestellt
    → sales, active, `katelyn@benefactor.test`.
  - `clients`: `015-433-6060` is kept; `193126717` → `0193126717`.
  - `sales`:
    - The Archiv row with Sonder-EK true and 150000 gives costPrice 150000 and showroomSale true
      ("Aussteller").
    - "Ausgeliefert, Finanzierung" → delivered.
    - "Bestellt, Bezahlt" with OFFEN gives ordered, settled false.
    - An empty VK Preis gives salePrice null.
    - An unknown status is a problem.
  - `week`: the Baller (Old) row gives quota 5 and left 4. The Lagerfahrzeuge block is not included.
  - `stock`: "Optik" → stock, "Stufe4" → stage4, and an empty EK gives null.
  - cars: a row with Woche true, Aussteller true and Anzahl 2 gives inWeek true and unitCount 2.
- [ ] **Step 2: Run them and check they fail.** Run `npm test`. They fail because the modules are missing.
- [ ] **Step 3: Implement the parsers.**
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. All pass.

---

### Task 3: `import:all`, report, `start:probe`, export helper, docs

**Files:**
- Create: `src/import/import-all.ts`, `src/import/reconcile.ts` (pure report builder), `scripts/export-sheet.py`
- Modify:
  - `src/import/import-cars.ts`, `import-boerse.ts`, `import-wishes.ts`: move each CLI's work into an
    exported `run…(db, rows, opts)` function and keep the CLI wrapper, so `import-all` can call them on its
    own DB.
  - `package.json`: scripts `import:all` and `start:probe`.
  - `README.md`: a section "Trial run with all sheet data".
  - `AGENTS.md`: task 5, so the open items say what `import:all` covers.
- Test: `test/reconcile.test.ts`, plus `test/import-all.test.ts` (one end-to-end run on a temporary
  folder of small CSVs and a temporary DB)

**Interfaces:**
- Consumes: the parsers from Task 2, `sales.sellerName` from Task 1, and the existing `nameKey`,
  `weekStart` and `berlinDay`.
- Produces:
  - **CLI:** `npm run import:all -- <folder> [--db <path>]`.
  - **Files read from `<folder>`:** `gesamtsortiment-2.0.csv`, `autoboerse.csv`, `stammdaten.csv`,
    `kunden.csv`, `wochensortiment-2.0.csv`, `lager-kapital.csv`, `kundenkartei-gesamt.csv`,
    `merkliste.csv`, `komplett.csv` (for makers of missing cars) and `bestellungen.csv`.
    - A missing file is fatal, except `bestellungen.csv` and `komplett.csv`, which are optional.
  - **Guard:**
    - The default `--db` is `data/probe.db`.
    - The run refuses (exit 2, "Zieldatenbank ist die normale Datenbank. Mit --db ausdrücklich angeben.")
      when the resolved target equals `process.env.DATABASE_URL` or `data/benefactor.db` and `--db` wasn't
      given.
    - With `--db` given it runs on that file.
  - **Steps, in order, in one process:**
    1. Delete the target file and migrate.
    2. Admin user from `ADMIN_EMAIL` / `ADMIN_NAME` (as `src/setup.ts` does).
    3. Cars, then Börse.
    4. Staff, plus "Ehemalige".
    5. Clients.
    6. Week: rows for the `weekStart()` week, with quotas.
    7. Units.
    8. Sales.
    9. "Altdaten" payout, linked to the settled sales.
    10. Merkliste.
  - **Sales rules (spec "Sales"):**
    - **Seller.** Matched to a staff account by name (case-insensitive). If not found or empty, the sale
      goes to "Ehemalige", with `sellerName` = the sheet name or "Unbekannt". A matched seller gets
      `sellerName` = the account name.
    - **Car.** Matched by name, ignoring case and spaces. A missing car is created with `removedAt` = the
      run time, class "–", category none, maker from `komplett.csv` or "–", and EK = the sale's costPrice
      or 0.
    - **Customer.** Found or created by `nameKey`. The phone fills an empty phone.
    - **Date and price gaps.** A missing date copies the previous row's date, and the note gets
      "Datum fehlte". A missing price becomes 0, and the note gets "Preis fehlte". A missing costPrice is
      the car's EK.
    - **Fields.** `createdAt` = `<date>T11:00:00.000Z`. `weekStart` = `weekStart(new Date(createdAt))`.
      `listPrice` = `salePrice`. `approval` 'none'. `reservedUntil` null.
    - **Quota.** `fromQuota` = (weekStart is the current week) and (the car is in the week) and not
      `showroomSale`.
  - **Report:** `reconcile(input) → string[]` (German lines), printed by the CLI. Exit 0 when there are no
    mismatches, else 1. It lists:
    - Counts per step.
    - Sales: sheet rows against imported rows.
    - Revenue per month and per seller name: the sheet (from the parsed rows) against the database
      (`sum(sale_price)` grouped by `strftime('%Y-%m', created_at)` and by `seller_name`).
    - Purchases per client: the Kunden tab's "Anzahl gekaufte Fahrzeuge" against the database count. Only
      mismatches are listed.
    - This week: per car, the sheet's "Noch bestellbar" against the app's `quotaLeft` from
      `CatalogService` logic. Reuse `catalog.entries()` by building the service with the drizzle DB, or
      compute it with the same rules from `rules.ts`.
    - Units per car.
    - The pool as `GET /api/provision` would compute it (`computePool` on the unsettled sales).
    - Every patched row ("Datum fehlte", "Preis fehlte", removed car created, seller to Ehemalige) with its
      sheet line.
    - Bestellungen rows not in the archive, matched by customer `nameKey` and car name.
  - **`start:probe`:** `tsc -p tsconfig.json && node --env-file-if-exists=.env dist/main.js` with
    `DATABASE_URL=file:./data/probe.db`. The env var must win over `.env`. Check that `--env-file`
    doesn't override an existing env var. If it does, use a tiny `scripts/start-probe.mjs` that sets it
    and imports `dist/main.js`. Use a different `PORT` (3001), so the user's API on :3000 keeps running.
    - Serving the web bundle from :3001 works as on :3000. Vite proxies to :3000, so the README tells the
      user to open http://localhost:3001.
  - **`scripts/export-sheet.py <xlsx> <folder>`:** writes the CSVs above with openpyxl
    (`data_only=True`).
    - Dates are written as `DD.MM.YYYY`, whole floats as integers, and booleans as `TRUE`/`FALSE`.
    - The tab → file map is in the script.
    - Run it with `python -I`.

- [ ] **Step 1: Write failing tests.**
  - `reconcile.test.ts`: equal inputs give no mismatch lines. A revenue difference in one month gives a
    line naming the month and both sums. A client count difference gives a line with the client's name.
  - `import-all.test.ts`: tiny CSVs (2 staff, 2 clients, 3 sales: one settled from a leaver, one with an
    unknown seller, one open in the current week) in a temporary folder and a temporary DB. Check:
    - Ehemalige exists and is inactive.
    - The unknown seller's sale has `seller_name` 'Unbekannt'.
    - The leaver's sale is on the leaver's own account.
    - The settled sale has a `payout_id`.
    - The open sale has `from_quota` 1.
    - Running twice gives the same row counts.
    - The guard refuses `data/benefactor.db` without `--db`.
- [ ] **Step 2: Run them and check they fail.** Run `npm test`. They fail because the modules are missing.
- [ ] **Step 3: Implement the refactors of the three existing CLIs, then `reconcile`, `import-all`, the
  scripts and the docs.**
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. All pass.
- [ ] **Step 5: Real dry run.**
  1. Run `python -I scripts/export-sheet.py "C:/Users/dhidr/Downloads/Benefactor _CRM_.xlsx" data/import`.
  2. Run `npm run import:all -- data/import`, twice.
  3. Expected: 519 sales imported, and the second run prints the same report.

  Save the report to `data/import/report.txt`. Do not start `start:probe`; the user starts it.
