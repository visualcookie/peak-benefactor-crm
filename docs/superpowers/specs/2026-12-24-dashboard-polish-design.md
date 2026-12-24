# Dashboard & Verkaufen polish (project 1 of 4) — design

The user gave feedback after the first trial run with real data (points 1, 2, 3, 11 and 12). Later
projects cover the rest: Kunden data quality, Merkliste v2, and Team profiles.

## What and why

1. **Verkäufe shows this week.** The sales table on the Dashboard always shows one week, Monday to Sunday
   (Berlin), and opens on the current week.
   - ‹ › arrows move a week back or forward. The label shows "KW 52 · 21.12.–27.12.2026", and "Diese Woche"
     jumps back.
   - The Von/Bis date fields go away.
   - Sales from earlier weeks that aren't delivered yet appear in a block "Noch offen aus früheren Wochen"
     above the week's table, so nothing open is hidden. My call.
2. **"Ausgelieferte ausblenden".** A switch next to the "Verkäufe" heading hides delivered sales in both blocks. It is saved in the
   browser (localStorage key `dashboard.hideDelivered`) and is off by default.
3. **Catalogue orders are flagged.** A sale is a catalogue order when it doesn't sell a showroom unit and
   its car isn't in that week's catalogue (it sells at VK Katalog, ordered from the importer).
   - The sale stores this as `catalogOrder`.
   - The table shows a tag "Katalog" and, while the sale is paid or ordered, "Lieferung bis <date + 7 days>":
     the day the car arrives at the port. It goes away at "Am Hafen" and is never coloured.
   - The trial import marks open sales of the current week the same way: car not in the week, and not a
     showroom sale. Archived sales stay unflagged, because their week's catalogue is unknown.
4. **Quick actions (option a).** The Dashboard header gets two buttons:
   - "Neuer Verkauf" opens Verkaufen.
   - "Auf die Merkliste" opens the Merkliste dialog with a free customer field.
   - Management keeps its "Zur Buchhaltung →" link.
5. **After a sale.** Saving a sale on Verkaufen navigates to the Dashboard. The new sale's row is
   highlighted with a gold pulse for about 3 seconds, and the page scrolls it into view.
   - The sale id travels in the router state.
   - A sale that waits for approval does the same, because it is listed as reserved.

## Approaches

- **Point 1:** a week switcher (chosen) or keeping Von/Bis with this week preselected. The switcher is one
  click per week and matches how the shop thinks: in weeks.
- **Point 3:**
  - Store the flag on the sale (chosen).
  - The other option was to work it out each time from the week and the unit. It was rejected because the
    weekly catalogue changes and old weeks would be read against the wrong list.

## Left to the builder

The layout details within the existing UI parts.
