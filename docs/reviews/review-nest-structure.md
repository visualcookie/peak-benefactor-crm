# Review: NestJS structure (modules, DI, controllers, AppModule split)

Reviewed 2026-12-26, read-only. Nest 12.7.6. Basis: `AGENTS.md`, the design spec, `.agents/skills/nestjs` and
`.agents/skills/nestjs-best-practices` (rules `arch-*`, `di-*`, `devops-use-config-module`), https://docs.nestjs.com/modules.
Nothing was built, run or changed.

## Summary

The code is in better shape than its file sizes suggest. Services hold the rules, `@CurrentUser()`/`@Management()` are
used consistently, transactions and activity logging follow one pattern, and nothing uses `forwardRef`. Three things
make AGENTS.md task 7 (split `AppModule`) risky, though:

1. Three pieces of state live **in memory and must stay single instances**: the sales write queue, `MailQuota` and
   the throttler storage. Provide one of them in two modules and the protection breaks without any test failing.
2. The **global guard order** (throttler, then authentication, then approval gate) depends on the order Nest scans
   the modules. One wrong `imports` entry moves the gate.
3. The **@Management() route test** only reads `AppModule`'s own `controllers`. It already skips `DocumentsController`,
   and it has to be fixed before the split.

Fix those three first (NS-1 to NS-4). After that the split is mechanical. One cycle has to be broken on the way
(NS-5, `CustomersController`).

## Findings (ranked by value)

### NS-1 In-memory singletons must stay single across the split
- **Where:** `src/sales.service.ts:57,74-79` (`queue` / `exclusive`), `src/mail/mail-quota.ts:11-15` (daily counter),
  `src/app.module.ts:40,104` (ThrottlerModule storage + guard).
- **What:** `exclusive()` serialises the money-relevant writes, but only within one `SalesService` instance.
  `MailQuota` counts mails per instance. Today they are safe only because everything sits in one module.
- **Why it matters:** in a split it is natural to provide `MailQuota` in both an `AuthModule` (for `MagicLinkMailer`)
  and a `UsersModule` (for invites). The result is two counters and twice the mail cap. The same goes for a payouts
  service with its own queue: payouts and status changes would no longer be serialised, so the pool check
  (`payout`, `sales.service.ts:499`) could race. No test would fail.
- **Fix:** move the queue into an injectable `WriteLock` (`src/common/write-lock.ts`, `run<T>(work)`), provided and
  exported by one `WriteLockModule`. Give `MailQuota` a home in one `AppMailModule` (`src/mail/mail.module.ts`) that
  exports it. Never list either class in `providers` anywhere else. Keep `ThrottlerModule.forRoot` and its
  `APP_GUARD` in `AppModule`.
- **Effort:** S. **Docs:** https://docs.nestjs.com/modules#shared-modules, skill `arch-module-sharing`.

### NS-2 Admin writes bypass the write lock; `removeUnit` can delete a unit a sale just took
- **Where:** `src/admin.controller.ts:400-419` (`removeUnit`: select sale at 409, delete at 411). Also `addUnit`
  318-343, `setWeekly` 267-296, `editUnit` 349-397.
- **What:** `SalesService.create` reads the catalogue (free units) and then inserts inside `exclusive()`. The admin
  writes run outside that queue. `removeUnit` checks "no sale refers to it" and deletes in a second statement. A sale
  inserted in between ends up pointing at a deleted unit: the code says the connection does not enforce the cascades
  or keys. `editUnit` already guards its write with `notExists` (384-389); `removeUnit` does not.
- **Why it matters:** a dangling `sales.showroomUnitId` breaks the "unit keeps what the sale was made with" rule and
  the catalogue joins. This is a bug risk today, not only after the split.
- **Fix:** smallest: add the same `notExists(sales where showroomUnitId = id)` condition to the `delete` with
  `.returning()`, and answer 409 when nothing was deleted. Better, together with NS-1 and NS-6: run the unit and week
  writes through `WriteLock`.
- **Effort:** S. **Docs:** skill `db-use-transactions`; https://docs.nestjs.com/providers.

### NS-3 The @Management() route test sees only AppModule's own controllers
- **Where:** `test/api.test.ts:475` (`Reflect.getMetadata('controllers', AppModule)`), list at 436-459.
- **What:** the "exact list" check walks `AppModule`'s `controllers` metadata only. `DocumentsController` lives in
  `DocumentsModule`, so its four management routes (POST/PUT/DELETE `/api/documents...`, GET `:id/approvals`) are
  not in the exact list. They are checked one by one at 3801-3804, but a new document route without `@Management()`
  would slip through. After task 7 `AppModule` has almost no controllers, so the test would fail for the wrong reason
  or, if someone "fixes" the list, check nothing.
