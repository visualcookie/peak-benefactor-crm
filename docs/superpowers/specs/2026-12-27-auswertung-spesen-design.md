# Auswertung, Spesen and the weekly payout

Status: draft for review (2026-12-27). Diagram: `2026-12-27-auswertung-spesen.excalidraw` (open on excalidraw.com or with
the VS Code extension). Items marked *(call)* are proposals made while designing; the rest was decided with the user.

## Update 2026-12-27: fresh start at KW 1/2027

The system starts with KW 1/2027 (Monday 2027-01-04, `SYSTEM_START`). KW 53/2026 is still paid out from the sheet; no history
is imported. Auswertung, Spesen and Grundgehalt begin at the start (no `reportFrom` setting); Spesen cannot be dated before
it. The payout KW itself may be earlier (from KW 46/2026) so the pool of KW 53 can be settled in the app; only Grundgehalt
lines need a KW from the start. Migration `0005_fresh_start` deletes the old Spesen and the payouts without settled sales
once; old sales stay. The Import section below is dropped (`import:spesen` and its sheet parsers are removed).

## Why

The company wants to see how its money develops, per KW and per month, with graphs. Today that lives in the sheet tabs
"Auswertung 2.0" and "Spesen"; the app has only per-person figures (Profil) and the provision pool (Buchhaltung).
The sheet's numbers are partly guessed (salaries worked out from ranks, rent spread by day). The app should show what
really happened: what was sold, what was paid out and what was spent.

## Goals

- `/auswertung` (management only): the result per KW and per month, Kennzahlen, graphs, and the sheet's table.
- `/spesen` (everyone): enter and see running costs. A member who paid from their own account gets it back
  (Erstattung), marked by management in Spesen, usually within a day or two.
- Buchhaltung: one weekly payout per member with three lines: Grundgehalt, Provision, Bonus.
- History from KW 46/2026 carried over from the sheet, checked week by week against Auswertung 2.0.

## Non-goals

- Miete: it no longer exists from KW 52/2026. No Miete setting or row. Past rent comes in as Spesen (see Import).
- Erstattungen are not part of the weekly payout.
- No cash balance (Kontostand) with a starting amount; the graph shows the result per period and its running total.
- No receipts/pictures on Spesen, no approval step before a Spesen entry counts, no drill-down from a period to
  its sales (later, if wanted).

## Anti-goals

- Past weeks must not change when a rank, salary rate or Rang changes: they show what was paid.
- A seller must never edit someone else's Spesen or see someone else's IBAN.

## The result per period

```
  Umsatz          sum of sale price
− EK              sum of the sale's EK (already holds restock share, Aussteller unit EK, Ankauf price)
= Rohertrag       (Rohertrag % = Rohertrag / Umsatz)
− Provision       see below
− Grundgehalt     payout lines of that KW
− Bonus           payout lines of that KW
− Spesen          entries dated in the period, except Abgelehnt
= Betriebsergebnis  (Rendite % = Ergebnis / Umsatz)
Running total = sum of all Ergebnisse from the first KW up to this period.
Also per period: Verkäufe, Verkäufe je Mitarbeiter (seller name as on the sale).
```

**Which sales count:** status paid, ordered, port, dealer or delivered, approval none or approved. Not counted:
reserved (unpaid), onHold (Zurückgestellt), rejected, expired, deleted sales. *(call)*

**Date of a sale:** `paidAt`; sales without it (imported, or older) use `createdAt`. *(call)* A reservation paid the
next week therefore counts in the week it was paid.

**Provision:**
- A sale settled by a payout that has Provision lines: that payout's Provision total is spread over the sales it
  settled, in proportion to their Rohertrag, and each sale's part counts in the sale's period. (What was not
  handed out of a pool is not a cost.)
- Any other sale (still open, or settled by the import payout "Altdaten" with pool 0): 25 % of its Rohertrag.
- A period's Provision is rounded down to 100, as in the sheet.

**Grundgehalt** counts in the KW its line is for; **Bonus** in the KW of the payout (`payouts.week_start`); in the month view,
in the month that KW's Thursday falls in (as the sheet). The running KW without a payout yet shows the expected
Grundgehalt (rates × employed members) as an estimate, marked "geschätzt". *(call)*

**Periods:** Berlin time (`berlinDay`, `weekStart` in `src/domain/rules.ts`). KW = Monday to Sunday, ISO numbering
(years with 53 weeks, like 2026, have a KW 53; label "KW 53 (2026)").
Monat = calendar month for sales and Spesen. Newest period first; the current one is still running (marked).
History starts at KW 46/2026 (Monday 2026-11-09).

## Kennzahlen (last 4 full KW, as the sheet)

