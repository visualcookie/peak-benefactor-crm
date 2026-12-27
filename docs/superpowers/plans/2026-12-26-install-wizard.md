# Install wizard (Einrichtung) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A first-start wizard at `/einrichtung` that sets up a fresh deployment and imports the sheet data once, after which it is gone for good.

**Architecture:** An `InstallModule` (`src/install/`) holds the install state (settings flag `installDone` plus an in-memory one-time code logged at startup), an Express gate in `configureApp` that answers 503 on every API route except `/api/install*` and `/api/health` until the flag is set, and `@Public()` routes under `/api/install` that check the code in an `x-install-code` header. Trial run and import reuse `src/import/import-all.ts` (`readFolder`, `importSheet`, `reconcile`) and a refactored `src/import/import-images.ts`. The web gets one lazy page outside `AppLayout`.

**Tech Stack:** NestJS 12, Drizzle 0.45 (libSQL), `@nestjs/mail`, `@nestjs/authentication` (`MagicLinkService`), `@nestjs/throttler`, Express raw body parser, React Router 8, Tailwind 4, Base UI.

**Spec:** `docs/superpowers/specs/2026-12-26-install-wizard-design.md` (rules: `AGENTS.md`, `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md`)

## Global Constraints

- German UI, English code. ESM: relative imports in `src/` end in `.js`. Biome formatting (2 spaces, single quotes, width 120).
- One-time setup only; no re-imports, no management import page, no xlsx upload (CSV only).
- No separate main admin account: `ADMIN_EMAIL` / `ADMIN_NAME` and `AdminAccount` go away (management comes from the staff import, "CEO"/"Leitung").
- Reuse `src/import/*` (`importSheet`, `runCars`, `runBoerse`, `runWishes`, picture import); no duplicated import logic.
- Imports don't log to `activities`.
- Upload limits and file-type checks on the CSV upload; files are deleted after the import.
- File names are the ones `scripts/export-sheet.py` writes (`FILES` in `src/import/import-all.ts`).
- DB change only through a migration (`drizzle/0030_install_done.sql`). If a live database exists, run the migration against a backup of it before deploying (project memory "release finality").
- Do not commit. The user reviews first (project memory). Work on a branch `install-wizard`; each task ends with a checkpoint (typecheck, lint, tests green), not a commit.

## Decisions taken here (the spec leaves them to the builder)

- Routes: `/api/install/*`, code header `x-install-code`, web path `/einrichtung`. Folder `src/install/` (`src/setup.ts` already exists for `configureApp`).
- State: settings row `installDone = 1`. The migration sets it when `users` has rows, so existing installs (dev databases, any live one) never see the wizard.
- Code: 16 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown as `XXXX-XXXX-XXXX-XXXX`, held in memory only (a restart logs a new one). It is compared after upper-casing and removing spaces and dashes, timing-safe.
- Storage: `INSTALL_DIR` (default `data/install`, inside the Docker volume): CSVs in `csv/`, trial database `trial.db`. The trial database is deleted as soon as its report is built, and the whole folder is deleted after the import and again at the lock.
- Upload: `PUT /api/install/files/:name`, body `text/csv`, max 16 MB per file. It must be valid UTF-8 without NUL bytes, and a leading BOM is stripped. Uploading again replaces the file.
- Order enforced by the server: import only after a successful trial since the last upload, and only into a database without users and cars. Finishing needs an active management member.
- The import runs in one outer transaction (`db.transaction(tx => importSheet(tx as unknown as Database, sheet))`; the inner `transaction()` calls become savepoints). A failure leaves the database empty and the wizard can retry.
- **First sign-in:** imported staff have placeholder addresses (`staffEmail()` → `<name>@benefactor.test`). The wizard therefore asks for the chosen Leitung member's real address, stores it on that account, then sends the link via `MagicLinkService.create` (the link works in the wizard's browser; otherwise the member requests a new one at `/anmelden`).

Confirmed by the user (2026-12-26): first sign-in asks for the real address; `ADMIN_EMAIL` is removed entirely;
management may change a member's e-mail address in Team (Task 7, a rule change); execution subagent-driven.

## Review Focus