- **Why it matters:** this test is the safety net for the "management only" rules in AGENTS.md, and the split
  depends on it.
- **Fix:** list the controllers from the running app with `app.get(DiscoveryService).getControllers()`, or from
  `app.get(ModulesContainer)`, and add the four document routes to `MANAGEMENT_ROUTES`. Do this before any module
  moves.
- **Effort:** S. **Docs:** https://docs.nestjs.com/fundamentals/discovery-service.

### NS-4 Global guard order depends on module scan order: make it structural
- **Where:** `src/documents/documents.module.ts:15` (APP_GUARD in a feature module), `src/app.module.ts:79` (import
  position), `src/documents/approval-gate.guard.ts:23-28`, `src/auth/auth.controller.ts:5` (auth imports a decorator
  from `documents/`).
- **What:** Nest applies `APP_GUARD`s in the order it registers the modules. It scans depth first: `AppModule`'s own
  providers (ThrottlerGuard) come first, then each import in order. That gives the order throttler, then
  authentication, then approval gate. Today `DocumentsModule` is imported only by `AppModule`. After the split,
  `UsersModule` wants `DocumentsService` (profile approvals, NS-8). If any module listed before
  `AuthenticationModule` imports `DocumentsModule`, the gate is registered first. It then fails closed (500 on every
  route): safe, but an outage.
- **Why it matters:** this is the one import-order constraint in the app, and it is invisible in the module
  definitions themselves.
- **Fix:** `DocumentsModule` keeps only `DocumentsController` and `DocumentsService` (exported) and drops its
  `APP_GUARD`. A new `ApprovalGateModule` (`imports: [DocumentsModule]`,
  `providers: [{ provide: APP_GUARD, useClass: ApprovalGateGuard }]`) goes **last** in `AppModule.imports`, with a
  comment. Then any module may import `DocumentsModule` safely. Move `AllowedBeforeApproval` to
  `src/auth/allowed-before-approval.ts`, so `auth/` no longer imports from `documents/`. Keep the fail-closed check
  and `test/approval-gate.test.ts`.
- **Effort:** S. **Docs:** https://docs.nestjs.com/guards#binding-guards, https://docs.nestjs.com/modules.

### NS-5 `CustomersController` closes a dependency cycle
- **Where:** `src/customers/customers.controller.ts:24-28,35-43` (it injects `SalesService` and `WishesService`).
  `SalesService` (`sales.service.ts:62-63`) and `WishesService` (`wishes.service.ts:118`) inject `CustomersService`.
- **What:** a `CustomersModule` with both the service and this controller has to import `SalesModule` and
  `WishesModule`, and both of those import `CustomersModule`. That is a cycle, so `forwardRef` would be needed.
- **Why it matters:** circular modules are the most common cause of startup crashes ("can't resolve dependencies",
  `undefined` at import time with ESM).
- **Fix:** `CustomersModule` provides and exports `CustomersService` and has **no controller**. `CustomersController`
  is registered in a small top-level `CustomerFileModule`, which imports `CustomersModule`, `SalesModule` and
  `WishesModule` and is imported by `AppModule` only. The API stays as it is.
- **Effort:** S. **Docs:** https://docs.nestjs.com/fundamentals/circular-dependency, skill `arch-avoid-circular-deps`.

### NS-6 `AdminController` is a fat controller with five areas
- **Where:** `src/admin.controller.ts` (420 lines): catalog reads 159-169, cars 171-250, settings 252-264, week
  266-316, showroom 318-419. Rules sit in the controller: `carValues` 90-114 (Börse never "Nur Gewerbe", panel only
  for vans), `unitPlate` 138-143, "vans never a unit" 328, "Börse unit needs a margin" 331/364, unit-only week check
  281.
- **What:** about 250 lines of Drizzle queries and business rules sit in a controller. `removeCar` sits in
  `SalesService` (`sales.service.ts:429-455`) only because that is where the lock lives.
- **Why it matters:** the rules cannot be reached from anything but HTTP (an import or setup wizard would duplicate
  them). The write lock cannot be applied (NS-2). One file mixes five permission surfaces, which costs reviewing
  effort on every change.
