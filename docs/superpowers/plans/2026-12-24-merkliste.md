# Merkliste Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A client wish list ("Merkliste") with up to 3 catalogue cars per client. It shows "Jetzt anrufen"
when a wished car is available or a callback is due, and a "Meistgesucht" count. It is shown on
`/merkliste` and on the client's Kunden page, and can be imported from the sheet.

**Architecture:**
- **Data:** two new tables, `wishes` (one per customer) and `wish_cars` (1–3 cars per wish).
- **Domain:** availability and "due" are pure functions in `src/domain/rules.ts`, shared with the web.
- **Backend:** a `src/wishes/` service and controller serve `/api/merkliste`. The sale service marks a
  matching wish as sold. Deleting a customer deletes their wish.
- **Web:** a new page, a dialog shared with the customer page, a sidebar badge, and an interest count on
  the Börse page.

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, class-validator, node:test; React 19,
React Router 8, Tailwind 4, Base UI.

**Spec:** `docs/superpowers/specs/2026-12-24-merkliste-design.md`

## Global Constraints

- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- Everyone (sales and management) sees and edits every entry. Only `DELETE /api/merkliste/:id` is
  management (`@Management()`).
- Wished cars are catalogue cars only (`cars` rows), 1–3, with no duplicates.
- Status values: `open | contacted | sold | cancelled` (German: Offen, Kontaktiert, Verkauft, Abgesagt).
- Dates:
  - `callbackOn` is `YYYY-MM-DD`, compared with `berlinDay()`;
  - `createdAt` is an ISO timestamp.
- The migration is generated with `npm run db:generate`, never hand-written.
- **Do not commit.** The user checks the changes before anything is committed. Leave every change in the
  working tree; skip each plan step that says commit.

## Review Focus

- **A customer with an entry is deleted.** The entry and its cars go with them, and the customer delete
  doesn't fail on the foreign key. Test it in Task 2.
- **A removed car (`removedAt` set) is in a wish.** The wish still lists it by name, never as available.
  A POST or PATCH that names a removed or unknown car id answers 400. Test it in Task 2.
- **A sale for a client whose entry is closed, or doesn't list the sold car.** The entry is unchanged.
  Test it in Task 2.
- **An entry that is contacted with a future callback while its car is available is not due.** The same
  entry is due on the callback day. Test it in Task 1.
- **An invalid `callbackOn` ("24.12.2026", "2026-13-01") or a budget below 0.** These answer 400, and
  `null` clears them on PATCH. Test it in Task 2.

---

### Task 1: Domain rules, schema and migration

**Files:**
- Modify: `src/domain/rules.ts`, `src/db/schema.ts`
- Create: `drizzle/0009_*.sql` and the meta files (generated)
- Test: `test/rules.test.ts`

**Interfaces:**
- Produces in `rules.ts`:
  - `export const WISH_STATUSES = ['open', 'contacted', 'sold', 'cancelled'] as const;`
  - `export type WishStatus = (typeof WISH_STATUSES)[number];`
  - `export const wishOpen = (status: WishStatus) => status === 'open' || status === 'contacted';`
  - `export const carAvailable = (c: { category: Category; inWeek: boolean; freeUnits: number }) => boolean`:
    true when `freeUnits > 0`, or when `inWeek && !unitOnly(category)`.
  - `export function wishDue(w: { status: WishStatus; callbackOn: string | null; anyAvailable: boolean }, today: string): 'callback' | 'available' | null`:
    - closed → `null`;
    - `callbackOn !== null && callbackOn <= today` → `'callback'`;
    - `callbackOn !== null && callbackOn > today` → `null`;
    - otherwise `anyAvailable ? 'available' : null`.
- Produces in `schema.ts`:
  - `wishes` table:
    - `id` integer pk autoincrement;
    - `customerId` integer not null unique, references customers.id with `onDelete: 'cascade'`;
    - `sellerId` integer nullable, references users.id;
    - `budget` integer nullable;
    - `status` text enum WISH_STATUSES, not null, default `'open'`;
    - `callbackOn` text nullable (column `callback_on`);
    - `note` text not null default `''`;
    - `createdAt` text not null.
  - `wishCars` table (`wish_cars`):
    - `wishId` integer not null, references wishes.id with `onDelete: 'cascade'`;
    - `carId` integer not null, references cars.id;
    - `position` integer not null (0–2);
    - primary key (wishId, carId).