- A CSV saved from Excel rather than the export script (Windows-1252, or UTF-8 with BOM). Windows-1252 is refused with a German message saying to export with the script; a BOM is stripped, so the header row is still found. Test in Task 3.
- Double-clicking "Importieren" (two concurrent imports). One succeeds and the other gets 409, and the database holds exactly one import. Test in Task 4.
- An import that fails halfway. The database stays empty and a retry works. Test in Task 4 (injected failing importer).
- A file changed after the trial run. The import is refused until the trial runs again. Test in Task 4.
- The first-sign-in choice is not an active Leitung member (an inactive "CEO" with a "Letzter Tag", or a salesman), or the typed address already belongs to another account. Each is refused, and setup stays open. Test in Task 5.

---

### Task 1: Install state, gate and code; drop ADMIN_EMAIL

**Files:**
- Create: `drizzle/0030_install_done.sql` (via `npx drizzle-kit generate --custom --name install_done`), `src/install/install-state.service.ts`, `src/install/install-gate.ts`, `src/install/install-code.guard.ts`, `src/install/install.controller.ts`, `src/install/install.module.ts`, `test/seed.ts`, `test/install.test.ts`
- Modify: `src/setup.ts`, `src/app.module.ts` (import `InstallModule`, drop `AdminAccount`), `test/api.test.ts`, `test/mail-quota.test.ts`, `docker-compose.yml`, `.env.example`, `README.md`, `docs/deploy.md`
- Delete: `src/auth/admin-account.ts`

**Interfaces:**
- Produces:
  - `INSTALL_DONE = 'installDone'` (settings key)
  - `newInstallCode(): string` in the format above
  - `class InstallState` (`@Injectable`, `OnApplicationBootstrap`):
    - `done: boolean` (false until loaded: fail closed)
    - `code: string | null`
    - `onApplicationBootstrap()` reads the flag. When it is not set, it makes a code and logs `Logger('Einrichtung').warn('Einrichtungscode: <code> (öffne /einrichtung)')`.
    - `matches(input: string | undefined): boolean`
    - `saveDone(db: Database | Tx): Promise<void>` inserts the row (`onConflictDoNothing`); `setDone(): void` sets `done = true` and `code = null` (call it after the transaction commits).
  - `installGate(state: InstallState): express.RequestHandler`, mounted at `/api`. It passes `/install`, `/install/*` and `/health`. Everything else gets 503 `{ statusCode: 503, code: 'install_required', message: 'Die App ist noch nicht eingerichtet.' }` while `!state.done`.
  - `InstallCodeGuard` throws `NotFoundException` when `state.done`. When `!state.matches(req.headers['x-install-code'])` it throws `ForbiddenException({ statusCode: 403, code: 'install_code_invalid', message: 'Der Einrichtungscode stimmt nicht.' })`.
  - `InstallController` at `api/install`. Every handler is `@Public()`. The class has `@Throttle({ default: { limit: 60, ttl: minutes(15) } })`.
    - `GET /` returns `{ done: boolean }` (no code guard, works after setup)
    - `POST /code` returns 204 (`InstallCodeGuard`)
  - `test/seed.ts`: `seedInstalled(dbUrl: string, admin: { email: string; name: string }): Promise<void>`. It migrates (`drizzle/`), inserts the management user and the `installDone` row, then closes the client.

- [ ] **Step 1: Write the failing tests** in `test/install.test.ts`. Use its own temp dir and an app built like `test/api.test.ts`, on a fresh database with no seed and `INSTALL_DIR` in the temp dir. Read the code with `app.get(InstallState).code` (import `InstallState` from `../dist/install/install-state.service.js`).
  - `before install every app route answers 503 install_required`: `GET /api/auth/me`, `GET /api/cars` and `POST /api/auth/magic-link` all return status 503 with `body.code === 'install_required'`. `GET /api/health` returns 200. `GET /api/install` returns `{ done: false }`.
  - `install routes need the code`: `POST /api/install/code` returns 403 `install_code_invalid` with no header and with a wrong one. With the code it returns 204, also when sent lower case with spaces instead of dashes.
  - `the code is 16 characters from the alphabet`: `newInstallCode()` matches `/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/`, and two calls differ.
  - `a database with users counts as installed`: in a second temp DB, run all migrations except 0030 (copy `drizzle/` without `0030_*`, trim `meta/_journal.json`), insert a user, then run the full `drizzle/`. The settings table then has `installDone = 1`.
