# Benefactor CRM

NestJS 12, Drizzle 0.45 with libSQL, React 19 with React Router 8, Tailwind CSS 4 and Base UI, Vite 8,
TypeScript 7, Node 26 in Docker.

## Run locally
1. Copy `.env.example` to `.env` and set `ADMIN_EMAIL`.
2. `npm install`
3. `npm test` (builds the API, then runs the rule and API tests on a temporary database) and `npm run typecheck`
4. `npm run dev` starts API and web together (or run `npm run dev:api` and `npm run dev:web` separately)
5. Open http://localhost:5173, request a link for `ADMIN_EMAIL`, take it from the API console.

## Import cars from the sheet
Export the tab "Gesamtsortiment 2.0" as CSV (Google Sheets: File → Download → CSV), then
`npm run import:cars -- path/to/file.csv --dry-run` to preview and the same without `--dry-run` to save.
Cars are matched by name: new ones are added, changed prices are updated, rows it cannot read are listed.
The column "Marge %" is required: VK Woche (EK + Marge, rounded up to 1.000 $) and VK Katalog
(EK + Katalogaufschlag, rounded up to 10.000 $) are calculated, not imported. Cars whose sheet VK Woche
differs from the calculated one are listed as `Abweichung VK Woche`.
In Docker: `node dist/import/import-cars.js /app/data/file.csv`.

After updating from a version without margins, run the import once more: until then every margin is 0.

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
