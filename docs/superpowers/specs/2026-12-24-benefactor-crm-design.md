# Benefactor CRM: design (baseline written)

## Intent
Replace the Google Sheet "Benefactor CRM" (roleplay car dealership) with a web app:
salesmen record sales quickly and see the shared provision; management sees every
provision and each person's sales.

Sources: tabs "Kundenkartei 2.0", "Gesamtsortiment 2.0", "Wochensortiment 2.0",
"Dashboard" and "FragenAntworten".

## Goals (version 1)
Selling, provision, management overview, weekly catalogue, car prices, showroom
purchase prices, email invites, import of existing data.

## Not in version 1
Reservations, expenses/salaries/rent, weekly and monthly company result, discount
cards, partners, a full Autobörse (bids, auction dates; only a basic Börse view and units exist, see
`2026-12-24-special-and-exchange-cars-design.md`). A skipped question led to this default; say if one must be in.

## Stack
- NestJS (TypeScript) API, React screens served by the same app
- libSQL as a local database file on a Docker volume
- Drizzle ORM (stable 0.x line) through @nestjs/drizzle, migrations with drizzle-kit
- One Dockerfile, deployed on Dokploy; back up the volume
- Email over SMTP, settings as environment variables

## Approaches considered (database access)
1. **Drizzle (proposed):** documented by NestJS (@nestjs/drizzle), supports libSQL,
   queries stay close to SQL. Its v1 is still a release candidate, so use stable 0.x.
2. MikroORM: ready libSQL driver and NestJS module, but more concepts to learn.
3. Plain SQL with @libsql/client: fewest parts, but types and migrations by hand.
4. Prisma: excluded by the owner.
Earlier app choices: a Python app and PocketBase were dropped in favour of NestJS.

## Login
- Management invites by email. No passwords, no self sign-up.
- Sign-in by emailed one-time link (single use, short lifetime), then a session cookie.
- First management account comes from an environment variable.
- A deactivated user loses access at once; their sales stay.

## Roles
- **Salesman:** all sales of the team (anyone may move a sale on and deliver the car; decided
  2026-12-24), asks a new price only on own sales; own share, current pool total, all customers, catalogue. Sees EK, margins
  and profit like management (decided 2026-12-24: they may know them, only not tell customers).
- **Management:** everything, including purchase prices per person and payouts.

## Selling
- Pick a car from this week's catalogue or the showroom, enter customer name, phone,
  plate and note, confirm. Every sale is paid; the status tracks the car: Bezahlt → Bestellt
  (delivery timer) → Am Hafen (ready for pickup) → Am Autohaus (in our garage) → Ausgeliefert.
  A sold showroom unit starts at Am Autohaus. Status changes stay possible after a payout.
  Am Autohaus needs a Kennzeichen: whoever presses "Vom Hafen abgeholt" enters it, and the CRM
  records who picked the car up and when (shown to management only, as a control). Going back
  before Am Autohaus clears the pickup. A showroom unit has its Kennzeichen and Tuningstand from the day it is added, so the sale form
  never asks for them.

### Reservations (decided 2026-12-24)
- New first status **Reserviert**: the customer pays later. The sale form offers "Bezahlt" or
  "Reservieren (48 h)"; a sale that needs approval (Rabatt from 10 %) is always reserved.
  Sales by management approve themselves and may start paid.
- A reservation holds the car (quota slot or showroom unit) for 48 h from the moment it is made.
  Waiting for approval does not pause the clock. Only management extends it, by 48 h per click.
- Expired (deadline passed while still reserved): shown as "Abgelaufen", frees the car, can no
  longer be paid, approved or extended. A new sale is needed. Checked on every request, no job.
- "Zahlung erhalten" (reserved → paid, or → Am Autohaus for a showroom unit) needs approval none
  or approved. Provision counts once delivered (Ausgeliefert). No way back to Reserviert.
- Rejected: frees the car. While the 48 h run, the seller may change the price and ask again; it
  then needs the car to be available again, is checked like a new sale and gets a new 48 h.
  No counter-offer. A rejected or expired reservation is shown faded in the tables.