- [ ] **Step 1: Write the failing tests** in `test/rules.test.ts`:

```ts
test('a car is available with a free unit, or as a regular car in the week', () => {
  assert.equal(carAvailable({ category: 'exchange', inWeek: false, freeUnits: 1 }), true);
  assert.equal(carAvailable({ category: 'core', inWeek: true, freeUnits: 0 }), true);
  assert.equal(carAvailable({ category: 'special', inWeek: true, freeUnits: 0 }), false);
  assert.equal(carAvailable({ category: 'core', inWeek: false, freeUnits: 0 }), false);
});

test('a wish is due when its callback day has come, or when a car is there and no later callback is set', () => {
  const today = '2026-12-24';
  assert.equal(wishDue({ status: 'open', callbackOn: null, anyAvailable: true }, today), 'available');
  assert.equal(wishDue({ status: 'open', callbackOn: null, anyAvailable: false }, today), null);
  assert.equal(wishDue({ status: 'contacted', callbackOn: '2026-12-27', anyAvailable: true }, today), null);
  assert.equal(wishDue({ status: 'contacted', callbackOn: '2026-12-24', anyAvailable: false }, today), 'callback');
  assert.equal(wishDue({ status: 'contacted', callbackOn: '2026-12-20', anyAvailable: true }, today), 'callback');
  assert.equal(wishDue({ status: 'sold', callbackOn: '2026-12-20', anyAvailable: true }, today), null);
  assert.equal(wishDue({ status: 'cancelled', callbackOn: null, anyAvailable: true }, today), null);
});
```

- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`. They fail because `carAvailable` and
  `wishDue` aren't exported.
- [ ] **Step 3: Add the rules and the tables.** Write the functions and tables as in Interfaces. Import
  `WISH_STATUSES` into `schema.ts` the way `TUNINGS` is imported.
- [ ] **Step 4: Generate the migration.** Run `npm run db:generate`. A new `drizzle/0009_*.sql` creates
  `wishes` (with a unique index on `customer_id`) and `wish_cars`.
- [ ] **Step 5: Run the tests and check they pass.** Run `npm test`. Everything passes, the old 137 tests
  plus the 2 new ones.

---

### Task 2: API — `/api/merkliste`, sale hook, customer link

**Files:**
- Create: `src/wishes/wishes.service.ts`, `src/wishes/wishes.controller.ts`
- Modify:
  - `src/app.module.ts` (register both);
  - `src/sales.service.ts` (the hook, after the sale insert in `create`);
  - `src/customers/customers.controller.ts` (`wish` in GET :id);
  - `src/customers/customers.service.ts` (`remove` deletes the wish first; the libSQL connection doesn't
    enforce cascades unless `PRAGMA foreign_keys` is on, so delete it explicitly in the transaction).
- Test: `test/api.test.ts` (new `describe('merkliste')`)

**Interfaces:**
- Consumes: `carAvailable`, `wishDue`, `wishOpen`, `WISH_STATUSES`, `berlinDay` from rules.ts;
  `CatalogService.entries()`; `CustomersService.resolve(id, name, phone)`.
- Produces: `WishesService` with the methods below.
  - `list(): Promise<{ entries: WishEntry[]; mostWanted: { carId: number; name: string; count: number }[] }>`
  - `forCustomer(customerId: number): Promise<WishEntry | null>`
  - `create(user: SessionUser, input: NewWish): Promise<{ id: number }>`
  - `update(id: number, changes: WishChanges): Promise<void>`
  - `remove(id: number): Promise<void>`
  - `markSold(customerId: number, carId: number, tx?): Promise<void>`
- `WishEntry` (the JSON shape; the web mirrors it in `web/src/lib/api.ts` as `Wish`):

```ts
{ id, customerId, customerName, phone, sellerId: number | null, sellerName: string | null,
  cars: { id: number; name: string; available: boolean }[],   // in position order
  budget: number | null, status: WishStatus, callbackOn: string | null, note: string,
  createdAt: string, due: 'callback' | 'available' | null }