- [ ] **Step 2: Run** `npm test` and check that the new tests fail (module not found / 200 instead of 503).
- [ ] **Step 3: Implement.** The migration body is:
  ```sql
  -- Existing installs (any user) count as set up; a fresh database opens the install wizard.
  INSERT INTO `settings` (`key`, `value`) SELECT 'installDone', 1 WHERE EXISTS (SELECT 1 FROM `users`);
  ```
  Mount `installGate(app.get(InstallState))` in `configureApp` right after `enableCsrfProtection` (before the picture middleware). Delete `AdminAccount` and its provider.
- [ ] **Step 4: Keep the other API tests running.** In `test/api.test.ts` and `test/mail-quota.test.ts`, drop `ADMIN_EMAIL`/`ADMIN_NAME` and call `seedInstalled(DATABASE_URL, { email: ADMIN, name: 'Leitung' })` before `NestFactory.create`. The `admin = await signIn(ADMIN)` flow then works unchanged.
- [ ] **Step 5: Docs.** Remove `ADMIN_EMAIL`/`ADMIN_NAME` from `docker-compose.yml` and `.env.example`. In `docs/deploy.md`, replace step 2's admin line and step 5 with: open the domain, `/einrichtung` opens, take the code from the Dokploy log (`Einrichtungscode: …`). In `README.md`, describe local dev on an empty database: the wizard, or `seedInstalled` for tests.
- [ ] **Step 6: Checkpoint.** `npm run typecheck && npm run lint && npm test` all pass.

### Task 2: Reusable import pieces

**Files:**
- Modify: `src/import/import-all.ts`, `src/import/import-images.ts`, `test/import-all.test.ts`, `test/import-images.test.ts` (only if needed)
- Create: `test/fixtures/sheet.ts` (the `files` record moved out of `test/import-all.test.ts`, plus `writeSheet(folder: string): void`)

**Interfaces:**
- Produces, from `src/import/import-all.ts`:
  - `export const FILES` (unchanged), `export const OPTIONAL`
  - `export const FILE_LABELS: Record<keyof typeof FILES, string>`, the tab names from `scripts/export-sheet.py` (`'Gesamtsortiment 2.0'`, `'Autobörse'`, `'Stammdaten'`, `'Kunden'`, `'Wochensortiment 2.0'`, `'Lager Kapital'`, `'Kundenkartei Gesamt'`, `'Reservierungen 2.0'`, `'Komplett'`, `'Bestellungen'`)
  - `export function readFolder(folder: string)` (unchanged behaviour), `export type Sheet`
  - `export async function freshDatabase(path: string): Promise<LibSQLDatabase & { $client: Client }>`: deletes `path` plus `-wal`/`-shm`/`-journal`, makes the folder, opens it and migrates. The CLI uses it in place of its inline code (the CLI keeps its own "läuft start:probe noch?" message around the delete).
  - `importSheet` no longer creates an `ADMIN_EMAIL` account. The "Altdaten" payout's `createdBy` is `firstManager ?? former.id`.
- Produces, from `src/import/import-images.ts`:
  - `export async function importImages(db: Database, base: string, { overwrite = false } = {}): Promise<{ lines: string[]; errors: number }>`. `lines` are today's console lines, in the same order. It throws `Error('Grafik-Tool nicht erreichbar: …')` when `/api/vehicles` fails. The CLI part moves under `if (isMain(import.meta.url))` with the same output and exit codes.

- [ ] **Step 1: Update the test.** In `test/import-all.test.ts`, import the CSVs from `test/fixtures/sheet.ts`, drop `ADMIN_EMAIL`/`ADMIN_NAME` from the env, and replace the `chef@example.com` assertion with: no user with role management other than the staff ones (`select count(*) from users where role = 'management'` is 2, Brian and Gerd), and the payout's `created_by` is Brian's id.
- [ ] **Step 2: Run** `npm test` and check that the changed test fails (an admin row exists).
- [ ] **Step 3: Implement** the exports and refactors above.
- [ ] **Step 4: Checkpoint.** `npm run typecheck && npm run lint && npm test`. `test/import-all.test.ts` and `test/import-images.test.ts` pass unchanged apart from Step 1.

