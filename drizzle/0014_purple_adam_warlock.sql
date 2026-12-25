CREATE TABLE `wish_contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`wish_id` integer NOT NULL,
	`car_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`at` text NOT NULL,
	`channel` text NOT NULL,
	`outcome` text NOT NULL,
	FOREIGN KEY (`wish_id`) REFERENCES `wishes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `wish_cars` ADD `status` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `wish_cars` ADD `budget` integer;--> statement-breakpoint
ALTER TABLE `wish_cars` ADD `callback_on` text;--> statement-breakpoint
ALTER TABLE `wish_cars` ADD `cancel_reason` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `wish_cars` ADD `sms_sent_at` text;--> statement-breakpoint
UPDATE `wish_cars` SET
  `status` = (SELECT `status` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`),
  `callback_on` = (SELECT `callback_on` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`);--> statement-breakpoint
UPDATE `wish_cars` SET `budget` = (SELECT `budget` FROM `wishes` WHERE `wishes`.`id` = `wish_cars`.`wish_id`)
WHERE `car_id` IN (SELECT `id` FROM `cars` WHERE `category` = 'exchange');--> statement-breakpoint
ALTER TABLE `wishes` DROP COLUMN `budget`;--> statement-breakpoint
ALTER TABLE `wishes` DROP COLUMN `status`;--> statement-breakpoint
ALTER TABLE `wishes` DROP COLUMN `callback_on`;