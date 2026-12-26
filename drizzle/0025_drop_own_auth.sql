-- Sign-in moves to @nestjs/authentication (new sessions and magic_links tables in 0026). Everyone signs in again.
DROP TABLE `login_tokens`;--> statement-breakpoint
DROP TABLE `sessions`;