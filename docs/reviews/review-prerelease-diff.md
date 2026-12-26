# Review: pre-release diff (tasks 1, 2, 3, 4, 7 part, 8, 10 part)

Worktree `agent-af363e3752fa81885`, uncommitted changes on top of `dccf07d`. Read-only review; nothing in the
source was edited.

## Checks run

| Command | Result |
| --- | --- |
| `npm run lint` | `Checked 166 files in 95ms. No fixes applied.` (exit 0) |
| `npx tsc -p web/tsconfig.json --noEmit` | no output, exit 0 |
| `npm test` | `tests 372 · suites 25 · pass 372 · fail 0 · cancelled 0 · skipped 0` (exit 0) |
| `npx drizzle-kit check` | `Everything's fine` |

The new tests ran: the onHold reprice tests, "a showroom unit sale is never set to paid, ordered or port", the
cross-process lock test ("a write waits while another process holds the write lock", about 500 ms), and
`test/load-state-web.test.ts`.

## Findings

No correctness bugs and no business-logic changes outside the stated scope. What is left is two open items from the
"Before release" list that are docs, not code, plus some nits.

### Important (docs, not code)

1. **The cut-over note from task 3 is missing.** `AGENTS.md` task 5 and `docs/deploy.md` don't say to run imports
   into the live database with the API stopped. The review asked for this note. The import CLIs open the database
   with no busy timeout (`src/import/import-cars.ts:96`, `import-boerse.ts:81`, `import-wishes.ts:227`,
   `import-images.ts:53`). So during a live import:
   - the import fails at once with `SQLITE_BUSY` whenever the API is writing;
   - an import transaction that runs longer than 5 s (`import-wishes.ts:144`) blocks the API's event loop for 5 s
     and then makes its writes answer 500.

   Fix: add one line to AGENTS.md task 5 and to deploy.md ("run the import with the API stopped").
   Optionally give the CLIs `timeout: 5000` too.
2. **The NC-13 rule text has not been changed.** It is listed under "Should" in "Before release". AGENTS.md still
   says "a new price is asked only by its seller". The code (`sales.service.ts` `reprice`, `own` undefined for
   management) and the web (`SaleStatus.tsx` `mayReprice`) still allow management too. Task 1's new test
   ("management asking again on a rejected van makes it paid") now depends on management being allowed. Change the
   rule text to "by its seller or management", as the review decided.

### Nits

3. `src/admin.controller.ts:214-233` (van guard). Only units without a paid-or-later sale block the change, so a car
   whose units are all sold can become a van. If management later deletes that sale, the unit is free again on a
   van. Impact is nil because `checkSale` refuses a unit on a van (`VAN_NO_UNIT`, `rules.ts:256`), but the catalogue
   may show a unit chip for it. This is acceptable as is. A stricter "any unit at all" check would block legitimate
   edits of cars with history.
4. `src/admin.controller.ts:235-247` checks only this week's `fromQuota` sales, as the review scoped it. Making a
   car with this week's quota sales into a van is not guarded. Vans "never count towards" the quota, so its quota
   sales stay odd. This is outside the stated scope; at most add a later task for it.
5. `web/src/pages/SaleStatus.tsx:94`. Only affects an older unit sale at `ordered`/`port`, which the import doesn't
   create because imported sales have no `showroomUnitId`. "Weiter" to `dealer` then opens the pickup dialog
   ("Vom Hafen abgeholt"), although the API records no pickup for units. This is cosmetic. Fix:
   `next === 'dealer' && !waiting && sale.showroomUnitId === null`.
6. `src/setup.ts:29`. `PRAGMA journal_mode = WAL` needs the database briefly to itself. If another process has the
   file open on the very first start (an import, or drizzle-kit studio), the pragma waits up to 5 s and then
   throws, so startup fails. That is clear enough and happens once. Optionally note it in deploy.md.
7. `docs/deploy.md` "Backups" already says to stop the service and copy all of `/app/data`, which includes `-wal`.
   With WAL, a hot copy of `benefactor.db` alone can miss recent commits. Add one sentence saying so, or point to
   `sqlite3 .backup` / `VACUUM INTO`. The comment in `setup.ts` says this, but operators read deploy.md.
