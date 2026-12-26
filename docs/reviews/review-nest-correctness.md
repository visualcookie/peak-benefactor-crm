# Review: NestJS correctness (API in `src/`)

Date: 2026-12-26. Read-only review; nothing was run (no `npm test`, no build, no server).
Scope: validation, status codes and error bodies, transactions and races, `exclusive()`, query patterns,
guard order, config, and whether the "Rules that must hold" in `AGENTS.md` are enforced by the API.
Security was reviewed separately and is not repeated here.

Confidence labels: **confirmed** = follows directly from the code as read; **plausible** = depends on runtime
behaviour I could not check without running something (stated in the finding).

What holds up well (no finding): the global guard order (Throttler in the root module, then
`@nestjs/authentication`, then `ApprovalGateGuard` from `DocumentsModule`; the gate fails closed with a 500 if
the order ever changes); `@Management()` as a route guard after the global ones; the 403 body
`{ statusCode, message, code: 'approval_required' }`; `@AllowedBeforeApproval()` only on `me`, `open`, `GET :id`
and `approve`; document versioning (conditional update on `updatedAt`, approve checks the version inside the
transaction, unique index on approvals); the van, Sondermodell and Börse checks in `checkSale` and
`SalesService.create`; extend is management-only and refuses expired or rejected reservations; the activity log
is written inside the transaction in nearly every service; `whitelist: true` on the global `ValidationPipe`.

---

## Findings, by severity

### NC-1 SQLite writes can fail at once with `SQLITE_BUSY` (500) under concurrent requests
- **Where:** `src/app.module.ts:38` (`DrizzleModule.forRoot({ drizzle, connection: ... })`); behaviour in
  `node_modules/@libsql/client/lib-esm/sqlite3.js:45,323-328` and `node_modules/libsql/index.js:93`.
- **What is wrong:** `@libsql/client` 0.18 keeps a **pool of up to 20 connections** (`concurrency || 20`) to the
  file. Every `db.transaction()` borrows its own connection and runs `BEGIN IMMEDIATE` (mode `"write"`), which takes
  the write lock until commit, across every `await` inside the callback. The busy timeout is `opts.timeout ?? 0.0`,
  and no `timeout` is passed, so another connection that writes in the meantime gets no busy wait. No
  `PRAGMA busy_timeout` or `journal_mode=WAL` is set anywhere in `src/` or `drizzle/`.
- **Failure scenario:** a member saves a Merkliste entry (`WishesService.create`, a transaction) while another
  member's request touches its session (`DrizzleAuthenticationStore.touchSession`, a plain `UPDATE`), or while
  two members approve the NDA at the same moment. The second writer gets `SQLITE_BUSY: database is locked`, which
  the auth guard or the service turns into a 500. `exclusive()` cannot help: it only orders SalesService calls
  against each other, not against sessions, wishes, documents or admin writes.
- **Why it matters:** these are random 500s on writes for a small team working at the same time (sale day). They
  are hard to reproduce, and tests never hit them because they send one request at a time.
- **Smallest fix:** pass a busy timeout and WAL to the client, e.g.
  `connection: { url, timeout: 5 }` (seconds) if `@nestjs/drizzle` forwards client options, otherwise create the
  client with `createClient({ url, timeout: 5 })` and run `PRAGMA journal_mode=WAL` once at startup. Add one test
  that runs two writes in parallel (`Promise.all`) and expects both to succeed.
- **Effort:** S
- **Confidence:** plausible. The pool, `BEGIN IMMEDIATE` and timeout 0 are confirmed by reading; that 0 means "no
  busy handler" in the native binding is assumed from SQLite's default (verify with the two-write test).
- **Docs:** https://www.sqlite.org/c3ref/busy_timeout.html, https://orm.drizzle.team/docs/get-started-sqlite
  (libsql client options), skill `nestjs-data` ("Async drivers yield between statements", "Short transactions").

