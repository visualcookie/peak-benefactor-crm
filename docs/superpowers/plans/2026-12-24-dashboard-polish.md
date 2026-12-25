# Dashboard & Verkaufen Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Dashboard shows sales week by week and can hide delivered sales. Catalogue orders are flagged with
their 7-day delivery date. The header gets quick actions, and a new sale is highlighted on the Dashboard right
after it is saved.

**Architecture:**
- The backend adds `sales.catalogOrder`. It is set at creation and by the trial import.
- The web reworks `SalesOverview` (`web/src/pages/Sales.tsx`) and `SalesTable`, adds header buttons to the
  Dashboard, and changes the end of the sale flow (`SalePanel` → navigate).

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, node:test; React 19, React Router 8, Tailwind 4,
Base UI.

**Spec:** `docs/superpowers/specs/2026-12-24-dashboard-polish-design.md`

## Global Constraints

- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- Weeks run Monday to Sunday, Berlin time. Use `weekStart()` / `berlinDay()` from `src/domain/rules.ts`
  (the web imports rules.ts directly) and the helpers in `web/src/lib/format.ts` (`isoWeek`, `weekRange`,
  `berlinDay`).
- The delivery date is the sale's Berlin day + 7 days.
- The localStorage key is `dashboard.hideDelivered`, stored as `'1'` or `'0'`. The default is off.
- Migrations come from `npm run db:generate`, never written by hand.
- Lazily loaded page modules export only components.
- **Do not commit.** The user checks first, so skip every commit step.

## Review Focus

- **A sale on Sunday 23:30 Berlin** belongs to that week, not the next. Test it in Task 2 with a pure
  week-filter helper.
- **A catalogue order that is delivered** shows no "Lieferung bis". One that is past its date and not
  delivered shows the date in red. Test it in Task 2 with a pure `deliveryDue` helper.
- **A showroom-unit sale of a car outside the week** is not a catalogue order. Neither is a restock (the car
  is in the week). Test it in Task 1.
- **The highlighted sale is in an earlier week's open block, or hidden by "Ausgelieferte ausblenden".** A new
  sale is never delivered and is always this week, so it is always visible. Make sure the highlight looks
  in both blocks.
- **The quick-action Merkliste dialog after saving** closes and refreshes. It must not navigate away.

---

### Task 1: `sales.catalogOrder` (backend + import)

**Files:**
- Modify: `src/db/schema.ts`, `src/sales.service.ts`, `src/import/import-all.ts`, `web/src/lib/api.ts` (`Sale.catalogOrder: boolean`)
- Create: `drizzle/0011_*.sql` (generated)
- Test: `test/api.test.ts`, `test/import-all.test.ts`

**Interfaces:**
- Produces:
  - The column `catalogOrder: integer('catalog_order', { mode: 'boolean' }).notNull().default(false)` on `sales`.
  - `SalesService.create` sets it to `!unit && !car.inWeek`.
  - `list` returns it, as part of the sale row.
  - `import-all`: an unsettled sale whose `weekStart` is the current week, whose car is not in the week and
    that isn't a `showroomSale` gets `catalogOrder` true. Every other imported sale gets false.

