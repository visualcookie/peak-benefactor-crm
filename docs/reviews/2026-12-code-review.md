# Code review 2026-12: proposed refactoring tasks

Date: 2026-12-26, code at `dccf07d`. Plan: `docs/superpowers/plans/2026-12-26-code-review-challenge.md`.
This was a read-only review: no code was changed, and nothing was built or run.

Sources (scratch files, same folder): `review-nest-structure.md` (NS), `review-nest-correctness.md` (NC),
`review-react-structure.md` (RS), `review-react-correctness.md` (RC), and `review-challenge.md`. The challenge file
has the verdict for every finding (65 findings: 28 keep, 17 change, 11 drop, 9 merged as duplicates). This file
contains only the kept and changed findings, in the challenger's corrected form.

## One fact behind many verdicts

The API uses `@libsql/client` on a `file:` URL. Every statement runs synchronously in the native binding
(`node_modules/@libsql/client/lib-esm/sqlite3.js`, `executeStmt` with no await), so inside one Node process no
second request can run between a read and its write. The check-then-write "races" (NC-2/NS-2, NC-6, NC-11, NC-12)
therefore can't happen today, and putting every writer through the `exclusive()` queue would cost effort for no gain.
That changes if `DATABASE_URL` ever points at a remote libSQL/Turso server, or if a critical section starts to
await real I/O. The one real concurrency issue crosses processes (task 3).

## Tasks, ordered by value and risk

Each task is small enough for one implementer plus a review. Effort: S = hours, M = about a day.
"Keep" lists the AGENTS.md rules the change must not break.

### 1. A van stays stuck after a rejection and a new price (NC-3), S, high
`reprice` writes the new approval but never touches the status (`src/sales.service.ts:389-398`). When a rejected van
gets a new price that needs no Freigabe (or management sets it), the result is `approval: 'none'/'approved'` with
`status: 'onHold'`. Such a van shows no next step in the web (`web/src/pages/SaleStatus.tsx:66`), doesn't appear on
Freigaben, `decide` refuses it, and it never counts towards the pool.
Fix: when `sale.status === 'onHold'` and the new approval is not `pending`, set `status: 'paid'` and `paidAt`, the
same way `decide` does (`:285`). Add an API test for it.
Keep: van rules (always paid at the sale; onHold only while the Freigabe is pending; a rejection leaves it
onHold + rejected); pool rule; one activity line inside the transaction.

### 2. The @Management() test misses routes (NS-3), S, high, before task 7
`test/api.test.ts:475` reads `Reflect.getMetadata('controllers', AppModule)`, so it skips the four management routes
of `DocumentsController` (those are only checked by hand). Once `AppModule` is split (task 13), it would check almost
nothing.
Fix: collect the controllers through `DiscoveryService`/`ModulesContainer` and add the document routes to
`MANAGEMENT_ROUTES`.
Keep: "Management only" for the routes listed in AGENTS.md; Dokumente: only management creates, edits and deletes.

### 3. Imports and backups make live writes fail (NC-1), S, med
The busy timeout is 0 and SQLite uses its default rollback journal. While a second process holds a lock (an `import:*`
run against the live file, `drizzle-kit`, or a backup), every API write, and some reads, answer with a 500 at once.
Fix: `DrizzleModule.forRoot({ connection: { url, timeout: 5000 } })` (the value is in milliseconds), plus
`PRAGMA journal_mode=WAL` once. Test it with a second client that holds `BEGIN IMMEDIATE`; a `Promise.all` test
would pass either way.
Also add a note to the cut-over (AGENTS.md task 5): run the import into the live database with the API stopped.
Keep: Drizzle 0.x, no Prisma.

### 4. `useApi` shows the previous page's record (RC-1, RS-2), S, med
`web/src/lib/api.ts:71-104` keeps a single `data`/`error` across path changes, so `/kunden/A → /kunden/B` shows A
until B has loaded. Not-found is detected by comparing German error texts (`Profile.tsx:44`, `DocumentView.tsx:29`,
`DocumentEdit.tsx:25`, and `Profile.tsx:149` with `startsWith('IBAN')`).
Fix: store `{ path, data, error }` and treat data from another path as missing. Keep `ApiError.status` (and `code`)
in the hook's result and test `status === 404`. Then remove the three page-level workarounds.
Keep: German UI texts unchanged.

### 5. The document editor loses unsaved text (RC-5, RC-14), S, med
Nothing blocks navigation in `DocumentEdit` (no `useBlocker` or `beforeunload` anywhere in `web/src`). Add both.
When `confirm()` calls overlap, the first one's promise never resolves (`web/src/ui/overlays.tsx:64-71`); the
blocker would be the second caller, so resolve the old request with `false` first.
Keep: the Korrektur / Neue Fassung choice; approval only in the app.

