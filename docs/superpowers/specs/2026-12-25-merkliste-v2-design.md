# Merkliste v2 — per car, contact log, team badge (project 3 of 4) — design

Approved 2026-12-25. This covers points 7, 8 and 9 of the feedback from the trial run.

## Why

A client often wants several cars, and each car is a separate conversation. Today a Merkliste entry has one
budget, one status and one callback, so a single "Abgesagt" cancels every car on it. Nobody can see who
contacted the client, when, or how.

## Model

- **Entry (`wishes`):** one per client, as before. It keeps the customer, the seller, the note and `createdAt`.
  Its `budget`, `status` and `callbackOn` are removed.
- **Car on an entry (`wish_cars`):** each car gets its own fields.
  - `status`: `open | contacted | sold | cancelled`, default `open`.
  - `budget`: an integer or null. It is only used for Börse cars (`exchange`). The API refuses a budget for
    any other car with 400 "Budget nur für Börsenfahrzeuge.".
  - `callbackOn`: `YYYY-MM-DD` or null.
  - `cancelReason`: text, default `''`. It is `'Keine Antwort'` when the SMS rule cancelled the car, and
    otherwise empty.
  - `smsSentAt`: an ISO timestamp or null. It is set while the car waits for an answer to an SMS.
- **Contacts (`wish_contacts`, new):** one row per contact. The columns are:
  - `id`, `wishId`, `carId`;
  - `userId` (who made the contact), `at` (ISO);
  - `channel`: `phone | sms`;
  - `outcome`: `waiting | no_interest | no_answer | sms_sent | sms_answered`.
- **Status of the whole entry:** derived from its cars. It is open while any car is open or contacted. It is
  closed when every car is sold or cancelled.
  - The Merkliste filter "Offen" shows entries with an open or contacted car.
  - An entry with 0 cars (from the import) counts as open.

## Contact flow (per car)

The "Kontaktiert" action on a car opens a small dialog.

1. **Wie?** Telefon or SMS.
2. **Telefon → "Erreicht?"**
   - **Ja → "Will weiter warten":**
     - The car becomes `contacted`.
     - The next callback is optional.
     - The outcome is saved as `waiting`.
   - **Ja → "Kein Interesse":**
     - The car becomes `cancelled` with an empty reason.
     - The outcome is saved as `no_interest`.
   - **Nein:**
     - The car becomes `contacted`.
     - `callbackOn` is set to the date in the dialog. The default is tomorrow (Berlin), and it can be changed.
     - The outcome is saved as `no_answer`.
3. **SMS:**
   - The car becomes `contacted`, and `smsSentAt` is set to now.
   - The outcome is saved as `sms_sent`.
   - **"Antwort erhalten"** on that car clears `smsSentAt` and saves the outcome `sms_answered`. The user then
     records the result as above, or edits the car.
4. **SMS rule (option a, chosen by the user):**
   - A car whose `smsSentAt` is 48 h or more in the past is cancelled with the reason "Keine Antwort", and
     `smsSentAt` is cleared.
   - This happens when the Merkliste is read: a sweep at the start of `list()` and `forCustomer()`, in one
     UPDATE.
   - The UI shows "Abgesagt – keine Antwort".

## When a car is due ("Jetzt anrufen")

- A car is due only if it is open or contacted, and only while no SMS is pending.
- **callback:** its `callbackOn` is today or earlier.
- **available:** it has no future callback and the car is available. "Available" uses the same rule as before
  (`carAvailable`).
- An entry is due when any of its cars is due. The "Jetzt anrufen" list shows each due car with its client.

## Badge (point 7)

The sidebar badge "Merkliste" counts due cars for the whole team, because anyone may make the call. The title
is "Jetzt anrufen". The page keeps its "Nur meine" filter. The badge is added to the collapsed rail count, as
it is today.

## Other places

- **Meistgesucht and "N Interessenten" (Börse):** they count cars that are open or contacted.
- **Selling a car to the client:** the car is fulfilled and leaves the entry (its contacts stay in the history); the
  last car takes the entry with it. Other cars are not affected. Migration 0015 did the same once for existing data
  (a non-rejected sale at or after the entry's creation). Changed 2026-12-25 at the user's request.
- **Merging clients (project 2):**
  - When both clients have an entry, the cars are combined. The kept cars come first, with no
    duplicates.
  - Cars are carried over with their own status, budget and callback.
  - Only open or contacted cars of the merged entry are carried over.
  - Contacts move to the kept entry.
- **Imports (`import:merkliste`, `import:all`):** the row's budget goes to each Börse car of the row, and the
  row's status and callback go to each car. The import stays idempotent.
- **Data migration:** each existing entry's budget is copied to its Börse cars, and its status and callback to
  each of its cars. Then the three entry columns are dropped.

## UI

- **Merkliste page:**
  - Each entry shows its cars as rows. A row has the car, a "da" marker, its status (with the cancel reason),
    its budget (Börse only), its callback, and its last contact ("Brian · SMS · 24.12.").
  - Each row has the actions "Kontaktiert", "Antwort erhalten" (only while an SMS is pending) and "Abgesagt".
  - "Jetzt anrufen" lists due cars.
  - The history of an entry, newest first, is shown in its dialog.
- **WishDialog:**
  - It edits the cars, plus a budget per Börse car. The budget field only appears next to Börse cars.
  - The status and callback are per car.
  - The note is per client.
- **Kunden detail:** shows the same per-car view as the Merkliste page.

## Non-goals

- Reminders outside the app.
- Editing or deleting contact-log entries.
- A limit on cars per entry (any number since 2026-12-25; adding for a client with an entry adds to it).

## Left to the builder

The layout of the rows and dialogs, within the existing UI parts.
