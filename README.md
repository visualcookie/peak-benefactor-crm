# Benefactor CRM

NestJS 12, Drizzle 0.45 with libSQL, React 19 with React Router 8, Tailwind CSS 4 and Base UI, Vite 8,
TypeScript 7, Node 26 in Docker.

## Run locally
1. Copy `.env.example` to `.env` and set `ADMIN_EMAIL`.
2. `npm install`
3. `npm test` (builds the API, then runs the rule and API tests on a temporary database) and `npm run typecheck`
4. `npm run dev` starts API and web together (or run `npm run dev:api` and `npm run dev:web` separately)
5. Open http://localhost:5173, request a link for `ADMIN_EMAIL`, take it from the API console.

## Look at the database
`npm run db:studio` opens Drizzle Studio on https://local.drizzle.studio for the database in `DATABASE_URL`
(default `data/benefactor.db`). It writes straight into the database: be careful with edits and deletes.

## Start with an empty database
1. Stop the API.
2. Delete `data/benefactor.db` and the pictures in `data/images/cars` (the new database knows none of them).
3. Start the API (`npm run dev`): it creates the tables and the management account from `ADMIN_EMAIL`.
4. Import, in this order: cars, Börse, pictures (sections below).

The sheet exports used so far are in `data/import/` (not in git): `gesamtsortiment-2.0.csv` and
`autoboerse.csv`.

## Import cars from the sheet
Export the tab "Gesamtsortiment 2.0" as CSV (Google Sheets: File → Download → CSV), then
`npm run import:cars -- path/to/file.csv --dry-run` to preview and the same without `--dry-run` to save.
Cars are matched by name: new ones are added, changed prices are updated, rows it cannot read are listed.
The column "Marge %" is required: VK Woche (EK + Marge, rounded up to 1.000 $) and VK Katalog
(EK + Katalogaufschlag, rounded up to 10.000 $) are calculated, not imported. Cars whose sheet VK Woche
differs from the calculated one are listed as `Abweichung VK Woche`.
In Docker: `node dist/import/import-cars.js /app/data/file.csv`.

After updating from a version without margins, run the import once more: until then every margin is 0.
The sheet categories "Sondermodell" and "Börse" become Sondermodell and Börse cars (only sold as units).

## Import the Börse list
Export the tab "Autobörse" as CSV and run `npm run import:boerse -- path/to/file.csv --dry-run`, then
without `--dry-run`. Columns are found by their header (`Fahrzeug`, `Hersteller`, `EK`, `Spawnname`;
the older names `Fahrzeugname` and `Preis EK` work too), so the title and summary rows above it do not
matter. Rows without an EK (e.g. "N/V") are listed and skipped. New models become Börse
cars with margin 0 (each unit gets its own margin when it is added); existing cars only get the spawn
name and, if they have no category, "Börse". Cars removed from the list are marked `(entfernt)`.
In Docker: `node dist/import/import-boerse.js /app/data/file.csv`.

## Import the Merkliste
Export the tab "Reservierungen 2.0" as CSV and run `npm run import:merkliste -- path/to/file.csv --dry-run`, then
without `--dry-run`. Import the cars first: the Wunschautos are matched with the catalogue by name (case and spaces
do not matter). Columns are found by their header (`Kunde`, `Wunschauto 1-3`, ...), so the title and counter rows
above it do not matter. Names not in the catalogue are added to the note as `Nicht im Katalog: ...` and listed in the
report; sellers are matched by name, unknown ones are left empty. Clients are found by name or created. A client who
already has an entry gets the new cars merged into it (up to 3); running the import twice therefore changes
nothing. Rows without a known car and without a note are skipped. In Docker: `node dist/import/import-wishes.js /app/data/file.csv`.

## Car pictures
Pictures live in `data/images/cars` (`IMAGES_DIR` overrides `data/images`) and are served at `/media/cars/`.
Copy them once from the graphics app: `npm run import:images -- https://benefactor-gfx.sloth.sh`
(cars that already have a picture are skipped; `--overwrite` replaces them). After that, change them on the
car's page (Fahrzeuge → car → Bild ersetzen). In Docker: `node dist/import/import-images.js <url>`.

## Deploy on Dokploy
- Build from the `Dockerfile`, port 3000.
- Mount a volume at `/app/data` (database and car pictures). Back it up.
- Set the variables from `.env.example`; `APP_URL` is the public https address, SMTP is required.
- Run one instance only: sales are serialised inside the process.