- [ ] **Step 1: Write failing tests** in `test/api.test.ts` (new `describe('catalogue order')`):
  - `a car outside the week without a unit is a catalogue order`: as management (or a salesman, if the rules
    allow the sale), sell a car that isn't in the week and has no unit. Its list row has `catalogOrder` true.
  - `a week car and a showroom unit are not`: sell a week car, which gives false. Sell a unit of a car
    outside the week, which also gives false.

  And in `test/import-all.test.ts`: the open current-week sale of a car that isn't in the week has
  `catalog_order` 1.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`. They fail because the column is missing.
- [ ] **Step 3: Add the column and generate the migration.** Set it in `create` and in `import-all`, and add
  it to the web type.
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. All pass.

---

### Task 2: Dashboard week view, filter, Katalog tag, quick actions, highlight after a sale

**Files:**
- Modify:
  - `web/src/pages/Sales.tsx` (`SalesOverview`)
  - `web/src/pages/SalesTable.tsx` (Katalog tag, delivery date, highlight)
  - `web/src/pages/Dashboard.tsx` (header buttons)
  - `web/src/pages/SalePanel.tsx` (navigate after saving)
  - `web/src/pages/WishDialog.tsx`, only if it needs a small change to open with no customer from the Dashboard
- Create: `web/src/lib/weeks.ts` (pure helpers)
- Test: `test/weeks.test.ts`. Node runs it with type stripping. Import the helper by relative path, the way
  `test/rules.test.ts` imports `src/domain/rules.ts`.

**Interfaces:**
- Consumes: `Sale.catalogOrder` (Task 1).
- Produces, in `web/src/lib/weeks.ts`:
  - `addWeeks(weekStart: string, n: number): string`: calendar arithmetic on `YYYY-MM-DD`, in UTC.
  - `inWeek(createdAt: string, weekStart: string): boolean`: true when the Berlin day of `createdAt` is from
    `weekStart` to `weekStart` + 6.
  - `deliveryDue(sale: { createdAt: string; catalogOrder: boolean; status: SaleStatus }, today: string): { date: string; late: boolean } | null`:
    - `null` unless `catalogOrder` is set and the status isn't delivered;
    - otherwise the date is the Berlin day + 7, and `late` is `date < today`.
- UI:
  - `SalesOverview`:
    - The state `week`, starting at `weekStart()`.
    - The header shows ‹, the label `KW <isoWeek> · <weekRange>`, ›, "Diese Woche" (only when not on the
      current week), and the switch "Ausgelieferte ausblenden" (localStorage).
    - Block "Noch offen aus früheren Wochen": sales whose Berlin day is before the shown week's start and
      whose status isn't delivered. Show it only on the current week, and only if it isn't empty.
    - Then the week's table.
    - Empty text: "Keine Verkäufe in dieser Woche."
  - `SalesTable`:
    - A tag "Katalog" next to the car for `catalogOrder`.
    - Under it "Lieferung bis DD.MM.YYYY" from `deliveryDue`, in red (`text-red-400` or the danger style
      from `web/src/ui/styles.ts`) when it is late.
    - A prop `highlightId?: number`: that row gets a gold pulse for about 3 s (Tailwind
      `animate-[pulse_1s_ease-in-out_3]` with a gold background or ring), and `scrollIntoView({ block: 'center' })`
      once.
  - Dashboard header actions:
    - The button "Neuer Verkauf" goes to `/verkaufen`.
    - The button "Auf die Merkliste" opens `WishDialog` with no customer.
    - Management also keeps "Zur Buchhaltung →".
  - `SalePanel`: after a successful POST, `navigate('/', { state: { highlightSale: result.id } })`, instead of
    `onDone()` closing the panel.
    - The Dashboard reads `location.state?.highlightSale` and passes it down.
    - Then it clears the state with `navigate('.', { replace: true, state: null })` after reading, so a
      reload doesn't pulse again.

- [ ] **Step 1: Write failing tests** in `test/weeks.test.ts`:
  - `addWeeks('2026-12-21', 1) === '2026-12-28'`, `addWeeks('2026-12-28', -1) === '2026-12-21'`, and the
    year change `addWeeks('2026-12-28', 1) === '2027-01-04'`.
  - `inWeek`:
    - `'2026-12-27T22:30:00.000Z'` (Sunday 23:30 Berlin) is in week `'2026-12-21'`;
    - `'2026-12-27T23:30:00.000Z'` (Monday 00:30) is not.
  - `deliveryDue`:
    - a catalogue order from `'2026-12-22T11:00:00.000Z'`, status ordered, gives date `'2026-12-29'`, late
      false on `'2026-12-29'` and late true on `'2026-12-30'`;
    - delivered gives null;
    - `catalogOrder` false gives null.
- [ ] **Step 2: Run the tests and check they fail.** Run `npm test`. The module is missing.
- [ ] **Step 3: Implement the helpers and the UI** as in Interfaces.
- [ ] **Step 4: Run the tests and check they pass.** Run `npm test`. All pass. Then run `npm run typecheck`
  (no errors) and `npm run build`, which should print "built in".
