-- Vans are no catalogue order: management orders them manually with the server support.
UPDATE sales SET catalog_order = 0 WHERE catalog_order = 1 AND car_id IN (SELECT id FROM cars WHERE van = 1 AND category <> 'exchange');
