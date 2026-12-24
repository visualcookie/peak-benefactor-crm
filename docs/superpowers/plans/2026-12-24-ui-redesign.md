# UI redesign, vehicle pictures, margins: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Routed React front end with a left sidebar and the graphics app's look, car pictures stored by the CRM, and margin-based prices (VK Woche, VK Katalog).

**Architecture:** Prices are pure functions in `src/domain/rules.ts`, used by API, import and UI. The API stores a margin per car and calculates prices on read; pictures are files on the data volume served under `/media/cars`. The front end is rebuilt with React Router 8, Tailwind 4 and Base UI, one module per page.

**Tech Stack:** NestJS 12, Drizzle 0.45 + libSQL, React 19, React Router 8.5, Tailwind CSS 4.3 (`@tailwindcss/vite`), `@base-ui/react` 1.10, Fontsource (`@fontsource-variable/manrope`, `@fontsource-variable/cormorant-garamond`), node:test.

**Spec:** `docs/superpowers/specs/2026-12-24-ui-redesign-design.md` (read it with this plan). Older rules: `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md`, `AGENTS.md`.

## Global Constraints

- German UI, English code. ESM: relative imports in `src/` end in `.js`. No Prisma.
- Salesmen never receive `costPrice` or `margin` from the API (cars, units, sales).
- Money is whole dollars (integers). Margin and markup are integers in tenths of a percent (22.5 % → 225). Default Katalogaufschlag 625.
- VK Woche = `Math.ceil(costPrice * (1000 + margin) / 1_000_000) * 1000`. VK Katalog = `Math.ceil(costPrice * (1000 + markup) / 10_000_000) * 10_000` for `core|upscale|top`, else `null`.
- Pictures: `image/webp|jpeg|png`, max 8 MB, type from magic bytes; stored in `IMAGES_DIR` (default `./data/images`) under `cars/<carId>-<sha256 first 10 hex>.<webp|jpg|png>`; served at `/media/cars/<file>`.
- Number format `130.000 $`, percent `22,5 %` (`de-DE`). Dark theme only; gold accent `#c4a574`; headings Cormorant Garamond, text Manrope.
- No `alert()`, `confirm()`, `prompt()` in `web/`.
- `npm test` builds the API and runs `test/*.test.ts`; `npm run typecheck` covers API and web. Both must pass after every task.
- The folder is not a git repository: commit steps apply only once the owner has run `git init`; otherwise the checkpoint is a green `npm run typecheck && npm test`.

## Review Focus

- An upload over 8 MB answers 413 with a German message, not a 500 or a hung request (test in Task 4).
- A file sent as `image/png` whose bytes are not an image is refused with 400 (Task 4).
- Renaming a car to a name that already exists answers 409, not 500 (Task 2).
- `/media/cars/<missing>.webp` answers 404, not the app's `index.html` (Task 4).
- Selling the showroom unit of a car in this week's catalogue with a restock price uses VK Woche, not the restock price (Task 1, Task 3).

---

### Task 1: Price rules

**Files:**
- Modify: `src/domain/rules.ts`
- Test: `test/rules.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_CATALOG_MARKUP = 625`
  - `weekPrice(costPrice: number, margin: number): number`
  - `catalogPrice(costPrice: number, category: Category, markup: number): number | null`
  - `interface PriceSituation { inWeek: boolean; restockPrice: number | null; hasFreeUnit: boolean; sellsShowroomUnit: boolean; weekPrice: number; catalogPrice: number | null }`
  - `listPrice(s: PriceSituation): number`: `sellsShowroomUnit` → weekPrice; else `inWeek` → restockPrice ?? weekPrice; else `hasFreeUnit` → weekPrice; else catalogPrice ?? weekPrice.

- [ ] **Step 1: Write the failing tests** (values from the sheet)

