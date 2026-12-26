-- The Benefactor Läufer can be ordered "mit Panel" (then Nur Gewerbe). Same name match as 0018;
-- "Laufer" covers an import without the umlaut.
UPDATE `cars` SET `panel_option` = 1
WHERE lower(`maker`) = 'benefactor' AND (`name` LIKE 'Läufer%' OR `name` LIKE 'Laufer%');
