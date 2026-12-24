# Benefactor CRM: UI redesign, vehicle pictures, margins (design)

## Intent
Sellers must find and sell the right car fast while a customer waits, and management must
keep prices and the weekly catalogue right without the Google Sheet. Today the app is one page
that swaps sections, sellers pick a car from a plain dropdown, the weekly catalogue is a
checkbox per table row, and cars have no margin, no catalogue price and no picture.

In the long run the CRM replaces the graphics app (benefactor-gfx.sloth.sh) and produces the
weekly catalogue graphics itself. So the CRM owns its pictures; it does not link to the
graphics app.

## Goals
1. Pictures for every car, shown wherever a car is picked; management can replace them.
2. Separate pages with their own addresses, a left sidebar instead of the top button row.
3. A weekly catalogue picker modelled on the graphics app's "Sortiment zusammenstellen".
4. Management edits cars: EK and Marge in, VK Woche and VK Katalog calculated automatically.
5. The look of the graphics app.

## Non-goals
- Generating catalogue graphics (later; the picture storage is chosen with that in mind).
- Planning next week's catalogue ahead (the API only knows the current week).
- Changing a user's role, automatic restock pricing from the sheet (Restock / Anzahl).
- Browser end-to-end tests (see Testing).

## Anti-goals (a failure even if it works)
- Salesmen can see EK or Marge anywhere: in the API, the page source or the network tab.
  Marge plus VK Woche would reveal EK, so Marge is management-only like EK.
- Picking a car takes more clicks than the old dropdown.
- `alert()`, `confirm()` or `prompt()` boxes remain.

## Decided by the owner
- Pictures: copy the graphics app's current pictures into the CRM once; after that the CRM
  keeps its own and management can change them.
- Look: like the graphics app (dark, gold accent, Cormorant Garamond headings, Manrope text).
- Navigation: sidebar on the **left**, no tab look.
- Front end: Tailwind CSS with Base UI (`@base-ui/react`).
- One Marge per car drives VK Woche and VK Katalog.

## Approaches considered (front end)
1. **Tailwind + Base UI (chosen by the owner).** Tailwind like the graphics app, so its look
   carries over class for class. Base UI gives unstyled, accessible dialogs, selects, number
   fields, toasts and menus, which we style ourselves; no foreign default look to undo.
2. Tailwind + hand-built parts only: fewest packages, but dialogs, focus handling and toasts
   written by hand.
3. shadcn/ui: fast start, but its own look to restyle and about a dozen packages.

## Prices
In the sheet (tab "Gesamtsortiment 2.0"):
- **VK Woche** = EK + Marge, rounded **up** to the next 1,000 $ (`ROUNDUP(EK*Marge/100+EK, -3)`).
  For every category.
- **VK Katalog** = EK × 1.25 × 1.30, rounded **up** to the next 10,000 $, only for Kernmodell,
  Gehoben and Topmodell. It does not use the Marge. Sondermodell and Börse have none.

In the CRM:
- Marge is stored per car in percent with one decimal (stored as an integer in tenths: 22.5 % → 225).
- VK Woche is calculated from EK and Marge, no longer stored or typed in.
- VK Katalog = EK × (1 + Katalogaufschlag), rounded up to 10,000 $, for core/upscale/top only.
  Katalogaufschlag is one setting for the whole shop, default 62.5 % (= 1.25 × 1.30), editable
  by management on the Fahrzeuge page. *(Builder's call: one setting instead of the sheet's
  two fixed factors; same result.)*
- All calculation in integers in `src/domain/rules.ts`, so API, import and UI agree.
- VK Gewerbe stays a manual price per car.

Which price a sale starts from (the list price, also the base for the 10 % discount rule):

| Situation | List price |
|---|---|
| In this week's catalogue, quota left | VK Woche (or the restock price set for this week) |
| In this week's catalogue, quota used up (management restock) | restock price, else VK Woche |
| Lagerfahrzeug (free showroom unit), outside the week | VK Woche |
| On request (not in the week, no showroom unit; management only) | **VK Katalog**, else VK Woche when the category has none |
| Business price chosen | VK Gewerbe (unchanged) |

*(Builder's call: Lagerfahrzeuge keep VK Woche, as in the sheet's "Lagerfahrzeuge" block; only
orders on request use VK Katalog.)*

## Pictures
- Stored as files on the data volume: `data/images/cars/<carId>-<contenthash>.webp`
  (or `.jpg`/`.png` for copied originals). The car row keeps the file name (`cars.image`, null = no
  picture). Backed up with the database because both live on the volume.
- Served at `/media/cars/<file>` with a long cache time (the hash changes with the picture).
  Not secret, so no login needed. The SPA fallback must not answer `/media/*` with `index.html`.
