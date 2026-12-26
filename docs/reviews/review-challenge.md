# Review challenge: NS, NC, RS, RC findings checked against the code

Date: 2026-12-26. Read-only. Nothing was built, run or changed; only this file was written.
Basis: `AGENTS.md` ("Rules that must hold"), the two design specs, and the code at `dccf07d`.

Verdicts: **keep** (real, worth the fix), **change** (real, but the severity, fix or effort is wrong),
**drop** (not real, already handled, against AGENTS.md, or costs more than it gains), **merged** (a duplicate;
see the canonical id).

---

## 0. The fact that decides most of the "race" findings

The API talks to SQLite through `@libsql/client` 0.18 on a `file:` URL (`src/app.module.ts:38`). For `file:` URLs
that client wraps the native `libsql` binding, and every statement runs **synchronously**:
`Sqlite3Client.execute` / `Sqlite3Transaction.execute` call `executeStmt(db, …)` with no real I/O
(`node_modules/@libsql/client/lib-esm/sqlite3.js:230-250, 414-440`), and the binding is a better-sqlite3-style
sync API (`node_modules/libsql/index.js:128, 327-366`, `…RowsSync`, `…PrepareSync`). Drizzle only wraps these in
`async` functions, and `pool.acquire()` returns `Promise.resolve(...)` while the pool is below its limit
(`sqlite3.js:105-128`).

So inside one Node process every `await` between a read and a write settles in the **same microtask drain**. Node
runs one I/O callback at a time and drains microtasks before the next, so a second HTTP request **cannot** run
between `SalesService.create`'s catalogue read and its insert, or between `removeUnit`'s check and its delete,
unless real asynchronous I/O sits in between. I checked every `transaction(` call site (27, listed by grep) and the
read-then-write paths the reviewers name: none awaits file, network or mail I/O inside the critical section
(`src/images/storage.ts` is the only `fs` user in the request path, and it is not part of any of these flows).
The pool therefore never holds more than one connection at a time in practice, and the 20-connection pool,
`BEGIN IMMEDIATE` and `timeout: 0` don't come into play inside the process.

Consequences:
- In-process races (NC-2, NS-2, NC-6, NC-11, NC-12) can't happen today. They would become real if
  `DATABASE_URL` pointed at a remote libSQL/Turso server (HTTP, truly async) or someone added real I/O inside a
  critical section. One-statement conditional writes are still cheap insurance; extra queues are not worth it.
