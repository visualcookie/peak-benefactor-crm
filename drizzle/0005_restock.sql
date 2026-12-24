ALTER TABLE `sales` ADD `restock` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `weekly_cars` DROP COLUMN `price_override`;