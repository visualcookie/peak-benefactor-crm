# Merkliste (client wish list) — design

Replaces the sheet tab "Reservierungen 2.0". Approved 2026-12-24.

## Why

Clients ask for cars the shop doesn't have right now, mostly Börse cars and sometimes Wochensortiment
cars. The Merkliste keeps those wishes so that:

- someone calls the client as soon as a wished car is available, or when a promised callback is due;
- management can see which cars are in demand ("Meistgesucht") before buying at the Börse.

It is client-oriented and for everyone: sellers and management see and edit every entry, like sales.

The name is "Merkliste", not "Reservierung", because "Reservierung" already means the 48 h sale
reservation.

## Goals

- One entry per client, with up to 3 wished cars (catalogue cars only), an optional budget, the seller,
  a status, an optional callback date and a note.
- "Jetzt anrufen" (call now) is calculated from the shop's real stock. Nobody keeps a list of what is on
  the Börse by hand.
- Meistgesucht: the most-wanted cars among open entries.
- Full view on `/merkliste`. The client's own entry also shows (and can be edited) on their Kunden page.
- An import of the sheet tab.

## Non-goals

- Free-text cars. A wish is always a catalogue car. Cars that aren't in the catalogue must be added
  there first (management) or go into the note.
- Notifications outside the app (mail, push).
- History of calls. The status, the callback date and the note are enough.

## Approaches

1. **Its own table linked to customers (chosen).** It sits next to Kunden, availability comes from the
   catalogue, and Meistgesucht is a simple count.
2. Wishes as fields on the customer. This is less code, but status and callback would mix with the
   customer's master data, and Meistgesucht would have to parse fields.
3. Wishes as "reservations" on sales. This was rejected because a wish isn't a sale and would muddle
   the quota, the pool and approvals.

## Behaviour

**Entry**
- Fields:
  - the customer (picked or newly named, through the same customer field as the sale form);
  - 1–3 catalogue cars (no duplicates);
  - an optional budget in dollars;
  - the seller (whoever created the entry; may be empty for imported rows);
  - a status;
  - an optional "Rückruf am" date (YYYY-MM-DD, Berlin day);
  - a note of up to 500 characters;
  - createdAt.
- Status:
  - Offen (open) → Kontaktiert (contacted) → Verkauft (sold) / Abgesagt (cancelled).
  - Anyone may set any status.
  - Verkauft and Abgesagt are "closed". A closed entry is kept for the record and can be reopened.
- One entry per customer (a unique key). Adding a wish for a client who already has one edits their entry.
- Deleting an entry is management only. Everyone else uses Abgesagt.
- Deleting a customer deletes their entry.

**Availability** (my call)

A wished car is "da" (available) when it has a free showroom unit (Lagerfahrzeug, Börse or Sondermodell
unit), or when it is a regular car in this week's catalogue (it can then be sold, with a restock if the
quota is used up). A unit-only car in the week without a free unit doesn't count.

**Jetzt anrufen** (my call)

An open or contacted entry is due when either of these holds:

- its callback date is today or earlier;
- it has no callback date in the future and one of its cars is available.

So after the call you set "Kontaktiert" with the next date, and the entry stays quiet until then, even
though the car is still there.

**Selling a wished car to the client**

The sale sets their entry to Verkauft when the entry is open or contacted and lists that car. A later
rejection of the sale doesn't reopen it.

**Meistgesucht**

For each car, the number of open or contacted entries that list it. The most wanted come first, and only
cars with at least one entry are listed.

## Screens

- **Sidebar:** "Merkliste" under Verkauf. The badge is the number of due entries of the current user
  (as seller).
- **`/merkliste`:**
  - "Jetzt anrufen" at the top: due entries, each with the reason (which car is available, or "Rückruf
    fällig").
  - Then all entries in a table: Kunde, Telefon, Wunschautos (an available car is marked), Budget,
    Verkäufer, Status, Rückruf am, Notiz, Wartet seit.
  - Filters: "Offen" (default: open and contacted) or "Alle", and "Nur meine".
  - The Meistgesucht box.
  - "Neuer Eintrag" opens a dialog. A row opens the same dialog for editing.
  - Quick actions on a row: "Kontaktiert" (with a date) and "Abgesagt".
- **Kunden detail:** a "Merkliste" section shows the client's entry and lets you edit it, or add one
  if there is none.
- **Börse page:** each car shows "N Interessenten" when open entries list it.

## API

- `GET /api/merkliste` (everyone) returns:
  - `entries`, each with the customer's name and phone, the cars (id, name, available), the seller's
    name, and `due` plus `dueReason`;
  - `mostWanted` as `[{ carId, name, count }]`.
- `POST /api/merkliste` (everyone) takes `{ customerId?, customerName, phone?, carIds[1..3], budget?,
  callbackOn?, note? }`. It creates the entry, or answers 409 "Für diesen Kunden gibt es schon einen
  Eintrag."
- `PATCH /api/merkliste/:id` (everyone) takes `{ carIds?, budget?, status?, callbackOn?, note? }`.
  `null` clears budget or callbackOn.
- `DELETE /api/merkliste/:id` is management only.
- `GET /api/customers/:id` also returns `wish` (the entry or null).

## Import

`npm run import:merkliste -- <Reservierungen 2.0.csv> [--dry-run]`.

- The header row is found by its "Kunde" and "Wunschauto 1" columns.
- Columns: Datum → createdAt; Kunde; Telefon; Wunschauto 1–3; Budget; Verkäufer; Status; Rückruf am;
  Notiz.
- Matching:
  - Cars match catalogue names, ignoring case and spaces. Unknown names are reported and appended to
    the note as "Nicht im Katalog: …".
  - The seller matches a user name, ignoring case. If no user matches, the seller is left empty.
- Customers are found or created by name, and the phone fills an empty phone. A phone the sheet turned
  into a number with 9 digits gets its leading 0 back.
- Status:
  - empty or "Offen" → open; "Kontaktiert" → contacted; "Verkauft" → sold; "Abgesagt" → cancelled.
  - The formula column "Aktion" is ignored.
- A row with no known car at all and no note is skipped and reported.
- A second row for the same client merges into the first entry (up to 3 cars).

## Left to the builder

The layout details of the page and dialog, within the existing UI patterns (`web/src/ui/`, Kunden page).
