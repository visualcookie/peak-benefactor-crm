# Auswertung, Spesen and weekly payout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Spesen for everyone, a weekly payout with Grundgehalt / Provision / Bonus lines, and a management-only
Auswertung per KW and Monat with charts, with history carried over from the sheet.

**Architecture:** One migration adds `expenses`, replaces `payout_shares` by `payout_lines`, and adds rank and
employment dates to `users`. All money maths of the Auswertung is pure (`src/domain/report.ts`) and fed by a thin
`ReportModule`; Spesen and payouts get their own feature modules. The web adds `/spesen` and `/auswertung`
(Recharts) and rebuilds the Buchhaltung payout. A one-time CLI imports the sheet's Spesen and past Grundgehalt.

**Tech Stack:** NestJS 12, Drizzle 0.45 on libSQL, class-validator DTOs, node:test; React 19, TanStack Router/Query,
Tailwind 4, Base UI, Recharts (new, `devDependencies` like the other web packages).

**Spec:** `docs/superpowers/specs/2026-12-27-auswertung-spesen-design.md` (diagram next to it). Read it first.

## Global Constraints

- German UI, English code. ESM: relative imports in `src/` end in `.js`. No Prisma. Biome (`npm run format`).
- After the first release every DB change is a new migration (`npm run db:generate`, then hand-edit for data moves),
  tested on a copy of the live DB before release. Never edit `0000`-`0003`.
- Every person-triggered write logs one line via `ActivityService.log`/`entry`, inside the transaction/batch.
- Money is whole dollars (integers). Provision per period: `floor100(rohertrag * PROVISION_RATE)`.
- Periods in Berlin time via `berlinDay`/`weekStart` (`src/domain/rules.ts`); KW is ISO (2026 has KW 53).
- Ranks (`RANKS`, in this order): `ceo` CEO, `leitung` Leitung, `stellv_leitung` Stellv. Leitung, `it` IT,
  `angestellt` Angestellt, `praktikant` Praktikant. Default weekly rates: 20000, 10000, 8500, 7000, 5000, 2500.
- Spesen categories (`EXPENSE_CATEGORIES`, exact labels): Wartung & Reparatur, Tuning, Transport, Werbung & Events,
  Goodies & Geschenke, Miete & Gebühren, Sonstiges.
- History starts at KW 46/2026 (Monday `2026-11-09`). No Miete anywhere in the app.
- Work happens on branch `auswertung-spesen` in the worktree `Z:/Development/benefactor-crm-auswertung`. Commit each
  task there (the user agreed, 2026-12-27); nothing is merged into main until the user has checked it. "Stage" in the
  steps below means: commit on this branch. Never touch `Z:/Development/benefactor-crm/data/` except to copy from it.
- Live-DB copy for migration checks: copy `Z:/Development/benefactor-crm/data/benefactor.db` together with its
  `-wal`/`-shm` files to a temp folder (or `VACUUM INTO` from a read-only connection), never open the original for writing.
- Sheet: `C:/Users/dhidr/Downloads/Benefactor _CRM_.xlsx` (untrusted input: copy into its own temp folder, run Python
  with `-I`). Existing CSV export: `Z:/Development/benefactor-crm/data/sheet-csv/` (lacks Spesen and Auswertung 2.0).

## Review Focus

1. A sale paid in a later week than it was made (reservation): counts in the paid week, never twice. → Task 2 test.
2. A payout spanning two KW (KW 52 partly, KW 53): two Grundgehalt lines, each in its own KW. → Tasks 2 and 4 tests.
3. A seller editing or deleting someone else's Spesen, or an Erstattet one, by direct API call: 403/409. → Task 3 tests.
4. A late bonus payout for a past KW with "Topf auszahlen" off must leave the open pool untouched. → Task 4 test.
5. Imported sales settled by the "Altdaten" payout (pool 0, no Provision lines) count at 25 %, not 0. → Task 2 test.

---