- **One-off copy:** `npm run import:images -- https://benefactor-gfx.sloth.sh` reads the graphics
  app's `/api/vehicles`, matches cars by name (the 89 names are identical today), downloads each
  16:9 `image` and stores it. Cars without a match are listed. Running it again skips cars that
  already have a picture unless `--overwrite` is given.
- **Change in the CRM:** on the car's edit page, "Bild ersetzen" (click or drag and drop) opens a
  dialog with a fixed 16:9 frame: drag to position, slider to zoom. The browser crops and
  encodes it (canvas, WebP, 1280×720), then uploads it. "Bild entfernen" clears it.
- Upload API (management only): `PUT /api/cars/:id/image` with the raw image body
  (`image/webp|jpeg|png`, max 8 MB, checked by magic bytes, not by the header alone);
  `DELETE /api/cars/:id/image`. Replacing deletes the old file.
- Without a picture a car shows a neutral placeholder with the maker's name ("Bild folgt").

## Pages
Left sidebar, always visible from 1024 px; below that it opens from a menu button as a drawer.
Top: Benefactor logo (copied from the graphics app). Groups:

- **Verkauf** (everyone): Dashboard `/` (the start page after signing in), Verkaufen `/verkaufen`,
  Kunden `/kunden`, Börse `/boerse`. The old `/verkaeufe` and `/provision` redirect to `/`.
- **Leitung** (management only): Freigaben `/freigaben` (badge with the number waiting),
  Buchhaltung `/buchhaltung`, Fahrzeuge `/fahrzeuge`, Wochensortiment `/wochensortiment`, Team `/team`
- Bottom: the signed-in name and "Abmelden".

`/` goes to `/verkaufen`. Sign-in at `/anmelden`; the emailed link keeps working (`/#token=…`
still needs a click to redeem). A salesman opening a management address gets `/verkaufen`.
Unknown addresses show a "Seite nicht gefunden" page with a link back.

### Verkaufen `/verkaufen`, `/verkaufen/:carId`
- Search box (name or maker) and a filter: Alle · Wochensortiment · Lagerfahrzeuge ·
  (management) Auf Anfrage. Opens on Wochensortiment when it has cars.
- A grid of cards: 16:9 picture, name, maker, list price, and a badge: "Woche · noch 2/5",
  "Kontingent erschöpft", "Aussteller vor Ort" (with how many), or "Auf Anfrage".
  Cars a salesman cannot sell are not shown to them, except a Sondermodell in the week that is
  sold out: it stays faded as "Ausverkauft" and cannot be opened. A sold-out Börse car is not shown.
- Clicking a card opens the sale form in a panel on the right and puts the car in the address,
  so back closes it. The form is the current one, restyled: showroom unit choice (by purchase
  date when there are several; each unit shows Kennzeichen, Tuningstand, a tag "Ankauf" and, for
  Sondermodell/Börse units, its own VK, no order without a unit), Gewerbepreis + Gewerbeschein, price prefilled with the list
  price, customer, phone, plate, status, note. The car's note (seats, trunk, "Nur Gewerbe")
  shows above the form.
- Unit sales take Kennzeichen and Tuningstand from the unit and need no approval; only a discount
  from 10 % waits for Freigabe.
- After saving: a toast ("Verkauf gespeichert" or "Wartet auf Freigabe"), panel closes, counts update.

### Dashboard `/`
On top the provision: pool and own expected share (two cards, not stretched full width). Below, all sales of the team
with a date filter and status change for everyone. Management additionally: approve/reject and
delete for unsettled sales (the figures per person are in Buchhaltung).

### Buchhaltung `/buchhaltung` (management)
Pool and shares per person in one table (editable in $ or % of the pool; the rest is split equally), "Als ausgezahlt markieren" with a confirmation
dialog, payout history.

### Kunden `/kunden`
The customer lookup from today's overview, on its own page.

### Börse `/boerse`
- For everyone (`GET /api/boerse`). Table of the Börse models: picture, name, Hersteller, Spawnname,
  Richtpreis (model EK), free units (Kennzeichen, Tuningstand, EK, VK), in the week yes/no.
  Filter alle / verfügbar, search by name, Hersteller or Spawnname.
- Management: "Ersteigert" adds one unit: Auktionspreis (EK, prefilled with the Richtpreis), Marge %
  and VK (linked both ways), Kennzeichen, Tuningstand.

### Freigaben `/freigaben`
Pending sales as a list with reason, seller, car picture, price vs. list price; "Freigeben" and
"Ablehnen".

### Fahrzeuge `/fahrzeuge`
- Table: picture, name, maker, Klasse, Kategorie, EK, Marge, VK Woche, VK Katalog, VK Gewerbe,
  badges (Woche, Aussteller count). Search and category filter. Row opens the edit page.