- `SQLITE_BUSY` (NC-1) **can** happen, but only across processes: an `import:*` CLI run against the live file
  (task 5's cut-over is still open), `drizzle-kit`, or a `sqlite3 .backup` while the API writes. With busy timeout 0
  and the default rollback journal, the API then fails at once, and readers fail too while the other process commits.

---

## 1. NestJS correctness (NC)

**NC-1 SQLITE_BUSY: change (med, S).** The pool of 20, `BEGIN IMMEDIATE` for `"write"` (`@libsql/core/lib-esm/util.js`
`transactionModeToBegin`) and `timeout ?? 0.0` (`libsql/index.js:93`) are confirmed. The in-process scenario
("a Merkliste save while another member's session is touched", "two members approve the NDA") can't happen (see §0).
The cross-process one is reachable: an import or backup holding a lock makes every API write fail with a 500.
The fix is also wrong as written: `@libsql/core` documents `timeout` in **milliseconds**
(`node_modules/@libsql/core/lib-esm/api.d.ts:54-63`, "Busy timeout in milliseconds for local `file:` databases"), so
`timeout: 5` would be 5 ms. Use `connection: { url, timeout: 5000 }`. `drizzle()` passes an object through to
`createClient` (`drizzle-orm/libsql/driver.js:15`). Set `PRAGMA journal_mode=WAL` once (it stays in the file).
A `Promise.all` test would *not* catch it (it passes because of §0); test with a second client holding `BEGIN IMMEDIATE`.

**NC-2 `exclusive()` covers only SalesService: change (low, S). Canonical for NS-2.** The window is not reachable
in-process (§0): `create` reads and inserts in one drain (`sales.service.ts:81-190`), and so do `removeUnit`
(`admin.controller.ts:404-411`), `editCar`, `merge` and `remove`. Drop the "route every writer through the queue"
part (M effort for no gain today). Keep NS-2's small fix as hardening: put the
`notExists(sales where showroomUnitId = id)` into the `delete` with `.returning()` and answer 409 on no row, which
`editUnit` already does (`admin.controller.ts:384-389`). The live import cut-over is a real cross-process window:
run it with the API stopped, which belongs in the cut-over notes, not in code.

**NC-3 Rejected van asked again without approval stays onHold: keep (high, S).** This is worse than the reviewer says.
`reprice` writes `approval: check.approval` and never touches `status` (`sales.service.ts:386-399`). A new price without
a 10 % discount gives `'none'`, and from management it gives `'approved'` (`rules.ts:276`). `decide` only matches
`approval = 'pending'` (`:275`), so it can't help. In the web the van is then **stuck**: `SaleStatusCell` sets
`next = onHold ? undefined : …` (`web/src/pages/SaleStatus.tsx:66`), Freigaben lists only `pending`
(`Approvals.tsx:18`), and there is no earlier step to reset to. Only a hand-made API call (`setStatus` to `paid`)
gets it out. This breaks the van rule ("only while the Freigabe is pending it is onHold") and keeps the sale out of
the pool (`countsForPool`, `rules.ts:189`). The fix is right: when `sale.status === 'onHold' && check.approval !== 'pending'`,
set `status: 'paid', paidAt` as `decide` does, and add the test.

**NC-4 `shares: []` → 500: keep (low, S).** Confirmed: the checks pass and `values([])` throws a plain `Error`
(`drizzle-orm/sqlite-core/query-builders/insert.js:19-21`). Not reachable from the web, which always sends every
seller (`web/src/pages/Accounting.tsx:65`), so it is low. `@ArrayMinSize(1)` is the whole fix.

**NC-5 Payout/removeCar log outside the batch: keep (low, S).** Confirmed (`sales.service.ts:448-453, 512-524`). The
batch is the transaction, so AGENTS.md's "inside the transaction where there is one" applies. With §0 the log
insert fails only on a real DB error (or NC-1's cross-process lock), so the impact is low. Put the raw
`insert(activities)` into the batch array.

**NC-6 `resolve` outside the sale's transaction: drop.** The parallel-create race is not reachable (§0). The
"failed sale leaves a changed phone" path needs a failure after `resolve`, but every rule check runs before it
(`checkSale` at `sales.service.ts:126-141`, `checkCars` first in `wishes.service.ts:159`). What is left after it is
only the insert, `fulfil` and the log, which fail only on a DB error. Moving it into the transaction is tidy, but it
gains nothing today.

**NC-7 editCar can make a van with units or a Sondermodell with quota sales: keep (low, S).** Confirmed: `carValues`
takes `van`/`category` as given (`admin.controller.ts:90-114`), while `addUnit` refuses units on vans (`:328`). It
is a management mistake that can be undone by unticking, so it is low. The 409 guard in `editCar` is cheap.

**NC-8 Status moves not checked against the kind of sale: change (low, S).** Real, and reachable from the UI: a unit
sale's timeline shows `paid`/`ordered`/`port` as done steps with a reset button (`SaleStatus.tsx:48-50, 149-151`),
so "Bestellt" is one click away. `create` also accepts `ordered`…`delivered` as a start status (`sales.service.ts:96-101`).
Smallest worthwhile fix: in `create` allow only `paid`/`reserved` (a van: `paid`). In `setStatus` refuse `paid`/`ordered`/`port`
for a sale with `showroomUnitId` and hide those steps in the web. A general `allowedNext` table is optional. Going
back is wanted ("an earlier step sets the status back", `SaleStatus.tsx:38-39`).

**NC-9 No upper bound on money: change (low, S).** `@IsInt()` accepts `1e21`. The realistic risk is a typo with
extra zeros, which inflates profit and the pool. The "blocks payouts forever" part needs values beyond 2^53, which
is far-fetched. One `@Max(100_000_000)` on the money fields and `@Max(100)` (or similar) on quota is enough.

**NC-10 `@IsOptional()` lets `null` through: keep (low, S). Canonical for NS-14.** Confirmed: `newVersion: null` is
saved as a Korrektur (`documents.service.ts:152-153` test `=== undefined` / `=== true`), and `customerId: null`
gives a 404 from `resolve`. Only management can send the first, and it may choose Korrektur anyway, so it is latent.
I checked NS-14's worry: the other `SaleDto` fields with `null` don't reach a 500 (`?? ''` for plate, note, phone;
`Boolean()` for flags; `exceptionReason ?? ''` in `rules.ts:257`). One `Given()` helper is used everywhere.

**NC-11 Merkliste contact/update check outside the write: drop.** Both scenarios need a second request between
`carRow` and the update, which §0 rules out. `carRow` already 404s a car that isn't on the entry
(`wishes.service.ts:434-445`).

**NC-12 Two managers demote each other: drop.** Not reachable. Requests run one after the other (§0), and the
user and role are re-read on every request (AGENTS.md; `SessionAuth`). So the second manager is a salesman by the
time their request reaches `@Management()` and gets 403. Nobody can change their own role or lock, so the acting
manager always remains: zero management is impossible through the app.

**NC-13 Management may reprice any sale: change (low, S): fix AGENTS.md, not the code.** The code (`sales.service.ts:334`)
and the web agree on purpose (`SaleStatus.tsx:57-58`, "only its seller (or management) asks again"). Change the rule
text to "by its seller or management".

**NC-14 Error bodies and codes: keep (low, S).** Confirmed (`auth.controller.ts:43`; 400 "Fahrzeug nicht gefunden."
at `admin.controller.ts:279, 326`). The web reads `code`/`message` only (`web/src/lib/api.ts:24-28`), so changing them
is safe. Cosmetic.

**NC-15 Env not validated: change (low, S). Canonical for NS-10.** `APP_URL` is already required in `main.ts:8-11`
(https in production), and the mail transport refuses to start in production without `SMTP_HOST`
(`mail.config.ts:15-18`). `TRUST_PROXY=true` fails at startup in `proxy-addr`, with a confusing message but not
silently. What is left is `PORT`/`SMTP_PORT` → `NaN` and nicer messages: one small `validateEnv()` in `main.ts`.
`@nestjs/config` (NS-10's "fuller" fix) is not needed.

**NC-16 Missing indexes, whole-table reads: change (low, S).** The indexes on `sales(week_start, from_quota)`,
`(showroom_unit_id)`, `(customer_id)`, `(payout_id)` and `wish_contacts(wish_id)` are cheap and right (`schema.ts`
has only activity, session, magic-link and approval indexes). The "quadratic" spread in `customers.list`
(`customers.service.ts:71`) is quadratic per customer, and customers have a handful of sales each, so it is
negligible (use `push` while there). Low today.

**Test gaps section.** The note on `'unknown fields and bad values are rejected'` is right: `whitelist: true`
without `forbidNonWhitelisted` (`setup.ts:24`) strips them. Rename the test. The `Promise.all` suggestions would not
catch anything (§0).

## 2. NestJS structure (NS)

**NS-1 In-memory singletons across the split: keep (med, S).** Confirmed. `MailQuota` is injected by `MagicLinkMailer`
and `UsersService` (`auth/magic-link.mailer.ts:30`, `users/users.service.ts:88`), so a split that provides it twice
doubles the cap without a failing test. The same applies to the throttler storage. The `WriteLock` provider is only
needed if a second service has to share `exclusive()`. With NS-7 changed (below) it doesn't, so the queue can stay
in `SalesService`.

**NS-2: merged into NC-2.** "This is a bug risk today" is wrong (§0). Its smallest fix is the one to take.

**NS-3 @Management() test sees only AppModule's controllers: keep (high, S).** Confirmed:
`Reflect.getMetadata('controllers', AppModule)` (`test/api.test.ts:475`). `MANAGEMENT_ROUTES` (`:436-459`) lacks the four
document routes, which are only checked by hand (`:3801-3804`). This test is the safety net for "management only".
Fix it before task 7 (DiscoveryService or `ModulesContainer`).

**NS-4 Global guard order depends on scan order: keep (med, S).** Confirmed: the gate is an `APP_GUARD` inside
`DocumentsModule` (`documents/documents.module.ts:15`), and its position is held by a comment (`app.module.ts:78-79`).
It fails closed with a 500 (`approval-gate.guard.ts:43-46`), so getting the order wrong causes an outage, not a hole.
An `ApprovalGateModule` imported last, and `AllowedBeforeApproval` moved out of `documents/` (imported by
`auth/auth.controller.ts:5`), make the order explicit. Do it as part of task 7.

**NS-5 CustomersController closes a cycle: keep (med, S).** Confirmed (`customers/customers.controller.ts:24-28`
injects `SalesService` and `WishesService`, both of which inject `CustomersService`). Registering the controller in a
top-level module (or in `SalesModule`) avoids `forwardRef`. Needed only for task 7.

**NS-6 AdminController is fat: change (low, M).** The rules in the controller are real (`carValues`, `unitPlate`, the
van/Börse checks at `admin.controller.ts:90-143, 328-331`). Five controllers and four services is too much. Move the
car and showroom writes into one `CatalogAdminService` (or `CarsService` + `ShowroomService`), keep one or two
controllers, and leave settings and week where they are. Do it only with task 7.

**NS-7 Split payouts and removeCar off SalesService: change (low, S).** `payout`/`provision` are about 70 lines that share
`exclusive()`. Splitting them out forces the `WriteLock` provider, which is overhead for a lock that §0 makes
belt-and-braces. Keep payouts in `SalesService`. Move `removeCar` only if NS-6 is done.

**NS-8 UsersService profile read model: change (low, S).** The "re-implemented rule" is one comparison
(`users.service.ts:272-275` vs `documents.service.ts:33-38`) on a different query (history per user). Moving
`approvals()` to `DocumentsService.approvalsOf(userId)` is fine. A separate `ProfileService` only moves code.

**NS-9 Merkliste cascade written five times: keep (low, S).** Confirmed (`wishes.service.ts:361-364, 429-431`,
`wishes/fulfil.ts:60-62`, `customers.service.ts:121-126` and the merge). Plain functions avoid the cycle. This is the
kind of duplication that misses a new child table.

**NS-10: merged into NC-15.** Its claim that the `localhost:5173` fallback "can quietly put a wrong link in a
production invite mail" is wrong: `main.ts:8` refuses to start without `APP_URL`. The fallback is only reached in
tests.

**NS-11 ImagesController does work in the controller: drop.** It is small, and the split only moves code. Fold it
into NS-6 if that is done.

**NS-12 Stand-in rule spelled three times: keep (low, S).** Confirmed: `isStandIn` in `users.service.ts:63` and
`documents.service.ts:30`, and the address in `import/import-all.ts:43`. A one-file helper.

**NS-13 Locking deletes session rows directly: drop.** It is deliberate (same transaction, `users.service.ts:176`),
the store's contract tests cover the table, and `SessionAuth` re-checks `active` anyway. A helper adds an indirection
for one line.

**NS-14: merged into NC-10.**

## 3. React structure (RS)

**RS-1: merged into RC-1.**

**RS-2 Not-found detected by German strings: keep (low, S).** Confirmed (`Profile.tsx:44`, `DocumentView.tsx:29`,
`DocumentEdit.tsx:25`). `ApiError.status` exists (`lib/api.ts:7`), but `useApi` keeps only `e.message` (`:91`). Do it
in the same change as RC-1. `Profile.tsx:149` (`message.startsWith('IBAN')`) is the same pattern.

**RS-3: merged into RC-4.** The spec quote is half right. The spec asks for "a small shared cache **so the sidebar
badge and pages reload after changes**" (`ui-redesign-design.md:194-195`), and the version counter does exactly that.
Deduplication was not promised.

**RS-4 Sale form re-implements the approval rule: change (low, S).** The copy is two lines (`SalePanel.tsx:189-195`) and
already uses the shared `DISCOUNT_APPROVAL_FROM`. Calling the whole `checkSale` from the form would mean faking
`quotaLeft`, `inStock` and so on. Extract a small `needsApproval({ salePrice, listPrice, businessOnly, businessPrice,
isManagement })` in `rules.ts` that both `checkSale` and the form call, and share the licence message.

**RS-5 SaleForm chains state through closures: change (low, M).** Only step 1 is worth it (pure `basePrice` and
`newOrderHint` in `lib/`, testable), and only together with RS-4. The reducer and the component moves only move code.

**RS-6 CarEdit fills the form in an effect: keep (low, S). Canonical for RC-9.** Confirmed
(`CarEdit.tsx:120-141`). A shell plus `<CarForm key={car?.id ?? 'new'}>` removes the ref, the effect and the empty first
frame. Validation already stops an early submit (`:150-152`), so this is cosmetic plus cleanup.

**RS-7 Sale-status logic inside a component: keep (low, S).** Confirmed (`SaleStatus.tsx:46-108`). It is worth it
because NC-3 and NC-8 change exactly this logic, and a table test in `lib/saleStatus.ts` would have caught the stuck
van.

**RS-8: merged into RC-11.**

**RS-9 Sale predicates repeated; Sidebar and Freigaben may disagree: drop.** The disagreement can't happen: an
`approval = 'pending'` sale is always `reserved`/`onHold`, because `create` sets `waitingStatus` (`sales.service.ts:145`),
`setStatus` refuses to move a pending sale (`:247`), and `reprice` keeps the status. So `unpaid && pending`
(`Sidebar.tsx:161-162`) equals `pending` (`Approvals.tsx:18`). The rest is cosmetic.

**RS-10 Optimistic margins reconciled by an effect: drop.** The server stores the integer it got (`admin.controller.ts:231`),
so "the server rounds and the entry stays forever" doesn't happen. The proposed "clear after `act()`" would flash
the old value, because `refresh()` only starts the reload. `useOptimistic` needs a transition rework. The current
code works.

**RS-11 Props copied into state (WeeklyRow, MarkupDialog): keep (low, S).** Confirmed (`WeeklyRow.tsx:65`,
`MarkupDialog.tsx:21-23`). The "overwrites typing" case needs `car.quota` to change on the server while that row is
being edited, which is rare. It is cheap cleanup.

**RS-12 Sell's module cache is dead: change (low, S). Canonical for RC-16.** It is **not dead**. Leaving Verkaufen for
another page and coming back remounts `Sell` (it is its own route element, `main.tsx:36`), and `lastCatalog` then
avoids the "Lädt" flash (`Sell.tsx:44-48`). Only the comment ("separate routes … panel opens") is stale. Fix the
comment. Delete the cache only if RC-4 adds a shared cache. The role-change case (RC-16) is harmless: salesmen may
read the full catalogue anyway (`?all=1`, `admin.controller.ts:162`).

**RS-13 Customer pick and phone autofill duplicated: keep (low, S).** Confirmed (`SalePanel.tsx:139-143` vs
`WishDialog.tsx:114-117`). A small hook.

**RS-14 Pure helpers in `.tsx` files: keep (low, S).** Confirmed. `sellable`/`onRequest` (`CarCard.tsx`) encode the
Sondermodell/Börse/Lagerfahrzeug rules, and Node's type stripping can't load `.tsx`. Moving them and adding table
tests is worth it.

**RS-15: merged into RC-7.** Its reshaping into one `rows` array only moves code unless the API gets the atomic
endpoint.

**RS-16 Writes bypass useAct, no double-submit guard: drop. It contradicts RC's "already right", and RC is correct.**
`CarEdit` returns early while `saving` and disables the button (`CarEdit.tsx:152, 464, 473`), and `Profile` returns
while `busy` (`Profile.tsx:134`). React applies a discrete event's state before the next click, so the flags are
enough. An `onError` option on `useAct` is optional tidying.

**RS-17 Profile form keyed by five fields: keep (low, S).** Confirmed (`Profile.tsx:76-77`). `JSON.stringify(data.user)`
is a one-line fix.

**RS-18 Highlight effect without deps or cleanup: drop.** Intentional (comment at `SalesTable.tsx:44`), guarded by
`scrolled` so it acts once per id. A `setState` after unmount is a no-op in React 19.

## 4. React correctness (RC)

**RC-1 useApi returns the previous path's data: keep (med, S). Canonical (RS-1 merged).** Confirmed: one `data`/`error`
per hook, `loading && data === undefined` (`lib/api.ts:71-104`). `CustomerDetail` has no guard (`:21-28`).
Correction to the scenario: after a merge the stale record is the deleted #7, so its buttons get 404s rather than
hitting a live record. The real risk is any future `/kunden/A → /kunden/B` or `/team/1 → /team/2` link. Storing
`{ path, data, error }` fixes all pages and removes three guards.

**RC-2 Field errors not linked to inputs: keep (low, S).** Confirmed (`ui/fields.tsx:23`, a plain `<p>`, and the
description is removed when an error shows). Use `Field.Error` (with `match`) in `Wrapper`. Severity low: internal app,
but a one-file fix.

**RC-3 581 kB entry chunk: change (low, S).** The size is real (`web/dist/assets/index-CM8YQRKv.js`, 581,478 bytes).
Worth doing: lazy `Login`, and `Loading`/`ErrorState` in a tiny module. `AppLayout` itself needs Base UI `Dialog` for
the mobile menu (`AppLayout.tsx:1`), so expect less than the promised drop. The vendor chunk is optional. Check the
Vite 8 option name (Rolldown `advancedChunks`) against the Vite 8 docs before using it.

**RC-4 Every write refetches everything; no focus refetch: change (med, S for the first step). Canonical (RS-3 merged).**
Confirmed (`refresh()` at `lib/api.ts:63-67`, `useAct` `ui/overlays.tsx:171`, Sidebar's full `sales`/`merkliste` at
`Sidebar.tsx:160,166`). The valuable part is the stale-data half: a `visibilitychange` refetch, so Verkaufen doesn't
show old quotas and units while a customer waits. In-flight dedupe by `path`+`version` is about 20 lines. A full
`useSyncExternalStore` cache (RS-3, M) and `GET /api/badges` can wait. Do RC-10 first or together: more
revalidation makes it likelier.

**RC-5 Document editor loses unsaved work: keep (med, S).** Confirmed: no `useBlocker`/`beforeunload` anywhere in
`web/src` (grep). `createBrowserRouter` is a data router, so `useBlocker` is available. The NDA is long legal text.

**RC-6 Gate replaces the page mid-task: change (low, M).** Confirmed (`AppLayout.tsx:40-46` returns the gate instead of
the layout). It is rare: only when management publishes a new version during work. An overlay with the app `inert`
underneath still meets "the web shows only the approval screen". The cost is higher than S because the mounted page
keeps firing requests, and each 403 dispatches `APPROVAL_REQUIRED` again (`lib/api.ts:25`). They must be paused or
tolerated.

**RC-7 Merkliste save is several requests with no refresh on failure: keep (med, S). Canonical (RS-15 merged).**
Confirmed (`WishDialog.tsx:184-189`). `useAct` refreshes only on success (`overlays.tsx:169-175`). Smallest fix: refresh
in `useAct`'s `catch` too (good for every multi-step action). The atomic endpoint is the M follow-up.

**RC-8 Lazy pages load chunk-then-data: change (low, S).** The waterfall is real (`main.tsx:15-18`). Route `lazy` is a
mechanical change. Drop the `<Link prefetch="intent">` suggestion: `prefetch` on `Link` is a framework-mode feature
and does nothing in a `createBrowserRouter` data-mode app (the reviewer marked it "plausible"). Use a manual
`import()` on hover if wanted.

**RC-9: merged into RS-6** (its MarkupDialog/WeeklyRow part into RS-11).

**RC-10 Sale form keeps a vanished unit or old price: keep (low, S).** Confirmed by reading: `chosen` becomes `undefined`
(`SalePanel.tsx:156`) and `price` keeps the unit's VK (`:136`), so a regular car silently becomes a new order. Today it
needs a `refresh()` while the panel is open. Required before RC-4's focus refetch.

**RC-11 Countdowns only update on reload: keep (low, S). Canonical (RS-8 and RC-17 merged).** Confirmed: no clock on
Freigaben (`Approvals.tsx:166-167`) or `CustomerDetail`. Only `SalesOverview` ticks (`Sales.tsx:50-53`). A `useNow(60_000)`
hook. The "+48 h" on an expired one gets a clean 409 from `extend` (`sales.service.ts:302-311`), so nothing breaks.

**RC-12 Rabatt display vs the 10 % boundary: keep (low, S).** Confirmed: `discountPercent` rounds to one decimal
(`rules.ts:177-178`), while the rule compares exactly (`rules.ts:273`, `SalePanel.tsx:190`). 90,001 / 100,001 shows
"10 %" without needing approval. Show the "Freigabe nötig" hint from the same boolean.

**RC-13 "1.000" parsed as 1 %: drop.** Within the allowed 0–1,000 % (`Cars.tsx:351-358`), the only string where German
grouping matters is exactly "1.000" (a 1,000 % margin), which nobody types for a car margin. Values like "22.5" are
read correctly.

**RC-14 Overlapping confirm() leaks a promise: keep (low, S).** Confirmed (`overlays.tsx:64-71` overwrites `request`
without resolving it). Latent, but the fix is one line, and RC-5's blocker will add a second caller.

**RC-15 Conditionally mounted dialogs lose exit animation and focus: keep (low, S–M).** Plausible as described.
`ShowroomUnits` already shows the pattern. Prioritise the dialogs opened from a Popover (`SaleStatus.tsx:221-231`),
where the opener is gone.

**RC-16: merged into RS-12** ("dead" is wrong).

**RC-17 Dashboard re-renders all rows every minute: drop (merged into RC-11).** A few hundred rows once a minute is
not measurable jank. If `useNow` (RC-11) is scoped to the cells that need it, this goes away for free.

---

## 5. Duplicates (canonical id first)

| Canonical | Merged | Topic |
|---|---|---|
| NC-2 | NS-2 | Writers outside `exclusive()`; `removeUnit` check-then-delete |
| NC-10 | NS-14 | `@IsOptional()` lets `null` through; one `Given()` helper |
| NC-15 | NS-10 | Env read ad hoc / not validated |
| RC-1 | RS-1 | `useApi` keeps the previous path's data (RS-2 goes in the same change) |
| RC-4 | RS-3 | Refresh reloads everything; no dedupe; stale data |
| RC-7 | RS-15 | WishDialog multi-request save |
| RC-11 | RS-8, RC-17 | Countdowns / clock in render / one-minute tick |
| RS-6 | RC-9 | CarEdit form filled by an effect (RC-9's other two cases go to RS-11) |
| RS-12 | RC-16 | `lastCatalog` in Sell |

Related but separate: NC-3 and NC-8 change the status logic that RS-7 extracts. Do RS-7 with them. NS-4 and NS-1
are the preconditions of NS-5/NS-6 (task 7), and NS-3 comes before all of them.

## 6. Contradictions, and which side wins

1. **NC-2 / NS-2 ("confirmed race", "bug risk today") against the driver.** The code wins: the `file:` libSQL
   client is synchronous, so no request interleaves inside these paths (§0). The same goes for NC-6, NC-11 and NC-12,
   and for NC-1's in-process examples.
2. **RS-16 ("CarEdit and Profile don't guard double submit") vs RC "already right" ("guard on their own
   saving/busy flags").** RC is right (`CarEdit.tsx:152`, `Profile.tsx:134`, disabled buttons).
3. **RS-12 and RC-16 (both "dead code") vs the routes.** Both are wrong: the cache still serves the remount when
   coming back from another page. Only its comment is stale.
4. **NS-10 ("fallback can put a localhost link in a production invite") vs NC-15 ("tests build AppModule without
   main.ts, so the fallback applies there").** NC-15 is right: `main.ts:8` requires `APP_URL`.
5. **NC-2's fix (queue every writer, M) vs NS-2's (one conditional delete, S).** NS-2: the queue buys nothing (§0).
6. **RC-4 (add focus/interval refetch) vs RC-10 (revalidation drops a picked unit silently).** Both hold. Do RC-10
   first, or ship them together.
7. **NC-13 vs AGENTS.md.** Code and web agree with each other (management may reprice). Update the rule text, not
   the code.
8. **RS-3 ("the spec promised a cache") vs the spec.** The spec's stated purpose (badges and pages reload after
   changes) is met by the version counter. Dedup is an improvement, not a broken promise.

## 7. Doc citations that look wrong (RS cited from memory, plus two in NC/RC)

- RS header "[RR-data] …/navigating#fetchers": fetchers have their own page in the React Router docs (how-to
  "Using Fetchers"). The `navigating` page has no fetchers section as far as I know. Check before linking.
- RS-3 "[Hooks] section 'Fetching data with a custom hook'": I don't think react.dev's "Reusing Logic with Custom
  Hooks" has a section with that title. The `useData` example is in "You Might Not Need an Effect" › *Fetching data*.
- RS-2 "[Hooks] (a hook should return what callers need instead of making them parse text)": react.dev says no
  such thing. It is the reviewer's opinion presented as a citation.
- RS-4 "[Thinking] step 3, one source of truth for state and its rules": step 3 is "Find the minimal but complete
  representation of UI state". It is about state, not business rules, so it doesn't support the finding.
- RS-12 "[Pure] (no shared mutable module state)": "Keeping Components Pure" is about mutating during **render**.
  `lastCatalog` is written in an effect, so the citation doesn't apply.
- RC-8 `<Link prefetch="intent">`: framework mode only (see RC-8 above).
- RC-3 "Rolldown's `advancedChunks` in Vite 8": plausible but unverified. Check the Vite 8 build docs.
- NC-1 "`timeout: 5` (seconds)": the client's own type doc says milliseconds (see NC-1).

The react.dev section names "Resetting all state when a prop changes", "Adjusting some state when a prop changes",
"Updating state based on props or state" and "Subscribing to an external store" (You Might Not Need an Effect), and
the `useOptimistic`, `useBlocker` and Base UI Field/Dialog references, look right.

---

## 8. Table

| id | verdict | severity | effort | merged-into |
|---|---|---|---|---|
| NC-1 | change | med | S | |
| NC-2 | change | low | S | |
| NC-3 | keep | high | S | |
| NC-4 | keep | low | S | |
| NC-5 | keep | low | S | |
| NC-6 | drop | low | S | |
| NC-7 | keep | low | S | |
| NC-8 | change | low | S | |
| NC-9 | change | low | S | |
| NC-10 | keep | low | S | |
| NC-11 | drop | low | S | |
| NC-12 | drop | low | S | |
| NC-13 | change | low | S | (AGENTS.md text) |
| NC-14 | keep | low | S | |
| NC-15 | change | low | S | |
| NC-16 | change | low | S | |
| NS-1 | keep | med | S | |
| NS-2 | merged (change) | low | S | NC-2 |
| NS-3 | keep | high | S | |
| NS-4 | keep | med | S | |
| NS-5 | keep | med | S | |
| NS-6 | change | low | M | |
| NS-7 | change | low | S | |
| NS-8 | change | low | S | |
| NS-9 | keep | low | S | |
| NS-10 | merged (change) | low | S | NC-15 |
| NS-11 | drop | low | S | (NS-6 if done) |
| NS-12 | keep | low | S | |
| NS-13 | drop | low | S | |
| NS-14 | merged (keep) | low | S | NC-10 |
| RS-1 | merged (keep) | med | S | RC-1 |
| RS-2 | keep | low | S | (with RC-1) |
| RS-3 | merged (change) | med | S/M | RC-4 |
| RS-4 | change | low | S | |
| RS-5 | change | low | M | |
| RS-6 | keep | low | S | |
| RS-7 | keep | low | S | |
| RS-8 | merged (keep) | low | S | RC-11 |
| RS-9 | drop | low | S | |
| RS-10 | drop | low | S | |
| RS-11 | keep | low | S | |
| RS-12 | change | low | S | |
| RS-13 | keep | low | S | |
| RS-14 | keep | low | S | |
| RS-15 | merged (keep) | med | S | RC-7 |
| RS-16 | drop | low | S | |
| RS-17 | keep | low | S | |
| RS-18 | drop | low | S | |
| RC-1 | keep | med | S | |
| RC-2 | keep | low | S | |
| RC-3 | change | low | S | |
| RC-4 | change | med | S (dedupe + focus) / M (cache) | |
| RC-5 | keep | med | S | |
| RC-6 | change | low | M | |
| RC-7 | keep | med | S | |
| RC-8 | change | low | S | |
| RC-9 | merged (keep) | low | S | RS-6 (+ RS-11) |
| RC-10 | keep | low | S | |
| RC-11 | keep | low | S | |
| RC-12 | keep | low | S | |
| RC-13 | drop | low | S | |
| RC-14 | keep | low | S | |
| RC-15 | keep | low | S–M | |
| RC-16 | merged (change) | low | S | RS-12 |
| RC-17 | drop | low | S | RC-11 |

Counts over the 65 findings: keep 28, change 17, drop 11, merged into a canonical id 9.

**Top 8 kept by value:**
1. NC-3: a rejected van asked again without approval stays onHold, stuck in the UI and out of the pool.
2. NS-3: the @Management() route test misses `DocumentsController`, and task 7 would empty it.
3. RC-1 (+ RS-2): `useApi` shows the previous path's record; fix once in the hook.
4. NC-1: busy timeout (5000 **ms**) and WAL, so imports or backups don't 500 the live API.
5. RC-5: the document editor drops unsaved work on any navigation.
6. RC-7: a Merkliste save half-applies and leaves a stale baseline; refresh on failure in `useAct`.
7. NS-4 (+ NS-1): make the guard order and the single in-memory instances structural before splitting `AppModule`.
8. RC-4 (reduced) with RC-10: refetch on tab focus so quotas and units aren't stale while a customer waits, with the
   vanished-unit check first.