```

- Rules:
  - **`list`** sorts due entries first, then by `createdAt` ascending (longest waiting first).
  - **`mostWanted`** counts open or contacted entries per car, sorted by count descending and then by
    name.
  - **Availability** comes from `catalog.entries()`: a car missing there (removed) is not available.
  - **`create`**:
    - resolves the customer, then inserts the wish and its cars in one transaction;
    - a unique violation on `customerId` answers 409 "Für diesen Kunden gibt es schon einen Eintrag.";
    - `sellerId` is `user.id`.
  - **Car ids** (on create and on update):
    - unknown or removed → 400 "Fahrzeug nicht gefunden.";
    - more than 3, none, or duplicates → 400 (DTO: `@IsArray() @ArrayMinSize(1) @ArrayMaxSize(3)
      @ArrayUnique() @IsInt({ each: true })`).
  - **`update`**:
    - replaces the car rows when `carIds` is given;
    - `null` clears `budget` or `callbackOn`;
    - an unknown id → 404 "Eintrag nicht gefunden.";
    - an empty body still checks that the entry exists.
  - **DTO validation:**
    - `callbackOn`: `@Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)`;
    - `budget`: `@IsInt() @Min(0)`;
    - `status`: `@IsIn(WISH_STATUSES)`;
    - `note`: `@MaxLength(500)`.
    - Optional fields use `@ValidateIf((_, v) => v !== undefined)` on POST. On PATCH, budget and
      callbackOn also allow `null` (`ValidateIf(v => v !== undefined && v !== null)`).
  - **`markSold`** sets the status to `sold` only if the customer's wish is open or contacted and lists
    `carId`. `SalesService.create` calls it after the insert with `customer.id` and `car.id`. Inject
    `WishesService` into `SalesService`.
- Controller (`@Controller('api/merkliste')`):
  - `GET` → `list()`;
  - `POST` (201) → `create`;
  - `PATCH :id` (204);
  - `@Management() DELETE :id` (204).
  - `GET /api/customers/:id` adds `wish: await this.wishes.forCustomer(id)`.

- [ ] **Step 1: Write the failing tests** in `describe('merkliste')`. Use the existing helpers (`call`,
  `addCar`, `addUnit`, `sale`, `anna`, `ben`, `admin`). Fixtures: an exchange car with no unit, a core
  car (later put in the week), and a removed car.
  - `salesmen add an entry with up to 3 cars; it lists names, seller and availability`: POST as anna
    with the exchange car → 201. The list entry has `sellerName` Anna, `cars[0].available` false and
    `due` null.
  - `a second entry for the same client is a conflict` → 409.
  - `a free Börse unit makes the entry due`: `addUnit(exchangeCar, …)`. The entry has `due` 'available'
    and `cars[0].available` true.
  - `contacted with a later callback is quiet, a callback today is due`: PATCH
    `{ status: 'contacted', callbackOn: <tomorrow> }` → `due` null. PATCH `callbackOn: <today>` →
    `due` 'callback'. PATCH `callbackOn: null` → 'available' again.
  - `bad input is refused`:
    - carIds `[]`, `[a,b,c,d]` and `[a,a]` → 400;
    - an unknown car id → 400;
    - a removed car id → 400;
    - `callbackOn` '24.12.2026' and '2026-13-01' → 400;
    - budget -1 → 400.
  - `everyone sees and edits every entry; only management deletes`:
    - ben PATCHes anna's entry → 204;
    - ben DELETEs it → 403;
    - admin DELETEs it → 204.
  - `most wanted counts open entries per car`: two open entries with the exchange car and one cancelled
    → count 2.
  - `selling a wished car to the client marks the entry sold; other cars or closed entries stay`:
    - the entry lists the core car (in the week);
    - a sale of a different car to that customer → status unchanged;
    - a sale of the core car → `sold`;
    - a cancelled entry with the sold car stays `cancelled`.
  - `the customer page shows the entry; deleting the customer deletes it`:
    - `GET /api/customers/:id` has `wish.id`;
    - a client without one has `wish: null`;
    - admin DELETE customer → 204, and the entry is gone from the list.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`. The new tests fail with 404 on
  `/api/merkliste`.
