# Full sheet import (trial run) — design

Approved 2026-12-24.

## Why

This is a first dry run of the whole system with real data. Everything in the Google sheet goes into a
separate trial database. The user then clicks through the app and gives feedback. The import also checks
itself against the sheet's own numbers, so a wrong rule or a lost row shows up at once.

## Goals

- **One command builds `data/probe.db` from scratch out of the sheet's CSV exports.** It doesn't touch
  the normal database. A second command starts the API on it.
- **It covers:**
  - cars (`import:cars`);
  - Börse (`import:boerse`);
  - staff;
  - clients;
  - this week's catalogue and quotas;
  - showroom and stock units;
  - all sales (Kundenkartei Gesamt = 3.0 + Archiv);
  - the Merkliste (`import:merkliste`).
- **A reconciliation report compares the database with the sheet:**
  - number of sales;
  - revenue per month and per seller;
  - purchases per client;
  - this week's "Noch bestellbar" per car.

  It lists every mismatch, every skipped row and every patched row.
- **Former sellers keep their name on their sales without getting an account.**

## Non-goals

- Importing into the live database. This is a trial; a real cut-over comes later.
- The tabs Bestellungen, Rabattkarten, Kooperationen, Management, Spesen, Auswertung and Finanzierungen/Leasing.
  - Bestellungen is an older copy of the archive. 393 of its 416 rows are in the archive.
  - The report lists the Bestellungen rows that aren't in the archive, so the user can decide on them.
- Pictures. `import:images` stays a separate step.

## Former sellers (approach B, chosen by the user)

- **Stand-in account.** One deactivated stand-in account, "Ehemalige", with email
  `ehemalige@benefactor.invalid` and role sales. It can't log in.
- **`sales.sellerName`.** A new text column, default `''`, holds the seller's name as at the sale.
  - A new sale fills it with the user's name.
  - Lists show `sellerName` when it isn't empty, else the account's name.
  - Former sellers' sales point at "Ehemalige" and carry their own name, e.g. "Hank".
  - Sales without a seller carry "Unbekannt".
- **Approaches considered:**
  - A: a nullable seller plus the name. The user turned it down.
  - C: one account per former seller. The user didn't want accounts for people who have left.

## Staff (my call, from the Stammdaten tab)

- **Accounts.** Current staff get accounts with email `<name>@benefactor.test`, made lower case, with
  non-letters turned into `-` ("Katelyn <3" → `katelyn@benefactor.test`). The display name is as in the sheet.
- **Roles.** Rang "Ceo" or "Leitung" → management. Anything else (Angestellt, Praktikant, IT) → sales.
- **Leavers.** A row with a "Letzter Tag" that is set is a leaver: the account is created deactivated.
  This is Gerd and Tyler today.
- **Other sellers.** Sellers in sales who aren't in Stammdaten are former sellers and go to "Ehemalige".
- **Logging in.** Without SMTP the login link is printed in the API console, so the user can log in as
  anyone. The `ADMIN_EMAIL` account from `.env` stays the way into management.

## Clients

- **Source.** The Kunden tab (name, phone). Clients that only appear in sales are created from the sale
  (name, phone).
- **Matching.** Names are matched like the app does it, trimmed and ignoring case (`nameKey`).

## Catalogue, week and units

- **Cars.** `import:cars` runs first, on Gesamtsortiment 2.0.
- **The week.** The cars ticked "Woche" in Gesamtsortiment 2.0 make up this week (`weekStart()` of the
  run). The quota is the "Wochen-Kontingent" in Wochensortiment 2.0.
- **Showroom units.**
  - **Which units.** Cars ticked "Aussteller" in Gesamtsortiment 2.0 get one unit each, plus the Lager
    Kapital rows.
  - **EK.** "EK / Ausstellerpreis" when given, else the car's EK. Kennzeichen is `''`, which old units may
    have.
  - **Tuning.** "Stufe1"–"Stufe4" → stage1–stage4. Anything else ("Optik", empty) → stock.
  - **Duplicates.** If Gesamtsortiment and Lager Kapital name the same car, it is one unit unless "Anzahl"
    says more. My call; the report shows unit counts per car.

## Sales

- **Source.** Kundenkartei Gesamt (519 rows).
- **Status.**
  - "Ausgeliefert" → delivered, "Bestellt, Bezahlt" → ordered, "Bezahlt" → paid.
  - "Finanzierung" is dropped (as agreed before).
- **Prices.**
  - The price is "VK Preis". `listPrice` = the price (the sheet has no list price, so no discount is
    shown).
  - The EK is "Sonder-EK Preis" if "Sonder-EK" is ticked, else "Einkauf (EK)".
- **Plate, phone, note.** These come from the sheet. "Bemerkung" goes into the note.
- **Date.** `createdAt` is Datum, at Berlin noon. `weekStart` is the week of that date.
- **Paid out.** Booked sales ("Buchhaltung" ERFOLGT) are settled: they are linked to one payout "Altdaten"
  (pool 0, created by the admin, no shares), so they don't land in today's pool. "OFFEN" stays unsettled.
- **Quota.** A sale counts against the quota (`fromQuota`) only when it is in the current week, its car is
  in the week, and it isn't a showroom sale. "Aussteller" or "Lagerfahrzeug" in the note means a showroom
  sale. For showroom sales `showroomUnitId` stays null: the sheet doesn't say which unit, and the unit was
  already removed in the sheet. My call; the report compares the result with "Noch bestellbar".
- **Approval.** none.
- **Gaps.**
  - No price: the sale is imported with 0 and the note gets "Preis fehlte".
  - No date: the sale gets the date of the row above, and the note gets "Datum fehlte".
  - A car missing from the catalogue (Washington, Premier, …) is created as a removed car (maker from the
    Komplett tab if found, else "–"; EK from the sale), so the sale keeps its car.

## The run

- **Command.** `npm run import:all -- <folder> [--db data/probe.db]` reads the CSV exports in `<folder>`,
  with fixed file names listed in the README. It deletes and rebuilds the database file, then runs the
  steps in order and prints the report.
  - It refuses to run on the database in `DATABASE_URL` from `.env`, unless `--db` names it explicitly.
  - It never writes to `data/benefactor.db` without that flag.
- **Starting the API.** `npm run start:probe` starts the API on `data/probe.db`.
- **Getting the CSVs.** The CSVs come from the xlsx (export helper `scripts/export-sheet.py`, run with
  Python) or from Google Sheets "Download as CSV" per tab.

## Left to the builder

- How the steps are split into modules.
- The report layout, as long as every mismatch and patched row is listed.
