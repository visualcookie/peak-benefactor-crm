# Notes for coding agents

Design and business rules: `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md`.
NestJS skills: https://github.com/nestjs/agent-skills

## State
Dependencies are on their npm `latest` versions (2026-12-24). Typecheck, build, startup and the
Docker image (Node 26) work. `npm test` builds the API, then runs `test/rules.test.ts` and
`test/api.test.ts` (API tests against `dist/` on a temporary database, because Node's type
stripping cannot run decorators). App setup shared by `main.ts` and the tests is in `src/setup.ts`.
Drizzle stays on the stable 0.x line (the design rules out the 1.0 release candidate).
Front end (`web/`): TanStack Router (code-based, `web/src/router.tsx`; search values stay plain strings, helpers in
`web/src/lib/navigation.ts`) and TanStack Query (`web/src/lib/query.ts`, key `['api', path]`, `useAct` invalidates all after a
change; the session is in `web/src/lib/session.ts`), Tailwind 4, Base UI; pages in `web/src/pages/`, shared parts in
`web/src/ui/` and `web/src/lib/`. Time, user and Abmelden sit top right (`web/src/layout/UserBar.tsx`); the sidebar
footer shows the build's commit (`__APP_VERSION__` from `web/vite.config.ts`: env `GIT_COMMIT`/`SOURCE_COMMIT`, else read
from `.git`, which `.dockerignore` lets through for HEAD and refs). Design: `docs/superpowers/specs/2026-12-24-ui-redesign-design.md`.
`src/users/` holds the user and profile routes, `src/activity/` the activity log (`ActivityModule`).
Documents: `src/documents/` (`DocumentsModule`, imported after `AuthenticationModule`: its global `ApprovalGateGuard`
needs the signed-in user), tables `documents` and `document_approvals`, the NDA seeded by migration `0001_nda.sql`.
Web: `web/src/pages/Documents.tsx`, `DocumentView.tsx`, `DocumentEdit.tsx`, `ApprovalGate.tsx` (shown by `AppLayout`),
`web/src/ui/Markdown.tsx` (react-markdown), helpers in `web/src/lib/documents.ts`. API tests sign in with `signIn`,
which approves the open documents; `signInOnly` does not (the gate tests).
Auth is `@nestjs/authentication` (global guard; `@Public()`, `@CurrentUser()` from the package; our `@Management()`
in `src/auth/management.ts`): magic links to `/anmelden?token=` (15 min, once, only in the requesting browser),
cookie sessions (14 d, 3 d idle), stores for sessions and magic links in `src/auth/drizzle-authentication.store.ts`
(contract tests in `test/auth-store.test.ts`). Mail is `@nestjs/mail` (`src/mail/`; templates are copied to
`dist/mail/templates` by `npm run build:api`). Rate limits: `@nestjs/throttler` in `app.module.ts` (in memory,
`trust proxy` 1 hop in `src/setup.ts`); CSRF: `app.enableCsrfProtection()` in `src/setup.ts`.
Install wizard (`/einrichtung`): `src/install/` (`InstallModule`: gate in `configureApp`, routes `/api/install`, `INSTALL_DIR`;
tests seed with `test/seed.ts`). One-time code in the log, CSV upload, trial run, import (one transaction), then "first sign-in":
the chosen active Leitung member's real address replaces the placeholder (`<name>@benefactor.test`), setup locks, the login link is sent.
Other imported placeholder addresses are replaced by management in Team (member profile, "E-Mail").
Trial and import refuse Stammdaten without an active Leitung (`src/install/active-management.ts`); `@benefactor.invalid`
is refused as a new address (`assertAllowedEmail`). Web: `web/src/pages/Install.tsx`, `InstallSteps.tsx`, pure helpers in `web/src/lib/install.ts`,
requests with the `x-install-code` header in `web/src/lib/installApi.ts`.
Formatting: Biome (config `biome.json`; 2 spaces, single quotes, width 120). No ESLint or Prettier. `npm run format` is
`biome check --write .` (formats, applies lint fixes and sorts imports); `npm run lint` is `biome check .`
(`useImportType` is off: Nest DI needs real class imports). Plain `biome format`/`biome lint` never sort imports.
Prices are calculated from EK and margin (tenths of a percent) in `src/domain/rules.ts`, also used by the web.
Spesen: `src/expenses/` (`ExpensesModule`, `/api/expenses`), web `/spesen` (`Expenses.tsx`, `ExpenseDialog.tsx`).
Weekly payout: `src/payouts/` (`PayoutsModule`, `/api/provision`, `POST /api/payouts`; `payout_lines` replace `payout_shares`),
web Buchhaltung (`Accounting.tsx`, `PayoutTable.tsx`, `PayoutHistory.tsx`, `SalaryRatesDialog.tsx`). Payouts and the sales
share one queue, `src/exclusive.ts`. Auswertung: `src/report/` (`ReportModule`, `GET /api/report?by=week|month`) with the pure
maths in `src/domain/report.ts`; web `/auswertung` (`Report.tsx`, `ReportCharts.tsx` with Recharts, `ReportTable.tsx`).
Ranks, employment dates and salary rates: `users.rank`, `employed_from`, `employed_until`, `settings` keys `salary.<rank>`.
Helpers in `web/src/lib/expenses.ts`, `report.ts`, `payout.ts`. Migration `drizzle/0004_budget.sql`.
Wochensortiment-Grafik: panel "Grafik" on `/wochensortiment` (`web/src/pages/WeekPoster.tsx`, layout maths in
`web/src/lib/posterLayout.ts`), a 2000×1000 snapshot of the week's cars, exported as PNG in the browser (html-to-image);
ported from the graphics studio benefactor-autohaus at half size. Spec `docs/superpowers/specs/2026-12-30-week-poster-design.md`.
Support: `src/support/` (`SupportModule`, `/api/support`), tables `tickets`, `ticket_comments` and
`users.it_firm` (migration `0008_support.sql`); web `/support` (`Support.tsx`, `TicketView.tsx`, `TicketDialog.tsx`,
`TicketParts.tsx`), helpers in `web/src/lib/support.ts`. Spec `docs/superpowers/specs/2026-12-30-support-board-design.md`.
Start: `SYSTEM_START` (`src/domain/rules.ts`, Monday 2027-01-04 = KW 1/2027) is where the Auswertung, Spesen and Grundgehalt begin;
KW 53/2026 and before were paid and booked in the sheet, nothing of it is imported. Migration `0005_fresh_start.sql` deleted the old Spesen and
payouts once (payouts that settled sales stay); old sales stay. `systemStart()` (`src/domain/system-start.ts`) is the one reader: under
`NODE_ENV=test` the env `SYSTEM_START` (a Monday) moves it. The payout KW itself may be earlier (from KW 46/2026), so the pool of KW 53 can be settled.