```ts
test('VK Woche: EK plus margin, rounded up to 1,000', () => {
  assert.equal(weekPrice(130_000, 225), 160_000); // 811
  assert.equal(weekPrice(220_000, 203), 265_000); // Jubilee
  assert.equal(weekPrice(6_000, 300), 8_000);     // Panto
  assert.equal(weekPrice(25_000, 0), 25_000);
});
test('VK Katalog: EK plus 62.5 %, rounded up to 10,000, not for Sondermodell or Börse', () => {
  assert.equal(catalogPrice(130_000, 'upscale', DEFAULT_CATALOG_MARKUP), 220_000);
  assert.equal(catalogPrice(6_000, 'core', 625), 10_000);
  assert.equal(catalogPrice(315_000, 'top', 625), 520_000); // Krieger
  assert.equal(catalogPrice(195_000, 'none', 625), null);
});
test('list price per situation', () => {
  const base = { inWeek: false, restockPrice: null, hasFreeUnit: false, sellsShowroomUnit: false, weekPrice: 34_000, catalogPrice: 50_000 };
  assert.equal(listPrice({ ...base, inWeek: true }), 34_000);
  assert.equal(listPrice({ ...base, inWeek: true, restockPrice: 37_400 }), 37_400);
  assert.equal(listPrice({ ...base, inWeek: true, restockPrice: 37_400, hasFreeUnit: true, sellsShowroomUnit: true }), 34_000);
  assert.equal(listPrice({ ...base, hasFreeUnit: true }), 34_000);
  assert.equal(listPrice(base), 50_000);
  assert.equal(listPrice({ ...base, catalogPrice: null }), 34_000);
});
```

- [ ] **Step 2: Run** `npm test` → the three new tests FAIL (`weekPrice is not a function`).
- [ ] **Step 3: Implement** the Produces list in `src/domain/rules.ts` (no imports, integer formulas from Global Constraints).
- [ ] **Step 4: Run** `npm test` → all PASS.
- [ ] **Step 5: Commit** `git commit -m "price rules: VK Woche, VK Katalog, list price"`

### Task 2: Margin in the data model, catalogue and car API, settings

