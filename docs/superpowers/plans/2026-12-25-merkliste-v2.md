# Merkliste v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move a Merkliste entry's status, budget and callback onto each of its cars, log every contact
(who, when, phone or SMS, outcome), cancel a car on its own after 48 h without an SMS answer, and count
the whole team's due cars in the sidebar badge.

**Architecture:**
- Per-car state lives on `wish_cars`. A new `wish_contacts` table holds the log.
- The pure rules go in `src/domain/rules.ts` and are shared with the web:
  - when a car is due;
  - what a contact does to a car;
  - when an SMS has expired.
- `WishesService` sweeps expired SMS waits before it reads anything, and gains per-car routes.
- The web shows one row per car, and the Merkliste page and the Kunden detail share that row component.

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, React 19, Tailwind 4, Base UI, node:test.

**Spec:** `docs/superpowers/specs/2026-12-25-merkliste-v2-design.md`

## Global Constraints

- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- Never commit. Leave all changes uncommitted; the controller stages them between tasks.
- Never touch `data/benefactor.db` or `data/images`.
- Statuses stay `open | contacted | sold | cancelled` (`WISH_STATUSES`). "Open" means `open` or `contacted` (`wishOpen`).
- A budget is allowed only on Börse cars (`category === 'exchange'`). Otherwise answer 400 with "Budget nur für Börsenfahrzeuge.".
- SMS wait: `SMS_WAIT_MS = 48 * 3_600_000`. After it, the car is `cancelled` with `cancelReason = 'Keine Antwort'`; the UI shows "Abgesagt – keine Antwort".
- Contact channels are `phone | sms`. Outcomes are `waiting | no_interest | no_answer | sms_sent | sms_answered`.
- Phone outcomes are `waiting`, `no_interest` and `no_answer`; SMS outcomes are `sms_sent` and `sms_answered`.
- A "no answer" phone call gets its callback tomorrow (Berlin day) by default, and it can be edited.
- The badge counts due cars of the whole team, not only the user's own.
- Days are `YYYY-MM-DD` Berlin days (`berlinDay()`). Timestamps are ISO UTC (`toISOString()`).
- Migrations run on the live DB at startup: the data migration must never lose an entry, a car or a budget.
- `npm test` must pass. After web changes, run `npm run build`.

## Review Focus

- An entry imported with 0 cars counts as open and is listed under "Offen". It is never due and causes no crash.
- A car removed from the catalogue is shown by name and is never available. Contacting it still works, and so does cancelling it.
- Editing an entry's car list keeps the per-car state (status, budget, callback, SMS wait) of the cars that stay.
- A second contact on a car with an SMS pending, by phone: the pending SMS is cleared, and the phone outcome decides the result.
- Merging two clients whose entries list the same car keeps the kept entry's row for that car, and the contacts of both entries survive.

---

### Task 1: Rules, schema and migration

**Files:**
- Modify: `src/domain/rules.ts`, `src/db/schema.ts`
- Create: `drizzle/0014_*.sql` (generated, then hand-edited), with its `drizzle/meta` snapshot and journal
- Test: `test/rules.test.ts`

**Interfaces:**
- Produces, in `rules.ts`:
  - `CONTACT_CHANNELS = ['phone', 'sms'] as const`, `type ContactChannel`.
  - `CONTACT_OUTCOMES = ['waiting', 'no_interest', 'no_answer', 'sms_sent', 'sms_answered'] as const`, `type ContactOutcome`.
  - `SMS_WAIT_MS = 48 * 3_600_000`, `SMS_NO_ANSWER = 'Keine Antwort'`.
  - `smsExpired(smsSentAt: string | null, now: Date): boolean`: true when the SMS is `SMS_WAIT_MS` or more old.
  - `wishCarDue(c: { status: WishStatus; callbackOn: string | null; smsSentAt: string | null; available: boolean }, today: string): 'callback' | 'available' | null`.
    - It returns null when the car isn't `wishOpen` or an SMS is pending.
    - Otherwise it follows the old `wishDue` rules for a single car.
  - `contactEffect(channel: ContactChannel, outcome: ContactOutcome, callbackOn: string | null, nowIso: string): { status: WishStatus; callbackOn: string | null; smsSentAt: string | null } | 'invalid'`. The results:
    - phone + `waiting` → `contacted`, the callbackOn that was passed, sms null;
    - phone + `no_interest` → `cancelled`, callback null, sms null;
    - phone + `no_answer` → `contacted`, the callbackOn that was passed (it must not be null, else `'invalid'`), sms null;
    - sms + `sms_sent` → `contacted`, callback null, sms = nowIso;
    - sms + `sms_answered` → `contacted`, the callbackOn that was passed, sms null;
    - a channel and outcome that don't match → `'invalid'`.
  - `wishDue` is removed, along with its test; `wishCarDue` replaces it.