## Rules that must hold
- Before setup (`settings.installDone`) every API route but `/api/install*` and `/api/health` answers 503 `install_required`; after it the install routes answer 404.
- German UI, English code.
- Salesmen see EK, margins and profit like management (they must not tell customers; decided 2026-12-24).
- Everyone sees all sales and may move any sale on (anyone can deliver a car); a new price is asked by its seller or management.
  Management only: who picked a car up at the port, the per-seller payout view, editing cars and the week.
- Status: reserved (48 h, customer pays later; always when approval is needed) → paid → ordered → port (Hafen)
  → dealer (Autohaus) → delivered. Only management extends a reservation; an expired one frees the car.
- Vans (`cars.van`, not Börse) are order only: never a showroom unit (API refuses one), no quota, never counted
  towards it, orderable in the week or not, at VK Woche (EK + margin) or VK Gewerbe. The van flag overrides `special`.
- A van is always paid at the sale (never reserved; the API refuses an unpaid van). Only while the Freigabe is pending
  it is `onHold` ("Zurückgestellt"): no time limit, holds no car, not in the pool. Approval makes it paid; a rejection
  leaves it onHold + rejected (the customer gets the money back; the seller may ask again with a new price).
  paid → ordered (anyone; management places the real order manually with the RP server support).
  Vans are no catalogue order and get no delivery date.