### Task 1: Migration 0004 and schema

**Files:**
- Modify: `src/db/schema.ts`, `src/domain/rules.ts` (constants), `src/sales.service.ts` (read/write `payoutLines`
  kind `provision` instead of `payoutShares`; behaviour unchanged)
- Create: `drizzle/0004_budget.sql` (+ `drizzle/meta` from `npm run db:generate`)
- Test: `test/migration-0004.test.ts`

**Interfaces:**
- Produces (rules.ts): `RANKS`, `type Rank`, `RANK_LABEL: Record<Rank,string>`, `DEFAULT_SALARY: Record<Rank,number>`,
  `EXPENSE_CATEGORIES` (readonly tuple), `type ExpenseCategory`, `EXPENSE_STATUSES = ['company','open','reimbursed','rejected']`,
  `type ExpenseStatus`, `PAYOUT_LINE_KINDS = ['base','provision','bonus']`, `type PayoutLineKind`,
  `rankForRole(role): Rank` (management → leitung, sales → angestellt).
- Produces (schema.ts):
  - `expenses`: id, day (text YYYY-MM-DD), category, description, amount, paidBy (int → users, null = Firmenkasse),
    status, note (default ''), rejectReason (default ''), reimbursedAt (text|null), reimbursedBy (int|null),
    createdBy (int → users), createdAt (text). Index on `day`.
  - `payoutLines`: id, payoutId → payouts, userId → users, name (text), kind, weekStart (text), amount, note (default '').
    Index on `(userId, kind, weekStart)`.
  - `payouts.weekStart` text not null.
  - `users.rank` (enum RANKS, not null), `users.employedFrom` (text|null), `users.employedUntil` (text|null).
  - `payoutShares` removed.
  - Salary rates live in `settings` under keys `salary.<rank>` (no schema change).

- [ ] **Step 1: Write the failing test** `test/migration-0004.test.ts`: copy `drizzle/` to a temp folder with the
  journal cut to entries 0-3, migrate a fresh file DB, insert a user (role management), a payout
  (`created_at '2026-12-23T18:00:00.000Z'`, pool 3000) and a share (amount 3000); then migrate with the real folder.
  Assert: `payout_lines` has one row `{kind:'provision', amount:3000, week_start:'2026-12-21', name:<user name>}`;
  `payouts.week_start = '2026-12-21'`; the user has `rank = 'leitung'`, `employed_from` null; table `payout_shares` is gone.
- [ ] **Step 2: Run** `npm run build:api && node --experimental-strip-types --test test/migration-0004.test.ts` → FAIL.
- [ ] **Step 3: Implement** schema + constants, `npm run db:generate`, then hand-edit `0004_budget.sql` so it fills
  `payouts.week_start` (`date(created_at, '-6 days', 'weekday 1')`), copies shares into `payout_lines` (name from
  `users`), sets `users.rank` from `role`, then drops `payout_shares`. Switch `sales.service.ts` to `payoutLines`.
- [ ] **Step 4: Run** the new test and `npm test` → all PASS (existing payout tests unchanged).
- [ ] **Step 5: Check on a copy of the live DB** (`cp data/benefactor.db /tmp/live-copy.db`, start with
  `DATABASE_URL=file:/tmp/live-copy.db`): starts, Buchhaltung history unchanged. Note the result in the task report.
- [ ] **Step 6: Stage** (no commit, see Global Constraints).

### Task 2: Report maths (pure)

**Files:**
- Create: `src/domain/report.ts`
- Test: `test/report.test.ts`

