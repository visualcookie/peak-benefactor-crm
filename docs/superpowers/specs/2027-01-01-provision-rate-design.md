# Provisionssatz per KW

## Intent
Management changes the Provision rate (fixed at 25 % so far). A change counts for the running KW and every later KW,
never for a past one, so figures of past weeks stay as they were.

## Rules
- Only management, only for the running KW (Berlin time). Saving again in the same KW overwrites that KW's rate.
- The rate of a KW is the latest change made in that KW or before; with no change it is 25 %.
- A sale's KW is the one the Auswertung uses: `paidAt`, else `createdAt`.
- Pool: sum over counting sales of Rohertrag × rate of the sale's KW, rounded down to 100 once.
- Auswertung: open sales (and the import's "Altdaten" payout) cost Rohertrag × rate of their KW. Sales settled by a
  payout with Provision lines keep that payout's share; saved payouts never change.
- Range 0–100 %, one decimal (stored in tenths of a percent, like margins). One activity line per change.

## Approaches
- **A (chosen):** the sale's own KW decides its rate. Exactly "not previous KWs"; a pool may mix rates.
- B: the payout's KW decides for the whole pool. Simpler, but sales from earlier KW would get the new rate.

## How
- Stored in `settings` as `provision.<weekStart>` (Monday, YYYY-MM-DD) → value in tenths of a percent. No schema migration.
- Pure helper in `src/domain/rules.ts`: `provisionRateFor(week, rates)`; `computePool` and `provisionBySale` take the rates.
- API (like the salary rates): `GET /api/settings` adds `provisionRate: { rate, from }` (the running KW's rate and the
  Monday it applies from); `PUT /api/settings` takes `provisionRate` (0–1000) and always writes the running KW, so a
  past KW can't be chosen. `GET /api/provision` adds `rate` (running KW) for management only; salesmen never see the rate.
- Web: Buchhaltung, a "Provision xx %" button next to "Gehälter" opens the "Provisionssatz" dialog
  (`ProvisionRateDialog.tsx`), hint "Gilt ab KW x (yyyy) und für alle folgenden KW".
