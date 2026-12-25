# Kunden Data Quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Old sales show "Rabatt unbekannt" instead of 0 %.
- Every phone number uses one format, `015-433-6060`.
- Management can find clients without purchases and possible duplicates, and can merge two clients into one.

**Architecture:**
- **Rabatt:** a new `sales.discountKnown` flag, read by `customerStats`.
- **Phone:** `formatPhone` in the shared rules, applied in `CustomersService` and in the importers, plus a generated
  custom migration for existing rows.
- **Merging:** a merge endpoint in the customers module.
- **Web:** filters on the Kunden page, and a merge dialog on the client page.

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, class-validator, node:test; React 19, React Router 8,
Tailwind 4, Base UI.

**Spec:** `docs/superpowers/specs/2026-12-24-kunden-quality-design.md`

## Global Constraints

- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- The phone format is `ddd-ddd-dddd`. 10 digits, or 9 digits (a leading 0 is added), after removing spaces, `-`, `.`
  and `/`. Anything else is trimmed and otherwise left unchanged.
- Filters and merging are for management only. The server checks this with `@Management()`.
- Migrations come from `npm run db:generate`. For the data conversion use `npx drizzle-kit generate --custom --name <name>`
  and write the SQL in the generated file. The file and its journal entry must come from drizzle-kit.
- Never write to `data/benefactor.db` during development or tests. It is the user's live database, and the
  migration runs on it when they next start the API.
- **Do not commit.** The user checks the changes before any commit, so skip all commit steps.

## Review Focus

- **Phone with spaces and 9 digits:** `"19 312 6717"` becomes `019-312-6717`. Test it in Task 1.
- **A number that is not a phone number:** `"KEINE NR"`, `"555-0100"` and `""` stay as they are, and the hint shows
  for the first two. Test it in Task 1.
- **Merging into itself or into a missing client:** 400 and 404, and nothing changes. Test it in Task 3.
- **Both clients have a Merkliste entry with overlapping cars:** the cars are combined without duplicates, at most
  3, the kept entry's order first. Test it in Task 3.
- **"Ø Rabatt" for a client with only imported sales:** null ("–"), not 0. Test it in Task 2.

---

### Task 1: One phone format

**Files:**
- Modify: `src/domain/rules.ts`, `src/customers/customers.service.ts`, `src/import/import-all.ts`,
  `src/import/import-wishes.ts`, `src/import/cars-sheet.ts` (`fixPhone` becomes `formatPhone`, or delegates to it),
  `web/src/pages/Customers.tsx`, `web/src/pages/CustomerDetail.tsx`
- Create: `drizzle/0012_*.sql` (custom migration, generated)
- Test: `test/rules.test.ts`, `test/api.test.ts`

**Interfaces:**
- Produces:
  - `export function formatPhone(raw: string): string` in `rules.ts`.
  - `export const phoneLooksWrong = (p: string) => p !== '' && !/^\d{3}-\d{3}-\d{4}$/.test(p)`, also in `rules.ts`,
    for the "Format?" hint.
- Use:
  - `CustomersService.resolve` and `update` store `formatPhone(phone)`. The sale copies `customer.phone`, so it
    already gets the formatted number.
  - The import parsers keep returning raw values. The import steps store `formatPhone(...)`.
- The migration's SQL updates `customers.phone` and `sales.phone`. A value counts when, after removing
  `' '`, `'-'`, `'.'` and `'/'`, it is all digits (`NOT GLOB '*[^0-9]*'`) with length 10, or length 9 (prefix `0`).
  It is rewritten as `substr(d,1,3)||'-'||substr(d,4,3)||'-'||substr(d,7,4)`.

- [ ] **Step 1: Write the failing tests.**
  - In `rules.test.ts`, test `formatPhone`:
    - `'0154336060'` → `'015-433-6060'`
    - `'015 433 6060'` → `'015-433-6060'`
    - `'015-433-6060'` stays the same
    - `'193126717'` → `'019-312-6717'`
    - `'19 312 6717'` → `'019-312-6717'`
    - `' KEINE NR '` → `'KEINE NR'`
    - `'555-0100'` stays the same
    - `''` stays `''`
  - In `rules.test.ts`, test `phoneLooksWrong`: true for `'555-0100'` and `'KEINE NR'`, false for `''` and
    `'015-433-6060'`.
  - In `api.test.ts`, add `a phone is stored in one format`: a sale with phone `'0171234567'` shows the customer
    phone `'017-123-4567'`, and the sale's `phone` is the same.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`.