8. `web/src/pages/Profile.tsx:148`. `message.startsWith('IBAN')` is still there; task 4 lists it next to the three
   not-found workarounds. Fixing it properly needs an API `code` on the IBAN error, which is an API change. Leave it
   for after release.
9. The 5000 ms busy wait is synchronous: while another process holds the lock, the whole API stalls for up to 5 s.
   The comment in `app.module.ts:39-42` says so. This is fine, because no transaction in `src/` awaits non-DB I/O
   (mail is sent outside transactions). If that ever changes, an in-process transaction plus a second write would
   freeze for 5 s and then fail, where before it failed at once.

## Checked and fine

- **`src/domain/rules.ts`**: the only change is a new export, `unitSaleStatus`. It is used by
  `SalesService.setStatus` and by `SaleStatus.tsx`. Nothing that already existed changed.
- **`src/activity/activity.service.ts`**: `log()` now awaits the new `entry()`, which builds the same insert. The
  behaviour is the same. `entry()` lets the payout and `removeCar` put their log line into the `db.batch()`. Trigger
  tests prove that a failing log line rolls back both actions.
- **Activity rules**:
  - every write still logs exactly one line;
  - reprice puts `, bezahlt` on its one line, inside the transaction;
  - the `editCar` 409s, the `removeUnit` 409 and the `shares: []` 400 log nothing.
  - `removeUnit` logs outside a transaction, as before (it has none).
- **Task 1**:
  - `pays = sale.status === 'onHold' && check.approval !== 'pending'` sets `paid` and `paidAt` exactly as `decide`
    does;
  - `reservedUntil` stays null for a van;
  - reserved sales are unchanged;
  - a pending re-ask keeps the van on hold.
  - The tests cover the seller (`none`), management (`approved`), the pool, and the van then moving to `ordered`.
- **Task 2**:
  - the test collects controllers from `ModulesContainer` and checks there are more than 8;
  - the exact-list `deepEqual` now includes the four `DocumentsController` routes, which carry `@Management()` at
    `documents.controller.ts:50/56/62/76`;
  - guards run before pipes, so `shares: []` from a salesman is still a 403.
- **Task 3**:
  - `timeout` is in milliseconds (`@libsql/core` api.d.ts:54);
  - the pool passes it to every connection it opens (`sqlite3.js:54, 138`);
  - WAL is set only when `protocol === 'file'`, so a remote libSQL URL is untouched;
  - it is set before `migrate`;
  - the Docker named volume `crm-data` on `/app/data`, owned by `node`, holds the `-wal` and `-shm` files;
  - `import-all` already deletes `-wal`, `-shm` and `-journal` when it rebuilds `probe.db`;
  - the dev drive Z: is local NTFS, so WAL works there;
  - the lock test uses a second process, so it would fail without the change.
- **Task 7 part**:
  - API refusal and web hiding match: both use `unitSaleStatus`, and the web keeps the current step of an older
    sale.
  - Reserved unit sale → `dealer` (paidStatus) still works, and `paidAt` is set.
  - Going back to `dealer` from `delivered` works.
  - `paid` is refused as well as ordered/port. That matches the challenger's NC-8 text, and a unit sale never
    legitimately sits at `paid`: `create` maps paid to `dealer`.
  - The import creates no unit sales.
  - There is no other web caller of `sales/:id/status`.
  - `create`'s start-status check (also NC-8) was left for later, as "Before release" says.
- **Task 8**:
  - The `editCar` guards fire only on a transition into van, or into Sondermodell/Börse.
  - `holdsCar` lets rejected and expired reservations through.
  - A Börse car with `van` ticked is correctly no van.
  - `removeUnit` uses `delete … where notExists(…) returning()` and returns 409 when no row is deleted, after the
    404 check.
  - `@ArrayMinSize(1)` turns `shares: []` into a 400 with a German message. The web always sends every seller.