### NC-2 `exclusive()` is correct but covers only SalesService: showroom units, cars and customers race with a sale
- **Where:** `src/sales.service.ts:75-79` (queue), `src/sales.service.ts:84-190` (`create` reads the catalogue,
  then resolves the customer, then inserts in a later transaction); writers outside the queue:
  `src/admin.controller.ts:403-419` (`removeUnit`), `:352-397` (`editUnit`), `:200-222` (`editCar`),
  `src/customers/customers.service.ts:321-332` (`remove`), `:340-394` (`merge`).
- **What is wrong:** the queue itself is right (`then(work, work)` runs the next job after a failure too, and the
  stored promise swallows the error so the chain doesn't break). It serialises `create`, `setStatus`, `decide`,
  `extend`, `reprice`, `remove`, `removeCar` and `payout`. But `create` decides on data it read *before* its
  transaction (unit free, unit price, category, van flag, customer id), and several other writers change exactly
  those rows without going through the queue:
  - `removeUnit` checks "no sale refers to the unit", then deletes it in a separate, unconditional statement.
  - `editUnit` is conditional (`notExists`), but can still change the EK or margin between `create`'s read and
    its insert.
  - `editCar` can change category, van flag or `saleTo` in that window.
  - `customers.merge` / `remove` can delete the customer `create` has just resolved.
- **Failure scenario:** management deletes a showroom unit at the same moment a salesman sells it. `create` has
  already read the unit as free; `removeUnit` sees no sale yet and deletes it; `create` then inserts a sale whose
  `showroomUnitId` points to a deleted unit. That is a dangling reference, or an FK error turned into a 500 if
  foreign keys are on. Likewise a sale can be stored with the `customerId` of a customer that a merge has just
  deleted, so it disappears from the merged customer's page.
- **Why it matters:** these are money-relevant rows (EK, unit, customer) that the design meant to protect with
  `exclusive()`. Re-running `import:cars` or `import:boerse` on the live database, which is still open per
  AGENTS.md task 5, would bypass the queue completely.
- **Smallest fix:** run the unit, car and customer writers that affect a sale through the same queue (move
  `removeUnit`, `editUnit`, `editCar`, `merge` and `remove` into services that call a shared `exclusive()`, e.g. a
  small `WriteQueue` provider). Also make `removeUnit` conditional in one statement:
  `delete(showroomUnits).where(and(eq(id), notExists(select sales where showroomUnitId = id))).returning()`
  and answer 409 on no row. Better still, take the decisive reads inside the sale's transaction.
- **Effort:** M
- **Confidence:** confirmed (by reading; the window is the `await`s between the catalogue read and the insert).
- **Docs:** skill `nestjs-data` ("Check-then-write in one statement or a transaction", "Async drivers yield
  between statements"); https://orm.drizzle.team/docs/transactions

### NC-3 A rejected van asked again without a big discount stays "Zurückgestellt" (rule broken, not in the pool)
- **Where:** `src/sales.service.ts:386-399` (`reprice`).
- **What is wrong:** `reprice` stores `approval: check.approval` but never changes `status`. If the new price is
  below the 10 % discount threshold (and no Privat exception applies), `check.approval` is `'none'`. If management
  asks again, it is `'approved'`. The van stays `onHold`, with `paidAt` null. AGENTS.md says a van is always paid at
  the sale and is `onHold` *only while the Freigabe is pending*; `decide()` is the only place that turns
  onHold into paid, and it only accepts `approval = 'pending'`.
- **Failure scenario:** a van at 40,000 is rejected; the seller asks again at 44,000 (no approval needed). The sale
  shows "Zurückgestellt" with approval `none`. It is not counted in the pool (`countsForPool` excludes unpaid), not
  counted as a purchase, and has no payment date, until someone happens to set "Bezahlt" by hand. The existing
  test (`test/api.test.ts:3633`) only covers asking again with a price that still needs approval.
- **Why it matters:** provision is silently too low until someone notices. The state contradicts a rule that must
  hold.
- **Smallest fix:** in `reprice`, when `sale.status === 'onHold'` and `check.approval !== 'pending'`, also set
  `status: 'paid', paidAt: now`, as `decide()` does. Mention it in the log text, and add the test.
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** AGENTS.md "Rules that must hold" (vans); skill `nestjs` ("Mistakes that pass tests").

### NC-4 `POST /api/payouts` with `shares: []` answers 500
- **Where:** `src/sales.service.ts:500-516`; DTO `src/sales.controller.ts:54-57`.
- **What is wrong:** with eligible sellers and `shares: []`, every check passes: `ids.size === shares.length === 0`,
  `some()` is false, and the sum 0 is not more than the pool. Then
  `db.insert(payoutShares).values([])` throws `values() must be called with at least one value`
  (`drizzle-orm/sqlite-core/query-builders/insert.js:20`), a plain `Error`, so the client gets a 500. Had it not
  thrown, it would have settled every counting sale with nobody paid.
- **Failure scenario:** a client bug, or management deselecting all sellers, sends an empty list and gets
  "Internal server error" instead of a German 400.
- **Why it matters:** this is the one route that settles money; it should refuse clearly.
- **Smallest fix:** `@ArrayMinSize(1)` on `PayoutDto.shares` (and/or `if (!shares.length) throw new
  BadRequestException(...)`).
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** https://docs.nestjs.com/techniques/validation; skill `nestjs-feature` (class-validator DTOs).

### NC-5 `payout` and `removeCar` write their activity line outside the atomic batch
- **Where:** `src/sales.service.ts:448-453` (`removeCar`), `src/sales.service.ts:512-524` (`payout`).
- **What is wrong:** both use `db.batch([...])` (atomic in libSQL), then `activity.log(this.db, ...)` as a
  separate statement. AGENTS.md: "logs one line in `activities` (... inside the transaction where there is one)."
- **Failure scenario:** the batch commits and the log insert fails (for example `SQLITE_BUSY`, see NC-1). The
  payout is stored and the sales are settled, but no one can see who paid out what in the activity log.
- **Why it matters:** this breaks a "must hold" rule on the most sensitive write, the payout.
- **Smallest fix:** add the activity insert to the batch array (`this.db.insert(activities).values({...})`), or
  switch to `db.transaction` and pass `tx` to `activity.log`.
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** https://orm.drizzle.team/docs/batch-api; skill `nestjs-best-practices/rules/db-use-transactions.md`.

### NC-6 Creating a customer is outside the sale's transaction and not safe against a parallel create
- **Where:** `src/customers/customers.service.ts:296-315` (`resolve`), called from `src/sales.service.ts:143`
  (outside `db.transaction`) and `src/wishes/wishes.service.ts:160` (before the retried `attempt()`).
- **What is wrong:** `resolve` looks up by `nameKey`, then inserts with no `onConflict`. `nameKey` is unique, so
  two parallel creations of the same new customer give a unique violation. `WishesService.create` retries only
  `attempt()`, not `resolve`, and `SalesService.create` has no retry. Neither maps the error to a status code.
  Also, `resolve` writes (new customer, or a changed phone) before the sale's transaction, so a failed sale
  leaves a customer or a changed phone behind.
- **Failure scenario:** two salesmen add the same new client "Vera Loyal" at the same moment, one through the
  Merkliste and one through a sale (only sales are queued). One of them gets a 500. Or a sale fails on a later
  check in the transaction, and the phone of an existing customer has already been overwritten.
- **Why it matters:** customer data changes without a log line or a sale, and users see random 500s.
- **Smallest fix:** make `resolve` take the `tx` and run inside the caller's transaction. Use
  `insert(...).onConflictDoNothing({ target: customers.nameKey }).returning()` followed by a select when no row
  comes back.
- **Effort:** S
- **Confidence:** confirmed (the race needs two requests in the same moment).
- **Docs:** skill `nestjs-data` ("Map constraint violations, don't pre-check");
  https://orm.drizzle.team/docs/insert#on-conflict-do-nothing

### NC-7 Editing a car can create states the rules forbid (a van with showroom units, Sondermodell with quota sales)
- **Where:** `src/admin.controller.ts:90-114` (`carValues`), `:200-222` (`editCar`).
- **What is wrong:** `addUnit` refuses a unit on a van (`VAN_NO_UNIT`), and `setWeekly` refuses a unit-only car
  without a free unit. `editCar`, however, accepts any change of `van` or `category` without looking at the car's
  free units, this week's quota sales or its open reservations.
- **Failure scenario:** management ticks "Van" on a car that has two free showroom units. The units stay in
  `catalog.entries()` (`units`), and `sellableBySalesman`/`carAvailable` count them. Selling one is refused with
  `VAN_NO_UNIT`, so the units can't be sold and can't be added again. Changing a regular car with quota sales to
  `special` makes `quotaLeft` the number of free units, and the already reserved quota orders become
  "Sondermodell ordered".
- **Why it matters:** "Vans ... never a showroom unit (API refuses one)" and "Sondermodell ... never ordered" are
  enforced only on the add path.
- **Smallest fix:** in `editCar`, refuse `van: true` while the car has showroom units (or free units), and refuse
  a change to `special`/`exchange` while it has open, non-unit sales this week (409 with a German message).
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** AGENTS.md rules (vans, Sondermodell/Börse); skill `nestjs-feature` (services hold the rules).

### NC-8 Status moves are not checked against the kind of sale (a unit sale can become "Bestellt", a sale can start "Ausgeliefert")
- **Where:** `src/sales.service.ts:96-101` (`create`: any status other than paid/unpaid is taken as is),
  `src/sales.service.ts:235-270` (`setStatus`: from a paid status to any other paid status).
- **What is wrong:** apart from unpaid → paid, no transition rule exists. A showroom unit sale (starts at `dealer`)
  can be moved to `paid`, `ordered` or `port`. A Sondermodell or Börse unit sale can therefore be shown as
  "Bestellt", although AGENTS.md says these are "never ordered". Vans can go to `port`/`dealer` (AGENTS.md only
  describes paid → ordered). `create` accepts `status: 'delivered'` or `'ordered'` for a new non-van sale.
- **Failure scenario:** someone clicks the wrong step on a Börse unit sale: it becomes "Bestellt", and a later
  "Am Autohaus" records no pickup (the unit check prevents it), so the state of the car is wrong in the list.
- **Why it matters:** low money impact, but the status is the single source of where a car is.
- **Smallest fix:** a small `allowedNext(sale)` in `domain/rules.ts`: unit sales only `dealer` ↔ `delivered`;
  vans `paid` → `ordered` (→ … if wanted); catalogue orders the full chain. Use it in `setStatus`, and in `create`
  limit the start status to `reserved`, `paid` (and `onHold` for vans).
- **Effort:** S
- **Confidence:** confirmed by reading; whether vans may go to port is a product decision.
- **Docs:** AGENTS.md "Status"; https://docs.nestjs.com/exception-filters (409 vs 400 for state conflicts).

### NC-9 Money and count fields have no upper bound
- **Where:** `src/sales.controller.ts:30,45,52` (`salePrice`, `amount`), `src/admin.controller.ts:66,69,116,120,131`
  (`costPrice`, `businessPrice`, `quota`), `src/wishes/wishes.controller.ts:38,67` (`budget`).
- **What is wrong:** `@IsInt()` is `Number.isInteger`, which is true for `1e300` and for
  `9007199254740993` (rounded). Nothing caps them.
- **Failure scenario:** a typo with extra zeros, or `1e21`, is accepted as a sale price. SQLite stores a huge value
  as REAL, the pool sum becomes a float or `Infinity`, and `moneyText` prints nonsense. `floor100` of a REAL can
  then make `pool !== expectedPool` fail forever, which blocks payouts until the sale is deleted.
- **Smallest fix:** `@Max(100_000_000)` (or another business maximum) on every money field, `@Max(100)` on quota.
- **Effort:** S
- **Confidence:** confirmed (validation); the pool effect is plausible.
- **Docs:** https://docs.nestjs.com/techniques/validation; skill `nestjs-best-practices/rules/security-validate-all-input.md`.

### NC-10 `@IsOptional()` lets `null` through where `null` changes the meaning
- **Where:** `src/documents/documents.controller.ts:17` (`newVersion`), `src/sales.controller.ts:24`
  (`customerId`), also `:25-37`.
- **What is wrong:** class-validator skips all rules for `null`. `DocumentsService.update` checks
  `input.newVersion === undefined` to demand the Korrektur/Neue Fassung choice (`documents.service.ts:233`), so
  `newVersion: null` silently saves a **Korrektur**: the text changes and nobody approves again. For a sale,
  `customerId: null` reaches `resolve()` as "a chosen customer" (`id !== undefined`) and answers 404 "Kunde nicht
  gefunden" instead of creating one by name.
- **Failure scenario:** an editor that serialises an unset radio as `null` changes an NDA without asking members
  to approve again, which defeats the "Neue Fassung" rule.
- **Smallest fix:** replace `@IsOptional()` with `@ValidateIf((_, v) => v !== undefined)` (as the other DTOs
  already do) on these fields.
- **Effort:** S
- **Confidence:** confirmed. The current web sends `undefined`, so this is latent.
- **Docs:** skill `nestjs` ("`@IsOptional()` lets `null` through"); skill `nestjs-feature` (class-validator DTOs).

### NC-11 Merkliste contact and car updates check state outside the write
- **Where:** `src/wishes/wishes.service.ts:316-351` (`addContact`), `:277-313` (`updateCar`).
- **What is wrong:** `addContact` reads the car (`carRow`, "still open?") before the transaction, then updates it
  unconditionally inside it. `updateCar` does not check that its `UPDATE` hit a row, and logs anyway.
- **Failure scenario:** a car is cancelled ("Kein Interesse") by one member while another logs a phone contact
  "Will weiter warten" on it. The second write sets it back to `contacted`. A car removed from the entry in
  between still gets a log line "Merkliste X: Auto Offen".
- **Smallest fix:** add `inArray(wishCars.status, ['open','contacted'])` to the update's `where` with
  `.returning()`, and answer 409 or 404 on no row before logging. Do the same for `updateCar`.
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** skill `nestjs-data` ("Don't read, then save"; treat no row as 404).

### NC-12 Two managers can demote or lock each other at the same moment, leaving no management
- **Where:** `src/users/users.service.ts:197-257`.
- **What is wrong:** the only guard is "not your own role or lock". There is no check that at least one active
  management account remains, and the read of the target happens outside the transaction.
- **Failure scenario:** A demotes B while B demotes A (or both lock each other). Both requests pass; afterwards
  nobody can approve sales, pay out or unlock anyone, except through the database or `ADMIN_EMAIL` (which only
  inserts when the address is new).
- **Smallest fix:** inside the transaction, refuse when the change would leave zero active management users
  (count after the update, roll back with 409). With NC-1's `BEGIN IMMEDIATE` this is then serialised.
- **Effort:** S
- **Confidence:** confirmed (needs a simultaneous pair of requests; unlikely but unrecoverable in the app).
- **Docs:** skill `nestjs-data` ("count admins, then demote needs a transaction").

### NC-13 Management may ask a new price for any seller's sale
- **Where:** `src/sales.service.ts:334` (`own = user.role === 'management' ? undefined : ...`).
- **What is wrong:** AGENTS.md: "a new price is asked only by its seller." The code lets management reprice any
  rejected sale. Management's price is then also `approved` automatically (see NC-3 for vans).
- **Why it matters:** this either deviates from the rules or the rule is out of date; one of them should change.
- **Smallest fix:** drop the management bypass, or update AGENTS.md to say "its seller or management".
- **Effort:** S
- **Confidence:** confirmed (it may be intended; flagged as a mismatch).
- **Docs:** AGENTS.md "Rules that must hold".

### NC-14 Error bodies and codes are not quite consistent
- **Where:** `src/auth/auth.controller.ts:43`, `src/admin.controller.ts:279,326`.
- **What is wrong:** `new UnauthorizedException({ message, error: e.code })` replaces Nest's body, so this one
  401 has no `statusCode`, and `error` holds a machine code. Elsewhere a machine code goes in `code`
  (`approval_required`), and `error` is the HTTP reason. `PUT /api/weekly/:carId` and `POST /api/showroom`
  answer **400** "Fahrzeug nicht gefunden." where every other route answers 404 for an unknown id.
- **Smallest fix:** `new UnauthorizedException({ statusCode: 401, message, code: e.code })`, and
  `NotFoundException` in the two admin routes (check that the web does not depend on 400).
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** https://docs.nestjs.com/exception-filters; skill `nestjs-feature` ("Status codes and errors").

### NC-15 Environment is read ad hoc and not validated at startup
- **Where:** `src/app.module.ts:38,62` (`DATABASE_URL`, `APP_URL` with a localhost fallback), `src/main.ts:19`
  (`PORT`), `src/mail/mail.config.ts:22` (`SMTP_PORT`), `src/setup.ts:16-17` (`TRUST_PROXY`).
- **What is wrong:** apart from `APP_URL` in `main.ts` and `MAIL_DAILY_LIMIT`, values are not checked.
  `PORT=abc` or `SMTP_PORT=abc` become `NaN`. `TRUST_PROXY=true` (a likely guess) is passed as the string
  `'true'`, which Express parses as an address list, giving an obscure error from `proxy-addr` instead of a
  clear startup message (plausible; not run). The tests build `AppModule` without `main.ts`,
  so `APP_URL` silently falls back to `http://localhost:5173` there.
- **Smallest fix:** one `validateEnv()` called at the top of `main.ts`, or `@nestjs/config` with a schema, that
  checks ports are integers and `TRUST_PROXY` is a hop count or a list of addresses.
- **Effort:** S
- **Confidence:** confirmed.
- **Docs:** https://docs.nestjs.com/techniques/configuration (schema validation);
  skill `nestjs-best-practices/rules/devops-use-config-module.md`.

### NC-16 Missing indexes and whole-table reads on hot paths
- **Where:** `src/db/schema.ts:165-208` (`sales`: no index besides the PK), `:246-260` (`wish_contacts`);
  `src/catalog.service.ts:65-97`, `src/customers/customers.service.ts:266-273`,
  `src/wishes/wishes.service.ts:123-125,139-141`.
- **What is wrong:** `sales` is filtered by `week_start + from_quota`, `showroom_unit_id`, `payout_id`,
  `customer_id` and `car_id` (for every catalogue build, every sale, every customer page) without an index.
  `customers.list()` loads all sales and builds each customer's list with `[...old, s]`, which copies the array
  for every sale (quadratic per customer). `GET /api/customers/:id` and every `GET /api/merkliste` build the whole
  catalogue (`catalog.entries()`), and run the SMS sweep, an `UPDATE`, which adds to NC-1's lock contention.
- **Why it matters:** fine today (hundreds of rows). It grows with the imported history of "Kundenkartei Gesamt"
  and with every week.
- **Smallest fix:** indexes `sales(week_start, from_quota)`, `sales(showroom_unit_id)`, `sales(customer_id)`,
  `sales(payout_id)`, `wish_contacts(wish_id)` through `drizzle-kit generate`. Use `push` instead of spreading in
  `customers.list`.
- **Effort:** S
- **Confidence:** confirmed (by reading); the impact is low today.
- **Docs:** https://orm.drizzle.team/docs/indexes-constraints;
  skill `nestjs-best-practices/rules/perf-optimize-database.md`, `db-avoid-n-plus-one.md`.

---

## Test gaps (from `test/`)

- No test sends two requests in parallel (`Promise.all`). This would catch NC-1, NC-2, NC-6 and NC-12.
- No test for asking again on a rejected van with a price that needs no approval (NC-3), or for management
  asking again.
- No test for `POST /api/payouts` with an empty `shares` array (NC-4), or for the activity line of a payout.
- No test for `editCar` turning a car with free units into a van, or a regular car into a Sondermodell (NC-7).
- No test for status moves of unit sales (`dealer` → `ordered`) or for creating a sale at `delivered` (NC-8).
- No test for `null` in optional fields (`newVersion: null`, `customerId: null`) (NC-10).
- The test `'unknown fields and bad values are rejected'` (`test/api.test.ts:527`) only checks bad values.
  Unknown fields are silently **stripped** (`whitelist: true` without `forbidNonWhitelisted`), not rejected, so
  the test name promises more than the app does.
