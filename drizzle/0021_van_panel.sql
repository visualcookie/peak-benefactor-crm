ALTER TABLE `cars` ADD `panel_option` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `panel` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- "mit Panel" moves from the showroom unit to the sale (hand-added before the drop): a sale of a panel unit
-- becomes a panel sale, and its car can be ordered with a panel.
UPDATE `sales` SET `panel` = 1
WHERE `showroom_unit_id` IN (SELECT `id` FROM `showroom_units` WHERE `panel` = 1);--> statement-breakpoint
UPDATE `cars` SET `panel_option` = 1
WHERE `id` IN (SELECT `car_id` FROM `showroom_units` WHERE `panel` = 1);--> statement-breakpoint
ALTER TABLE `showroom_units` DROP COLUMN `panel`;