- **Fix (split along routes; paths unchanged):**
  - `CatalogController`: `GET catalog`, `GET boerse` (thin, on `CatalogService`).
  - `CarsController` + `CarsService`: `POST/PUT/PATCH/DELETE cars`, with `carValues` and the removed-car restore.
    `removeCar` moves here from `SalesService`, using `WriteLock`.
  - `WeekController` + `WeekService`: `PUT/DELETE weekly/:carId`.
  - `ShowroomController` + `ShowroomService`: `POST/PATCH/DELETE showroom`, with `unitPlate`.
  - `SettingsController`: `GET/PUT settings` on the existing `SettingsService`.
  - DTOs stay next to their controller.
- **Effort:** M. **Docs:** https://docs.nestjs.com/controllers, https://docs.nestjs.com/providers, skill
  `arch-single-responsibility`.

### NS-7 `SalesService`: split off payouts and car removal, keep the sale lifecycle together
- **Where:** `src/sales.service.ts:457-526` (`openSales`, `provision`, `payout`), 429-455 (`removeCar`).
- **What:** the pool and payout (Buchhaltung) is a separate concern with its own routes (`/provision`, `/payouts`)
  and reads `users` and `payouts`. Car removal is catalogue work (NS-6).
- **Why it matters:** about 140 of the 527 lines leave. What remains is one aggregate (create, status, decide,
  extend, reprice, remove) sharing `checkSale`, `exclusive` and the same invariants.
- **Fix:** add `PayoutsService` and `PayoutsController` in `SalesModule`, both using `WriteLock` (NS-1), so a payout
  is still serialised against status changes. Move `removeCar` to `CarsService`. Do **not** split the lifecycle
  methods further.
- **Effort:** M. **Docs:** skill `arch-single-responsibility`.

### NS-8 `UsersService`: separate the profile read model
- **Where:** `src/users/users.service.ts:225-352` (`access`, `profile`, `approvals`, `activities`, `page`,
  `figures`). These read `sales`, `wishContacts`, `wishes`, `payoutShares`, `activities`, `documents` and
  `documentApprovals`.
- **What:** member management (list, invite, update, own profile; about 200 lines) and a cross-feature reporting read
  model share one class. `approvals()` (256-275) re-implements the "current approval" rule that `DocumentsService`
  owns (`documents.service.ts:33-38`).
- **Why it matters:** a change to the approval-versioning rule needs edits in two services. The figures queries
  touch four feature areas' tables.
- **Fix:** add `ProfileService` (`src/users/profile.service.ts`, same `UsersModule`; the controller routes
  `users/:id/profile` and `users/:id/activities` go to it). Move the approvals query to `DocumentsService` as
  `approvalsOf(userId)` and import `DocumentsModule` (safe after NS-4).
- **Effort:** S-M. **Docs:** skill `arch-single-responsibility`, https://docs.nestjs.com/modules#shared-modules.

### NS-9 Merkliste cascade delete is written five times
- **Where:** `src/wishes/wishes.service.ts:361-364` (remove), 401-405 (removeCar), 423-431 (fulfil);
  `src/wishes/fulfil.ts:43-63`; `src/customers/customers.service.ts:120-131` (remove) and 139-192 (merge, wish
  rows).
- **What:** "contacts first, then cars, then the entry, because the connection does not enforce the cascade" is
  repeated. `CustomersService` writes the Merkliste tables directly. It cannot call `WishesService`, because that
  would create a Customers-Wishes cycle.
- **Why it matters:** if a child table is added (for example wish attachments), one of the five places will be
  missed.
- **Fix:** add plain functions in `src/wishes/wish-rows.ts`: `deleteWishEntry(tx, wishId)` and
  `deleteWishEntriesOf(tx, customerId)`. They are not Nest providers, so there is no module dependency and no cycle.
  `CustomersService` and `WishesService` both call them. Leave the merge logic where it is.
- **Effort:** S. **Docs:** skill `arch-avoid-circular-deps` (option 1: extract shared logic).

### NS-10 Configuration is read from `process.env` in many places, partly at import time
- **Where:** `src/app.module.ts:38` (`DATABASE_URL`, read when the decorator runs, that is at import),
  `src/app.module.ts:62`, `src/main.ts:8-11`, `src/users/invite.mail.ts:11` (APP_URL parsed three times, with two
  different fallbacks), `src/mail/mail-quota.ts:11`, `src/mail/mail.config.ts`, `src/setup.ts` (TRUST_PROXY).
- **What:** there is no `ConfigModule` or validated schema. The tests have to set env *before* importing `dist/`
  (`test/api.test.ts:150-161`) because of the import-time read.
