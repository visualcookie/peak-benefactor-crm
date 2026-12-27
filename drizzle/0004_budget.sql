CREATE TABLE `expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`day` text NOT NULL,
	`category` text NOT NULL,
	`description` text NOT NULL,
	`amount` integer NOT NULL,
	`paid_by` integer,
	`status` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`reject_reason` text DEFAULT '' NOT NULL,
	`reimbursed_at` text,
	`reimbursed_by` integer,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`paid_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reimbursed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `expenses_day_idx` ON `expenses` (`day`);--> statement-breakpoint
CREATE TABLE `payout_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payout_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`week_start` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`payout_id`) REFERENCES `payouts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `payout_lines_user_kind_week_idx` ON `payout_lines` (`user_id`,`kind`,`week_start`);--> statement-breakpoint
ALTER TABLE `payouts` ADD `week_start` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `rank` text DEFAULT 'angestellt' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `employed_from` text;--> statement-breakpoint
ALTER TABLE `users` ADD `employed_until` text;
--> statement-breakpoint
-- Data moves: the week of an old payout is the Monday of its created_at day (UTC date; Berlin differs only
-- within two hours after midnight), the old shares become provision lines, the rank follows the role.
UPDATE `payouts` SET `week_start` = date(`created_at`, '-6 days', 'weekday 1');--> statement-breakpoint
INSERT INTO `payout_lines` (`payout_id`, `user_id`, `name`, `kind`, `week_start`, `amount`, `note`)
SELECT s.`payout_id`, s.`user_id`, u.`name`, 'provision', p.`week_start`, s.`amount`, ''
FROM `payout_shares` s
JOIN `payouts` p ON p.`id` = s.`payout_id`
JOIN `users` u ON u.`id` = s.`user_id`
ORDER BY s.`payout_id`, s.`user_id`;--> statement-breakpoint
UPDATE `users` SET `rank` = 'leitung' WHERE `role` = 'management';--> statement-breakpoint
-- A member deleted before this migration left on the day of deletion (deleted_at is an ISO UTC instant): without a
-- last day they would be owed Grundgehalt for ever.
UPDATE `users` SET `employed_until` = substr(`deleted_at`, 1, 10) WHERE `deleted_at` IS NOT NULL AND `employed_until` IS NULL;--> statement-breakpoint
DROP TABLE `payout_shares`;
