-- The Benefactor vans (Jogger, Imperial, Läufer) get the van flag, their own display group for sellers.
-- Only sets the flag. LIKE ignores ASCII case; "Laufer" covers an import without the umlaut.
UPDATE `cars` SET `van` = 1
WHERE lower(`maker`) = 'benefactor'
  AND (`name` LIKE 'Jogger%' OR `name` LIKE 'Imperial%' OR `name` LIKE 'Läufer%' OR `name` LIKE 'Laufer%');