### Task 3: Test mail and CSV upload

**Files:**
- Create: `src/install/install-files.ts`, `src/install/install-mails.ts`, `src/mail/templates/install-test.html`
- Modify: `src/install/install.controller.ts`, `src/setup.ts`, `test/install.test.ts`

**Interfaces:**
- Consumes: `FILES`, `FILE_LABELS`, `OPTIONAL` (Task 2); `InstallCodeGuard`, `InstallState` (Task 1); `Mailer`, `MailQuota`.
- Produces:
  - `installDir(): string` (`resolve(process.env.INSTALL_DIR ?? 'data/install')`), `csvFolder(): string` (`<installDir>/csv`), `trialPath(): string` (`<installDir>/trial.db`), `clearInstallDir(): void` (recursive, force)
  - `listFiles(): { name: string; label: string; optional: boolean; present: boolean; size: number }[]`, in `FILES` order
  - `saveFile(name: string, body: Buffer | undefined): void`. An unknown `name` gives `BadRequestException('Unbekannte Datei.')`. A missing body (wrong content type) gives `UnsupportedMediaTypeException('Bitte eine CSV-Datei hochladen.')`. Invalid UTF-8 (`new TextDecoder('utf-8', { fatal: true })`) or a NUL byte gives `UnsupportedMediaTypeException('Die Datei ist keine UTF-8-Textdatei. Bitte mit scripts/export-sheet.py exportieren.')`. It strips a leading BOM.
  - `InstallTestMail implements Mailable<{ appUrl: string }>`: subject `'Testmail der Einrichtung'`, template `install-test`
  - Routes (all with `InstallCodeGuard`):
    - `POST /api/install/test-mail` `{ to }` (`@IsEmail()`). Returns 204. When `!quota.take('install test mail')` it answers 503 `'Tageslimit für Mails erreicht.'`. A send error gives `BadGatewayException('Die Testmail konnte nicht gesendet werden: <error.message>')`. The send is awaited.
    - `GET /api/install/files` returns `listFiles()`
    - `PUT /api/install/files/:name` saves the file, then calls `imports.invalidateTrial()` (Task 4; until then a no-op method on a stub service is fine). Returns 204.
  - In `configureApp`, after the gate: `app.use('/api/install/files', <403 when PUT without x-install-code>, express.raw({ type: 'text/csv', limit: '16mb' }), <413 'Datei ist zu groß (max. 16 MB).'>)`, the same pattern as the picture upload.

- [ ] **Step 1: Write the failing tests** in `test/install.test.ts`:
  - `test mail goes out`: with the code, `{ to: 'x@example.test' }` returns 204 and the mailbox has one mail to it with that subject. Make the transport throw `new Error('535 auth failed')` once: the response is 502 and `body.message` contains `535 auth failed`.
  - `upload checks name, type, size and encoding`: the cases are
    - unknown name gives 400
    - `content-type: text/plain` gives 415
    - a body of 17 MB gives 413
    - bytes `0xE4 0x0A` (Windows-1252 "ä") give 415
    - no code gives 403
  - `upload lists the files`: upload `stammdaten.csv` from the fixture with a leading BOM, then `GET /api/install/files`. That entry has `present: true`, its `label` is `'Stammdaten'`, `komplett.csv` has `optional: true`, and the stored file does not start with `﻿`.
- [ ] **Step 2: Run** `npm test` and check that the new tests fail with 404.
- [ ] **Step 3: Implement** the routes, file store, mail and template (layout like `login-link.html`, German text: "Die Mail-Einstellungen funktionieren.").
- [ ] **Step 4: Checkpoint.** `npm run typecheck && npm run lint && npm test` all pass, and `dist/mail/templates/install-test.html` exists after `npm run build:api`.

### Task 4: Trial run and import

**Files:**
- Create: `src/install/install-import.service.ts`
- Modify: `src/install/install.controller.ts`, `src/install/install.module.ts`, `test/install.test.ts`

