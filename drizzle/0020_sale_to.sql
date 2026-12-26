-- The Jogger Passenger is sold to businesses only ("Nur Gewerbe"); Privat needs an approved exception.
-- lower() so that a different spelling of the case still matches.
UPDATE `cars` SET `sale_to` = 'business'
WHERE lower(`maker`) = 'benefactor' AND lower(trim(`name`)) = 'jogger passenger';