- Produces, in `schema.ts`:
  - `wishes` loses `budget`, `status` and `callbackOn`.
  - `wishCars` gains the columns below. Their DB names are snake_case.
    - `status` (enum WISH_STATUSES, not null, default `'open'`);
    - `budget` (integer, nullable);
    - `callbackOn` (text, nullable);
    - `cancelReason` (text, not null, default `''`);
    - `smsSentAt` (text, nullable).
  - New `wishContacts` table:
    - `id` (pk, autoincrement);
    - `wishId` (references wishes, not null);
    - `carId` (references cars, not null);
    - `userId` (references users, not null);
    - `at` (text, not null);
    - `channel` (enum CONTACT_CHANNELS, not null);
    - `outcome` (enum CONTACT_OUTCOMES, not null).

- [ ] **Step 1: Write the failing tests in `test/rules.test.ts`.**
  - `wishCarDue`:
    - copy the old `wishDue` cases, using `available` in place of `anyAvailable` and adding `smsSentAt: null`;
    - add a case: `{ status: 'contacted', callbackOn: '2026-12-20', smsSentAt: '2026-12-24T10:00:00.000Z', available: true }` → `null`.
  - `smsExpired`:
    - `smsExpired(null, now)` → false;
    - with `now = new Date('2026-12-26T10:00:00.000Z')`, `'2026-12-24T10:00:00.000Z'` → true and `'2026-12-24T10:00:01.000Z'` → false.
  - `contactEffect`: one assert per row of the results list above, plus:
    - `contactEffect('phone', 'sms_sent', null, now)` → `'invalid'`;
    - `contactEffect('phone', 'no_answer', null, now)` → `'invalid'`.
- [ ] **Step 2: Run `npm test`.** It should fail because the names are not exported.
- [ ] **Step 3: Implement the rules.** Then change `schema.ts` as listed above.
- [ ] **Step 4: Run `npm run db:generate`.**
  - Open the new SQL file. It should add the `wish_cars` columns, create `wish_contacts`, and drop the three `wishes` columns (drizzle-kit may do the drop by rebuilding the table).
  - Answer drizzle-kit's prompts as "create" or "add", never "rename".
- [ ] **Step 5: Hand-edit the generated SQL.** After the `wish_cars` ADD COLUMN statements, and before anything that drops or rebuilds `wishes`, insert these statements, each followed by `--> statement-breakpoint`:

```sql
UPDATE `wish_cars` SET
  `status` = (SELECT `status` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`),
  `callback_on` = (SELECT `callback_on` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`);
UPDATE `wish_cars` SET `budget` = (SELECT `budget` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`)
WHERE `car_id` IN (SELECT `id` FROM `cars` WHERE `category` = 'exchange');
```

  - Each statement goes in its own breakpoint chunk.
  - If drizzle-kit rebuilds `wishes`, check that `PRAGMA foreign_keys=OFF` comes before the rebuild and `ON` after it, and that the INSERT…SELECT copies `id`, `customer_id`, `seller_id`, `note` and `created_at`.
- [ ] **Step 6: Verify the migration on a copy of the trial data.**
  - Copy `data/probe.db` to a temp file outside `data/`.
  - Run the migrator on the copy: `migrate()` from `drizzle-orm/libsql/migrator` with `migrationsFolder: 'drizzle'`, in a throwaway script that is not committed.
  - Then check:
    - the number of rows in `wishes` and in `wish_cars` is the same as before;
    - `SELECT count(*) FROM wish_cars WHERE budget IS NOT NULL` is at least 1;
    - every non-null budget is on an `exchange` car.
  - Delete the copy and the script afterwards.
  - If `data/probe.db` is missing, build one first with `npm run import:all -- <folder>`. If there is no source folder either, note that in the report and test with a temp DB seeded by hand instead.
- [ ] **Step 7: Run `npm test`.** The rule tests should pass. The API and service code will not compile yet. That is expected: Task 2 updates them, so report the compile errors and don't fix them here.

### Task 2: API — per-car state, contacts, SMS sweep

**Files:**
- Modify: `src/wishes/wishes.service.ts`, `src/wishes/wishes.controller.ts`, `src/customers/customers.service.ts`
- Test: `test/api.test.ts` (the `describe('merkliste')` block, and the merge tests in the customers block)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: the API shape that Tasks 4–5 read.

```ts
interface WishCarEntry {
  id: number; name: string; category: Category; available: boolean;
  status: WishStatus; budget: number | null; callbackOn: string | null;
  cancelReason: string; smsSentAt: string | null; due: 'callback' | 'available' | null;
}
interface WishContactEntry {
  id: number; carId: number; carName: string; userName: string; at: string;
  channel: ContactChannel; outcome: ContactOutcome;
}
interface WishEntry {
  id: number; customerId: number; customerName: string; phone: string;
  sellerId: number | null; sellerName: string | null;
  cars: WishCarEntry[];            // position order
  contacts: WishContactEntry[];    // newest first
  note: string; createdAt: string;
  open: boolean;                   // a car is open/contacted, or there are 0 cars
  due: boolean;                    // any car is due
}
```

- Routes:
  - `GET /api/merkliste` → `{ entries: WishEntry[], mostWanted }`.
    - Entries are sorted: those with a due car first, then by createdAt, then by id.
    - `mostWanted` counts only cars whose status is `wishOpen`.
  - `POST /api/merkliste` takes `{ customerId?, customerName, phone?, cars: { carId: number; budget?: number | null }[], note? }` and returns `{ id }`.
    - `cars` must have 1–3 entries, with unique carIds.
    - Every new car starts as `open`.
  - `PATCH /api/merkliste/:id` takes `{ cars?: { carId; budget? }[], note? }` and answers 204.
    - Cars that stay keep their row, including status, callback, SMS wait and cancel reason. Their budget is updated only when the request includes it.
    - New cars are inserted as `open`. Cars that are gone are deleted.
    - Positions follow the order in the request.
  - `PATCH /api/merkliste/:id/cars/:carId` takes `{ status?, budget?: number | null, callbackOn?: string | null }` and answers 204.
    - Any status change clears `smsSentAt`.
    - Status `cancelled` sets `cancelReason` to `''`. Any other status also clears `cancelReason`.
    - It answers 404 "Eintrag nicht gefunden." when the entry doesn't list the car.
  - `POST /api/merkliste/:id/cars/:carId/contacts` takes `{ channel, outcome, callbackOn?: string | null }` and answers 201 `{ id }`.
    - It inserts the contact with the current user and the time, and applies `contactEffect`.
    - `'invalid'` → 400 "Ungültige Kontaktangabe.".
    - `sms_answered` without a pending SMS → 400 "Keine SMS offen.".
    - A car that isn't `wishOpen` → 400 "Fahrzeug ist nicht mehr offen.".
    - A `no_interest` result also clears `cancelReason`.
  - `DELETE /api/merkliste/:id` stays management only. It deletes contacts, cars and the entry, in that order.
- Service:
  - `sweepSms(now = new Date())` runs one UPDATE. It sets status `cancelled`, `cancelReason` `SMS_NO_ANSWER` and `smsSentAt` null where `smsSentAt <= (now - SMS_WAIT_MS).toISOString()` and the status is open or contacted.
  - `list()` and `forCustomer()` call it first.
  - Any budget on a car that isn't `exchange` → 400 "Budget nur für Börsenfahrzeuge.". This applies to POST, PATCH and the per-car PATCH.
- `markSold(customerId, carId, tx)` sets only that car's row to `sold` (and smsSentAt null), in the customer's entry, if its status is `wishOpen`.
- In `customers.service.ts`:
  - `remove` also deletes the `wish_contacts` of the customer's entry.
  - `merge`, when both clients have an entry:
    - the kept entry keeps its car rows;
    - the merged entry's `wishOpen` cars that the kept entry doesn't list are added after them, with their own status, budget, callback, SMS wait and cancel reason, up to 3 cars in total;
    - all `wish_contacts` move to the kept entry (`wishId` update);
    - the notes are joined as today.
  - The "fromActive" test on the whole entry goes away.

- [ ] **Step 1: Rewrite the merkliste API tests for the new shape.** Keep the existing cases (create, the 409 on a duplicate, 404s, validation, removed car, permissions, mostWanted), changed to `cars: [...]`, and add these tests, named as below:
  - `budget only on Börse cars`:
    - a POST with `{ carId: coreCar, budget: 100 }` → 400 with the message above;
    - `{ carId: exchangeCar, budget: 15000 }` → `cars[0].budget === 15000`.
  - `per-car status`: on an entry with 2 cars, a per-car PATCH `{ status: 'cancelled' }` on one car →
    - that car is `cancelled`;
    - the other car stays `open`;
    - `entry.open === true`.
  - `phone no answer queues a callback`: a contact `{ channel: 'phone', outcome: 'no_answer', callbackOn: <tomorrow> }` →
    - status 201;
    - the car's `callbackOn` is tomorrow and its status is `contacted`;
    - `contacts[0]` has `userName` = the caller, `channel` `phone` and `outcome` `no_answer`.
  - `phone no interest cancels the car` → the car is `cancelled` and `cancelReason === ''`.
  - `sms waits, then cancels`:
    - a contact `{ channel: 'sms', outcome: 'sms_sent' }` → `smsSentAt` is set and the car's `due` is null;
    - then use the DB client to set `wish_cars.sms_sent_at` to 49 h ago;
    - then GET → the car is `cancelled` with `cancelReason === 'Keine Antwort'` and `smsSentAt === null`.
  - `sms answered clears the wait`:
    - `sms_sent`, then `sms_answered` → `smsSentAt === null` and the status is `contacted`;
    - `sms_answered` again → 400 "Keine SMS offen.".
  - `invalid contact`: `{ channel: 'phone', outcome: 'sms_sent' }` → 400.
  - `contact on a closed car` → 400 "Fahrzeug ist nicht mehr offen.".
  - `editing the car list keeps per-car state`:
    - give car A a callback, then PATCH the entry with `cars: [A, B]`;
    - A keeps its callback, and B is `open` with no callback.
  - `phone after sms clears the wait`: `sms_sent`, then phone `waiting` → `smsSentAt === null`.
  - `entry without cars is open and not due`:
    - insert a wish with no `wish_cars` through the DB client;
    - it should come back with `open: true`, `due: false` and `cars: []`.
  - `selling marks only that car sold`:
    - sell one of two wished cars to the client, using the existing sale helpers in the file;
    - that car is `sold`, and the other stays `open`.
  - `mostWanted counts open cars`: a cancelled car on an entry that is still open doesn't count.
  - In the customers merge tests:
    - both entries list car X, and the merged entry also lists Y;
    - after the merge, the kept entry has [X (kept row), Y];
    - the contacts of both entries are on the kept entry.
- [ ] **Step 2: Run `npm test`.** The new tests should fail.
- [ ] **Step 3: Implement the service, controller DTOs and customers changes as specified.**
  - The DTOs use class-validator nested validation for `cars` (`@ValidateNested({ each: true })`, `@Type(() => WishCarDto)`). Check that class-transformer is in use in `src/setup.ts`; if it isn't, validate the array shape by hand in the service.
  - Use `ValidateIf(given)` and `ValidateIf(set)` as the file does today.
- [ ] **Step 4: Run `npm test`.** All tests should pass, except the import tests, which Task 3 fixes. If those break only because of the schema, report it and leave them for Task 3.

### Task 3: Imports carry per-car state

**Files:**
- Modify: `src/import/import-wishes.ts`, and `src/import/import-all.ts` or `src/import/reconcile.ts` if they read wish budget or status
- Test: `test/import-all.test.ts`, and a new `test/import-wishes.test.ts` only if `import-all.test.ts` cannot cover these cases

**Interfaces:**
- Consumes: the Task 1 schema. `WishRow` from `wishes-sheet.ts` stays as it is (`budget`, `status`, `callbackOn` per row).
- Produces: `runWishes` behaves the same from the outside.

- [ ] **Step 1: Write the failing test** `import puts the row's budget on Börse cars and status/callback on every car`.
  - Import a row with one exchange car and one core car, budget 20000, status `contacted` and a callback.
  - Expected: the exchange row has `budget = 20000`, the core row has a null budget, and both rows have the status and the callback.
  - A re-import that merges a new car into an existing entry: the added car gets that row's values, and the existing cars keep theirs.