**Interfaces:**
- Consumes: Task 1 constants; `berlinDay`, `weekStart`, `floor100`, `PROVISION_RATE` from rules.ts.
- Produces:
  - `isoWeek(weekStart: string): { year: number; week: number; label: string }` (label `KW 53 (2026)`).
  - `monthOfWeek(weekStart: string): string` (YYYY-MM of the Thursday).
  - `saleCounts(s): boolean` — status in paid/ordered/port/dealer/delivered and approval none/approved.
  - `saleDay(s: { paidAt: string|null; createdAt: string }): string` — `berlinDay(paidAt ?? createdAt)`.
  - `provisionBySale(sales, payouts): Map<saleId, number>` — for a payout with provision lines, its provision total
    split by Rohertrag share (largest remainder, sums exactly); otherwise `Rohertrag * PROVISION_RATE` (unrounded).
  - `buildReport(input: ReportInput, by: 'week'|'month', today: string): Report` where
    `ReportInput = { sales: ReportSale[]; payouts: {id; weekStart; lines: {kind; weekStart; amount; userId}[]}[];
    expenses: {day; category; amount; status}[]; members: {rank; employedFrom; employedUntil; deleted}[];
    rates: Record<Rank,number>; freeUnits: {costPrice:number}[] }` and
    `Report = { periods: Period[]; kpis: Kpis }`,
    `Period = { key; label; start; end; running: boolean; revenue; cost; gross; grossPct; provision; base; bonus;
    baseEstimated: boolean; expenses; result; resultPct; cumulative; sales: number; bySeller: {name; count}[];
    expensesByCategory: Record<ExpenseCategory, number> }`,
    `Kpis = { grossPerCar; avgSalesPerWeek; neededSalesPerWeek; tiedCapital; unitsInStock }`.
  - `baseWeeksDue(member, paidWeeks: Set<string>, upTo: string, from = '2026-11-09'): string[]` — KW starts the
    member was employed in (any day) and has no base line for.
- Rules (from spec): month view takes sales and Spesen by calendar month, base/bonus by `monthOfWeek`; rejected Spesen
  excluded; running KW without base lines gets an estimate (`baseEstimated: true`) from rates × members employed;
  Kennzahlen over the last 4 full KW; needed sales = ceil(((base+bonus+expenses)/4) / (grossPerCar × 0.75)).

- [ ] **Step 1: Write failing tests** in `test/report.test.ts`, at least:
  - `isoWeek('2026-12-28').label === 'KW 53 (2026)'`, `isoWeek('2027-01-04').label === 'KW 1 (2027)'`.
  - a reservation created `2026-12-20T12:00Z`, paid `2026-12-22T12:00Z` counts once, in KW `2026-12-21`.
  - reserved, onHold, rejected, expired sales are not in revenue.
  - payout with provision lines 900 settling sales with Rohertrag 1000 and 2000 → 300 and 600; a sale settled by a
    payout with no provision lines (Altdaten) → 25 %; an open sale → 25 %; the period figure is floor100.
  - one payout, base lines for `2026-12-21` and `2026-12-28` → each KW gets its own base.
  - rejected expense excluded; month view of expense on `2026-12-31` → `2026-12`, a base line of KW `2026-12-28`
    → month `2026-12` (Thursday 31.12.).
  - `cumulative` is the running sum from the oldest period.
  - `baseWeeksDue`: member left Thursday `2026-12-24` → KW `2026-12-21` due, `2026-12-28` not.
  - Kennzahlen on a fixed 4-week fixture match hand-computed values.
- [ ] **Step 2: Run** `node --experimental-strip-types --test test/report.test.ts` → FAIL.
- [ ] **Step 3: Implement** `src/domain/report.ts`.
- [ ] **Step 4: Run** → PASS. **Step 5: Stage.**

### Task 3: Spesen API

**Files:**
- Create: `src/expenses/expenses.module.ts`, `expenses.controller.ts`, `expenses.service.ts`
- Modify: `src/app.module.ts` (import `ExpensesModule`), `src/domain/rules.ts` (`activityArea` for `expense.*`)
- Test: `test/api.test.ts` (new `describe('spesen')`)