- "mit Panel" is on the sale (`sales.panel`), offered for cars with `panelOption` (vans; Läufer): Nur Gewerbe,
  Privat only as the approved exception with a Grund.
- Pool: the Provision rate (25 % unless changed) of profit on approved, unsettled, delivered sales (Ausgeliefert only;
  paid alone is not enough, decided 2026-12-27); rounded down to 100 once. Each sale takes the rate of its KW (`paidAt`,
  else `createdAt`). Management sets the rate in Buchhaltung, only for the running KW: it holds for it and later KW,
  earlier KW keep theirs (`settings` keys `provision.<Monday>`, tenths of a percent; decided 2027-01-01). Salesmen never
  see the rate (only the pool and their share); `GET /api/settings` is management only. The pool is paid out by the weekly payout (Buchhaltung), see the payout rules below.
- Spesen (`/spesen`): everyone sees all entries and enters only "paid by me"; Firmenkasse is management only. Statuses:
  Firmenkasse (settled), Offen (paid by a member, to be paid back, already a cost), Erstattet (management marks one or
  several; stores when and by whom; locked for the member), Abgelehnt (management, with a Grund; not a cost; reopen to Offen).
  A seller edits or deletes only their own entries while Offen or Abgelehnt (editing an Abgelehnt one makes it Offen again).
  Management edits and deletes everything. IBAN only to the member and management.
- Erstattungen are marked in Spesen, not paid with the payout: the weekly payout never contains Spesen.
- Weekly payout: one Grundgehalt line per KW and member, only for weeks the member was employed (a week counts in full if
  employed on any day of it); Provision lines (the pool, or set by hand, total ≤ pool); Bonus lines with a note.
  A payout may cover several KW; a second payout for a KW is allowed but warned about. "Topf auszahlen" off: the payout
  settles no sales and has no Provision lines (e.g. a late bonus for a past KW).
- Saved payouts never change: past lines, rates and ranks stay as paid. Salary rates (`settings`, `salary.<rank>`) and
  the rank only prefill new payouts. Ranks: Leitung, Angestellt, Praktikant (CEO, Stellv. Leitung and IT were dropped 2026-12-27; migration maps them to Leitung / Angestellt); default from the
  role (management → Leitung, sales → Angestellt). Management edits rank and dates in the member profile, not their own rank.
  Deleting a member sets `employed_until` if it is empty (migration 0004 did so for those deleted before); locking does
  not stop the Grundgehalt. An invited member's `employed_from` is the invite day. Grundgehalt is offered and accepted
  from `SYSTEM_START` (KW 1/2027, `src/domain/rules.ts`; older KW were paid in the sheet); the payout list also
  shows everyone employed in the chosen KW, so a late bonus can be entered. Payouts without lines are hidden.