**Interfaces:**
- Consumes: `readFolder`, `importSheet`, `freshDatabase`, `reconcile`, `importImages` (Task 2); `csvFolder`, `trialPath`, `clearInstallDir` (Task 3).
- Produces `class InstallImport` (`@Injectable`, in-memory state):
  - `invalidateTrial(): void`
  - `trial(): Promise<{ lines: string[]; mismatches: number }>`. `readFolder` errors become `BadRequestException(message)`. It runs `freshDatabase(trialPath())`, then `importSheet`, then `reconcile`. In a `finally` it closes the client and removes the trial files. On success it sets `trialOk`.
  - `run(imagesUrl?: string, importer = importSheet): Promise<{ lines: string[]; mismatches: number; images: string[] | null }>`. It refuses with 409 in these cases:
    - `'Bitte zuerst den Probelauf starten.'` when there is no `trialOk`
    - `'Der Import läuft schon.'` while busy
    - `'Die Datenbank enthält schon Daten.'` when `users` or `cars` has rows

    It then imports in one transaction (see Decisions). After the commit, `images` is `null` when no URL was given; otherwise it is the `importImages` lines, or `['Grafik-Tool nicht erreichbar: …']` on error (not fatal). Finally it calls `clearInstallDir()` and resets `trialOk`.
  - Routes (`InstallCodeGuard`): `POST /api/install/trial` returns the trial result. `POST /api/install/import` takes `{ imagesUrl?: string }` (`@IsOptional() @IsUrl({ require_tld: false })`) and returns the run result.

- [ ] **Step 1: Write the failing tests** in `test/install.test.ts` (upload all fixture files first):
  - `import before a trial is refused`: 409.
  - `trial run writes nothing`: the response is 200 and `body.lines` includes a line from the report (e.g. one starting `Verkäufe`). Afterwards `users`, `cars`, `customers` and `sales` in the app's DB (`app.get(getDrizzleToken())`) all count 0, and `trial.db` does not exist in `INSTALL_DIR`.
  - `a file changed after the trial is refused`: trial, re-upload `kunden.csv`, import, expect 409. Run the trial again before the next test.
  - `a failing import leaves the database empty`: call `app.get(InstallImport).run(undefined, failingImporter)` directly, where the importer inserts a user and then throws. It rejects, and `users` counts 0.
  - `import equals import:all on the same files`: run the trial, then fire two `POST /api/install/import` with `{ imagesUrl: 'http://127.0.0.1:1' }` concurrently. One answers 200 and the other 409. Then:
    - `body.images[0]` starts with `Grafik-Tool nicht erreichbar`.
    - `INSTALL_DIR` no longer exists.
    - Run `dist/import/import-all.js <fixture folder> --db <temp>` and query it from a child process, as `test/import-all.test.ts` does. The following match the app's DB:
      - row counts of `users`, `cars`, `customers`, `sales`, `showroom_units`, `weekly_cars`, `wishes`, `wish_cars`, `payouts`
      - sorted `users (email, name, role, active)`
      - sorted `sales (customer_name, seller_name, sale_price, status, payout_id is null)`
    - App routes still answer 503.
- [ ] **Step 2: Run** `npm test` and check that the new tests fail with 404.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Checkpoint.** `npm run typecheck && npm run lint && npm test` all pass.

### Task 5: First sign-in and lock

**Files:**
- Modify: `src/install/install.controller.ts`, `src/install/install-import.service.ts` (or a small `finish` method next to it), `test/install.test.ts`, `AGENTS.md`

**Interfaces:**
- Consumes: `InstallState.saveDone`, `InstallState.setDone`, `clearInstallDir`, `MagicLinkService` from `@nestjs/authentication`.
- Produces (`InstallCodeGuard`):
  - `GET /api/install/managers` returns `{ id: number; name: string; email: string }[]`, the active `management` users, by name.
  - `POST /api/install/finish` `{ userId: number; email: string }` (`@IsInt()`, `@IsEmail()`). It refuses in these cases:
    - 400 `'Bitte ein aktives Mitglied der Leitung wählen.'` unless the user is active management
    - 409 `'Diese E-Mail-Adresse hat schon ein anderes Konto.'` when another user has the lower-cased address

    Otherwise, in one transaction, it sets `users.email` to the lower-cased address and calls `saveDone(tx)`. After the commit it calls `setDone()`, then runs `clearInstallDir()` and `await magicLinks.create(email)`, then returns 204.