- [ ] **Step 3: Implement the service, the controller, the sale hook and the customer changes** as in
  Interfaces.
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. Everything passes.

---

### Task 3: Import `import:merkliste`

**Files:**
- Create: `src/import/wishes-sheet.ts` (parser), `src/import/import-wishes.ts` (CLI)
- Modify: `package.json` (script `import:merkliste`), `README.md` (section "Import the Merkliste"),
  `AGENTS.md` (task 5: Merkliste done)
- Test: `test/wishes-sheet.test.ts`

**Interfaces:**
- Consumes: `parseCsv`, `parseMoney`, `Problem` from `./cars-sheet.js`; tables from schema.
- Produces:
  - `parseWishesCsv(text: string): { rows: WishRow[]; problems: Problem[] }`, where
    `WishRow = { line: number; createdAt: string | null; customer: string; phone: string; cars: string[];
    budget: number | null; seller: string; status: WishStatus; callbackOn: string | null; note: string }`.
- Parser rules:
  - **Header:** the row containing "Kunde" and "Wunschauto 1". If there is none, throw
    "Kopfzeile mit „Kunde“ und „Wunschauto 1“ nicht gefunden. Ist das der Reiter „Reservierungen 2.0“?".
  - **Rows:** rows without a Kunde are skipped. The customer is trimmed.
  - **Cars:** Wunschauto 1–3, trimmed, empty ones dropped.
  - **Phone:** digits and spaces kept. A digits-only value with 9 digits gets a leading `0`
    (`193126717` → `0193126717`).
  - **Status:** '' or 'Offen' → open, 'Kontaktiert' → contacted, 'Verkauft' → sold,
    'Abgesagt' → cancelled. Anything else is a problem, and the row counts as open.
  - **Dates:** `Datum` and `Rückruf am` accept `DD.MM.YYYY` or `YYYY-MM-DD`. `Datum` becomes an ISO
    timestamp at midnight UTC. An unreadable date is a problem, and the field becomes null.
- CLI (same shape as `import-boerse.ts`: args, `--dry-run`, migrate, then print a report):
  - **Cars:** matched by `name.toLowerCase().replace(/\s+/g, '')` against listed cars. Unknown names
    are appended to the note as `Nicht im Katalog: A, B`.
  - **Sellers:** matched by user name, ignoring case; unknown → null.
  - **Customers:** found by nameKey or created, with the phone filling an empty phone.
  - **Repeated clients:** a customer who already has a wish (from the database or from earlier in the
    file) gets new cars merged into it up to 3, and the row is reported as "zusammengeführt".
  - **Skipped rows:** a row with no known car and no note is skipped and reported.
  - **Report:** added, merged, skipped, unknown cars, unknown sellers. A dry run writes nothing.

