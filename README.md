# Benefactor CRM

NestJS 12, Drizzle 0.45 with libSQL, React 19 with TanStack Router and Query, Tailwind CSS 4 and Base UI, Vite 8,
TypeScript 7, Node 26 in Docker.

## Run locally
1. Copy `.env.example` to `.env`.
2. `npm install`
3. `npm test` (builds the API, then runs the rule and API tests on a temporary database) and `npm run typecheck`
4. `npm run dev` starts API and web together (or run `npm run dev:api` and `npm run dev:web` separately)
5. Open http://localhost:5173. On an empty database the install wizard (`/einrichtung`) opens: the code it asks
   for is in the API console (`Einrichtungscode: …`). Login links are printed there too.

## Look at the database
`npm run db:studio` opens Drizzle Studio on https://local.drizzle.studio for the database in `DATABASE_URL`
(default `data/benefactor.db`). It writes straight into the database: be careful with edits and deletes.

## Start with an empty database
1. Stop the API.
2. Delete `data/benefactor.db` and the pictures in `data/images/cars` (the new database knows none of them).
3. Start the API (`npm run dev`): it creates the tables. Until setup is done, every API route but `/api/install` and
   `/api/health` answers 503 and the web opens the install wizard (`/einrichtung`, code in the API console).
   The tests skip the wizard with `seedInstalled` (`test/seed.ts`: migrates, adds a management member, sets the
   `installDone` flag).
4. Open http://localhost:5173: the install wizard (`/einrichtung`) sets the app up and imports the sheet data once.
   On an empty database it is the only way in; don't run the import scripts before it (a database with data but no
   finished setup stays closed).

The single import scripts below (`import:cars`, `import:boerse`, `import:merkliste`, `import:images`) are for a
database that is already set up.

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

## Trial run with all sheet data
`npm run import:all -- <folder>` builds a separate trial database, `data/probe.db`, from the sheet's CSV exports
and prints a report that compares it with the sheet. The normal database is not touched: the file is deleted and
rebuilt on every run, and a target that is the normal database (`DATABASE_URL` or `data/benefactor.db`) is refused
unless `--db <file>` names it explicitly.

1. Download the sheet as xlsx (File → Download → Microsoft Excel) and write the CSVs:
   `python -I scripts/export-sheet.py "path/to/Benefactor CRM.xlsx" data/import`.
   It needs `openpyxl` (`pip install openpyxl`). Instead you can download each tab as CSV and save it under
   these names:

   | File | Tab |
   |---|---|
   | `gesamtsortiment-2.0.csv` | Gesamtsortiment 2.0 |
   | `autoboerse.csv` | Autobörse |
   | `stammdaten.csv` | Stammdaten |
   | `kunden.csv` | Kunden |
   | `wochensortiment-2.0.csv` | Wochensortiment 2.0 |
   | `lager-kapital.csv` | Lager Kapital |
   | `kundenkartei-gesamt.csv` | Kundenkartei Gesamt |
   | `merkliste.csv` | Reservierungen 2.0 |
   | `komplett.csv` (optional) | Komplett |
   | `bestellungen.csv` (optional) | Bestellungen |
2. `npm run import:all -- data/import` (save the report with `npm run --silent import:all -- data/import > data/import/report.txt`).
   It exits with 1 when the report lists an `ABWEICHUNG`.
3. `npm run start:probe` builds the app and starts it on the trial database at http://localhost:3001 (the normal
   API on :3000 keeps running; `PROBE_PORT` changes the port). Open http://localhost:3001 directly, not the Vite
   server, which talks to :3000. Mails are off: every login link is printed in that console.

What it does: cars and Börse as `import:cars` and `import:boerse`; staff from Stammdaten as accounts
`<name>@benefactor.test` (Ceo/Leitung → management, a "Letzter Tag" → deactivated); clients from Kunden; this week
from the cars ticked "Woche" with the quota of Wochensortiment; one showroom unit per Lager Kapital row; every
sale of Kundenkartei Gesamt; then the Merkliste. Sellers who are not in Stammdaten go to the deactivated account
"Ehemalige" and keep their name on the sale ("Unbekannt" when empty). Booked sales (Buchhaltung ERFOLGT) are linked
to one payout "Altdaten", so only open ones count for today's pool. Missing dates take the row above, missing prices
become 0 (both noted on the sale), cars no longer in the list are created as removed cars. The report lists counts,
revenue per month and seller, purchases per client, this week's "Noch bestellbar", units, the pool, every patched or
skipped row and the Bestellungen rows that are not in the Kundenkartei.

Things to know when testing:
- The week is filled only for the week of the run. After Monday, run `import:all` again.
- The trial has its own picture folder, `data/probe-images`, a copy of `data/images` made by `import:all`. Changing
  a picture on :3001 never touches the live files.
- The payout "Altdaten" shows up in Buchhaltung history as "Topf 0 $".
- "Ehemalige" cannot be unlocked in Team.
- Rows that were imported with a stand-in value (unreadable price or date, unreadable "Letzter Tag") are listed under
  "Übernommen mit Ersatzwert", not as errors.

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
