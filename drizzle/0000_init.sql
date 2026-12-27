CREATE TABLE `activities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`at` text NOT NULL,
	`kind` text NOT NULL,
	`area` text NOT NULL,
	`text` text NOT NULL,
	`link` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `activities_user_id_idx` ON `activities` (`user_id`,`id`);--> statement-breakpoint
CREATE TABLE `cars` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`spawn_name` text DEFAULT '' NOT NULL,
	`maker` text NOT NULL,
	`klass` text NOT NULL,
	`category` text NOT NULL,
	`cost_price` integer NOT NULL,
	`margin` integer DEFAULT 0 NOT NULL,
	`business_price` integer,
	`note` text DEFAULT '' NOT NULL,
	`van` integer DEFAULT false NOT NULL,
	`sale_to` text DEFAULT 'all' NOT NULL,
	`panel_option` integer DEFAULT false NOT NULL,
	`image` text,
	`removed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cars_name_unique` ON `cars` (`name`);--> statement-breakpoint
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
CREATE TABLE `document_approvals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`document_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`version` integer NOT NULL,
	`approved_at` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_approvals_document_user_version_idx` ON `document_approvals` (`document_id`,`user_id`,`version`);--> statement-breakpoint
CREATE INDEX `document_approvals_user_id_idx` ON `document_approvals` (`user_id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`requires_approval` integer DEFAULT false NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` integer,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `magic_links` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`redirect_to` text
);
--> statement-breakpoint
CREATE INDEX `magic_links_expires_at_idx` ON `magic_links` (`expires_at`);--> statement-breakpoint
CREATE TABLE `payout_shares` (
	`payout_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`amount` integer NOT NULL,
	PRIMARY KEY(`payout_id`, `user_id`),
	FOREIGN KEY (`payout_id`) REFERENCES `payouts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `payouts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text NOT NULL,
	`created_by` integer NOT NULL,
	`pool` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`seller_id` integer NOT NULL,
	`seller_name` text DEFAULT '' NOT NULL,
	`car_id` integer NOT NULL,
	`showroom_unit_id` integer,
	`customer_id` integer,
	`customer_name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`plate` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`sale_price` integer NOT NULL,
	`cost_price` integer NOT NULL,
	`list_price` integer NOT NULL,
	`status` text NOT NULL,
	`approval` text NOT NULL,
	`approval_reason` text DEFAULT '' NOT NULL,
	`week_start` text NOT NULL,
	`from_quota` integer NOT NULL,
	`restock` integer DEFAULT false NOT NULL,
	`catalog_order` integer DEFAULT false NOT NULL,
	`panel` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`discount_known` integer DEFAULT true NOT NULL,
	`payout_id` integer,
	`picked_up_by` integer,
	`picked_up_at` text,
	`reserved_until` text,
	`paid_at` text,
	FOREIGN KEY (`seller_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`showroom_unit_id`) REFERENCES `showroom_units`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payout_id`) REFERENCES `payouts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`picked_up_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sales_week_start_from_quota_idx` ON `sales` (`week_start`,`from_quota`);--> statement-breakpoint
CREATE INDEX `sales_showroom_unit_id_idx` ON `sales` (`showroom_unit_id`);--> statement-breakpoint
CREATE INDEX `sales_customer_id_idx` ON `sales` (`customer_id`);--> statement-breakpoint
CREATE INDEX `sales_payout_id_idx` ON `sales` (`payout_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`last_active_at` integer NOT NULL,
	`mfa` text,
	`metadata` text
);
--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `showroom_units` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`car_id` integer NOT NULL,
	`cost_price` integer NOT NULL,
	`bought_at` text NOT NULL,
	`plate` text DEFAULT '' NOT NULL,
	`tuning` text DEFAULT 'stock' NOT NULL,
	`margin` integer,
	`used_purchase` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`iban` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `weekly_cars` (
	`week_start` text NOT NULL,
	`car_id` integer NOT NULL,
	`quota` integer NOT NULL,
	PRIMARY KEY(`week_start`, `car_id`),
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `wish_cars` (
	`wish_id` integer NOT NULL,
	`car_id` integer NOT NULL,
	`position` integer NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`budget` integer,
	`callback_on` text,
	`cancel_reason` text DEFAULT '' NOT NULL,
	`sms_sent_at` text,
	PRIMARY KEY(`wish_id`, `car_id`),
	FOREIGN KEY (`wish_id`) REFERENCES `wishes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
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
CREATE INDEX `wish_contacts_wish_id_idx` ON `wish_contacts` (`wish_id`);--> statement-breakpoint
CREATE TABLE `wishes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer NOT NULL,
	`seller_id` integer,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`seller_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wishes_customer_id_unique` ON `wishes` (`customer_id`);