- Result per period (`src/domain/report.ts`): Umsatz − EK = Rohertrag; − Provision − Grundgehalt − Bonus − Spesen (not
  Abgelehnt) = Betriebsergebnis. Counted sales: status paid, ordered, port, dealer or delivered, approval none or approved
  (not reserved, onHold, rejected, expired or deleted). A sale counts in the period of `paidAt`, else `createdAt`, and only once (Berlin time; KW = ISO week Monday to Sunday, 2026 has a KW 53; a period's Provision is rounded down to 100).
  Provision of a sale settled by a payout with Provision lines is that payout's share in proportion to Rohertrag; any other
  sale (open, or the import's "Altdaten" payout with pool 0) counts the rate of its KW (25 % unless changed) of its Rohertrag. Grundgehalt counts in its KW,
  Bonus in the KW of the payout, Spesen in their date. Monat is the calendar month (Bonus: the month of the KW's Thursday).
  The running KW without a payout shows the expected Grundgehalt as "geschätzt".
  The Auswertung starts at `SYSTEM_START` (no setting); nothing before it counts, also not in the month view. Spesen can't be dated before it.
- `/auswertung` and `GET /api/report`: management only.
- No Miete: no Miete setting or row in the app. Rent before KW 1/2027 was booked in the sheet.
- Lagerfahrzeuge (cars with a free showroom unit) can be ordered without quota, also outside the week.
- A showroom (Aussteller) sale never counts towards the week quota, unlike the sheet (decided 2026-12-25); the import report's quota
  differences on such cars are expected. Lagerfahrzeuge and Aussteller get no delivery date, only catalogue orders do.
- Sondermodell (`special`, vans aside) and Börse (`exchange`) cars are sold only as showroom units, never ordered or restocked
  (no quota, no catalogue order, also not by management). A Sondermodell may be in the week while a unit is free; a Börse
  car never is (API 400, not offered on `/wochensortiment`, decided 2026-12-30); sold out a Sondermodell stays faded "Ausverkauft", a Börse car disappears from Verkaufen. Börse units are priced from their own EK and margin, other units from their own EK
  (Sondermodell: plus the model's margin; regular units sell at the model's VK Woche). No Gewerbepreis on Börse cars.
- A car is Sondermodell or Börse from its creation: editing (category, or unticking Van) never makes a car one, and a
  removed car can't come back as one it wasn't (API 409; use a new car with its own name). Changing away is allowed.
- A car can't be removed while it has a unit no sale refers to (a unit of a rejected or expired sale stays with the
  sale), nor made a van while it has an unsold unit (no sale, or only a reservation / onHold one, also rejected).
- "Nicht zum Verkauf" (`showroom_units.not_for_sale`, management, add/edit form of the unit): a unit we keep. The catalog
  lists it in `heldUnits`, not `units`, so it is never sold (API 409), no Lagerfahrzeug, no free unit for quota, restock
  or the Merkliste; it still is a unit (blocks removing the car or making it a van). Migration `0007_not_for_sale.sql`.
- Selling a unit needs no approval; only a discount from 10 % does.
- Every unit has a Kennzeichen (required, upper case) and a Tuningstand (Serie, Stufe 1-4); the sale takes over the unit's Kennzeichen.
- Merkliste: status, budget (Börse only) and callback per car; any number of cars. Selling a car to the client takes it off
  their Merkliste (the last car takes the entry); an SMS without answer cancels the car after 48 h.
- Team page for everyone (phone list). IBAN (5-6 digits) only visible to the member and management, also in Buchhaltung.
- A member edits only their own phone and IBAN (`/profil`); management edits name, e-mail, role, rank, employment dates,
  phone, IBAN and locking, but not their own role or rank. Profile figures, payout lines and timeline are visible to the
  member and management only.
- Every person-triggered write logs one line in `activities` (`ActivityService.log`, inside the transaction where there is one).
  Failed actions, imports, sign-in/out and the SMS auto-cancel don't log.
- Ankauf (second-hand purchase): management only, added as a unit with the purchase price as EK and
  `usedPurchase` (tag "Ankauf"). No special EK on the sale form.
- Börse page `/boerse` (`GET /api/boerse`, everyone); management adds a won unit there ("Ersteigert").
- Dokumente (`/dokumente`): Markdown texts everyone reads; only management creates, edits and deletes them. `{{name}}`
  is replaced with the reader's name (as plain text), nothing else. Rendered without raw HTML; links open in a new tab.
- "Zustimmung erforderlich" (per document): every active member, management too, must approve the current version.
  Until then the web shows only the approval screen, and the API answers 403 `{ code: 'approval_required' }` on every
  route but sign-in (`@Public()`), `GET /api/auth/me` and the routes marked `@AllowedBeforeApproval()` (open list, reading
  a document, approving). Approvals are rows per user, document and version with the time; history stays.
  Saving a changed text: "Korrektur" keeps the version, "Neue Fassung" raises it (everyone approves again). Turning the
  switch on asks everyone to approve (the version rises if the current one was approved before). Approving a version
  that is not the current one is refused (409). Deleting a document deletes its approvals. Approval in the app only.
- Support (`/support`, in character the desk of the external IT firm that wrote the app): everyone reports tickets
  (Fehler, Änderungswunsch, Idee), sees all and comments (no +1, dropped 2026-12-30); its log lines are area `support`. The author edits their ticket
  while Neu; management edits all, sets status (Neu, Angenommen, In Arbeit, Erledigt, Abgelehnt with a Grund) and
  priority, deletes. A status change writes a line into the thread. Comments: own or management; status lines never.
- IT-Firma (`users.it_firm`, management sets it in the member profile): a Leitung account of the firm. On the board its
  name is never sent (also not as a document's last editor); it shows as `IT_FIRM_NAME` with a badge. It is external, not staff: not in the Team list for
  salesmen, not in the weekly payout (no line accepted), no Grundgehalt in the Auswertung. It keeps every Leitung
  right and still approves required documents. Decided 2026-12-30 instead of a third role.
- ESM: relative imports in `src/` end in `.js`.
- No Prisma.
- Sign-in: only existing, unlocked accounts get and can use a login link; unknown addresses get the same answer
  and no mail. An invite mail carries no link (the member requests one at /anmelden). Locking ends all sessions;
  the user and role are read from `users` on every request.

## Tasks, in order
1. Done: install, typecheck, build, startup.
2. Commit `package-lock.json` (the folder is not a git repository yet). The Dockerfile uses `npm ci`.
3. Done: `drizzle/` is generated by drizzle-kit. Squashed before the first release (2026-12-27) into `0000_init`
   (schema), `0001_nda` and `0002_install_done`; from now on every change is a new migration.
4. Done: API tests for permissions, quota, approval and payout (`test/api.test.ts`).
5. Import script for a CSV export of the sheet (see "Data import" in the design).
   Cars done: `npm run import:cars -- <Gesamtsortiment 2.0.csv> [--dry-run]` (`src/import/`).
   Pictures done: `npm run import:images -- <graphics app URL>`.
   Börse done: `npm run import:boerse -- <Autobörse.csv> [--dry-run]` (`src/import/boerse-sheet.ts`, `import-boerse.ts`).
   Merkliste done: `npm run import:merkliste -- <Reservierungen 2.0.csv> [--dry-run]` (`src/import/wishes-sheet.ts`, `import-wishes.ts`); re-running merges into existing entries.
   `import:cars` maps Sondermodell → special, Börse → exchange; re-running it moves cars that are `none` today.
   Trial run done: `npm run import:all -- <folder> [--db <file>]` (`src/import/import-all.ts`, report in `reconcile.ts`)
   rebuilds `data/probe.db` with cars, Börse, staff, clients, this week, units (Lager Kapital), all sales of
   Kundenkartei Gesamt and the Merkliste, and compares it with the sheet; `npm run start:probe` serves it on :3001.
   CSVs from the xlsx: `python -I scripts/export-sheet.py <xlsx> <folder>`. Former sellers: account "Ehemalige"
   plus `sales.sellerName`. The single CLIs export `runCars`, `runBoerse`, `runWishes` for it.
   The real cut-over into the live database is done by the install wizard (`/einrichtung`); `import:all` only fills a trial database.
   Sheet status "Finanzierung" is not carried over; "Bestellt, Bezahlt" → ordered, "Bezahlt" → paid, "Ausgeliefert" → delivered.
   No import of Spesen, Auswertung or past Grundgehalt (dropped 2026-12-27, see the Auswertung spec).
6. Done: rate limit on the login link (`POST /api/auth/magic-link`: 3 per 15 min per address and IP, 10 per IP);
   expired sessions and links are deleted as new ones are saved (the store).
7. Split `AppModule` into feature modules.
8. Done: car edit screen and removing a showroom unit, changing a user's role.