**Interfaces:**
- Consumes: Task 1 schema/constants.
- Produces routes (all signed in, behind the approval gate):
  - `GET /api/expenses` → `{ id, day, category, description, amount, paidBy: {id,name,iban?}|null, status, note,
    rejectReason, reimbursedAt, createdBy, mine: boolean }[]`, newest day first; `iban` only for management or own.
  - `POST /api/expenses` `{day, category, description, amount, paidBy?: number|null, note?}` → `{id}`.
    Seller: `paidBy` forced to self (any other value 403); status `open`. Management: `null` → `company`, member → `open`.
  - `PATCH /api/expenses/:id` same fields optional. Seller: own and status open/rejected only (rejected → open), else 403/409.
  - `DELETE /api/expenses/:id` same rule as PATCH.
  - `POST /api/expenses/reimburse` `{ids: number[]}` (management): all must be `open`, else 409; sets reimbursedAt/By.
  - `PATCH /api/expenses/:id/reject` `{reason}` (management, reason required); `POST /api/expenses/:id/reopen` (management).
- Validation: day YYYY-MM-DD not after `berlinDay()`, not before `2026-11-09`; category in list; description 1-200;
  amount int 1..100_000_000.

- [ ] **Step 1: Write failing API tests:** seller creates own (status open), cannot set `paidBy` to another or null
  (403); everyone lists all, IBAN of others hidden for sellers; seller edits other's (403) and own reimbursed (409);
  management reimburses two at once, rejects with reason (status rejected), reopens; future day 400; each write
  adds one `activities` row.
- [ ] **Step 2: Run** `npm test` → new tests FAIL.
- [ ] **Step 3: Implement** the module (service holds the rules; controller DTOs as in `users.controller.ts`).
- [ ] **Step 4: Run** `npm test` → PASS. **Step 5: Stage.**

### Task 4: Weekly payout, ranks and rates API

**Files:**
- Create: `src/payouts/payouts.module.ts`, `payouts.controller.ts`, `payouts.service.ts` (move `provision()` and
  `payout()` out of `sales.service.ts`; keep the `exclusive` lock shared or re-created there)
- Modify: `src/sales.controller.ts`, `src/users/users.controller.ts` + `users.service.ts`, `src/settings.service.ts`,
  `src/app.module.ts`
- Test: `test/api.test.ts` (payout describe updated, new rank/rates tests)

**Interfaces:**
- Consumes: Task 1 schema; Task 2 `baseWeeksDue`, `isoWeek`; `computePool`/`countsForPool`.
- Produces:
  - `GET /api/provision` (management) adds `members: { userId, name, iban, rank, deleted, dueWeeks: string[],
    base: number, provision: number }[]` (every member employed in any due week, also without a sale), `rates`,
    `history: { id, weekStart, createdAt, pool, lines: {userId, name, kind, weekStart, amount, note}[] }[]`.
    Sellers' answer unchanged.
  - `POST /api/payouts` `{ weekStart, payPool: boolean, pool: number, lines: {userId, kind, weekStart?, amount, note?}[] }`.
    payPool true: as today (pool must equal, provision lines only for pool sellers, sum ≤ pool, settles sales);
    payPool false: no provision lines allowed, settles nothing. Base lines need a `weekStart`; bonus/provision get
    the payout's. Zero-amount lines dropped. Answer `{ id, warning?: 'week_has_payout' }`.
  - `SettingsService.salaryRates(): Promise<Record<Rank,number>>`, `setSalaryRate(rank, value)`;
    `GET/PUT /api/settings` gain `salaryRates`.
  - `PATCH /api/users/:id` accepts `rank` (not own: 400 like role), `employedFrom`, `employedUntil` (YYYY-MM-DD|null).
    `DELETE /api/users/:id` sets `employedUntil = berlinDay()` when empty. `POST /api/users` sets `rank` from role.
  - `GET /api/profile` and `/api/users/:id/profile` add `payouts: {weekStart, kind, amount, note}[]` (member + management).

