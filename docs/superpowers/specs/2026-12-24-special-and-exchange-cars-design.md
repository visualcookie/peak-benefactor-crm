# Sondermodelle and Börsenfahrzeuge: design

Status: approved by the user (2026-12-24). Builds on `2026-12-24-benefactor-crm-design.md` and
`2026-12-24-ui-redesign-design.md`.

## Why
The shop sells two kinds of cars that cannot be ordered like the regular range:
- **Sondermodelle** are special imports. We bring them from the port to the dealership without a
  sale and park them there. We only ever have the units on site.
- **Börsenfahrzeuge** are bought at an auction (Autobörse). Each one costs what the auction
  reached, so EK and price vary per unit, and there are only as many as we won.

Sellers must be able to sell them without anyone ordering one by mistake or using a wrong price.
Management must see which models can come up at the Börse (the sheet tab "Autobörse").

## Goals
1. Two new car categories: `special` (Sondermodell) and `exchange` (Börse). The sheet already uses
   them ("Sondermodell", "Börse" in the column Kategorie); today the import maps both to `none`.
2. Cars of these categories are only sold as units we own (showroom units). They can never be
   ordered: no quota, no restock, no catalogue order, also not by management.
3. A Sondermodell may be in the weekly catalogue while a free unit exists; a Börse car never is
   (decided 2026-12-30: Börse cars are sold from the Börse page). Each sale takes a unit; when none
   is left the car shows as sold out, with no restock.
4. **Every** showroom unit (any category) gets a Kennzeichen and a Tuningstand when it is added.
   A sale of a unit takes both over; nobody is asked for the Kennzeichen again.
5. A Börse unit's price comes from its own EK (the auction price) and its own margin, set when the
   unit is added (a "dynamic" margin: the EK varies, so the margin is chosen per unit).
8. Selling a showroom unit (any category) no longer needs approval in the system; the team agrees on
   it in RP or in the SMS group. Only the 10 % discount rule still asks for approval.
9. Ankauf: a car of our range bought second-hand is added by management as a showroom unit, with the
   purchase price as its EK (plus Kennzeichen and Tuningstand) and marked "Ankauf". It is then stock
   ("N frei") and sold like any unit; provision uses the unit's EK. No Sonder-EK on the sale form.

## Non-goals
- Bidding, auction dates or a history of auction prices.
- Importing the sheet tab "Aussteller" (still task 5 in `AGENTS.md`).
- Changing how regular cars, Lagerfahrzeuge and restocks work.

## Anti-goals (a failure even if it technically works)
- A Sondermodell or Börse car can be sold without a unit (a new order).
- A restock share or Katalogaufschlag ends up on such a sale.
- The Kennzeichen of a unit is asked for again at the sale or lost.

## Approaches considered
1. **Categories on the existing car list (chosen by the user).** The Börse models are cars with
   category `exchange` in the normal list (picture, edit screen, margin). Sellers only see them in
   Verkaufen when a unit exists. The Börse view is a filtered view of that list.
2. A separate Börse list; the car is created when the first unit is won. Rejected: two places for
   the same model, and the 7 Börse models are already in the car list.

## Decisions
### Data
- `cars.category` enum gains `special` and `exchange` (`Category` in `src/domain/rules.ts`, the
  schema and the web types). For both: `WEEKLY_QUOTA` 0, `RESTOCK_PRICE` 0, `catalogPrice` null.
  `none` stays for cars without a category (e.g. Gewerbe).
- `cars.spawnName` (text, default ''): shown in the Börse view and the car edit screen.
- `showroom_units` gains `margin` (integer, tenths of a percent, nullable; required for Börse units,
  null = use the model's margin), `plate` (text, required for new units, default '' for existing rows) and
  `tuning` (enum `stock | stage1 | stage2 | stage3 | stage4`, default `stock`). German labels:
  Serie, Stufe 1 … Stufe 4.
- Migration with drizzle-kit; existing units keep an empty plate and get `stock`.

### Rules (`src/domain/rules.ts`)
- `unitOnly(category)` is true for `special` and `exchange`.
- `checkSale` gets the category (or `unitOnly`): for unit-only cars a sale without a showroom unit
  is refused for everyone ("Nur als Aussteller verfügbar."); `fromQuota` and `restock` are false.
- Price of a unit of a unit-only car: `weekPrice(unit.costPrice, unit.margin ?? car.margin)`. Regular cars keep
  today's rule (a unit sells at the model's VK Woche). Discount and approval rules stay.