- Sellers see a sidebar badge for their approved, unpaid reservations ("Kunde kontaktieren").
- Freigaben shows EK and profit per request, and a list of open reservations with "+48 h".
- Price is prefilled. Sale price and purchase price are frozen on the sale.
- Weekly quota: top model 1, upscale 3, core 5. At zero (and no free showroom unit) a sale is a
  restock, also by salesmen, and stays "Bezahlt": price and EK both get the restock share
  (category restock price Top 40 000 / Gehoben 20 000 / Kern 10 000 divided by the weekly quota,
  rounded up to 1 000), so provision is as for a normal sale. Management handles the restock in game.
- Commercial cars: business price only after confirming the trade licence was shown.
- A discount of 10% or more: management approves. Selling a showroom unit needs no approval in the
  system (agreed in RP or the SMS group).
- Salesmen cannot sell below purchase price.
- Cars "on request": management only.

## Provision
- Pool = 25% of (sale price - purchase price) over all sales not yet paid out,
  total rounded down to 100. Showroom sales use that unit's purchase price
  (for an Ankauf the price we paid); special purchase prices are kept.
- Only delivered (Ausgeliefert), approved, unsettled sales count (decided 2026-12-27; paid alone is not enough).
- Shares start equal among everyone with a counting sale, rounded down to 100.
  Management can adjust them; the total cannot exceed the pool.
- "Paid out" stores a snapshot and marks those sales as settled.
- The weekly payout (Grundgehalt, Provision, Bonus), Spesen and the Auswertung are specified in
  `2026-12-27-auswertung-spesen-design.md`.

## Management screens
Sales and profit per person with date filter, pool and shares, payout history,
approvals, weekly catalogue (pick cars, runs Monday to Monday), car list with
prices, showroom cars, Börse (models that can come up at the auction; management adds a
won unit with "Ersteigert"), users and invites.

## Language
Screens in German, like the sheet. Code and comments in English.

## Data import
- One-off script from a CSV export: cars, showroom cars, about 500 sales.
- "ERFOLGT" becomes settled, "OFFEN" stays open.
- Former staff become inactive users. "DUMMY KORREKTUR" rows are skipped.
- Old sales have no stored purchase price; today's price is used and marked as estimated.
- Rows the script cannot read are listed, not dropped silently.

## Testing
Automated tests for provision, quota and permissions; the import totals are compared
with the sheet (current pool).

## Left to the builder
Folder layout, component library, styling, exact table design.

## Decided by the owner
1. Lagerfahrzeuge (cars with a free showroom unit) can be ordered without a quota,
   also when they are not in the weekly catalogue.
2. Every sale is paid; an approved, unsettled sale counts towards the pool once delivered (decided 2026-12-27,
   before: from paid on).

## Categories, units and Ankauf (decided 2026-12-24)
Details: `2026-12-24-special-and-exchange-cars-design.md`.
- Categories `special` (Sondermodell) and `exchange` (Börse) are sold only as showroom units: never
  ordered, no quota, no restock, also not by management. A Sondermodell may be in the week while a
  unit is free; a Börse car is never in the week (decided 2026-12-30); when the last one is sold a Sondermodell shows as "Ausverkauft" and a Börse car is no longer
  shown in Verkaufen.
- Every unit has a Kennzeichen and a Tuningstand (Serie, Stufe 1-4). A Börse or Sondermodell unit is
  priced from its own EK and margin (the EK varies per unit).
- Ankauf: a car of our range bought second-hand is added by management only (they hold the account)
  as a unit with the purchase price as EK, flagged "Ankauf". It counts as stock, so provision uses
  that EK. There is no special EK on the sale form.
- Börse page `/boerse` lists the Börse models and their free units; management adds a won unit.

## Customers (decided 2026-12-24)
- A customer is a record (name, phone, note); every sale points to one. The name identifies the
  customer: trimmed and compared case-insensitively. Migration 0006 made one customer per name
  found in the sales. The Kennzeichen stays on the sale (it belongs to the car).
- Sale form: the customer field suggests known customers; an exact name match is that customer,
  a new name creates one on saving. A phone number given with a sale replaces the known one.
- Kunden page: all customers with purchases (paid sales), revenue, profit, average Rabatt, last
  purchase; open reservations shown apart, rejected or run-out ones not counted. Search by name,
  phone, Kennzeichen. Customer page: these numbers and all their sales. Everyone sees and edits
  the same (salesmen judge loyalty and Rabatt from it).
- Management can delete a customer: the sales stay (name as at the sale) but lose the link; the
  name is free again. Delivered sales show their Kennzeichen after the car in the sales tables.
- No import of the "Kundenkartei 2.0" tab for now: the user reviews that data first.