- [ ] **Step 1: Write failing tests:** payout without any pool sale pays base to every member (pool 0 allowed);
  a member with base for `2026-12-21` and none since gets `dueWeeks ['2026-12-28']` when the current KW is
  `2026-12-28` (inject time the way existing tests do, or assert relative to `weekStart()`); a payout with two base lines
  for two KW stores both; `payPool:false` with a bonus leaves `GET /api/provision` pool unchanged; provision line
  for a non-pool seller 400; seller sees own payout lines on `/api/profile`, not others'; rank change of self 400;
  rates PUT by seller 403.
- [ ] **Step 2: Run** `npm test` → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → PASS. **Step 5: Stage.**

### Task 5: Auswertung API

**Files:**
- Create: `src/report/report.module.ts`, `report.controller.ts`, `report.service.ts`
- Modify: `src/app.module.ts`
- Test: `test/api.test.ts` (`describe('auswertung')`)

**Interfaces:**
- Consumes: Task 2 `buildReport`; Task 4 `SettingsService.salaryRates`.
- Produces: `GET /api/report?by=week|month` (`@Management()`) → `Report` (Task 2). Loads sales (non-deleted),
  payouts with lines, expenses, members, free showroom units (no sale refers to them), rates; `today = berlinDay()`.

- [ ] **Step 1: Failing tests:** seller 403; with one paid sale (EK 100000, VK 120000), one company expense 1000 and a
  payout with base 5000 in the current KW → current period revenue 120000, gross 20000, provision 5000, base 5000,
  expenses 1000, result 9000; `by=month` has the same totals in the current month.
- [ ] **Step 2-4:** run → FAIL, implement, run → PASS. **Step 5: Stage.**

### Task 6: Import of Spesen and past Grundgehalt

**Files:**
- Modify: `scripts/export-sheet.py` (`'Spesen': 'spesen.csv'`, `'Auswertung 2.0': 'auswertung.csv'`, both optional
  for `import:all`), `src/import/staff-sheet.ts` (`StaffRow` gains `rank: Rank`, `lastDay: string|null`),
  `src/import/import-all.ts` (call `runSpesen` after staff and sales), `src/import/reconcile.ts`, `package.json`
  (`import:spesen` script like `import:merkliste`)
- Create: `src/import/spesen-sheet.ts`, `src/import/auswertung-sheet.ts`, `src/import/import-spesen.ts`
- Test: `test/spesen-sheet.test.ts`, `test/auswertung-sheet.test.ts`, extend `test/staff-sheet.test.ts`, `test/import-all.test.ts`

**Interfaces:**
- Consumes: Task 1 schema; Task 2 `isoWeek`, `baseWeeksDue`; `FORMER` from import-all; `parseCsv`, `parseDay`.
- Produces:
  - `parseSpesenCsv(text): { rows: {line; day; category; description; amount; paidBy: string|null; reimbursed: boolean; note}[]; problems }`
    (header row has "Datum" … "Bemerkung"; columns per spec; rows without Datum skipped silently; unknown category → problem, Sonstiges).
  - `parseAuswertungCsv(text): { weeks: {weekStart; revenue; cost; provision; personal; rent; expenses; result}[] }`
    (weekly block found by label "Woche ab" in column A; rows by label).
  - `runSpesen(db, input: { spesen; staff; auswertung?; salesByWeek }, { dryRun }): Promise<{ lines: string[]; mismatches: number }>`:
    sets rank/employedUntil on matched members (by name, case-insensitive), inserts expenses (paidBy name → member,
    unknown → FORMER with the name in the description, Firmenkasse/empty → company; Erstattet → reimbursed),
    one historic payout per KW `2026-11-09`..`2026-12-21` with base lines computed like the sheet (spec "Import"),
    Miete per KW from `auswertung.rent` as company expenses "Miete" (category Miete & Gebühren, day = KW Monday),
    then compares per KW with `auswertung` and lists differences. Refuses to run twice (an expense or historic
    payout already present → error, nothing written).
  - CLI: `npm run import:spesen -- <folder> [--dry-run] [--db <file>]`, default target the normal DB only with
    `--db` given explicitly, like `import:all`'s `resolveTarget`.