- `checkSale` no longer adds the reason "Verkauf des Ausstellers": a unit sale only needs approval
  for a discount from 10 %.
- Catalogue (`catalog.service.ts`): unit-only cars never have `restock`; in the week their quota is
  irrelevant, "left" is the number of free units. `sellableBySalesman` is true for them only with
  a free unit.

### Showroom units
- `POST /api/showroom` takes `{ carId, costPrice, plate, tuning }`; plate is required (trimmed,
  max 12 characters, stored in upper case), tuning one of the five values.
- The form in the car edit screen (`ShowroomUnits.tsx`) gets the Kennzeichen field and a Tuningstand
  select. The unit list shows both.
- Selling a unit copies `plate` into the sale. The sale goes straight to Am Autohaus as today
  (`paidStatus`), so no Kennzeichen prompt appears.
- The unit choice in the sale panel and the car card show Kennzeichen and Tuningstand. A unit-only car
  with units at different prices shows "ab" the lowest VK on its card; the sale panel lists each unit
  with its own VK, and the seller picks one.

### Weekly catalogue
- Management can add a unit-only car to the week only while it has a free unit (the API refuses
  otherwise: "Kein freies Fahrzeug vorhanden."). The quota field is hidden for them; the row shows
  "N frei" instead.
- Once the last unit is sold a Sondermodell stays in the week grid, faded, as "ausverkauft" (no
  restock price, unlike regular cars). A Börse car is no longer shown in Verkaufen (user, 2026-12-24).

### Ankauf (a showroom unit)
- `showroom_units.usedPurchase` (boolean, default false), set in the unit form with a checkbox
  "Ankauf (gebraucht)". Adding units is management only already.
- The unit list, the unit choice in the sale panel and the car card show a tag "Ankauf".
- Nothing else differs from a unit: no quota, no restock, straight to Am Autohaus on payment.

### Börse view
- Route `/boerse`, in the sidebar group Verkauf, for everyone. Management additionally adds units.
- Table of all `exchange` cars: picture, name, Hersteller, Spawnname, Richtpreis (the model's EK),
  free units (with Kennzeichen, Tuningstand, EK, VK), and in the week yes/no.
- Filter: alle / verfügbar (with a free unit). Search by name, Hersteller or Spawnname.
- Management: "Ersteigert" opens a dialog for one unit: Auktionspreis (EK, prefilled with the
  Richtpreis), Marge % and VK (linked both ways like Rabatt % and price in the sale form: changing
  one recalculates the other), Kennzeichen, Tuningstand. It uses `POST /api/showroom` with `margin`.

### Import of the tab "Autobörse"
- `npm run import:boerse -- <Autobörse.csv> [--dry-run]` in `src/import/`, like `import:cars`.
- Upsert by name: new models get category `exchange`, the sheet EK, maker, spawn name, klass `–`
  and margin 0 (Börse prices come from each unit's own margin). Existing cars only get `spawnName` and, if their
  category is `none`, `exchange`; their EK and margin stay.
- `import:cars` maps "Sondermodell" to `special` and "Börse" to `exchange` from now on. Running it
  again on the sheet moves the 15 cars that are `none` today into the new categories (it upserts by
  name). A data migration is not needed for that.

## Decided by the user (2026-12-24)
- Showroom unit sales need no approval in the system (agreed in RP / SMS group).
- Börse models get a dynamic margin: chosen per unit, because the EK varies.

- Ankauf (second-hand purchase), management only: added as a showroom unit with the purchase
  price as EK (option A, 2026-12-24); no Sonder-EK field on the sale form.

## Calls made without the user (check these)
- Tuningstand as a fixed choice Serie / Stufe 1–4 (the sheet shows "Stufe4").
- The Börse view is visible to everyone; only management adds units.
- Sondermodell units are priced from their own EK too (prefilled with the model EK), the same rule
  as Börse units.
- Kennzeichen of a unit is required, stored in upper case, max 12 characters.

## Left to the builder
Component structure, wording of hints, test layout (follow `test/api.test.ts` and
`test/rules.test.ts`).
