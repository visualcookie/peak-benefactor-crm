# Notes for coding agents

Design and business rules: `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md`.
NestJS skills: https://github.com/nestjs/agent-skills

## State
Dependencies are on their npm `latest` versions (2026-12-24). Typecheck, build, startup and the
Docker image (Node 26) work. `npm test` builds the API, then runs `test/rules.test.ts` and
`test/api.test.ts` (API tests against `dist/` on a temporary database, because Node's type
stripping cannot run decorators). App setup shared by `main.ts` and the tests is in `src/setup.ts`.
Drizzle stays on the stable 0.x line (the design rules out the 1.0 release candidate).
Front end (`web/`): React Router 8, Tailwind 4, Base UI; pages in `web/src/pages/`, shared parts in
`web/src/ui/` and `web/src/lib/`. Design: `docs/superpowers/specs/2026-12-24-ui-redesign-design.md`.
`src/users/` holds the user and profile routes, `src/activity/` the activity log.
Auth is `@nestjs/authentication` (global guard; `@Public()`, `@CurrentUser()` from the package; our `@Management()`
in `src/auth/management.ts`): magic links to `/anmelden?token=` (15 min, once, only in the requesting browser),
cookie sessions (14 d, 3 d idle), stores for sessions and magic links in `src/auth/drizzle-authentication.store.ts`
(contract tests in `test/auth-store.test.ts`). Mail is `@nestjs/mail` (`src/mail/`; templates are copied to
`dist/mail/templates` by `npm run build:api`). Rate limits: `@nestjs/throttler` in `app.module.ts` (in memory,
`trust proxy` 1 hop in `src/setup.ts`); CSRF: `app.enableCsrfProtection()` in `src/setup.ts`.
Formatting: Biome (`npm run format`, config `biome.json`; 2 spaces, single quotes, width 120). No ESLint or Prettier.
`npm run lint` runs Biome's linter (`useImportType` is off: Nest DI needs real class imports).
Prices are calculated from EK and margin (tenths of a percent) in `src/domain/rules.ts`, also used by the web.

## Rules that must hold
- German UI, English code.
- Salesmen see EK, margins and profit like management (they must not tell customers; decided 2026-12-24).
- Everyone sees all sales and may move any sale on (anyone can deliver a car); a new price is asked only by its seller.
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
- Pool: 25 % of profit on approved, unsettled, paid sales (any status but reserved or onHold); rounded down to 100.
- Lagerfahrzeuge (cars with a free showroom unit) can be ordered without quota, also outside the week.
- A showroom (Aussteller) sale never counts towards the week quota, unlike the sheet (decided 2026-12-25); the import report's quota
  differences on such cars are expected. Lagerfahrzeuge and Aussteller get no delivery date, only catalogue orders do.
- Sondermodell (`special`, vans aside) and Börse (`exchange`) cars are sold only as showroom units, never ordered or restocked
  (no quota, no catalogue order, also not by management). They may be in the week while a unit is free;
  sold out a Sondermodell stays faded "Ausverkauft", a Börse car disappears from Verkaufen. Börse units are priced from their own EK and margin, other units from their own EK
  (Sondermodell: plus the model's margin; regular units sell at the model's VK Woche). No Gewerbepreis on Börse cars.
- Selling a unit needs no approval; only a discount from 10 % does.
- Every unit has a Kennzeichen (required, upper case) and a Tuningstand (Serie, Stufe 1-4); the sale takes over the unit's Kennzeichen.
- Merkliste: status, budget (Börse only) and callback per car; any number of cars. Selling a car to the client takes it off
  their Merkliste (the last car takes the entry); an SMS without answer cancels the car after 48 h.
- Team page for everyone (phone list). IBAN (5-6 digits) only visible to the member and management, also in Buchhaltung.
- A member edits only their own phone and IBAN (`/profil`); management edits name, role, phone, IBAN and locking,
  but not their own role. Profile figures and timeline are visible to the member and management only.
- Every person-triggered write logs one line in `activities` (`ActivityService.log`, inside the transaction where there is one).
  Failed actions, imports, sign-in/out and the SMS auto-cancel don't log.
- Ankauf (second-hand purchase): management only, added as a unit with the purchase price as EK and
  `usedPurchase` (tag "Ankauf"). No special EK on the sale form.
- Börse page `/boerse` (`GET /api/boerse`, everyone); management adds a won unit there ("Ersteigert").
- ESM: relative imports in `src/` end in `.js`.
- No Prisma.
- Sign-in: only existing, unlocked accounts get and can use a login link; unknown addresses get the same answer
  and no mail. An invite mail carries no link (the member requests one at /anmelden). Locking ends all sessions;
  the user and role are read from `users` on every request.

## Tasks, in order
1. Done: install, typecheck, build, startup.
2. Commit `package-lock.json` (the folder is not a git repository yet). The Dockerfile uses `npm ci`.
3. Done: `drizzle/` is generated by drizzle-kit (journal timestamp kept from the hand-written migration, same schema).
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
   Still open: the real cut-over into the live database (import:all only fills a trial database).
   Sheet status "Finanzierung" is not carried over; "Bestellt, Bezahlt" → ordered, "Bezahlt" → paid, "Ausgeliefert" → delivered.
6. Done: rate limit on the login link (`POST /api/auth/magic-link`: 3 per 15 min per address and IP, 10 per IP);
   expired sessions and links are deleted as new ones are saved (the store).
7. Split `AppModule` into feature modules.
8. Done: car edit screen and removing a showroom unit, changing a user's role.
