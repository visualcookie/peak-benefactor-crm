ALTER TABLE `cars` ADD `spawn_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `showroom_units` ADD `plate` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `showroom_units` ADD `tuning` text DEFAULT 'stock' NOT NULL;--> statement-breakpoint
ALTER TABLE `showroom_units` ADD `margin` integer;--> statement-breakpoint
ALTER TABLE `showroom_units` ADD `used_purchase` integer DEFAULT false NOT NULL;