- [ ] **Step 1: Write the failing tests**, continuing in `test/install.test.ts` after the import:
  - `managers lists active Leitung only`: `[{ name: 'Brian', email: 'brian@benefactor.test' }]` (with an id). Gerd is inactive.
  - `finish refuses a wrong choice`: Gerd's id gives 400. A salesman's id gives 400 (add one to the fixture staff if it has none, e.g. `'Sven,Verkäufer,'`, and update `test/import-all.test.ts` counts if they change). An address already used by another imported member gives 409. After each, `GET /api/install` is still `{ done: false }`.
  - `finish sends the link and locks setup`: `{ userId: brianId, email: 'Brian@Example.test' }` returns 204 and sets a `magic_link_tx` cookie. A login mail goes to `brian@example.test`. Consuming its token with that cookie gives 204 and a session, and `GET /api/auth/me` with it returns Brian as management. Afterwards:
    - `GET /api/install` returns `{ done: true }`.
    - `POST /api/install/code` with the old code returns 404.
    - `GET /api/install/files` returns 404.
    - `GET /api/auth/me` without a cookie returns 401, not 503.
    - The settings row `installDone` is 1.
- [ ] **Step 2: Run** `npm test` and check that the new tests fail with 404.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: AGENTS.md.** In "State", add `src/install/` (`InstallModule`: gate in `configureApp`, routes `/api/install`, `INSTALL_DIR`; tests seed with `test/seed.ts`). In task 5, change "Still open: the real cut-over" to say it is done by the install wizard (`/einrichtung`). Remove the `ADMIN_EMAIL` notes and add a rule line: "Before setup (`settings.installDone`) every API route but `/api/install*` and `/api/health` answers 503 `install_required`; after it the install routes answer 404."
- [ ] **Step 5: Checkpoint.** `npm run typecheck && npm run lint && npm test` all pass.

### Task 6: Web wizard

**Files:**
- Create: `web/src/lib/install.ts`, `web/src/pages/Install.tsx`, `web/src/pages/InstallSteps.tsx`, `test/install-web.test.ts`
- Modify: `web/src/main.tsx` (route `{ path: '/einrichtung', element: page(() => import('./pages/Install.tsx'), 'Install'), errorElement: <RouteError fullScreen /> }` next to `/anmelden`), `web/src/lib/api.ts`

**Interfaces:**
- Consumes: the routes of Tasks 1, 3, 4 and 5.
- Produces, in `web/src/lib/install.ts`:
  - `INSTALL_REQUIRED = 'install_required'`
  - `isInstallRequired(status: number, code?: string): boolean`
  - `CODE_KEY = 'benefactor:install-code'` (sessionStorage)
  - `installApi<T>(path: string, code: string, method = 'GET', body?: unknown): Promise<T>`, which sends `x-install-code` and throws `ApiError`
  - `uploadCsv(name: string, file: File, code: string): Promise<void>`, sending `Content-Type: text/csv`
- In `api.ts` `handle()`: when `isInstallRequired(res.status, code)` and `location.pathname !== '/einrichtung'`, call `location.assign('/einrichtung')`.
- `Install` page: loads `GET /api/install` and goes to `/anmelden` (`<Navigate replace>`) when `done`. Otherwise it shows the steps in order, with the earlier ones shown as done. The code stays in sessionStorage. A 403 `install_code_invalid` sends the user back to step 1 with its message. A 404 (finished elsewhere) goes to `/anmelden`. The steps, with German titles:
  1. **Einrichtungscode**: a field, and the hint "Der Code steht im Log der App (Dokploy → Logs: „Einrichtungscode: …“)."
  2. **Testmail**: an address field, "Testmail senden", then success or the server message. "Weiter" stays possible after a failure, since the result is the user's to judge.
  3. **Dateien**: one row per `listFiles()` entry: label, file name, "vorhanden" or "fehlt" (or "optional"), and a file input (`accept=".csv,text/csv"`). "Weiter" is enabled once every non-optional file is present. Add the hint to export with `python -I scripts/export-sheet.py <xlsx> <Ordner>`.
  4. **Probelauf**: "Probelauf starten", then the report lines in a scrolling `<pre>`, with the number of differences. "Nichts wird gespeichert."
  5. **Import**: an optional field for the graphics app URL, then "Importieren" (with a confirm dialog via `ConfirmProvider`). Show the report and the picture lines.
  6. **Erste Anmeldung**: a select of the managers, plus a field for the real e-mail address. The hint explains that imported addresses are placeholders. "Anmeldelink senden".
  7. **Fertig**: "Der Link ist unterwegs. Er funktioniert nur in diesem Browser; sonst unter /anmelden einen neuen anfordern." and a link to `/anmelden`.
