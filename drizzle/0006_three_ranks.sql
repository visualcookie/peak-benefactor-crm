-- Only three ranks remain (2026-12-27): CEO and Stellv. Leitung become Leitung, IT becomes Angestellt.
UPDATE users SET rank = 'leitung' WHERE rank IN ('ceo', 'stellv_leitung');--> statement-breakpoint
UPDATE users SET rank = 'angestellt' WHERE rank = 'it';--> statement-breakpoint
DELETE FROM settings WHERE key IN ('salary.ceo', 'salary.stellv_leitung', 'salary.it');