- [ ] **Step 1: Failing parser tests** from small CSV fixtures copied from the real layout (spec "Import"): the
  Brian row (2150, Tuning, Erstattet TRUE) → reimbursed, paidBy 'Brian'; the "Übertrag KW 49" row → Sonstiges,
  company; a row without Datum skipped; staff rank "Stellv. Leitung" → `stellv_leitung`, "Ceo" → `ceo`.
- [ ] **Step 2: Failing run test** on a temp DB seeded by `importSheet`: KW `2026-11-09` base total equals the sheet's
  Personal for that KW in the fixture; a second run errors; `--dry-run` writes nothing.
- [ ] **Step 3: Implement.** **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Real check:** `python -I scripts/export-sheet.py <xlsx> data/sheet-csv` then
  `npm run import:all -- data/sheet-csv`; report lists KW 46-52; paste the difference lines into the task report.
  Expected differences only: Provision of settled sales, sales dated by payment. **Step 6: Stage.**

### Task 7: Web — Spesen page

**Files:**
- Create: `web/src/pages/Expenses.tsx`, `web/src/pages/ExpenseDialog.tsx`, `web/src/lib/expenses.ts` (pure: tile sums,
  filter from search params)
- Modify: `web/src/router.tsx` (`/spesen` under `appRoute`, search `kw`, `monat`, `kategorie`, `person`, `status` as
  plain strings), `web/src/layout/Sidebar.tsx` (Spesen for everyone, after Team), `web/src/lib/api.ts` (types), `web/src/ui/icons.ts`
- Test: `test/expenses-web.test.ts` (pure helpers)

**Interfaces:**
- Consumes: Task 3 routes. Use `apiQuery`, `useAct`, `useConfirm`, `money`, `date`, `PageHeader`, `Segmented`,
  `NumberField`, `table/th/td` styles as `Accounting.tsx` does.
- Produces: `expenseTiles(list, today): { week; month; open; byCategoryThisMonth }`, `filterExpenses(list, filters)`.
- UI: tiles Diese Woche / Dieser Monat / Noch zu erstatten / Dieser Monat nach Kategorie; table (Datum, Kategorie,
  Beschreibung, Betrag, Bezahlt von, Status chip Firmenkasse/Offen/Erstattet/Abgelehnt + Grund); "Neue Ausgabe";
  edit/delete only on own open/rejected (management: all); management: checkboxes + "Erstattet" for selected open
  rows, IBAN column when filtered "Zu erstatten", Ablehnen (Grund) and Wieder öffnen in the row menu. Dialog hint:
  "Nicht hier eintragen: Gehälter, Provision, Einkauf von Fahrzeugen (auch Aussteller) und Restock-Kosten."

- [ ] **Step 1: Failing helper tests** (`expenseTiles` week/month boundaries in Berlin time, rejected excluded,
  open sum; `filterExpenses` by each filter). **Step 2: Run** → FAIL. **Step 3: Implement page + helpers.**
- [ ] **Step 4:** `node --experimental-strip-types --test test/expenses-web.test.ts` PASS, `npm run typecheck`,
  `npm run lint`. Check in the browser (run skill) as a seller and as management. **Step 5: Stage.**

### Task 8: Web — Buchhaltung payout, ranks, rates, profile

**Files:**
- Modify: `web/src/pages/Accounting.tsx` (split into `PayoutTable.tsx` and `PayoutHistory.tsx` if it grows past
  ~250 lines), `web/src/lib/payout.ts`, `web/src/lib/api.ts`, `web/src/pages/Profile.tsx` (Rang, Eingestellt am,
  Ausgeschieden am for management; "Auszahlungen" list for member + management), `web/src/pages/Team.tsx` (Rang column)
