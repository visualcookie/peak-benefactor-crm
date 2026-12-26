# Install wizard (Einrichtung) — design

Status: approved concept (2026-12-26), not built yet.

## Why
On a fresh Dokploy deployment there is no shell step for `npm run import:all`. A first-start screen in the browser
(like MyBB or WordPress) sets the app up and does the one-time cut-over of the sheet data (AGENTS.md task 5).

## Goals
- First start with an empty database: every page goes to `/einrichtung`; all API routes except the setup routes stay
  closed.
- One-time setup only. Re-imports after setup are not part of it (decided).
- No separate main admin account (decided): the staff import already maps "CEO"/"Leitung" to management
  (`src/import/staff-sheet.ts`). `ADMIN_EMAIL` is no longer needed for setup.

## Non-goals
- Re-imports, a management import page, xlsx upload (CSV chosen: the import reads CSVs today; export once locally with
  `python -I scripts/export-sheet.py <xlsx> <folder>`).

## Flow
1. **Setup code.** At startup, while setup is not done, the app generates a one-time code and writes it to the log
   (seen in Dokploy). The wizard asks for it first; without it nothing else works. (Protects a fresh instance from
   whoever opens it first.)
2. **Test mail.** Send a test mail through the configured SMTP (Resend) to an address typed in; show success or the
   SMTP error.
3. **Upload CSVs.** The files `import:all` reads (Gesamtsortiment, Autobörse, Stammdaten, Kundenkartei, Woche,
   Lager Kapital, Merkliste …, the same names as the export script writes). Show which are present or missing.
4. **Trial run.** Run the import into a temporary database and show the existing comparison report (`reconcile.ts`).
   Nothing is written to the real database.
5. **Import.** "Importieren" runs `importSheet` on the real database, then the pictures (graphics app URL, as
   `import:images`).
6. **First sign-in.** Choose which imported Leitung member gets the first sign-in link; it is sent.
7. **Lock.** Setup is marked done (settings flag) and the wizard is gone for good; the setup code is invalid.

## Constraints
- German UI, English code; reuse `src/import/*` functions (`importSheet`, `runCars`, `runBoerse`, `runWishes`,
  image import), no duplicated import logic.
- Activity log: imports don't log (AGENTS.md rule).
- Upload limits and file-type checks on the CSV upload; files are deleted after the import.
- Tests: setup routes closed without the code, closed after setup is done; app routes closed before setup; trial run
  writes nothing; import result equals `import:all` on the same files.

## Left to the builder
Exact routes, how the upload is stored temporarily, wizard layout, how long the trial database lives.