**Files:**
- Modify: `src/db/schema.ts`, `src/catalog.service.ts`, `src/admin.controller.ts`, `src/app.module.ts`
- Create: `src/settings.service.ts`, `drizzle/0001_*.sql` (generated)
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: Task 1 functions.
- Produces:
  - Schema: `cars.margin` (`integer('margin').notNull().default(0)`), `cars.image` (`text('image')`, nullable), `cars.week_price` removed; `settings = sqliteTable('settings', { key: text('key').primaryKey(), value: integer('value').notNull() })`.
  - `SettingsService.catalogMarkup(): Promise<number>` (default 625 when unset), `SettingsService.setCatalogMarkup(value: number): Promise<void>`.
  - `CatalogEntry` (exported type from `catalog.service.ts`): car columns except `image`, plus `weekPrice`, `catalogPrice`, `listPrice` (`sellsShowroomUnit: false`), `restockPrice` (this week's `priceOverride` or null), `imageUrl: string | null` (`/media/cars/<image>`), `inWeek`, `quota`, `quotaLeft`, `units: { id; costPrice; boughtAt }[]`.
  - `CatalogService.entries(week?): Promise<CatalogEntry[]>`; `forSalesman(e: CatalogEntry)` returns the entry without `costPrice`, `margin` and units' `costPrice`.
  - `GET /api/catalog` (salesmen get `forSalesman`), `POST /api/cars` → `{ id }` 201, `PUT /api/cars/:id` → 204, 404 unknown id, 409 duplicate name. Body `CarDto { name, maker, klass, category, costPrice, margin (int 0–10000), businessPrice?: number | null, note?: string }`; omitted `businessPrice` stores null, omitted `note` stores `''`.
  - `GET /api/settings` → `{ catalogMarkup }`, `PUT /api/settings` body `{ catalogMarkup: int 0–10000 }` → 204. Management only.
  - The old `price` field on catalogue entries is gone; `listPrice` replaces it.

- [ ] **Step 1: Write the failing API tests** in `test/api.test.ts`; change `addCar` to send `margin` instead of `weekPrice`, with margins that keep today's VK Woche so existing expectations hold: cost 15 000 → margin 333 (20 000), 50 000 → 600 (80 000), 30 000 → 333 (40 000), 10 000 → 600 (16 000), Pool Car 10 000 → 1000 (20 000):
  - `car prices are calculated from EK and margin`: add `{ costPrice: 130_000, margin: 225, category: 'upscale' }` → management catalogue entry has `weekPrice 160_000`, `catalogPrice 220_000`, `listPrice 220_000` (not in week, no unit).
  - `salesmen get neither EK nor margin`: `JSON.stringify(salesCatalog)` contains neither `"costPrice"` nor `"margin"`.
  - `editing a car changes its prices`: `PUT /api/cars/:id` with margin 300 → 204, `weekPrice` updated; `PUT /api/cars/99999` → 404; renaming to an existing car's name → 409.
  - `the catalogue markup is a setting`: `GET /api/settings` → `{ catalogMarkup: 625 }`; `PUT` 700 → 204; entry's `catalogPrice` follows; salesman `GET /api/settings` → 403; reset to 625 after.
- [ ] **Step 2: Run** `npm test` → new tests FAIL.
- [ ] **Step 3: Change the schema** and run `npm run db:generate` → creates `drizzle/0001_*.sql`; check the SQL keeps existing car rows (drizzle-kit rebuilds the SQLite table with `INSERT INTO __new_cars SELECT …`).
- [ ] **Step 4: Implement** `SettingsService`, the catalogue fields, `forSalesman`, the DTO and routes. Map the unique violation to 409 by walking `error.cause` for `SQLITE_CONSTRAINT_UNIQUE`.
- [ ] **Step 5: Run** `npm run typecheck && npm test` → PASS (fix `sales.service.ts` and `web/src` compile errors from the removed `price`/`weekPrice` minimally; the web is rebuilt later).
- [ ] **Step 6: Commit** `git commit -m "margin per car, calculated prices, catalogue markup setting"`

### Task 3: Sales use the list price rule

**Files:**
- Modify: `src/sales.service.ts`
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: `listPrice`, `CatalogEntry` (Task 1, 2).
- Produces: sale `listPrice` = business price when chosen, else `listPrice({ inWeek, restockPrice, hasFreeUnit: units.length > 0, sellsShowroomUnit: Boolean(unit), weekPrice, catalogPrice })`. The 10 % discount check uses it.

- [ ] **Step 1: Write the failing tests:**
  - `management orders on request at VK Katalog`: car cost 20 000, margin 250 (VK Woche 25 000, VK Katalog 40 000), not in week, no unit; management sells for 40 000 → stored `listPrice` 40 000, approval `none`; a sale at 35 000 → approval `approved` with reason `Rabatt ab 10 %`.
  - `the showroom unit sells at VK Woche even with a restock price`: car in week with `priceOverride` 30 000, VK Woche 25 000, one unit; salesman sells the unit for 25 000 → stored `listPrice` 25 000, approval `pending` (reason `Verkauf des Ausstellers` only).
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** in `SalesService.create`.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `git commit -m "sales start from the list price rule"`

### Task 4: Picture storage, upload and serving; removing showroom units

**Files:**
- Create: `src/images/storage.ts`, `src/images/images.controller.ts`
- Modify: `src/setup.ts`, `src/app.module.ts`, `src/admin.controller.ts`, `src/catalog.service.ts`
- Test: `test/api.test.ts`, `test/images.test.ts`

**Interfaces:**
- Produces (`src/images/storage.ts`, no Nest imports):
  - `imagesDir(): string` → `process.env.IMAGES_DIR ?? join(process.cwd(), 'data', 'images')`
  - `detectImageType(bytes: Uint8Array): 'webp' | 'jpg' | 'png' | null` (RIFF….WEBP, `FF D8 FF`, `89 50 4E 47 0D 0A 1A 0A`)
  - `writeCarImage(carId: number, bytes: Uint8Array): Promise<string>` → file name; creates `cars/` if missing; throws `Error('Bild ungültig.')` when the type is unknown.
  - `deleteCarImage(file: string | null): Promise<void>` (ignores a missing file; refuses names with `/`, `\` or `..`).
- Routes (management): `PUT /api/cars/:id/image` raw body → `{ imageUrl }` 200; `DELETE /api/cars/:id/image` → 204; `DELETE /api/showroom/:id` → 204, 404 unknown, 409 `Aussteller gehört zu einem Verkauf.` when any sale references it.
- `configureApp`: `express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '8mb' })` on `/api/cars/:id/image`; a too-large body answers 413 `{ message: 'Datei ist zu groß (max. 8 MB).' }`; static `/media/cars` from `<imagesDir>/cars` with `maxAge: '365d', immutable: true, fallthrough: false`; the SPA fallback skips `/api` and `/media`.

- [ ] **Step 1: Write the failing unit tests** in `test/images.test.ts` (import `src/images/storage.ts` with strip-types; set `IMAGES_DIR` to a temp dir that does not exist yet): `detectImageType` for a 12-byte WebP header, JPEG and PNG signatures and `'hello'`; `writeCarImage(7, png)` creates the folder and returns `/^7-[0-9a-f]{10}\.png$/`; same bytes → same name; `deleteCarImage('../x')` throws.
- [ ] **Step 2: Write the failing API tests** (set `IMAGES_DIR` to a temp dir in `before`): upload a small valid PNG as management → 200, `imageUrl` in the catalogue, `GET imageUrl` → 200 `image/png`; replacing it deletes the old file from disk; salesman upload → 403; `image/png` with text bytes → 400; a 9 MB body → 413 with the German message; `GET /media/cars/missing.webp` → 404 and not `text/html`; `DELETE /api/cars/:id/image` → 204 and `imageUrl` null; `DELETE /api/showroom/:id` → 204 for a free unit, 409 for one referenced by a sale (also a rejected one).
- [ ] **Step 3: Run** `npm test` → FAIL.
- [ ] **Step 4: Implement** storage, routes and `configureApp` changes.
- [ ] **Step 5: Run** `npm run typecheck && npm test` → PASS.
- [ ] **Step 6: Commit** `git commit -m "car pictures: storage, upload, serving; remove showroom units"`

### Task 5: Imports: margin from the sheet, pictures from the graphics app

**Files:**
- Modify: `src/import/cars-sheet.ts`, `src/import/import-cars.ts`, `test/cars-sheet.test.ts`, `test/import-cars.test.ts`
- Create: `src/import/import-images.ts`, `test/import-images.test.ts`
- Modify: `package.json` (script `import:images`)

**Interfaces:**
- Consumes: `weekPrice` (Task 1), `writeCarImage`, `deleteCarImage` (Task 4).
- Produces:
  - `parsePercent(cell: string): number | null` → tenths (`'22,5'` → 225, `'22.5'` → 225, `'20'` → 200, `''` → null, else NaN).
  - `SheetCar`: `weekPrice` replaced by `margin: number` and `sheetWeekPrice: number | null`. "Marge %" is a required column; "VK Woche" becomes optional.
  - `import-cars` prints `Abweichung VK Woche: <name> (Liste X $, berechnet Y $)` for every car where `sheetWeekPrice !== weekPrice(costPrice, margin)`; still imports.
  - `npm run import:images -- <baseUrl> [--overwrite]`: GET `<baseUrl>/api/vehicles` (`[{ name, image }]`), match DB cars by exact name, then by trimmed lower case; skip cars with a picture unless `--overwrite`; download `<baseUrl><image>`, `writeCarImage`, set `cars.image`, delete the replaced file. Prints `Kopiert: n`, `Übersprungen (hat schon ein Bild): n`, `Ohne Treffer in der App: names`, `Ohne Treffer im Grafik-Tool: names`, `Fehler: name: reason`. Exit code 1 when there are errors.

- [ ] **Step 1: Write the failing tests:** `parsePercent` cases above; `readCars` reads margin 225 for `"22,5"`; a missing "Marge %" column is refused (`Spalten fehlen: Marge %`); import test: a row whose sheet VK Woche is 1 000 off prints the `Abweichung` line and imports; `import-images` against a local `node:http` server serving `/api/vehicles` and two PNGs: copies both, second run skips both, `--overwrite` copies again and removes the old files, a name unknown to the CRM is listed under `Ohne Treffer in der App`, a 404 picture is listed under `Fehler`.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm test` → PASS.
- [ ] **Step 5: Commit** `git commit -m "import margins and pictures"`