### 6. A failed multi-step save leaves stale data (RC-7), S, med
A Merkliste save is several requests (`WishDialog.tsx:184-189`), and `useAct` refreshes only on success
(`overlays.tsx:169-175`). Refresh in its `catch` as well, which helps every multi-step action. A single atomic
Merkliste endpoint is an optional follow-up (M).
Keep: Merkliste rules (status, budget for Börse only, callback per car).

### 7. Status steps by kind of sale (NC-8, RS-7), S, low/med
A unit sale's timeline offers paid/ordered/port, and `create` accepts any status as the start.
Fix:
- Move the status logic out of the component (`SaleStatus.tsx:46-108`) into `web/src/lib/saleStatus.ts` (or into
  `src/domain/rules.ts`) with table tests; such a test would have caught task 1.
- In `create`, allow only `reserved`, `paid`, and `dealer` for a sale from a showroom unit (a van only `paid`).
  The web sends `dealer` for showroom units (`SalePanel.tsx:203`), so it must stay allowed.
- In `setStatus`, refuse `ordered` and `port` for showroom-unit sales, and hide those steps in the web. Stepping back
  stays allowed.
- Do this after task 1.

Keep: the status chain; vans: paid → ordered, no delivery date; Lagerfahrzeuge and Aussteller get no delivery date.

### 8. API rule guards (NC-7, NC-2/NS-2, NC-5, NC-4), S, low
- `editCar` returns 409 when a change would make a car that has showroom units into a van, or a car that has quota
  sales into a Sondermodell or Börse car (`admin.controller.ts:90-114`).
- `removeUnit`: put the `notExists(sales …)` check into the `delete … returning()` and answer 409 when no row is
  deleted, as `editUnit` already does (`:384-389`). This is cheap insurance; the race itself isn't reachable (see
  above).
- Write the activity line for a payout and for `removeCar` inside their batch (`sales.service.ts:448-453, 512-524`).
- `POST /api/payouts` with `shares: []` currently answers 500; add `@ArrayMinSize(1)`.

Keep: vans are never a showroom unit; Sondermodell and Börse are never ordered; every write logs one line, inside
the transaction.

### 9. Fresh data while a customer waits (RC-10, then RC-4 reduced, RC-11), S each, med
- RC-10 first: when a reload removes the picked showroom unit, the sale form must say so, not silently turn the sale
  into a new order at the unit's price (`SalePanel.tsx:136, 156`).
- RC-4: refetch on `visibilitychange`, and share in-flight requests by `path` + version (about 20 lines). A full
  cache or `GET /api/badges` is not needed now.
- RC-11 (with RS-8): a `useNow(60_000)` hook used only in the cells that show countdowns (Freigaben,
  CustomerDetail), which also replaces the Dashboard's minute tick.

Keep: reservation 48 h; an expired reservation frees the car; only management extends one.

### 10. API validation and housekeeping (NC-9, NC-10/NS-14, NC-14, NC-15/NS-10, NC-16), S, low
- `@Max` on the money fields (for example 100,000,000) and on quota.
- One `Given()` helper instead of `@IsOptional()` where `null` must be refused: `newVersion: null` is saved as a
  Korrektur today, and `customerId: null` answers 404.
- Same error body everywhere (`{ message, code? }`); answer 404, not 400, for "Fahrzeug nicht gefunden."
  (`admin.controller.ts:279, 326`).
- A small `validateEnv()` in `main.ts` (`PORT`, `SMTP_PORT` as numbers; clear messages). `@nestjs/config` is not
  needed.
- Indexes on `sales(week_start, from_quota)`, `(showroom_unit_id)`, `(customer_id)`, `(payout_id)` and
  `wish_contacts(wish_id)`, through a drizzle-kit migration.
- Rename the test "unknown fields and bad values are rejected": unknown fields are stripped, not rejected.

Keep: ESM `.js` imports; migrations generated by drizzle-kit.

### 11. Business rules out of `.tsx` files (RS-4, RC-12, RS-14, RS-5 step 1), S, low
- A `needsApproval(...)` in `src/domain/rules.ts`, called by both `checkSale` and the sale form
  (`SalePanel.tsx:189-195`), plus a shared licence message.
- The "Freigabe nötig" hint follows the same boolean, so a price that shows 10 % but stays under it (for example
  90,001 / 100,001) doesn't contradict the hint.
- Move `sellable` / `onRequest` (`CarCard.tsx`), `basePrice` and `newOrderHint` into `web/src/lib/` with table tests
  (Node's type stripping can't load `.tsx`).

Keep: a discount of 10 % or more needs approval; selling a unit needs none; the Sondermodell, Börse and
Lagerfahrzeug rules.

### 12. Before the module split (NS-4, NS-1), S, med
- An `ApprovalGateModule` imported last, so the guard order no longer depends on a comment
  (`app.module.ts:78-79`). Move `AllowedBeforeApproval` out of `documents/`.