- Rohertrag je Auto = Rohertrag / number of counted sales.
- Ø Verkäufe pro Woche = counted sales / 4.
- Nötige Verkäufe pro Woche = ((Grundgehalt + Bonus + Spesen) / 4) / (Rohertrag je Auto × 0.75), rounded up.
- Gebundenes Kapital = sum of EK of showroom units no sale refers to (today).
- Fahrzeuge im Bestand = number of those units. (Vans never have units.)

## Spesen

**Fields:** Datum (day, required, not in the future), Kategorie (fixed: Wartung & Reparatur, Tuning, Transport,
Werbung & Events, Goodies & Geschenke, Miete & Gebühren, Sonstiges), Beschreibung (required), Betrag (whole $, > 0),
Bezahlt von (Firmenkasse or a member), Bemerkung (optional).
Not Spesen (shown as a hint in the dialog): salaries, Provision, buying cars (also Aussteller), restock.
Tuning or repairs on an Aussteller are Spesen.

**Status:**
- Firmenkasse: settled when entered. Only management can choose Firmenkasse.
- Offen (paid by a member): to be paid back; already counts as a cost.
- Erstattet: management marks it (one entry or several selected); stores when and by whom. Locked for the member.
- Abgelehnt: management, with a Grund; not paid back and not a cost. Management can reopen it to Offen. *(call)*

**Who may do what:**
- Everyone sees all entries (decided). IBAN only to the member and management.
- A seller enters only "paid by me"; edits and deletes their own entries while Offen or Abgelehnt (editing an
  Abgelehnt one makes it Offen again). *(call)*
- Management enters for anyone or Firmenkasse, edits and deletes everything, marks Erstattet / Abgelehnt.
- Every person-triggered write logs one line in `activities`.

**Page `/spesen`:** tiles Diese Woche, Dieser Monat, Noch zu erstatten (sum of all Offen), Dieser Monat nach
Kategorie; a list with filters KW, Monat, Kategorie, Person, Status (filters in the URL, as on Fahrzeuge); button
"Neue Ausgabe" opens the dialog. Management also sees a filter "Zu erstatten" with the IBAN next to each entry and
the Erstatten action.

## Weekly payout (Buchhaltung)

