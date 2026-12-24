ALTER TABLE `sales` ADD `picked_up_by` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `sales` ADD `picked_up_at` text;