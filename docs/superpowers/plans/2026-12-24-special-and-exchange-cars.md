# Sondermodelle, Börsenfahrzeuge and Ankauf: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sell Sondermodelle and Börsenfahrzeuge only as units we own (never ordered), give every showroom unit a Kennzeichen and Tuningstand, price Börse units from their own EK and margin, drop the approval for unit sales, mark second-hand purchases (Ankauf) as units and add a Börse view.

**Architecture:** Two new values of `cars.category` (`special`, `exchange`) mark "unit-only" cars; the pure rules in `src/domain/rules.ts` decide sellability and prices, the catalogue and sales services apply them, the web reuses the existing showroom-unit flow. The Börse view is a filtered car list (`/boerse`).

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, class-validator, node:test against `dist/`; React 19, React Router 8, Tailwind 4, Base UI.

**Spec:** `docs/superpowers/specs/2026-12-24-special-and-exchange-cars-design.md`

## Global Constraints
- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- Money in whole dollars; margins in tenths of a percent (22.5 % = 225).
- `@ValidateIf((_, v) => v !== undefined)` instead of `@IsOptional()` for optional DTO fields that must not be null.
- Migrations: change `src/db/schema.ts`, then `npm run db:generate`; data updates are appended to the generated SQL by hand.
- Work on branch `special-and-exchange-cars`. Each task ends with `npm test` green and one commit (`git add` only the files you changed; never commit `.env`, `data/`, `.superpowers/`).
- Verification commands: `npm run typecheck`, `npm test`, `npm run build`.
- Do not stop the user's servers (Vite :5173, API :3000). The API needs a restart by the user after backend changes.

## Review Focus
1. Existing showroom units have `plate = ''`: selling one must still work, and the sale then asks for the Kennzeichen at Am Autohaus as before (no empty plate on a dealer sale). → Task 3 test.
2. A unit-only car in the week with its last unit sold: no restock price, no "Nur auf Anfrage" order for management either. → Task 3 test.
3. A unit sale reserved for a 10 % discount and then rejected: the unit is free again, and no quota slot was ever taken. → Task 3 test.
4. A salesman posting to `POST /api/showroom` (e.g. an Ankauf unit) gets 403. → Task 2 test.
5. Two Börse units of one model at different prices: the sale takes the picked unit's VK and EK, not the model's. → Task 3 test.

---

### Task 1: Rules and schema

**Files:**
- Modify: `src/domain/rules.ts`, `src/db/schema.ts`, `web/src/lib/api.ts`, `web/src/lib/format.ts`
- Create: generated migration in `drizzle/`
- Test: `test/rules.test.ts`

**Interfaces:**
- Produces:
  - `type Category = 'core' | 'upscale' | 'top' | 'none' | 'special' | 'exchange'`; `WEEKLY_QUOTA`, `RESTOCK_PRICE` get `special: 0, exchange: 0`.
  - `unitOnly(category: Category): boolean` (true for `special`, `exchange`).
  - `TUNINGS = ['stock','stage1','stage2','stage3','stage4'] as const; type Tuning`.
  - `unitPrice(unit: { costPrice: number; margin: number | null }, car: { margin: number }): number` = `weekPrice(unit.costPrice, unit.margin ?? car.margin)`.
  - `SaleCheck` gains `unitOnly: boolean`. `paidStatus` is unchanged.
  - Schema: `cars.spawnName` text not null default `''`; `showroomUnits.plate` text not null default `''`, `showroomUnits.tuning` enum `TUNINGS` not null default `'stock'`, `showroomUnits.margin` integer nullable, `showroomUnits.usedPurchase` boolean not null default false; category enum widened.
  - Web: `Category` and `ShowroomUnit` (`plate`, `tuning`, `margin`, `listPrice`) types; `CATEGORY` labels `none: 'Ohne Kategorie', special: 'Sondermodell', exchange: 'Börse'`; `TUNING` labels `Serie, Stufe 1 … Stufe 4`; `ShowroomUnit.usedPurchase`.