- **Why it matters:** a wrong or missing variable surfaces at first use, not at startup. A fallback
  (`http://localhost:5173`) can quietly put a wrong link in a production invite mail. The installation wizard
  (recent commit "Design: install wizard") will need this in one place.
- **Fix:** smallest: one `src/config.ts` with `appUrl()`, `databaseUrl()` etc., validated once in `main.ts`, and
  `DrizzleModule.forRootAsync`. Fuller: `@nestjs/config` with a schema. Keep the "settings are env variables" rule
  from the design.
- **Effort:** M. **Docs:** https://docs.nestjs.com/techniques/configuration, skill `devops-use-config-module`.

### NS-11 `ImagesController` does data and file work in the controller
- **Where:** `src/images/images.controller.ts` (car lookup, `cars.image` update, file write and delete, activity
  log).
- **What:** small, but it is the same pattern as NS-6. It also imports `listed` and `imageUrl` from
  `catalog.service.ts`.
- **Fix:** move it into `CatalogModule` with a `CarImagesService` (or methods on `CarsService`). Keep the middleware
  in `setup.ts` as it is.
- **Effort:** S. **Docs:** https://docs.nestjs.com/controllers.

### NS-12 The stand-in account rule is spelled three times
- **Where:** `src/users/users.service.ts:63`, `src/documents/documents.service.ts:30`, `src/import/import-all.ts:43`.
- **What:** "`@benefactor.invalid` is the former-sellers account" is a rule that two feature modules and the import
  repeat.
- **Fix:** one `isStandIn` and `FORMER_ACCOUNT` in `src/auth/stand-in.ts` (or `domain/rules.ts`), imported by all
  three.
- **Effort:** S. **Docs:** skill `arch-module-sharing`.

### NS-13 Locking a user deletes the auth package's session rows directly
- **Where:** `src/users/users.service.ts:176` (`tx.delete(sessions)`), compare
  `src/auth/drizzle-authentication.store.ts:129-131` (`deleteUserSessions`).
- **What:** `UsersModule` writes a table owned by the auth store. This is deliberate: it happens in the same
  transaction as the lock. The table is not part of `users/`, though.
- **Why it matters:** if the session schema changes (contract tests in `test/auth-store.test.ts`), the second writer
  is easy to miss. Low risk, because `SessionAuth` re-checks `active` on every request anyway.
- **Fix:** keep it in the transaction, but route it through one exported helper
  (`deleteUserSessions(tx, userId)` in `src/auth/`) and use it from both places.
- **Effort:** S. **Docs:** https://docs.nestjs.com/modules.

### NS-14 Small validation helpers are duplicated across controllers
- **Where:** `given`/`set` in `src/wishes/wishes.controller.ts:30-33`, `src/customers/customers.controller.ts:10`,
  `src/users/users.controller.ts:8`, and inline `ValidateIf((_, v) => v !== undefined)` across
  `admin.controller.ts`.
- **What:** this is the "optional but not null" pattern the Nest skill warns about (`@IsOptional()` lets `null`
  through). `sales.controller.ts` still uses `@IsOptional()` for `customerId`, `plate`, `note`, `businessPrice` and
  more (lines 24-37), so `null` passes the validation pipe there.
- **Fix:** add `src/common/validation.ts` exporting `Given = () => ValidateIf(...)`, and use it everywhere,
  `SaleDto` included. Check that `null` for those `SaleDto` fields cannot reach a 500 (the service uses `??` in most
  places).
- **Effort:** S. **Docs:** skill `nestjs` ("`@IsOptional()` lets `null` through"), https://docs.nestjs.com/techniques/validation.

## Do not split (or splitting only moves code)

- **`src/domain/rules.ts` (398 lines).** Pure functions and constants, shared with the web, covered by
  `test/rules.test.ts`. Never turn it into a Nest provider: the web imports it. Splitting it into files by topic
  only moves code and adds import churn on both sides. Revisit at about 600 lines.
- **`src/import/import-all.ts` (572 lines).** A linear CLI with numbered steps, run rarely, outside Nest. Splitting
  it only moves code. When the live cut-over is written, extract the sales step (285-399) then, not now. The manual
  `new CatalogService(db, new SettingsService(db))` (438) is fine. Keep `CatalogService` free of further
  dependencies, or give the import a pure `catalogEntries(db, markup, week)` function if it gains one.
- **`src/wishes/wishes.service.ts` (561 lines).** About 110 lines are API interfaces. The rest is one aggregate
  (entry, cars, contacts) with one transaction style. A read/write split would only move code. Optional:
  interfaces to `wishes.types.ts`. Do NS-9.