- **Task 10 part**:
  - `MaxMoney` (100,000,000) is on every money DTO field: car EK and Gewerbepreis, unit EK (add and edit), sale price
    (create and reprice), payout pool and share amount, and the Merkliste budget (new and edit).
  - Quota is capped at `@Max(1_000)`.
  - The web inputs have no larger limits; the `max={1000}` attributes are percent/margin fields.
  - The imports write through Drizzle directly, with no DTOs, so the bounds can't refuse import data.
  - Money is in whole dollars (`moneyText(9400)` = "9.400 $").
  - Settings (`catalogMarkup`) and margins already had bounds.
- **Migration 0029**:
  - five `CREATE INDEX` statements and nothing else: no data change, no table rebuild;
  - the 0029 snapshot's `prevId` equals 0028's `id`;
  - comparing 0028 and 0029 shows no table differences apart from the five new indexes;
  - the journal entry is idx 29 and its `when` is later than 0028's;
  - `drizzle-kit check` is clean.

  There is no `IF NOT EXISTS`, which is standard for drizzle-kit and fine: the migrator applies each file once.
  Creating the indexes on a live database only takes a short write lock.
- **Task 4, `useApi`**:
  - `view()` hides data and errors that belong to another path;
  - a reload of the same path keeps the data, and a failed reload keeps it as well;
  - a `null` path gives `loading: false`, as before;
  - `ApiError.status` and `code` are kept.

  I went through every caller in `web/src`:
  - Most use a constant path (Sidebar, Sales, Approvals, Dashboard, Accounting, Team, Weekly, Merkliste, Boerse,
    Documents, Customers list, SalePanel, MergeDialog, WishDialog), so nothing changes for them.
  - **Sell.tsx**: the `lastCatalog` fallback still applies while `data` is undefined.
  - **AppLayout's gate**: the path is the same (`documents/open`), so data stays while it reloads. On an error the
    app shows, as before. On sign-out the layout unmounts.
  - **CustomerDetail, CustomerPanel, ApprovalOverview, Profile `Filtered`** (keyed by area): they now show Loading
    instead of the previous record, as intended.
  - **CarEdit**: switching between null and `catalog` behaves as before.
  - **Profile, DocumentView, DocumentEdit**: `errorStatus === 404` matches the API, which answers
    `NotFoundException` with exactly the texts that were compared before; a member viewing someone else's profile
    still gets a 403 and an ErrorState.
  - No German UI text changed.

## Verdict per task

| Task | Verdict |
| --- | --- |
| 1 reprice onHold → paid | ok |
| 2 @Management() test via ModulesContainer | ok |
| 3 busy timeout + WAL | code ok; needs fix: the cut-over / import note (finding 1) |
| 4 useApi per path, errorStatus | ok (finding 8 left for later) |
| 7 part: unit sales not paid/ordered/port, web hides | ok (nit 5) |
| 8 editCar guards, removeUnit, log in batch, ArrayMinSize | ok (nits 3, 4) |
| 10 part: @Max money and quota, indexes + 0029 | ok |
| NC-13 rule text (Before release, "Should") | not done (finding 2) |

---

# Round 2 (delta after the first review)

Changed: `src/catalog.service.ts` (`unsoldUnit`), `src/admin.controller.ts` (`editCar`), `src/sales.service.ts`
(`removeCar`), `test/api.test.ts`, `web/src/pages/CarEdit.tsx`, `web/src/pages/SaleStatus.tsx`, `docs/deploy.md`,
`AGENTS.md`. Read-only review again.

## Checks run

| Command | Result |
| --- | --- |
| `npm run lint` | `Checked 166 files in 101ms. No fixes applied.` (exit 0) |
| `npx tsc -p web/tsconfig.json --noEmit` | no output, exit 0 |
| `npm test` | `tests 373 · suites 25 · pass 373 · fail 0 · cancelled 0 · skipped 0` (exit 0) |

## Findings

### Important

