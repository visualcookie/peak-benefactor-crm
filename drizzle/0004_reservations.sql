ALTER TABLE `sales` ADD `reserved_until` text;--> statement-breakpoint
UPDATE `sales` SET `status` = 'reserved', `reserved_until` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+48 hours') WHERE `approval` IN ('pending', 'rejected') AND `payout_id` IS NULL;