- Create: `web/src/pages/SalaryRatesDialog.tsx` (opened from Buchhaltung, like `MarkupDialog.tsx` from Fahrzeuge;
  this is the spec's "Einstellungen" — the app has no settings page)
- Test: `test/payout-web.test.ts` (extend/replace pure tests of `web/src/lib/payout.ts`)

**Interfaces:**
- Consumes: Task 4 routes.
- Produces: `payoutTotals(members, entries, bonus): { perMember: Record<userId,{base;provision;bonus;total}>; total }`
  reusing `distribute` for the provision part.
- UI: KW picker (default current, past KW allowed), switch "Topf auszahlen" (default on), table per member:
  Grundgehalt (prefilled, one field; tooltip lists the KW, e.g. "KW 52 + KW 53"), Provision (as today, $/%),
  Bonus + Notiz, Summe, IBAN; confirm shows the total; warning toast for `week_has_payout`. History shows KW and
  lines per member.

- [ ] **Step 1: Failing helper tests** (`payoutTotals` with two-week base, bonus, manual provision). **Step 2-4:**
  FAIL → implement → PASS, typecheck, lint, browser check. **Step 5: Stage.**

### Task 9: Web — Auswertung page with charts

**Files:**
- Create: `web/src/pages/Report.tsx`, `web/src/pages/ReportCharts.tsx`, `web/src/pages/ReportTable.tsx`,
  `web/src/lib/report.ts` (pure: chart series from `Report`)
- Modify: `web/src/router.tsx` (`/auswertung` under `managementRoute`, search `by` = `kw|monat`, `range`),
  `web/src/layout/Sidebar.tsx` (management group, before Buchhaltung), `web/src/lib/api.ts`, `package.json` (`recharts`)
- Test: `test/report-web.test.ts`

**Interfaces:**
- Consumes: Task 5 `GET /api/report`; `Report` type mirrored in `web/src/lib/api.ts`.
- Produces: `costSeries(periods)` (oldest → newest; keys provision, base, bonus, expenses, result; a negative result
  stays negative), `cumulativeSeries(periods)`, `categorySeries(periods)`.
- UI: before writing chart code, load the `dataviz` skill and follow it (palette, marks, tooltips, light/dark).
  Segmented KW | Monat, range 4/12/26/Alle; tiles; Chart 1 stacked bars (loss red below 0), Chart 2 line Verlauf,
  Chart 3 Spesen per Kategorie; table with periods as columns newest left, running period marked "läuft", estimated
  base marked "geschätzt"; German number format via `money()`.

- [ ] **Step 1: Failing series tests.** **Step 2-4:** FAIL → implement → PASS, typecheck, lint, build, browser check
  on `npm run start:probe` data. **Step 5: Stage.**

### Task 10: Rules, docs and final check

**Files:**
- Modify: `AGENTS.md` (State: new modules, pages, CLI; Rules: Spesen permissions and status, Erstattungen in Spesen
  not in the payout, payout lines and that saved payouts never change, ranks/rates, counting rules, `/auswertung`
  management only, no Miete), `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md` (pool/payout section points
  to the new spec)

- [ ] **Step 1:** Update the docs. **Step 2:** `npm run lint && npm run typecheck && npm test && npm run build` → all
  green. **Step 3:** Migration check on a fresh live-DB copy again (Task 1 Step 5) with the import dry run
  (`npm run import:spesen -- data/sheet-csv --dry-run --db /tmp/live-copy.db`). **Step 4:** Whole-branch review
  (superpowers:requesting-code-review). **Step 5:** Hand over to the user for review; commit only on their word.

## Order and parallel work

1 → 2 → (3, 4, 6 in parallel; 5 after 4) → (7 after 3, 8 after 4, 9 after 5) → 10.
Tasks 3, 4 and 5 all add a `describe` to `test/api.test.ts` and a module to `app.module.ts`: if run in parallel, give
each its own worktree and merge one at a time.
