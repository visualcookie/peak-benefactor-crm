# Kunden data quality (project 2 of 4) — design

Approved 2026-12-24. This covers points 4, 5 and 6 of the feedback from the trial run.

## What and why

### 1. Rabatt of old sales: "unbekannt" (option b, chosen by the user)

The sheet has no list price, so imported sales have list price = sale price and show 0 % Rabatt, which is wrong.

- Such sales are marked with `sales.discountKnown = false`.
- The client's "Ø Rabatt" counts only sales with a known discount. When a client has none of those, it shows "–".
- Sales made in the app always have `discountKnown = true`.

The other option was to estimate the list price from today's EK and margin. The user turned it down because a wrong
Rabatt is worse than none.

### 2. One phone format: `015-433-6060`

- `formatPhone(raw)` lives in `src/domain/rules.ts` and is shared with the web.
  - A number with 10 digits, or with 9 digits whose leading 0 was lost, becomes `ddd-ddd-dddd`. Any spaces, dashes,
    dots or slashes in the input are ignored.
  - Any other input is returned trimmed and otherwise unchanged.
- It is applied wherever a phone number is stored:
  - `CustomersService.resolve` and `update` (this covers the sale form, the Merkliste and Kunden edits);
  - the sale's copy of the number;
  - every import (`import:all`, `import:merkliste`).
- A generated custom migration converts the existing `customers.phone` and `sales.phone` values once, using the same
  rule in SQL.
- The Kunden list and the client page show a small "Format?" hint next to a number that is not empty and doesn't
  match the format.

### 3. Manager filters on Kunden (management only)

- **"Ohne Käufe":** clients with no sale at all, not even a reservation.
- **"Mögliche Duplikate":** clients that share their phone digits with another client, or whose names are equal once
  lower-cased and stripped of everything but letters. Matching clients are shown grouped together, with the group's
  members next to each other.
- The page computes both from the list it already loads (`GET /api/customers`). That list has the phone and the
  purchases, and needs a `sales` count that includes reservations (my call: add `saleCount`).

### 4. Merging clients (management only)

- On a client's page, management sees "Kunde zusammenführen". It opens a dialog to pick the client to **keep**,
  using the customer search.
- The confirmation lists what moves: "N Verkäufe, Merkliste-Eintrag".
- `POST /api/customers/:id/merge { intoId }` does the merge in one transaction:
  - The client's sales move to `intoId`. The name and phone stored on each sale (as at the sale) are left unchanged.
  - The Merkliste entry:
    - if only the merged client has one, it moves over;
    - if both have one, the cars are combined (the kept entry's cars first, at most 3, no duplicates), the notes
      are joined with " / ", and the kept entry's budget, status and callback are kept.
  - If the kept client's phone or note is empty, it is filled from the merged client.
  - The merged client is deleted.
- Answers:
  - 400 when `intoId` is the client itself;
  - 404 when either client doesn't exist;
  - 403 for salesmen.

After the merge the page opens the kept client.

## Non-goals

- Merging automatically.
- Fuzzy name matching beyond letters only (e.g. "Braun" against "Brown"). The phone number catches most of those.
- Changing how a client is matched when a sale is entered (that stays `nameKey`).

## Left to the builder

The layout of the filters and of the dialog, within the existing UI parts.
