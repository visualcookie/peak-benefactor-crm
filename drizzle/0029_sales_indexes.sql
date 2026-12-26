CREATE INDEX `sales_week_start_from_quota_idx` ON `sales` (`week_start`,`from_quota`);--> statement-breakpoint
CREATE INDEX `sales_showroom_unit_id_idx` ON `sales` (`showroom_unit_id`);--> statement-breakpoint
CREATE INDEX `sales_customer_id_idx` ON `sales` (`customer_id`);--> statement-breakpoint
CREATE INDEX `sales_payout_id_idx` ON `sales` (`payout_id`);--> statement-breakpoint
CREATE INDEX `wish_contacts_wish_id_idx` ON `wish_contacts` (`wish_id`);