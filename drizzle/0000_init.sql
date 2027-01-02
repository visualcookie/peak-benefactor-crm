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
CREATE TABLE `expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`day` text NOT NULL,
	`category` text NOT NULL,
	`description` text NOT NULL,
	`amount` integer NOT NULL,
	`paid_by` integer,
	`status` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`reject_reason` text DEFAULT '' NOT NULL,
	`reimbursed_at` text,
	`reimbursed_by` integer,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`paid_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reimbursed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `expenses_day_idx` ON `expenses` (`day`);--> statement-breakpoint
CREATE TABLE `magic_links` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`redirect_to` text
);
--> statement-breakpoint
CREATE INDEX `magic_links_expires_at_idx` ON `magic_links` (`expires_at`);--> statement-breakpoint
CREATE TABLE `payout_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payout_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`week_start` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`payout_id`) REFERENCES `payouts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `payout_lines_user_kind_week_idx` ON `payout_lines` (`user_id`,`kind`,`week_start`);--> statement-breakpoint
CREATE TABLE `payouts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text NOT NULL,
	`created_by` integer NOT NULL,
	`pool` integer NOT NULL,
	`week_start` text NOT NULL,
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
	`not_for_sale` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`car_id`) REFERENCES `cars`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ticket_comments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ticket_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL,
	`edited_at` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ticket_comments_ticket_id_idx` ON `ticket_comments` (`ticket_id`);--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`reject_reason` text DEFAULT '' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`status_changed_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`iban` text DEFAULT '' NOT NULL,
	`deleted_at` text,
	`rank` text DEFAULT 'angestellt' NOT NULL,
	`employed_from` text,
	`employed_until` text,
	`it_firm` integer DEFAULT false NOT NULL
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
--> statement-breakpoint
-- The NDA, approval required: every active member approves it on next sign-in. replace() drops any CR that a
-- Windows checkout (core.autocrlf) put into the text.
INSERT INTO `documents` (`title`, `body`, `requires_approval`, `version`, `created_at`, `updated_at`, `updated_by`)
VALUES ('Geheimhaltungsvereinbarung (NDA)', replace('Diese Geheimhaltungsvereinbarung (die „Vereinbarung“) wird geschlossen zwischen:
**Benefactor** mit Sitz in Los Santos, San Andreas (im Folgenden „offenlegende Partei“ genannt) und
**{{name}}**, Staatsbürger:in von San Andreas (im Folgenden „empfangende Partei“ genannt).

## Präambel

Die offenlegende Partei möchte vertrauliche Informationen (die „vertraulichen Informationen“) an die empfangende Partei weitergeben, und die empfangende Partei erklärt sich bereit, diese Informationen gemäß den Bestimmungen dieser Vereinbarung zu schützen.

## 1. Definition vertraulicher Informationen

Vertrauliche Informationen umfassen alle von der offenlegenden Partei an die empfangende Partei weitergegebenen Informationen, die als vertraulich gekennzeichnet sind oder aufgrund ihrer Natur vertraulich sein müssen. Dazu gehören u. a. Geschäftsstrategien, Finanzdaten (Kontostände sowie -bewegungen, Einkaufspreise, Margen), technische Informationen zu internen Prozessen, Produktentwicklungen und -angebote, Kundenlisten sowie -daten und Marketingpläne.

## 2. Verpflichtungen der empfangenden Partei

Die empfangende Partei verpflichtet sich, die vertraulichen Informationen:

- ausschließlich zu dem Zweck zu verwenden, für den sie offengelegt wurden;
- nicht an Dritte weiterzugeben, es sei denn, dies ist ausdrücklich in dieser Vereinbarung gestattet, durch die Geschäftsführung gestattet oder gesetzlich erforderlich;
- mit der gleichen Sorgfalt zu behandeln, mit der sie ihre eigenen vertraulichen Informationen schützt, jedoch mindestens mit der Sorgfalt eines vernünftigen Geschäftsmanns.

## 3. Ausnahmen von der Geheimhaltungspflicht

Die Verpflichtungen zur Geheimhaltung gelten nicht für Informationen, die:

- bereits vor der Offenlegung allgemein bekannt oder öffentlich zugänglich waren oder nach der Offenlegung allgemein bekannt oder öffentlich zugänglich werden, ohne dass dies durch ein Verschulden der empfangenden Partei erfolgt;
- der empfangenden Partei von einem Dritten ohne Verletzung einer Geheimhaltungsverpflichtung zur Verfügung gestellt wurden;
- von der empfangenden Partei ohne Bezug auf die vertraulichen Informationen entwickelt wurden;
- aufgrund einer gerichtlichen oder behördlichen Anordnung offengelegt werden müssen.

## 4. Rückgabe oder Vernichtung

Auf Aufforderung wird die empfangende Partei alle vertraulichen Informationen und Kopien an die offenlegende Partei zurückgeben oder vernichten.

## 5. Keine Lizenz oder Rechte

Die empfangende Partei erhält keine Rechte an den vertraulichen Informationen, außer für die in dieser Vereinbarung festgelegten Zwecke.

## 6. Dauer der Geheimhaltungspflicht

Die Geheimhaltungspflicht gilt auf unbestimmte Zeit nach Offenlegung, sofern nicht anders vereinbart. Bei Zuwiderhandlung behält sich Benefactor vor, zivilrechtliche Schritte einzuleiten.

## 7. Geltendes Recht und Gerichtsstand

Diese Vereinbarung unterliegt dem Recht des Staates San Andreas. Zuständig ist das Gericht in Los Santos.

## 8. Sonstiges

Änderungen dieser Vereinbarung bedürfen der Schriftform.

Sollte eine Bestimmung dieser Vereinbarung ungültig oder nicht durchsetzbar sein, bleibt der Rest der Vereinbarung in Kraft.

## Zustimmung

Die empfangende Partei stimmt dieser Vereinbarung im Benefactor CRM zu. Die Zustimmung wird mit Datum gespeichert.
', char(13), ''), 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL);