- [ ] **Step 2: Run `npm test`.** It should fail.
- [ ] **Step 3: Implement.**
  - `insert(wishes)` no longer writes budget, status or callbackOn.
  - Each `insert(wishCars)` writes `status` and `callbackOn` from the row, and `budget` only when the car's category is `exchange`.
  - Update the reconcile report wherever it counts wish statuses, so it counts per car.
- [ ] **Step 4: Run `npm test`.** Every test should pass.

### Task 4: Web — types, shared car rows, dialogs, Kunden, badge

**Files:**
- Modify: `web/src/lib/api.ts`, `web/src/pages/WishParts.tsx`, `web/src/pages/WishDialog.tsx`, `web/src/pages/CustomerDetail.tsx`, `web/src/layout/Sidebar.tsx`
- Create: `web/src/pages/ContactDialog.tsx`, `web/src/lib/wishes.ts`
- Test: `test/wishes-web.test.ts` (pure helpers in `web/src/lib/wishes.ts`)

**Interfaces:**
- Consumes: the Task 2 API shape.
- Produces:
  - In `api.ts`: `Wish`, `WishCar`, `WishContact` and `WishList`, matching the Task 2 types. `ContactChannel` and `ContactOutcome` are re-exported from rules.
  - In `web/src/lib/wishes.ts`:
    - `contactText(c: { userName: string; channel: ContactChannel; at: string }): string` returns `"Brian · SMS · 24.12."` (or `Telefon`), using the Berlin day of `at`.
    - `OUTCOME_LABEL: Record<ContactOutcome, string>`:
      - `waiting`: 'Will weiter warten'
      - `no_interest`: 'Kein Interesse'
      - `no_answer`: 'Nicht erreicht'
      - `sms_sent`: 'SMS geschickt'
      - `sms_answered`: 'SMS beantwortet'
    - `carStatusText(c: WishCar): string` returns the status label. A `cancelled` car with `cancelReason === 'Keine Antwort'` gives `'Abgesagt – keine Antwort'`.
    - `lastContact(wish: Wish, carId: number): WishContact | null`.
    - `dueCount(list: WishList): number` counts the due cars of all entries.
  - In `WishParts.tsx`: `WishCarRows({ wish })` lists each car. A row shows:
    - the name, gold when available, with "da";
    - `carStatusText`;
    - the budget, for Börse cars only;
    - the callback day;
    - the last contact;
    - the buttons "Kontaktiert" (opens ContactDialog), "Antwort erhalten" (only while `smsSentAt` is set; it posts `sms`/`sms_answered`) and "Abgesagt" (a per-car PATCH `{ status: 'cancelled' }`).
    - The buttons show only while the car is `wishOpen`.
  - `ContactDialog({ wish, car, onClose })`:
    - **Step 1, Wie?** Telefon or SMS.
    - **Telefon:** "Erreicht?" Ja or Nein.
      - Ja offers "Will weiter warten", with an optional date, or "Kein Interesse".
      - Nein offers a date field "Rückruf am", which defaults to tomorrow (`addDays(berlinDay(), 1)`) and is required.
    - **SMS:** a single "SMS geschickt" confirm.
    - It posts to `merkliste/:id/cars/:carId/contacts`, with a toast like "<Kunde>: kontaktiert.".
  - `WishDialog`:
    - per chosen car, a budget NumberField shown only for exchange cars;
    - the entry-level Budget, Status and Rückruf fields are removed;
    - the note stays;
    - when editing, the contact history appears below (newest first: `contactText` + `OUTCOME_LABEL` + car name);
    - it sends `cars: [{ carId, budget }]`;
    - the existing rule "unchanged cars are not sent" still applies: send `cars` only when the list or a budget changed.
  - `CustomerDetail`: the Merkliste section uses `WishCarRows`, and the entry-level Status, Budget and Rückruf lines are removed.
  - `Sidebar`: the badge is `dueCount(wishes.data)`, the same for every role. The comment changes to "the whole team".

