-- A car the client has bought since the entry was made (a sale not rejected) is fulfilled: it leaves the
-- Merkliste. An entry left without cars goes too, with its contacts; entries that had no cars stay.
-- Same rule as src/wishes/fulfil.ts.
DROP TABLE IF EXISTS temp.`fulfilled_wish_cars`;--> statement-breakpoint
CREATE TEMP TABLE `fulfilled_wish_cars` AS
SELECT `wish_cars`.`wish_id` AS `wish_id`, `wish_cars`.`car_id` AS `car_id`
FROM `wish_cars` INNER JOIN `wishes` ON `wishes`.`id` = `wish_cars`.`wish_id`
WHERE EXISTS (
  SELECT 1 FROM `sales`
  WHERE `sales`.`customer_id` = `wishes`.`customer_id`
    AND `sales`.`car_id` = `wish_cars`.`car_id`
    AND `sales`.`approval` <> 'rejected'
    AND `sales`.`created_at` >= `wishes`.`created_at`
);--> statement-breakpoint
DELETE FROM `wish_cars`
WHERE (`wish_id`, `car_id`) IN (SELECT `wish_id`, `car_id` FROM temp.`fulfilled_wish_cars`);--> statement-breakpoint
DELETE FROM `wish_contacts`
WHERE `wish_id` IN (SELECT `wish_id` FROM temp.`fulfilled_wish_cars`)
  AND NOT EXISTS (SELECT 1 FROM `wish_cars` WHERE `wish_cars`.`wish_id` = `wish_contacts`.`wish_id`);--> statement-breakpoint
DELETE FROM `wishes`
WHERE `id` IN (SELECT `wish_id` FROM temp.`fulfilled_wish_cars`)
  AND NOT EXISTS (SELECT 1 FROM `wish_cars` WHERE `wish_cars`.`wish_id` = `wishes`.`id`);--> statement-breakpoint
DROP TABLE temp.`fulfilled_wish_cars`;