- [ ] **Step 3: Implement the rules, apply them in the service and the imports, and add the migration.** Generate the
  migration with `npx drizzle-kit generate --custom --name phone_format` and write its SQL. Add the hint in both web
  pages.
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. Then check that the migration converts real data:
  1. Copy `data/probe.db` to a temporary file.
  2. Run the migrator on the copy (for example with `DATABASE_URL` set to the copy and a small node one-liner using
     `migrate()` from `drizzle-orm/libsql/migrator`).
  3. Count the phone shapes before and after. No `9999999999` shapes may be left.

---

### Task 2: Rabatt unbekannt for imported sales

**Files:**
- Modify: `src/db/schema.ts`, `src/customers/customers.service.ts` (`customerStats`), `src/import/import-all.ts`,
  `web/src/lib/api.ts` (`Sale.discountKnown`), and any web page that shows a sale's Rabatt (search for
  `discountPercent` in `web/src`)
- Create: `drizzle/0013_*.sql` (generated)
- Test: `test/api.test.ts`, `test/import-all.test.ts`

**Interfaces:**
- Produces: the column `discountKnown: integer('discount_known', { mode: 'boolean' }).notNull().default(true)` on
  `sales`.
  - `import-all` sets it to false for every imported sale.
  - `customerStats.avgDiscount` averages only over bought sales with `discountKnown`, and is null when there are none.
- On the web, a sale with `discountKnown` false shows "unbekannt" wherever a sale's Rabatt is shown.

- [ ] **Step 1: Write the failing tests.**
  - In `api.test.ts`: when a sale's `discount_known` is set to 0 directly in the database, the customer's `avgDiscount`
    leaves it out. A client whose only sale is unknown has `avgDiscount` null.
  - In `import-all.test.ts`: imported sales have `discount_known` 0.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`.
- [ ] **Step 3: Implement it as described in Interfaces.**
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`.

---

### Task 3: Filters for management and merging clients

**Files:**
- Modify:
  - `src/customers/customers.service.ts` (`saleCount` in `customerStats`, and `merge`)
  - `src/customers/customers.controller.ts` (`POST :id/merge`)
  - `web/src/lib/api.ts` (`Customer.saleCount`)
  - `web/src/pages/Customers.tsx` (filters)
  - `web/src/pages/CustomerDetail.tsx` (merge button)
- Create:
  - `web/src/pages/MergeDialog.tsx`
  - `web/src/lib/duplicates.ts` (a pure helper)
- Test: `test/api.test.ts`, `test/duplicates.test.ts`

**Interfaces:**
- **Server:**
  - `customerStats` adds `saleCount: rows.length` (all of the client's sales, including reservations).
  - `CustomersService.merge(id: number, intoId: number): Promise<void>` follows the rules in spec section 4, in one
    transaction.
  - `@Management() @Post(':id/merge') @HttpCode(204)` takes the body `{ intoId: number }` (`@IsInt()`).
- **Web helper:** `findDuplicates(customers: { id: number; name: string; phone: string }[]): number[][]` returns
  groups of ids (each group with 2 or more), sorted by the first member's name. Two clients belong together when:
  - their phone digits are equal and there are 9 or more of them; or
  - their names are equal after lower-casing, NFKD normalising and keeping only `a–z`.

  Groups are transitive: if A matches B and B matches C, all three are one group.
- **Kunden page:** management sees a filter row with "Alle", "Ohne Käufe" (`saleCount === 0`) and "Mögliche Duplikate".
  The duplicates view shows the groups one after another, divided by a thin line.
- **Client page:** management sees the button "Zusammenführen mit …". `MergeDialog` contains:
  - a CustomerField to pick the client to keep (excluding the current one);
  - the summary "N Verkäufe und der Merkliste-Eintrag wechseln zu <Name>. <Aktueller Name> wird gelöscht.";
  - a danger button "Zusammenführen".

  On success it navigates to `/kunden/<intoId>` with `replace: true`.

- [ ] **Step 1: Write the failing tests.**
  - `duplicates.test.ts`:
    - the same phone digits in different formats make one group;
    - "Nick O´Brien" and "Nick O Brien" make one group;
    - A–B by phone plus B–C by name make one group of 3;
    - a phone with fewer than 9 digits never matches;
    - single clients are left out.
  - `api.test.ts` (`describe('merging customers')`):
    - The sales move, keeping the name stored on each sale. The merged client is gone, and the kept one has the sum
      of the purchases.
    - An empty phone is filled from the merged client.
    - Merkliste:
      - only the merged client has an entry: it moves over;
      - both have entries with cars [A,B] (kept) and [B,C] (merged): the result is [A,B,C], and the notes are joined.
    - Merging into itself answers 400, a missing client answers 404, and a salesman gets 403.
    - `saleCount` counts a reservation.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`.
- [ ] **Step 3: Implement the server, then the helper, then the pages.**
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`, `npm run typecheck` and `npm run build`.