- [ ] **Step 1: Write the failing tests** in `test/wishes-web.test.ts` (relative `.ts` import, as in the other web helper tests):
  - `contactText({ userName: 'Brian', channel: 'sms', at: '2026-12-24T10:00:00.000Z' }) === 'Brian · SMS · 24.12.'`, and the phone variant with `Telefon`;
  - `carStatusText` on a cancelled car with 'Keine Antwort' → `'Abgesagt – keine Antwort'`, and with `''` → `'Abgesagt'`;
  - `dueCount` on two entries with 2 due cars and 1 not-due car → 2;
  - `lastContact` returns the newest contact for that car only.
- [ ] **Step 2: Run `npm test`.** It should fail.
- [ ] **Step 3: Implement the helpers and the components.**
- [ ] **Step 4: Run `npm test` and `npm run build`.** Both should pass, and `tsc` for the web (part of the build) should report no type errors.

### Task 5: Web — Merkliste page per car

**Files:**
- Modify: `web/src/pages/Merkliste.tsx`, `web/src/pages/Boerse.tsx` (only if types require it)

**Interfaces:**
- Consumes: `WishCarRows`, `ContactDialog`, `dueCount` and the helpers from Task 4.

- [ ] **Step 1: Rework `Merkliste.tsx`.**
  - "Jetzt anrufen" lists one card per due car. A card shows:
    - the client and their phone;
    - the car and why it's due ("Rückruf fällig" or "<Auto> ist da");
    - the last contact;
    - the buttons "Abgesagt" (a per-car PATCH) and "Kontaktiert" (ContactDialog).
  - Delete the old entry-level `ContactedDialog`.
  - The "Offen" filter uses `entry.open`.
  - The table or list of entries shows `WishCarRows` per entry. The "Nur meine" filter and the waiting time stay.
  - Meistgesucht reads `mostWanted` as before.
  - Remove the imports that are no longer used (`wishOpen` if unused, `WishStatusBadge` if unused).
- [ ] **Step 2: Run `npm test` and `npm run build`.** Both should pass.
- [ ] **Step 3: Smoke-check the bundle.**
  - Run `npm run start:probe` in the background against a fresh `import:all` probe. If there is no source folder, use a copy migrated as in Task 1, step 6.
  - The server should start without migration errors, and `GET http://localhost:3001/` should answer 200.
  - If :3001 is already in use (the user runs the probe), skip this step and say so in the report. Never stop the user's server.
  - Stop only the process you started.