- `MailQuota` and the throttler storage provided exactly once, with a test that fails if they're provided twice.
- No `WriteLock` provider: payouts stay in `SalesService` (NS-7 changed).

Keep: `DocumentsModule` after `AuthenticationModule`; the gate's 403 `approval_required` and its exceptions.

### 13. AGENTS.md task 7: split `AppModule` (NS-5, NS-6 reduced, NS-8, NS-9, NS-12), M
After tasks 2 and 12. Follow the "Proposed module map (task 7)" in `review-nest-structure.md`, with the challenger's
cuts:
- `CustomersController` goes into a small top-level module, which removes the cycle
  `CustomersController → Sales/WishesService → CustomersService`.
- Car and showroom writes move from `AdminController` into one service (or `CarsService` + `ShowroomService`), with
  one or two controllers; settings and week stay where they are. `removeCar` moves along.
- Make `approvalsOf(userId)` a method of `DocumentsService`; no separate `ProfileService`.
- One helper for the Merkliste cascade delete, which is written five times today (NS-9), and one helper for the
  stand-in account rule, written three times (NS-12). Both can also be done before the split.

Keep: every AGENTS.md rule (behaviour must not change); `npm test` green before and after.

### 14. Form state cleanup (RS-6/RC-9, RS-11, RS-17, RS-13, RS-12 comment), S, low
- `CarEdit` as a shell plus `<CarForm key=…>`, without the effect and the ref (`CarEdit.tsx:120-141`).
- `WeeklyRow` and `MarkupDialog` stop copying props into state.
- The Profile form gets its key from `JSON.stringify(data.user)`.
- One hook for picking a customer and filling in the phone (`SalePanel.tsx:139-143`, `WishDialog.tsx:114-117`).
- Fix the stale comment on `lastCatalog` in `Sell.tsx`; the cache itself is still used.

### 15. Accessibility (RC-2, RC-15), S–M, low
- Base UI `Field.Error` in `ui/fields.tsx`'s `Wrapper`, so errors are linked to their inputs.
- Keep dialogs mounted and control them with `open`, starting with the ones opened from a Popover
  (`SaleStatus.tsx:221-231`), so focus returns and the exit animation plays.

### 16. Main chunk and loading (RC-3, RC-8), S, low
- Lazy-load `Login`; move `Loading` and `ErrorState` into their own small module, so the app shell stops pulling in
  the form fields and `display.tsx`. Expect less than the reviewer's estimate, because `AppLayout` needs the Base UI
  `Dialog` anyway.
- Use the routes' `lazy` option, so the code and the data load at the same time.
- Check the Vite 8 option name for a vendor chunk before using it. `<Link prefetch>` only works in framework mode.

### 17. Optional: the approval gate as an overlay (RC-6), M, low
The gate replaces the page, so a half-filled form is lost; this only happens when management publishes a new
version while someone is working. An overlay with `inert` underneath would still show only the approval screen.
The mounted page keeps sending requests that answer 403, and each one triggers the gate again; that needs handling.

## Before release (added 2026-12-26)
After release, any change to how data is stored or how the rules work needs a migration, tested against a backup of
the live database. So, before release, do the tasks that stop wrong rows from being written or that touch the
schema. Web-only and structural tasks can follow later.

- **Must:** 1, 2, 3.
- **Should, all S, no schema change except the indexes:**
  - 7, only the part that refuses `ordered`/`port` for showroom-unit sales and hides those steps.
  - 8, all four points.
  - 10, only `@Max` on the money fields and the indexes (an additive migration, cheapest now).
  - The NC-13 rule text.
- **Recommended, web only, also safe later:** 4.
- **After release (no data impact):** 5, 6, 9, 11, 14, 15, 16, 17. Do 13 (the module split) only after release;
  it changes no behaviour, and right before release it carries regression risk for no user-facing gain.

## Decisions for you
1. **NC-13**: the code and the web let management ask a new price on any sale, while AGENTS.md says "only its
   seller". The challenger suggests updating the rule text ("by its seller or management"), not the code.
2. **Scratch files**: keep the five review files under `docs/reviews/` or delete them.
3. Which tasks to run, and in what order (tasks 1–3 are the ones with real impact today).

## Not worth doing (dropped)
NC-6, NC-11, NC-12 (they can't happen, see above); NS-11, NS-13 (a split only moves code); RS-9 (Sidebar and
Freigaben can't disagree); RS-10 (the margin effect works); RS-16 (double submit is already guarded); RS-18
(intentional); RC-13 ("1.000" as a margin isn't realistic); RC-17 (covered by task 9); RS-3's full shared cache for
now. Splitting `rules.ts`, `import-all.ts`, `wishes.service.ts` or the sale lifecycle in `SalesService` wouldn't
pay off either (see "Do not split" in `review-nest-structure.md` and `review-react-structure.md`). The challenger
also corrected several doc citations (§7 of `review-challenge.md`); check them before quoting them in a task.