- "Neues Fahrzeug" opens `/fahrzeuge/neu`.
- Header line: "VK Katalog = EK + 62,5 %, aufgerundet auf 10.000 $" with "Ändern" (dialog).

### Fahrzeug bearbeiten `/fahrzeuge/:id`, `/fahrzeuge/neu`
- Picture with "Bild ersetzen" / "Bild entfernen" (see Pictures).
- Fields: Name, Hersteller, Klasse, Kategorie, EK, Marge %, VK Gewerbe (optional), Notiz.
- VK Woche and VK Katalog shown read-only beside the fields and update as you type.
- Aussteller: the car's showroom units (purchase date, EK, Kennzeichen, Tuningstand, tag "Ankauf"),
  "Aussteller hinzufügen" (EK prefilled with the car's EK; Kennzeichen required, Tuningstand select,
  checkbox "Ankauf (gebraucht)"; Marge % for Sondermodell/Börse), and "Entfernen" for a unit that is not tied to a sale. *(Builder's call:
  removing a unit is small and belongs here; it needs `DELETE /api/showroom/:id`.)*
- Save with `PUT /api/cars/:id` (or `POST /api/cars`), toast on success, errors shown at the field.

### Wochensortiment `/wochensortiment`
Modelled on the graphics app's picker. Heading: "KW 52 · 21.12.–27.12.2026".
- Left, "Verfügbar": search, list of cars not in this week, each with thumbnail, name, maker,
  category and VK Woche. Click adds the car (default quota from the category). Empty: "Alle
  Fahrzeuge sind ausgewählt." / "Keine Treffer."
- Right, "Diese Woche": the chosen cars with thumbnail, name, sold/quota ("noch 2 von 5"),
  a quota number field, a restock price field (empty = VK Woche) and "←" to remove.
  Changes save at once (quota and price on blur or Enter), with a toast on error.
- Removing a car that already sold this week asks for confirmation first.

### Team `/team`
Invite form and the user list with Sperren/Entsperren, restyled.

## Look
- Tailwind CSS 4 (`@tailwindcss/vite`), dark theme only (like the graphics app): near-black
  background with a soft gold radial glow, white text at reduced opacity for secondary text,
  gold accent `#c4a574`, thin `white/10` borders, small radii.
- Fonts self-hosted through Fontsource (Cormorant Garamond for headings, Manrope for text), so
  no requests to Google.
- Base UI for Dialog, AlertDialog, Select, NumberField, Toast, Menu, Tooltip, Checkbox/Switch,
  Field. One small set of our own styled wrappers in `web/src/ui/`.
- German everywhere, numbers as `130.000 $`, percent as `22,5 %`.
- Every list has loading, empty and error states. Keyboard: focus visible, Escape closes
  dialogs and panels, `/` focuses the search on Verkaufen.

## Front-end structure
- React Router 8 (`createBrowserRouter`), one route module per page under `web/src/pages/`,
  lazily loaded. A layout route holds the sidebar and checks the session once.
- Data with the existing `api()` / `useApi()` helpers, extended with a small shared cache so the
  sidebar badge and pages reload after changes. No extra data library.

## API and data changes
- `cars`: add `margin` (integer, tenths of a percent), `image` (text, nullable); drop `week_price`
  (now calculated). New table `settings` (key, value) with `catalogMarkup` (tenths, default 625).
  One generated migration (`npm run db:generate`).
- `GET /api/catalog`: adds `weekPrice` (calculated), `catalogPrice`, `listPrice` (from the table
  above), `imageUrl`. For salesmen it leaves out `costPrice`, `margin` and the units' `costPrice`.
- `POST /api/cars`, `PUT /api/cars/:id`: body has `margin` instead of `weekPrice`.
- `PUT|DELETE /api/cars/:id/image`, `DELETE /api/showroom/:id`, `GET|PUT /api/settings`
  (management only).
- Sale creation uses the new list price rule.
- `import:cars` reads "Marge %" (now required) and warns when the sheet's VK Woche differs from
  the calculated one. Existing databases: run `npm run import:cars` again after the migration to
  fill the margins (until then the margin is 0 and VK Woche equals EK).

## Testing
- Unit tests (`rules.ts`): VK Woche and VK Katalog rounding, list price per situation.
- API tests: catalogue never contains `costPrice` or `margin` for salesmen; car edit with margin;
  image upload (management only, type and size checks, replace deletes the old file, `/media`
  serves it); settings; showroom unit removal (refused when tied to a sale); sale list prices.
- Import tests: margin read, VK Woche mismatch warning; image copy against a local fake server.
- Front end: typecheck and build; the owner clicks through the pages. *(Builder's call: no browser
  test framework now; Playwright can follow.)*

## Left to the builder
Component breakdown, exact spacing and sizes, icons (none from a CDN), how the cache is built,
crop dialog details within the rules above.
