-- Existing installs (any user) count as set up; a fresh database opens the install wizard.
INSERT INTO `settings` (`key`, `value`) SELECT 'installDone', 1 WHERE EXISTS (SELECT 1 FROM `users`);