- [ ] **Step 1: Write failing tests in `test/rules.test.ts`**
  - `unitOnly`: true for `special`, `exchange`; false for `core`, `none`.
  - `checkSale` with `unitOnly: true`, no unit, salesman → `{ ok: false, error: 'Nur als Aussteller verfügbar.' }`; same with `isManagement: true` → also refused.
  - `checkSale` with `unitOnly: true, inWeek: true, quotaLeft: 0, inStock: false, sellsShowroomUnit: true` → ok, `restock: false`, `fromQuota: false`.
  - `checkSale` with `sellsShowroomUnit: true`, price = list price → `approval: 'none'`, `reasons: []` (no "Verkauf des Ausstellers").
  - `unitPrice({ costPrice: 100_000, margin: 150 }, { margin: 0 })` → `115_000`; with `margin: null` and car margin 200 → `120_000`.
  - `catalogPrice(x, 'special', 625)` and `'exchange'` → `null`.
- [ ] **Step 2: Run `npm test`** — expected: the new rules tests fail (functions missing).
- [ ] **Step 3: Implement the rules.** In `checkSale`: refuse unit-only without unit before the "sellable" check; `fromQuota = !sellsShowroomUnit && !unitOnly && inWeek && quotaLeft > 0`; `restock` additionally requires `!unitOnly`; remove the "Verkauf des Ausstellers" reason.
- [ ] **Step 4: Change the schema and run `npm run db:generate`.** Check the SQL keeps existing rows (SQLite enum changes are text columns; drizzle may rebuild tables — verify data is copied).
- [ ] **Step 5: Update web types and labels**; fix every `Record<Category, …>` the typecheck names.
- [ ] **Step 6: `npm run typecheck` and `npm test`** — expected: rules tests pass. Existing API tests that expect `approval: 'pending'` for a unit sale now fail: update exactly those to the new rule (approval `'none'`; where a test needs a reserved unit sale, send `status: 'reserved'`), so the suite is green.

### Task 2: Showroom unit API (Kennzeichen, Tuningstand, Marge)

**Files:**
- Modify: `src/admin.controller.ts`
- Test: `test/api.test.ts`

**Interfaces:**
- Produces: `POST /api/showroom` body `{ carId, costPrice, plate, tuning, margin?, usedPurchase? }`. `CarDto.category` accepts `special` and `exchange` (needed here to create Börse cars in tests); `CarDto.spawnName?` (`@ValidateIf(v !== undefined) @IsString() @MaxLength(50)`). `plate` required, trimmed, upper case, 1–12 characters; `tuning` in `TUNINGS`; `margin` integer 0–10_000, required for `exchange` cars (400 `'Bitte eine Marge angeben.'`), ignored (stored null) for other categories; `usedPurchase` optional boolean, default false; catalogue units return it.

- [ ] **Step 1: Failing tests:** `'a showroom unit needs a Kennzeichen and a Tuningstand'` (missing plate → 400, plate `' ls 12 '`… stored `LS 12` upper-cased and trimmed, unknown tuning → 400); `'a Börse unit needs its margin'` (exchange car without margin → 400, with 150 → 204, catalogue unit `margin 150`); `'an Ankauf is a unit with its own EK'` (unit `usedPurchase: true, costPrice: 30_000` → catalogue unit `usedPurchase true`; selling it stores `costPrice 30_000`); salesman `POST /api/showroom` → 403. Add the helper `addUnit(carId, costPrice, extra = {})` here and switch the existing showroom calls to it.
- [ ] **Step 2: `npm test`** — fails.
- [ ] **Step 3: Implement `UnitDto` and `addUnit`.**
- [ ] **Step 4: `npm test`** — passes.

### Task 3: Catalogue and sales (API)