- **The `SalesService` lifecycle** (create, setStatus, decide, extend, reprice, remove). It shares `checkSale`, the
  lock and the status invariants; keep it in one class after NS-7.
- **`CustomersService` (223 lines)** and **`DocumentsService` (301 lines).** Each is focused; leave them.
- **No repository layer.** Drizzle queries in services are close to SQL and tested end-to-end on a temporary
  database. A repository per table (skill `arch-use-repository-pattern`) would add a layer without a gain here.
- **No event emitter.** `SalesService.create` must fulfil the Merkliste in the *same transaction*
  (`wishes.fulfil(..., tx)`). Events (skill `arch-use-events`) would break that atomicity.
- **No `@Global()` modules of our own.** Packages already make Drizzle, Mailer and Authentication global. Keep our
  dependencies visible in `imports`.
- **DTOs stay next to their controllers.** At this size a `dto/` folder per feature adds navigation, not clarity.
- **Health.** `HealthController` with `select 1` is enough; `@nestjs/terminus` would add nothing for one database.

## Proposed module map (task 7)

| Module | Controllers | Providers | Exports | Imports |
|---|---|---|---|---|
| `AppModule` (root) | `HealthController` | `APP_GUARD` ThrottlerGuard (**must stay here: first guard**) | - | DrizzleModule.forRoot, ThrottlerModule.forRoot, AuthenticationModule.forRootAsync, MailModule.forRootAsync, then the modules below, **`ApprovalGateModule` last** |
| `WriteLockModule` (`src/common/`) | - | `WriteLock` | `WriteLock` | - |
| `ActivityModule` (exists) | - | `ActivityService` | `ActivityService` | - |
| `AppMailModule` (`src/mail/mail.module.ts`) | - | `MailQuota`, `MailCheck` | `MailQuota` | - |
| `AuthModule` (`src/auth/auth.module.ts`) | `AuthController` | `SessionAuth`, `MagicLinkMailer`, `DrizzleAuthenticationStore`, `AdminAccount` | - (`ManagementGuard` has no dependencies and works through `@UseGuards` anywhere) | AppMailModule |
| `CatalogModule` (`src/catalog/`) | `CatalogController`, `CarsController`, `WeekController`, `ShowroomController`, `SettingsController`, `ImagesController` | `CatalogService`, `SettingsService`, `CarsService`, `WeekService`, `ShowroomService` | `CatalogService` | ActivityModule, WriteLockModule |
| `CustomersModule` | **none** | `CustomersService` | `CustomersService` | ActivityModule |
| `WishesModule` | `WishesController` | `WishesService` | `WishesService` | CatalogModule, CustomersModule, ActivityModule |
| `SalesModule` (`src/sales/`) | `SalesController`, `PayoutsController` | `SalesService`, `PayoutsService` | `SalesService` | CatalogModule, CustomersModule, WishesModule, ActivityModule, WriteLockModule |
| `CustomerFileModule` | `CustomersController` | - | - | CustomersModule, SalesModule, WishesModule |
| `DocumentsModule` | `DocumentsController` | `DocumentsService` | `DocumentsService` | ActivityModule |
| `UsersModule` | `UsersController` | `UsersService`, `ProfileService` | - | ActivityModule, AppMailModule, DocumentsModule |
| `ApprovalGateModule` | - | `APP_GUARD` ApprovalGateGuard | - | DocumentsModule |

The dependency graph is acyclic: Activity, WriteLock and AppMail are leaves. Catalog depends on the leaves,
Customers on Activity, Wishes on Catalog and Customers, Sales on Wishes, Catalog and Customers, CustomerFile on
Sales, Wishes and Customers, and Users on Documents.

**Constraints to write into the modules as comments:**
1. ThrottlerGuard is provided in `AppModule` itself, so it is the first global guard.
2. `ApprovalGateModule` is the last import of `AppModule`. Nothing else imports it.
3. `WriteLock` and `MailQuota` appear in exactly one `providers` array each.
4. No module imports `CustomerFileModule` or `AppModule`.
5. Car-level writes (`removeCar`) live in `CatalogModule`, so `CatalogModule` never needs `SalesModule`. If it ever
   seems to, that is the cycle again.

**Order of work:** NS-3 (test), then NS-4 (gate module), then NS-1 (WriteLock, AppMailModule), then move the
existing providers into modules without changing code (NS-5's controller move included), running `npm test` after
each step. Only then do NS-6, NS-7 and NS-8, so a failing test points at one change. The `exclusive` queue assumes a
single container (as do the throttler and mail quota). Keep that note in `WriteLock`.