- Use the existing `Button`, `TextField`, `ErrorState` and toast parts, styled like `Login.tsx`.

- [ ] **Step 1: Write the failing test** `test/install-web.test.ts`, like the other `*-web.test.ts`: `isInstallRequired(503, 'install_required') === true`; `isInstallRequired(503)`, `isInstallRequired(403, 'install_required')` and `isInstallRequired(403, 'approval_required')` are all false.
- [ ] **Step 2: Run** `npm test` and check that it fails (module not found).
- [ ] **Step 3: Implement** the lib, the route, `handle()` and the page.
- [ ] **Step 4: Checkpoint.** `npm run typecheck && npm run lint && npm run build && npm test` all pass.
- [ ] **Step 5: Manual run.** Use `DATABASE_URL=file:./data/install-try.db INSTALL_DIR=data/install-try npm run dev` with the real CSV folder (or the fixture). Go through every step in the browser:
  - `/` redirects to `/einrichtung`.
  - The code comes from the console.
  - The test mail lands in the console (no SMTP).
  - The trial, then the import.
  - Pick a Leitung member, sign in with the link from the console. After the NDA, the dashboard shows the imported data.
  - `/einrichtung` now goes to `/anmelden` (signed in: on to `/`).

  Afterwards delete `data/install-try*`.

### Task 7: Management changes a member's e-mail address

Imported members have placeholder addresses (`<name>@benefactor.test`) and cannot sign in until management enters
their real one. This is a rule change (decided 2026-12-26), so `AGENTS.md` changes too.

**Files:**
- Modify: `src/users/users.controller.ts` (`UserChangesDto`), `src/users/users.service.ts` (`update`), `web/src/pages/Profile.tsx` (management form), `test/api.test.ts`, `AGENTS.md`

**Interfaces:**
- `UserChangesDto` gets `@ValidateIf(given) @IsEmail() @MaxLength(200) email?: string`.
- `UsersService.update` handles `email` like the other fields. It lower-cases and trims it; when unchanged it does nothing. A stand-in account ("Ehemalige") refuses it, like the other fields. When another user has the address it answers `ConflictException('Diese E-Mail-Adresse hat schon ein anderes Konto.')`; check before the update, and map a unique-constraint error on the update the same way. The activity line part is `'E-Mail geändert'` (no address in the log). Sessions stay; only new login links use the new address.
- Profile, management form only: an "E-Mail" text field (`type="email"`), part of the dirty check and the PATCH body. A member's own `/profil` stays read-only for the address.

- [ ] **Step 1: Write the failing tests** in `test/api.test.ts`, `describe('team')` or next to the other `PATCH /api/users/:id` tests:
  - `management changes an e-mail address`: PATCH `{ email: ' Neu@Example.test ' }` gives 204. `GET /api/users` shows `neu@example.test`. A login link requested for `neu@example.test` arrives, and one for the old address does not (same 202 answer, no mail). One activity line contains `E-Mail geändert` and not the address.
  - `an address in use is refused`: PATCH to another member's address gives 409 with that message.
  - `a salesman cannot change addresses`: 403. A salesman's `PATCH /api/profile` with `email` leaves the address unchanged (whitelist).
  - `the stand-in account refuses it`: 400 (if the API tests have no "Ehemalige" account, seed one with `ehemalige@benefactor.invalid` through the test DB client, as the stand-in tests do).
- [ ] **Step 2: Run** `npm test` and check that the new tests fail (the address stays unchanged).
- [ ] **Step 3: Implement** the API and the Profile field.
- [ ] **Step 4: AGENTS.md.** The rule line becomes: "management edits name, e-mail, role, phone, IBAN and locking, but not their own role".
- [ ] **Step 5: Checkpoint.** `npm run typecheck && npm run lint && npm run build && npm test` all pass. In the browser (`npm run dev`), Team → member → change the address → save, and the new address shows.