R2-1. **"Delete it and create it new" brings back the same car** (`admin.controller.ts:178-195` `addCar`, with
AGENTS.md's new rule). `addCar` with the name of a removed car restores that row: same id, `removedAt: null`, the new
values, including any category. So "delete and create it new", which both the AGENTS.md rule and the 409 message
suggest, turns the existing car into a Sondermodell or Börse car after all. Its old sales stay on it, including this
week's quota orders. That is exactly the change the editCar 409 refuses.

Scenario:
1. A core car has two quota orders this week.
2. Management removes it (allowed once no unit is free).
3. Management creates "the same name" as `special`.
4. The car id is now a Sondermodell with this week's orders on it.

Fix options, for the user to decide:
- (a) Refuse a restore that changes the category into `special`/`exchange` (409, same message, but the advice has
  to be "use a new name").
- (b) Let a restore under a new unit category create a new row. Car names are unique, so this needs a rename of the
  removed row. More work.
- (c) Accept it and change the AGENTS.md text to say the restored car keeps its history.

(a) is a few lines in `addCar` plus one test.

R2-2. **A unit with a rejected or expired sale on it blocks `removeCar`, and the 409 advice can't be followed**
(`sales.service.ts:458-459`). `unsoldUnit` counts such a unit as unsold, which is the intent and is tested. But
`removeUnit` refuses it ("Aussteller gehört zu einem Verkauf."), and the catalogue marks it `removable: false`
(`catalog.service.ts:101`). So "Erst verkaufen oder entfernen" can only be met by selling the unit, or by
management deleting the stale sale (`DELETE /api/sales/:id`, only without a payout).

The state is consistent: the unit really is free and sellable. Only the message misleads. Suggested text: "Das
Fahrzeug hat noch freie Aussteller. Erst verkaufen oder entfernen (ein Aussteller mit abgelehntem oder abgelaufenem
Verkauf: den Verkauf löschen)." Or name the unit's Kennzeichen. No code change in the rule is needed.

### Nits

R2-3. **The van switch gets around the new category rule** (`admin.controller.ts:217-222`). The guard only looks at
`category`. Take an existing `special` car with `van: true`, which is a van, because the van flag overrides
`special`. Unticking "Van" makes it a Sondermodell (`unitOnly` becomes true) without a 409. CarEdit allows it too:
the category stays `special`, so it is in the options.

It is reachable only for cars created as special + van. The vans from migration 0018 got only the flag; their
category came from the sheet. It still contradicts AGENTS.md's "editing never changes a car into one".

Fix: also refuse when `unitOnly(values.category, van) && !unitOnly(old.category, old.van)`. That keeps the user's
decision (category change into special/exchange always 409) and closes the van path. Plus one test.

R2-4. **Dead code and a stale doc comment in `removeCar`** (`sales.service.ts:436-440, 465`). With the new guard,
every unit of the car has a sale that is not reserved or onHold. So the batch's
`delete(showroomUnits) … notInArray(usedUnits)` can no longer delete anything. The doc comment still says "its
showroom units that no sale refers to are deleted". The delete is harmless; either drop it, or keep it and fix the
comment.

R2-5. **Coverage that was given up** (all deliberate):
- The round-1 "quota sales this week" guard and its test are gone. The broader "never into special/exchange" rule
  replaces them; R2-1 is the remaining gap.
- `Nur Gewerbe` test, line ~3538: the "car turned into a Börse car drops Nur Gewerbe" path is now unreachable
  through edit. Creating an exchange car still forces `saleTo: 'all'`, and the 400 for `business` on exchange is
  still tested. Nothing lost that still matters.
- The removeCar trigger test no longer has a unit, so the rollback of the unit delete isn't checked. Moot because
  of R2-4.
- The adapted removeCar tests (lines 1614-1622, 1656-1661) now remove the unit first and assert the 409. They still
  check the soft delete, the week removal, the history and the restore.

## Checked and fine

- **`unsoldUnit` against its two call sites**: it matches both.
  - **editCar → van**: a unit with no sale, or only reserved/onHold ones (active, rejected or expired), blocks. A
    sold unit doesn't.
  - **removeCar**: it runs after the open-reservation check, so active reservations still get the old, more
    specific message; rejected and expired ones fall through to the "freie Aussteller" 409.
  - It runs on `this.db` inside `exclusive()`, as before.
- **removeCar's refusal logs nothing**: it throws before the batch, and the test checks `lastActivity('car.delete')`
  is unchanged.
- **editCar's new 409** runs before the update and logs nothing. Its order is fine:
  1. `carValues` 400;
  2. 404;
  3. the van guard;
  4. the category guard.

  Moving between quota categories, away from special/exchange, and keeping the category all still pass, and the
  tests cover each case.
- **CarEdit**:
  - New cars get all options.
  - An existing car gets the quota categories plus its own category if that is special or exchange, so the user can
    switch away and back before saving. That matches the API, which compares with the stored category.
  - `none` placeholder cars show the placeholder, offer only the quota categories (the API refuses none →
    special/exchange) and show the hint.
  - `car!` is safe: the render returns early when `!isNew && !car`.
  - Only the van and "nur Aussteller" hints take precedence over the new one.
- **`SaleStatus.tsx:94-95`**: the pickup dialog is skipped for unit sales, and `save('dealer')` goes straight to the
  API (round-1 nit 5 fixed).
- **`docs/deploy.md`**: the WAL backup sentence is correct (copy all of `/app/data` with the API stopped, or use
  `.backup`). Round-1 nit 7 fixed.
- **AGENTS.md wording against the code**:
  - "can't be removed (API 409), nor made a van" matches `unsoldUnit` at both call sites.
  - "editing never changes a car into one" matches for the category, but see R2-3 for the van switch.
  - "delete it and create it new" does not hold, see R2-1.
  - "new price only by its seller" was left unchanged on purpose. That is the user's decision; the code still
    allows management.
- **Still open from round 1**: the cut-over note "run imports with the API stopped" (round-1 finding 1). It is not
  in this delta: AGENTS.md task 5 and deploy.md "Moving the trial data" don't have it.

## Verdict (round 2)

| Item | Verdict |
| --- | --- |
| editCar: never into special/exchange | needs fix: R2-1 (restore path), and R2-3 (van switch, nit) |
| removeCar: 409 with a free unit | ok in logic; the message needs fixing (R2-2); dead delete and stale comment (R2-4) |
| `unsoldUnit` helper | ok |
| CarEdit category select | ok |
| SaleStatus pickup dialog | ok |
| deploy.md WAL sentence | ok |
| AGENTS.md new rules | needs fix: the "delete and create new" wording (R2-1) |
| Tests | ok: 373/373; the coverage given up was deliberate, gaps noted in R2-5 |

---

# Round 3 (delta after round 2)

Changed: `src/admin.controller.ts` (`becomesUnitOnly`, `addCar` restore, `editCar`), `src/sales.service.ts`
(`removeCar`), `test/api.test.ts`, `web/src/pages/CarEdit.tsx`, `AGENTS.md`. Read-only review.

## Checks run

| Command | Result |
| --- | --- |
| `npm run lint` | `Checked 166 files in 88ms. No fixes applied.` (exit 0) |
| `npx tsc -p web/tsconfig.json --noEmit` | no output, exit 0 |
| `npm test` | `tests 375 · suites 25 · pass 375 · fail 0 · cancelled 0 · skipped 0` (exit 0) |

## `becomesUnitOnly`: all combinations checked

Background: `unitOnly(c, van)` is true exactly for `exchange` (with or without van) or `special` without van.
`becomesUnitOnly(old, next)` is "category changes into special/exchange" OR "`unitOnly` goes from false to true".

| old → next | Result | Correct? |
| --- | --- | --- |
| core/upscale/top/none → special or exchange (van or not) | 409 (category clause) | yes (user decision; `none` is refused too) |
| special ↔ exchange | 409 | yes |
| special+van → special (Van unticked) | 409 (unitOnly clause) | yes (round-2 nit 3 closed) |
| special+van → core (Van unticked) | ok | yes, changing away |
| special → special+van | ok (a van now) | yes; the way back is then refused, which is consistent with "only away" |
| exchange ↔ exchange+van | ok (unitOnly both) | yes, a Börse van stays Börse |
| special/exchange → core etc. | ok | yes |
| any → same category and van | ok | yes |
| restore removed special as exchange, or exchange as special | 409 | yes, and tested |
| restore removed special+van without van | 409 | yes, and tested |
| restore without `van` in the body | uses the stored `van` (`values.van ?? existing.van`) | yes |

The import (`import:cars` moving `none` cars to special/exchange) writes to the database directly and is not
affected. That is expected before the cut-over; just note that the rule binds the API only.

## removeCar

- Only a unit with no sale at all blocks removal (`notExists(sales where showroomUnitId = unit)`). The
  open-reservation and onHold check before it is unchanged, so a running reservation on a unit still blocks.
- Units whose sales are all rejected or expired stay, with their sales.
- **Can a removed car be left with a free unit someone can sell? No.**
  - `create` and `reprice` look the car up through `catalog.entries()`, which lists only listed cars.
  - `create` answers 404, and `reprice` answers 409 "nicht mehr verfügbar".
  - No sale row is changed or deleted: the batch now has only `removedAt`, the week row and the log line.
  - If the car is restored, those units are free again. That is consistent: a rejected or expired sale holds
    nothing.
- The dead unit delete is gone and the doc comment fits (round-2 nit 4 closed).
- "Erst verkaufen oder entfernen" can now always be followed: a unit that blocks has no sale, so `removeUnit`
  accepts it. Round-2 finding 2 is closed.
- A refusal logs nothing, and the test checks it.

## The adapted older tests

- **"the van flag round-trips"**: now `core` instead of `special`. It still checks the create/edit round trip of
  `van`, that a PUT without `van` keeps the flag, the 400 for `'ja'`, and the catalogue field. The special+van
  untick is now tested separately ("unticking Van on a Sondermodell van is refused…").
- **"Nur Gewerbe … a car that is no van loses panelOption"**: it now sends `category: 'core'` with `van: false`. It
  still checks that `panelOption` drops when the car stops being a van.

Both still test what they did. The new tests cover:
- the restore matrix;
- the untick refusal, including the Börse van;
- removal with a rejected or an expired unit sale (the car goes; the unit and the sale stay);
- the refusal logging nothing.

## Findings

R3-1 (nit). **Restoring a removed car as a van ignores its leftover units** (`admin.controller.ts:196-209`).
`editCar` refuses "made a van while it has an unsold unit". The restore in `addCar` only checks
`becomesUnitOnly`. Since removeCar now leaves units of rejected or expired sales on the car, removing it and
creating it again with `van: true` gives a van with a free unit. Sales of it are still refused (`VAN_NO_UNIT` in
`checkSale`), but the catalogue shows the unit, and it contradicts the AGENTS.md rule "nor made a van while it has
an unsold unit". Fix: in the restore branch, apply the same check as `editCar`:
`orderOnly(next) && !orderOnly(existing) && await unsoldUnit(this.db, existing.id)` → 409. Plus one test.

R3-2 (nit). `web/src/pages/CarEdit.tsx`. `vanLocked` only changes the switch's hint; the switch itself can still be
unticked. The user then sees "Nur als Aussteller verkaufbar…" under Kategorie and gets the 409 on save. Optionally
disable the switch while `vanLocked && form.van`.

## AGENTS.md against the code

- "a new price is asked by its seller or management": matches `reprice` and `mayReprice`.
- "editing (category, or unticking Van) never makes a car one, and a removed car can't come back as one it wasn't
  (API 409; use a new car with its own name). Changing away is allowed.": matches `becomesUnitOnly` at both call
  sites and the 409 texts.
- "can't be removed while it has a unit no sale refers to (a unit of a rejected or expired sale stays with the
  sale)": matches `removeCar`.
- "nor made a van while it has an unsold unit": true for editing; the restore path is R3-1.
- Still not in AGENTS.md task 5 or deploy.md: the round-1 note "run imports into the live database with the API
  stopped".

## Verdict (round 3)

| Item | Verdict |
| --- | --- |
| `becomesUnitOnly` (editCar and restore) | ok, all combinations correct |
| editCar: unticking Van, new 409 text | ok |
| removeCar: only units without any sale block it; dead delete removed | ok, and no sale or sellable unit is broken |
| Adapted older tests | ok, they still test the same behaviour |
| CarEdit hints | ok (R3-2 optional) |
| AGENTS.md wording | ok, apart from the restore-as-van gap (R3-1) |
| Open from round 1 | the cut-over / import note is still missing |
