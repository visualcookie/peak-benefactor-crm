CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_name_key_unique` ON `customers` (`name_key`);--> statement-breakpoint
ALTER TABLE `sales` ADD `customer_id` integer REFERENCES customers(id);--> statement-breakpoint
INSERT INTO `customers` (`name`, `name_key`, `phone`, `created_at`)
SELECT
  (SELECT trim(s2.`customer_name`) FROM `sales` s2 WHERE lower(trim(s2.`customer_name`)) = k.`key` ORDER BY s2.`created_at`, s2.`id` LIMIT 1),
  k.`key`,
  COALESCE((SELECT s3.`phone` FROM `sales` s3 WHERE lower(trim(s3.`customer_name`)) = k.`key` AND s3.`phone` <> '' ORDER BY s3.`created_at` DESC, s3.`id` DESC LIMIT 1), ''),
  (SELECT min(s4.`created_at`) FROM `sales` s4 WHERE lower(trim(s4.`customer_name`)) = k.`key`)
FROM (SELECT DISTINCT lower(trim(`customer_name`)) AS `key` FROM `sales` WHERE trim(`customer_name`) <> '') k;
--> statement-breakpoint
UPDATE `sales` SET `customer_id` = (SELECT c.`id` FROM `customers` c WHERE c.`name_key` = lower(trim(`sales`.`customer_name`)));
