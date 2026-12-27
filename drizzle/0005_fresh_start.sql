-- Custom SQL migration file, put your code below! --
-- The app starts with KW 1/2027 (2027-01-04): Spesen and payouts from the sheet era are removed once.
-- Payouts that settled sales stay (the "Altdaten" payout), so no sale points to a missing payout.
DELETE FROM expenses WHERE day < '2027-01-04';--> statement-breakpoint
DELETE FROM payout_lines WHERE payout_id IN (SELECT id FROM payouts WHERE week_start < '2027-01-04' AND id NOT IN (SELECT payout_id FROM sales WHERE payout_id IS NOT NULL));--> statement-breakpoint
DELETE FROM payouts WHERE week_start < '2027-01-04' AND id NOT IN (SELECT payout_id FROM sales WHERE payout_id IS NOT NULL);