### Task 6: Front-end foundation: theme, router, sidebar, sign-in, UI kit

**Files:**
- Modify: `package.json` (devDependencies: `tailwindcss`, `@tailwindcss/vite`, `@base-ui/react`, `react-router`, `@fontsource-variable/manrope`, `@fontsource-variable/cormorant-garamond`, all `@latest`), `web/vite.config.ts`, `web/index.html`, `web/tsconfig.json` (include `../src/domain/rules.ts`)
- Create: `web/src/styles.css`, `web/src/main.tsx` (replace), `web/src/lib/api.ts`, `web/src/lib/format.ts`, `web/src/lib/session.tsx`, `web/src/layout/AppLayout.tsx`, `web/src/layout/Sidebar.tsx`, `web/src/layout/RequireManagement.tsx`, `web/src/ui/*.tsx`, `web/src/pages/Login.tsx`, `web/src/pages/NotFound.tsx`, `web/public/brand/benefactor-logo.jpg` (copy from `https://benefactor-gfx.sloth.sh/brand/benefactor-logo.jpg`)
- Delete: `web/src/style.css`, `web/src/api.ts` (moved)

**Interfaces:**
- Produces:
  - `lib/api.ts`: `api<T>(path, method?, body?)`; `uploadImage(carId: number, blob: Blob): Promise<{ imageUrl: string }>`; `useApi<T>(path: string | null): { data?: T; error: string; loading: boolean; reload(): void }` that also reloads when `refresh()` is called; `refresh(): void`. Types `User`, `CatalogCar` (fields of Task 2's entry; `costPrice?`, `margin?` optional), `Sale`, `Provision`, `Settings`.
  - `lib/format.ts`: `money(n)`, `percent(tenths)` → `22,5 %`, `date(iso)`, `isoWeek(weekStart: string): number`, `weekRange(weekStart)` → `21.12.–27.12.2026`, `STATUS`, `APPROVAL`, `CATEGORY` (`core: 'Kernmodell', upscale: 'Gehoben', top: 'Topmodell', none: 'Sondermodell'`).
  - `lib/session.tsx`: `SessionProvider`, `useSession(): { user: User; logout(): Promise<void> }`.
  - `ui/`: `Button` (variants `primary | ghost | danger`), `TextField`, `NumberField` (Base UI, `locale="de-DE"`), `Select`, `Dialog`, `useConfirm(): (text: string, confirmLabel?: string) => Promise<boolean>` (Base UI AlertDialog), `ToastProvider` + `useToast(): { success(text), error(text) }` (Base UI Toast), `act(action: () => Promise<unknown>, success?: string)` hook variant `useAct()` that toasts errors and calls `refresh()`, `CarImage({ car, className })` (img with `loading="lazy"` or placeholder "Bild folgt" + maker), `Badge`, `PageHeader({ title, actions? })`, `Loading`, `Empty({ text })`, `ErrorState({ text })`.
  - Routes (`createBrowserRouter`, pages lazy): `/anmelden`; layout route with `/verkaufen`, `/verkaufen/:carId`, `/verkaeufe`, `/provision`, `/kunden`, and under `RequireManagement`: `/freigaben`, `/fahrzeuge`, `/fahrzeuge/neu`, `/fahrzeuge/:id`, `/wochensortiment`, `/team`; `/` → `/verkaufen`; `*` → NotFound. Pages not built yet render `Empty` with "Kommt gleich." until their task.
  - Sidebar (left, `lg:` fixed 16rem; below `lg` a Base UI Dialog drawer opened by a menu button): logo, groups "Verkauf" and "Leitung" (management only) with the spec's labels, a pending count badge on Freigaben (`GET /api/sales`, `approval === 'pending'`), user name and "Abmelden" at the bottom. Active item: gold text and a left gold bar (`NavLink`).
  - Login: email form; with `#token=` in the address a single "Anmelden" button redeems (click required, as today), then navigates to `/verkaufen`.

- [ ] **Step 1: Install** the packages; add `@tailwindcss/vite` to `web/vite.config.ts`.
- [ ] **Step 2: Theme** in `styles.css`: `@import "tailwindcss"`, Fontsource imports, `@theme` tokens `--color-ink: #0b0b0c`, `--color-gold: #c4a574`, `--font-display`, `--font-body`; body background as the graphics app (radial gold glow `#c4a5741f` over ink).
- [ ] **Step 3: Implement** the Produces list.
- [ ] **Step 4: Verify** `npm run typecheck && npm run build` → no errors; `npm run dev`, sign in through the console link, check: sidebar on the left, management group hidden for a salesman, `/fahrzeuge` as salesman redirects to `/verkaufen`, `/xyz` shows NotFound, under 1024 px the drawer opens and closes with Escape.
- [ ] **Step 5: Commit** `git commit -m "front end: theme, router, sidebar, sign-in, UI kit"`

### Task 7: Verkaufen

**Files:**
- Create: `web/src/pages/Sell.tsx`, `web/src/pages/SalePanel.tsx`, `web/src/pages/CarCard.tsx`
- Delete: `web/src/Sell.tsx`

**Interfaces:**
- Consumes: `useApi<CatalogCar[]>('catalog')`, `CarImage`, `Badge`, `useAct`, `money`.
- Produces: `CarCard({ car, selected, onSelect })`, used only by `Sell.tsx`.

- [ ] **Step 1: Implement** the page per spec "Verkaufen": filter `Alle | Wochensortiment | Lagerfahrzeuge | Auf Anfrage` (last for management only) as a Base UI ToggleGroup; default Wochensortiment when any car is in the week; search over name and maker; `/` focuses search; grid `grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]`; badges `Woche · noch {quotaLeft}/{quota}`, `Kontingent erschöpft`, `Aussteller vor Ort` (+ count when > 1), `Auf Anfrage`. Salesmen see only sellable cars (in week with quota left, or with a free unit).
- [ ] **Step 2: Implement** `SalePanel` at `/verkaufen/:carId` (right panel on `lg`, full-width sheet below): car picture and note; showroom unit choice (radio list by `boughtAt` when > 1, checkbox when 1) switches the prefilled price to `weekPrice`; Gewerbepreis switch with required "Gewerbeschein wurde gezeigt" checkbox; fields as today; Escape and "Schließen" go back to `/verkaufen` keeping the filter (`?filter=`); success toast `Verkauf gespeichert.` or `Gespeichert. Wartet auf Freigabe der Leitung.`, then `refresh()` and close.
- [ ] **Step 3: Verify** `npm run typecheck && npm run build`; in the browser as salesman and management: filters, search, `/`, selling a week car decrements "noch", selling the unit shows the approval toast, back button closes the panel.
- [ ] **Step 4: Commit** `git commit -m "Verkaufen: picture cards and sale panel"`

### Task 8: Verkäufe, Provision, Kunden, Freigaben, Team

**Files:**
- Create: `web/src/pages/Sales.tsx`, `web/src/pages/SalesTable.tsx`, `web/src/pages/Provision.tsx`, `web/src/pages/Customers.tsx`, `web/src/pages/Approvals.tsx`, `web/src/pages/Team.tsx`
- Delete: `web/src/Overview.tsx`, `web/src/Management.tsx`, `web/src/SalesTable.tsx`, `web/src/Settings.tsx`

**Interfaces:**
- Consumes: `useApi`, `useAct`, `useConfirm`, `Select`, `NumberField`, format helpers.

- [ ] **Step 1: Implement** each page with today's behaviour (see the deleted files) in the new style, per spec sections. Confirmations via `useConfirm` (`Verkauf löschen?`, `{money(total)} als ausgezahlt markieren?`, `{name} sperren?`). Freigaben shows car picture, seller, customer, price vs list price, reason, "Freigeben"/"Ablehnen"; empty state "Keine offenen Freigaben."
- [ ] **Step 2: Verify** `npm run typecheck && npm run build`; `grep -rnE "alert\(|confirm\(|prompt\(" web/src` → only `useConfirm` usages; browser: payout flow, approve/reject updates the sidebar badge, date filter, customer search.
- [ ] **Step 3: Commit** `git commit -m "sales, provision, customers, approvals, team pages"`

### Task 9: Fahrzeuge, Fahrzeug bearbeiten, picture crop

**Files:**
- Create: `web/src/pages/Cars.tsx`, `web/src/pages/CarEdit.tsx`, `web/src/pages/ImageCropDialog.tsx`, `web/src/pages/ShowroomUnits.tsx`, `web/src/pages/MarkupDialog.tsx`

**Interfaces:**
- Consumes: `weekPrice`, `catalogPrice` from `../../../src/domain/rules.ts`; `uploadImage`; `GET|PUT /api/settings`; Task 2 and 4 routes.
- Produces: `ImageCropDialog({ file: File, open, onClose, onDone(blob: Blob) })`: 16:9 frame, drag to move, Base UI slider or range input to zoom (1×–3×), output `canvas.toBlob(…, 'image/webp', 0.85)` at 1280×720; refuses files over 8 MB or not `image/*` with `Datei ist zu groß (max. 8 MB).` / `Bild ungültig.`

- [ ] **Step 1: Implement** `Cars` per spec (table, search, category filter, header line with `MarkupDialog`, "Neues Fahrzeug").
- [ ] **Step 2: Implement** `CarEdit` for `/fahrzeuge/:id` and `/fahrzeuge/neu`: fields with Base UI Field and NumberField (margin with one decimal, entered as percent, sent as tenths), live VK Woche / VK Katalog beside them, VK Gewerbe optional (empty → null), save → toast `Gespeichert.` and stay; server errors shown at the form; new car → navigate to `/fahrzeuge/:id` after create so a picture can be added.
- [ ] **Step 3: Implement** picture area (click or drop a file → `ImageCropDialog` → `uploadImage` → toast) and "Bild entfernen" with `useConfirm`; `ShowroomUnits` list with "Aussteller hinzufügen" (EK prefilled) and "Entfernen" (409 message shown as toast).
- [ ] **Step 4: Verify** `npm run typecheck && npm run build`; browser: margin `22,5` gives VK Woche 160.000 $ for EK 130.000 $, VK Katalog 220.000 $; upload a large JPG, crop, see it on Verkaufen; change Katalogaufschlag and see VK Katalog change; remove a free unit.
- [ ] **Step 5: Commit** `git commit -m "cars list, edit page, picture crop"`

### Task 10: Wochensortiment

**Files:**
- Create: `web/src/pages/Weekly.tsx`

**Interfaces:**
- Consumes: `PUT /api/weekly/:carId` `{ quota?, priceOverride? }`, `DELETE /api/weekly/:carId`, `weekStart` from rules, `isoWeek`, `weekRange`, `useConfirm`.

- [ ] **Step 1: Implement** per spec "Wochensortiment": heading `KW {n} · {range}`; two columns on `lg` (stacked below); left list with search and thumbnails, click adds; right list with thumbnail, `noch {quotaLeft} von {quota}`, quota NumberField and restock price NumberField (empty = clear: send `priceOverride` omitted to reset), save on blur or Enter with the current other value; "←" removes, with `useConfirm('{name} hat diese Woche schon {n} Verkäufe. Trotzdem entfernen?')` when `quota - quotaLeft > 0`; empty texts `Alle Fahrzeuge sind ausgewählt.`, `Keine Treffer.`, `Noch keine Auswahl.`
- [ ] **Step 2: Verify** `npm run typecheck && npm run build`; browser: add, change quota, set and clear a restock price (Verkaufen shows the new price), remove with and without sales.
- [ ] **Step 3: Commit** `git commit -m "weekly catalogue picker"`

### Task 11: Data, docs and final check

**Files:**
- Modify: `README.md`, `AGENTS.md`, `Dockerfile` (only if `IMAGES_DIR`/volume needs it; `/app/data` already holds `data/images`)

- [ ] **Step 1: Local data:** with the owner's app stopped or running, `npm run import:cars -- data/import/gesamtsortiment-2.0.csv` → `Geändert: 89` (margins filled), no `Abweichung` lines; `npm run import:images -- https://benefactor-gfx.sloth.sh` → `Kopiert: 89`.
- [ ] **Step 2: Docs:** README run and import sections (`import:images`, re-run `import:cars` after updating), AGENTS state and task list (task 8's car edit and unit removal done; role change still open).
- [ ] **Step 3: Verify** `npm run typecheck && npm test && npm run build`; `docker build` and run the image with a volume: `/media/cars/<file>` served from the volume, sign-in page loads.
- [ ] **Step 4: Commit** `git commit -m "docs and data for the redesign"`
