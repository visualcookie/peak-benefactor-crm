CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `cars` ADD `margin` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `cars` ADD `image` text;--> statement-breakpoint
UPDATE `cars` SET `margin` = MIN(10000, MAX(0, (`week_price` - `cost_price`) * 1000 / `cost_price`)) WHERE `cost_price` > 0;