- [ ] **Step 1: Write the failing tests** in `test/wishes-sheet.test.ts`, using a CSV built from the
  real header rows (title rows, the counter rows, then `Aktion,Datum,Kunde,Telefon,Wunschauto 1,
  Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz,Verfügbarkeit,Wartet seit`):
  - `reads rows below the header, up to three cars`: Jake Cromwell with 10F, Argento and 8F Drafter;
    budget 180000; note kept.
  - `a 9-digit phone gets its leading zero back`: `193126717` → `0193126717`; `017 629 0055` unchanged.
  - `maps the status and reports unknown ones`.
  - `skips rows without a client`.
  - `missing header throws`.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`. They fail because the module is
  missing.
- [ ] **Step 3: Implement the parser, the CLI, the script and the docs.**
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. Everything passes. Then dry-run on
  real data: export the tab to `data/import/merkliste.csv` from
  `C:/Users/dhidr/Downloads/Benefactor _CRM_.xlsx` (openpyxl, `data_only=True`; the export is not in
  git) and run `npm run import:merkliste -- data/import/merkliste.csv --dry-run`. The report lists
  about 47 entries, with unknown cars named.

---

### Task 4: Web — Merkliste page, dialog, customer section, sidebar, Börse

**Files:**
- Modify:
  - `web/src/lib/api.ts` (`Wish` and `WishList` types; `CustomerDetail` gains `wish: Wish | null`);
  - `web/src/main.tsx` (route `merkliste`);
  - `web/src/layout/Sidebar.tsx` (item and badge);
  - `web/src/pages/CustomerDetail.tsx` (section);
  - `web/src/pages/Boerse.tsx` (interest count).
- Create: `web/src/pages/Merkliste.tsx` (page), `web/src/pages/WishDialog.tsx` (create/edit dialog),
  `web/src/pages/WishParts.tsx` (shared bits: status labels, car chips, due reason)

**Interfaces:**
- Consumes: `GET/POST/PATCH/DELETE /api/merkliste` (Task 2); `GET /api/catalog` (cars for the picker);
  `GET /api/customers` and `CustomerField` (customer pick, as on the sale form).
- Produces:
  - `WishDialog({ wish?: Wish; customer?: { id: number; name: string }; onClose(): void })`: with
    `wish` it edits, with `customer` it creates for that client (customer field fixed), and with
    neither it creates with a free customer field.
  - `STATUS_LABEL: Record<WishStatus, string>` = { open: 'Offen', contacted: 'Kontaktiert', sold:
    'Verkauft', cancelled: 'Abgesagt' }.
  - `dueText(w: Wish)`: 'Rückruf fällig', or '<car name> ist da' for the first available car.
- Page content (German copy):
  - Title "Merkliste".
  - **"Jetzt anrufen" card list:** due entries, showing name, phone, `dueText` and the seller, with
    buttons "Kontaktiert" and "Abgesagt".
    - "Kontaktiert" asks for "Nächster Rückruf" (a date input, defaulting to 3 days later; it may be
      left empty).
  - **Table:** Kunde, Telefon, Wunschautos (an available car is gold), Budget (de-DE dollars), Verkäufer,
    Status, Rückruf am (de-DE date), Notiz, Wartet seit ("12 Tage").
    - Columns hide on small screens like `Cars.tsx`.
    - A row click opens `WishDialog`.
  - **Filters:** "Offen" / "Alle" (default Offen = open + contacted), and a checkbox "Nur meine".
  - **"Meistgesucht" box:** the top 10 as "8F Drafter · 9".
  - **Button "Neuer Eintrag".**
  - **Delete:** "Löschen" is shown in the dialog for management only, with a confirmation.
- Dialog content:
  - Fields: customer (CustomerField and phone), "Wunschautos" (3 selects from the catalogue sorted by
    name; the first is required, no duplicates), "Budget", "Status" (edit only), "Rückruf am", "Notiz".
  - A 409 shows its message on the customer field.
- Customer detail:
  - A section "Merkliste" shows the cars, status, budget, callback and note, with "Bearbeiten".
  - Without an entry it shows "Auf die Merkliste" → `WishDialog` with `customer`.
- Sidebar:
  - "Merkliste" (`/merkliste`) in the Verkauf group after Kunden.
  - The badge is the number of entries with `due !== null && sellerId === user.id`, titled
    "Jetzt anrufen". It is added to the collapsed rail count.
- Börse page: per car, "N Interessenten" from `mostWanted`. The text is hidden when there are none.

- [ ] **Step 1: Implement the types, the route, the parts, the dialog, the page, the customer section,
  the sidebar and the Börse count.**
- [ ] **Step 2: Typecheck.** Run `npm run typecheck`. No errors.
- [ ] **Step 3: Build.** Run `npm run build`. Vite prints "built in".
- [ ] **Step 4: Check in the browser.**
  1. Create an entry for a Börse car.
  2. Add a unit (Ersteigert): the entry moves to "Jetzt anrufen", and the sidebar badge shows 1.
  3. Click "Kontaktiert" with tomorrow's date: the entry leaves "Jetzt anrufen".
  4. Open the customer page: the section shows the entry.
  5. Sell that car to the client: the status is Verkauft.