Normally one payout per KW, for every employed member; a payout may also cover several KW (KW 52 was partly paid
before Christmas, the next payout comes on Sunday of KW 53/2026 — note 2026 has a KW 53). Every employed member is in it, also without a sale ("covers their weekly costs, a balancing thing for
the RP server"). Each member's row has:

- **Grundgehalt**: one line per KW not yet paid to the member (normally 1; 2 when a payout covers two weeks, as
  around Christmas 2026), each line carrying its KW and prefilled from the Rang, counting only weeks they were employed. A week counts in full if they were employed on any day of it (as the
  sheet: a member who leaves on Thursday gets that whole week). Management may change it.
- **Provision**: their share of the pool, as today (equal split, or set by hand in $ or %; total ≤ pool).
  Only sellers with sales in the pool get one.
- **Bonus**: optional amount with a note.
- The row total, and the IBAN.

Saving creates the payout for the chosen KW (default: the current KW; management can pick any past KW, e.g. to
record the bonus paid before Christmas 2026, which the sheet never recorded and the import cannot bring) and
settles the pool's sales as today. A payout with an empty pool (Grundgehalt only) is allowed. Paying out the pool is a switch "Topf auszahlen"
(default on); off, the payout settles no sales and has no Provision lines (e.g. a late bonus for a past KW). *(call)* A second payout for a
KW that already has one is allowed (correction, late member) but warned about. *(call)*
History list: per payout the KW, total, and per member the three lines.

A member sees their own payout lines on Profil (member and management only, like the other profile figures). *(call)*

## Ranks and employment

`role` stays the permission (sales/management). New on `users`:
- `rank`: Leitung, Angestellt, Praktikant (CEO, Stellv. Leitung and IT dropped 2026-12-27, mapped to Leitung / Angestellt). Default from role (management → Leitung,
  sales → Angestellt).
- `employed_from` (day, null = since before the history), `employed_until` (day, null = still employed). Deleting a
  member sets `employed_until` to that day if it is empty. Locking does not stop the Grundgehalt. *(call)*

Weekly Grundgehalt per Rang in `settings` (editable by management in Einstellungen): Leitung 10,000,
Angestellt 5,000, Praktikant 2,500. A change only affects new payouts.
Management edits Rang and the dates in the member profile; not their own Rang (as with role). *(call)*

## Page `/auswertung` (management only)

- Switch KW | Monat; range for KW: 4, 12 (default), 26, all.
- Tiles: the Kennzahlen.
- Graph 1, where the Rohertrag goes: stacked bars per period (Provision, Grundgehalt, Bonus, Spesen, Ergebnis);
  a loss goes below 0 in red.
- Graph 2, Verlauf: running total of the Ergebnis as a line.
- Graph 3: Spesen per Kategorie, stacked bars per period.
- Table: the rows of "Result per period" plus Verkäufe and Verkäufe je Mitarbeiter, periods as columns, newest left
  (as the sheet).
- Charts with Recharts *(call: the app has no chart library yet; it is React, well kept and small enough)*;
  follow the dataviz skill for colours and marks. German labels, `money()` from `web/src/lib/format.ts`.

## Data model (one new migration, tested on a backup of the live DB before release)

- `expenses`: id, day, category, description, amount, paid_by (user id, null = Firmenkasse), status
  (company/open/reimbursed/rejected), note, reject_reason, reimbursed_at, reimbursed_by, created_by, created_at.
- `payout_lines` replaces `payout_shares`: payout_id, user_id, name (as at the payout; carries former members of the
  import via the "Ehemalige" account), kind (base/provision/bonus), week_start (the KW a base line pays for;
  for other kinds the payout's KW), amount, note. Existing shares move over as
  kind provision.
- `payouts`: add `week_start` (backfilled from `created_at`).
- `users`: add `rank`, `employed_from`, `employed_until`.
- `settings`: salary rate keys per Rang.

## Import (dropped, see the update at the top)

`npm run import:spesen -- <folder> [--dry-run] [--db <file>]` against the live DB (after a backup), and part of
`import:all` for the trial DB. It reads the CSV folder from `scripts/export-sheet.py`, which must also export the
tabs "Spesen" and "Auswertung 2.0" (today it does not). Layouts as of 2026-12-27:
- Spesen: header in row 7, data from row 8 (up to row 507). Columns A Datum, B KW, C Monat (both calculated, ignore),
  D Kategorie, E Beschreibung, F Betrag, G Bezahlt von ("Firmenkasse" or a first name), H IBAN, I Erstattet
  (TRUE/FALSE), J Bemerkung. Rows without Datum do not count (sheet rule) and are skipped.
- Auswertung 2.0: weekly block rows 21-34 (row 21 "Kalenderwoche", 22 "Woche ab", then Umsatz, − Einkauf (EK),
  Rohertrag, Rohertrag %, − Provision (25 %), − Personal, − Miete, − Spesen gesamt, Betriebsergebnis, Rendite %,
  Verkäufe, Verkäufe je Mitarbeiter), newest KW in column B. Monthly block rows 7-19, same rows without Miete split.
  Find rows by their label in column A, not by number.

What it does:
- Sets `rank` and `employed_until` of existing members from Stammdaten ("Rang", "Letzter Tag"); `employed_from`
  stays null for everyone (the sheet has no start date).
- Every dated Spesen row → `expenses`. "Bezahlt von" Firmenkasse or empty → Firmenkasse; a name → that member
  (unknown name: Ehemalige, name in the description); Erstattet ticked → Erstattet, otherwise Offen.
- Rows "Übertrag KW .. aus Management" come over as they are (Sonstiges).
- Past Grundgehalt per KW 46-52 as historic payouts (KW 52 was paid before Christmas, so the first payout in
  the app prefills KW 53 only) (Grundgehalt lines only), calculated exactly like the sheet's
  row "− Personal": current team, plus former members whose "Letzter Tag" is on or after that KW's Monday, plus
  anyone who sold that KW (by the sale date in Kundenkartei Gesamt). Rate by Rang from Stammdaten; a seller not in
  Stammdaten gets the Angestellt rate; "Unbekannt"/empty gets nothing. A former member or unknown seller gets
  their own line on the "Ehemalige" account with their name.
- Past Miete per KW (the sheet's row "− Miete") → Spesen "Miete & Gebühren", Firmenkasse.
- Report: app vs Auswertung 2.0 per KW (Umsatz, EK, Provision, Personal, Spesen, Ergebnis), differences listed.
  Expected differences: Provision of settled sales, sales dated by payment.

## Rules to add to AGENTS.md

The Spesen permissions and status, "Erstattungen are marked in Spesen, not paid with the payout", the weekly
payout lines, ranks/rates and that past payouts never change, the counting rules of the result, `/auswertung`
management only, no Miete.

## Left to the builder

Module layout (new feature modules, e.g. `src/expenses/`, `src/report/`, payout code may move out of
`sales.service.ts`), API shapes, component split, exact chart styling within the dataviz rules, test layout
(pure rules in `test/rules.test.ts`, permissions and payout in `test/api.test.ts`).