**Files:**
- Modify: `src/catalog.service.ts`, `src/sales.service.ts`, `src/sales.controller.ts`, `src/admin.controller.ts`
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: Task 1 rules and schema; Task 2 unit fields.
- Produces:
  - Catalogue unit entries carry `plate`, `tuning`, `margin`, `listPrice` (`unitPrice` for unit-only cars, the model's `weekPrice` otherwise). Car entries: `restock` always false for unit-only cars; `quotaLeft` = number of free units for unit-only cars in the week; `sellableBySalesman` true for unit-only cars only with a free unit.
  - `PUT /api/weekly/:carId` refuses a unit-only car without a free unit: 400 `'Kein freies Fahrzeug vorhanden.'`.

- [ ] **Step 1: Write failing API tests** (use the `addUnit` helper from Task 2).
  - Check that `'selling the showroom unit …'` (updated in Task 1) asserts approval `'none'`, unit taken, a second sale of the unit → 409; rename it `'a showroom unit sale needs no approval'`.
  - `'a unit sale takes over the Kennzeichen of the unit'`: unit with plate `LS12AB`, sale with `status: 'paid'` → stored status `dealer`, `plate === 'LS12AB'`, no `plate` sent.
  - `'an old unit without Kennzeichen asks for it at the dealership'`: insert a unit with `plate: ''` directly into the test's temporary database file with `@libsql/client` (the API refuses an empty plate); a paid sale without plate → 400 `'Bitte das Kennzeichen angeben.'`.
  - `'a Sondermodell is sold only as a unit, also by management'`: car category `special`, no unit → salesman 400, management 400 `'Nur als Aussteller verfügbar.'`.
  - `'a Börse unit sells at its own EK and margin'`: category `exchange`, model margin 0, units `{costPrice: 100_000, margin: 150}` and `{costPrice: 120_000, margin: 100}`; catalogue units show `listPrice` 115_000 and 132_000; a sale of the second unit stores `listPrice 132_000`, `costPrice 120_000`.
  - `'a unit-only car in the week sells out without restock'`: add to week with one unit, sell it → catalogue `restock: false`, `quotaLeft: 0`, salesman catalogue no longer lists it, management order without unit → 400.
  - `'a unit-only car goes into the week only with a free unit'`: no unit → `PUT /api/weekly/:id` 400.
  - `'a rejected unit sale frees the unit and never took quota'`: weekly car with quota 1 and a unit; unit sale at 15 % discount → reserved, pending; reject → catalogue `units.length` 1 and `quotaLeft` 1.
- [ ] **Step 2: Run `npm test`** — expected: the new tests fail.
- [ ] **Step 3: Implement.**
  - `catalog.service.ts`: unit fields and `listPrice`, unit-only rules above.
  - `sales.service.ts` `create`: pass `unitOnly`; `listPrice` = `unit.listPrice` for a unit; plate = trimmed input, else the unit's plate.
  - `admin.controller.ts` `setWeekly`: the unit-only check.
- [ ] **Step 4: `npm test`** — expected: all pass.

### Task 4: Imports

**Files:**
- Modify: `src/import/cars-sheet.ts`, `src/import/import-cars.ts`, `package.json`
- Create: `src/import/boerse-sheet.ts` (pure parser), `src/import/import-boerse.ts`
- Test: `test/cars-sheet.test.ts`, new `test/boerse-sheet.test.ts`

**Interfaces:**
- Produces: `parseBoerseCsv(text: string): { cars: BoerseCar[]; problems: Problem[] }` with `BoerseCar { line, name, maker, spawnName, costPrice }`; script `npm run import:boerse -- <Autobörse.csv> [--dry-run]` (same shape as `import:cars`: `tsc` then `node --env-file-if-exists=.env dist/import/import-boerse.js`).

- [ ] **Step 1: Failing tests:** `cars-sheet`: "Sondermodell" → `special`, "Börse" → `exchange`. `boerse-sheet`: header `Fahrzeugname,Hersteller,Spawnname,Preis EK,…` parses `10F,Obey,tenf,130000` (the sheet has an extra "Händler Release" column: find columns by header name, not position); a row without name or with a non-numeric EK is a problem, not a car; duplicate names are a problem.
- [ ] **Step 2: `npm test`** — fails.
- [ ] **Step 3: Implement.** The import upserts by name in one batch: a new car gets `category 'exchange'`, `klass '–'`, `margin 0`, the sheet EK, maker and spawn name; an existing car only gets `spawnName`, and `category 'exchange'` if it is `none`; EK and margin of existing cars stay. `--dry-run` prints what would change.
- [ ] **Step 4: `npm test`** — passes. Do not run the import against the user's database; tell the user the commands.

### Task 5: Web — units, sale form, tables

**Files:**
- Modify: `web/src/pages/ShowroomUnits.tsx`, `web/src/pages/CarEdit.tsx`, `web/src/pages/CarCard.tsx`, `web/src/pages/SalePanel.tsx`, `web/src/pages/WeeklyRow.tsx`, `web/src/pages/Weekly.tsx`, `web/src/pages/Cars.tsx`

**Interfaces:**
- Consumes: Task 1 web types, Task 2 and 3 API shapes.

- [ ] **Step 1: `ShowroomUnits.tsx`:** the add form gets Kennzeichen (required) and Tuningstand (select, default Serie); for `exchange` cars also Marge % and VK, linked both ways via `weekPrice` (reuse the approach of `PriceFields.tsx`). The unit list shows Kennzeichen, Tuningstand, EK, VK.
- [ ] **Step 2: `CarEdit.tsx`:** category select with the six labels; Spawnname field; for unit-only cars hide the weekly-quota hint and show "Nur als Aussteller verkaufbar".
- [ ] **Step 3: `CarCard.tsx` and `SalePanel.tsx`:** unit-only cars show "ab" the lowest unit `listPrice`; the unit choice shows Kennzeichen, Tuningstand and its own VK, and a unit-only car always sells a unit (no "Neu bestellen" option). A badge "Sondermodell" / "Börse" on the card; a unit with `usedPurchase` shows the tag "Ankauf".
- [ ] **Step 4: `ShowroomUnits.tsx`:** checkbox "Ankauf (gebraucht)" in the add form; the tag "Ankauf" in the unit list, styled like the "Restock" tag.
- [ ] **Step 5: `Weekly.tsx` / `WeeklyRow.tsx`:** unit-only cars can only be added with a free unit (button disabled with the hint "Kein freies Fahrzeug vorhanden"); their row shows "N frei" instead of the quota field and no restock info.
- [ ] **Step 6: `npm run typecheck` and `npm run build`** — clean. Check in the running Vite app (http://localhost:5173) as management and as a salesman: add a unit with Kennzeichen, sell it (no Kennzeichen prompt, straight to Am Autohaus, no approval), add an Ankauf unit and check its EK in the sale's Gewinn.

### Task 6: Web — Börse view

**Files:**
- Create: `web/src/pages/Boerse.tsx`
- Modify: `web/src/main.tsx`, `web/src/layout/Sidebar.tsx`

**Interfaces:**
- Consumes: `GET /api/catalog` (management gets all cars; salesmen get sellable ones only — the Börse view therefore needs all `exchange` cars for everyone: add `GET /api/boerse` in `src/admin.controller.ts` without `@Management()`, returning the catalogue entries with `category === 'exchange'`; add an API test `'everyone sees the Börse list'`).

- [ ] **Step 1: Failing API test for `GET /api/boerse`** (salesman 200, only `exchange` cars, with units), implement, `npm test` passes.
- [ ] **Step 2: Page `/boerse`** (route next to `kunden`, sidebar item "Börse" in group Verkauf after Kunden): table with picture, name, Hersteller, Spawnname, Richtpreis (EK), free units (Kennzeichen · Tuningstand · VK), in der Woche; search over name, Hersteller, Spawnname; filter toggle alle / verfügbar.
- [ ] **Step 3: Management: "Ersteigert"** per row opens a dialog (Auktionspreis prefilled with the Richtpreis, Marge % ↔ VK, Kennzeichen, Tuningstand) posting `POST /api/showroom`. Reuse the form part from Task 5 Step 1 (extract it if needed).
- [ ] **Step 4: `npm run typecheck`, `npm run build`**; check the page in the running app as both roles.

### Task 7: Docs

**Files:**
- Modify: `AGENTS.md`, `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md`, `docs/superpowers/specs/2026-12-24-ui-redesign-design.md`

- [ ] **Step 1:** `AGENTS.md` rules: Sondermodell/Börse are sold only as units, never ordered or restocked, may be in the week while a unit is free; unit sales need no approval (only discount from 10 %); every unit has Kennzeichen and Tuningstand; an Ankauf is added by management as a unit with the purchase price as EK. Tasks list: add `import:boerse`.
- [ ] **Step 2:** Main design doc: categories, approval rule change, Ankauf. UI design doc: `/boerse` page and the sale-form additions.
- [ ] **Step 3:** Final `npm run typecheck`, `npm test`, `npm run build` — all green; report the counts.
