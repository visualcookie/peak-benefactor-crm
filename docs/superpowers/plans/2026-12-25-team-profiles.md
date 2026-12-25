# Team Profiles and Activity Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each team member gets a profile with phone and IBAN. The member edits these two; management edits the rest.
The profile shows figures worked out from existing data, and a timeline built from a new activity log that records
every change.

**Architecture:**
- `users` gains `phone` and `iban`. A new `activities` table holds the log.
- An `ActivityService.log()` is called from every write path. Where the path already uses a transaction, the call
  runs inside it.
- The user routes move from `AdminController` into a new `src/users/` controller and service, which also serve the
  profile, the figures and the timeline.
- The web gets one profile page, used for `/profil` and `/team/:id`. The Team page opens to everyone.

**Tech Stack:** NestJS 12 (ESM), drizzle-orm 0.45 + libSQL, React 19, React Router 8, Tailwind 4, Base UI, node:test.

**Spec:** `docs/superpowers/specs/2026-12-25-team-profiles-design.md`

## Global Constraints

- German UI, English code. Relative imports in `src/` end in `.js`. No Prisma.
- Never commit. Leave all changes uncommitted; the controller stages them between tasks.
- Never touch `data/benefactor.db` or `data/images`.
- IBAN: spaces are removed, and the rest must be 5 or 6 digits, or empty. Otherwise answer 400 with "IBAN: 5 oder 6 Ziffern.".
- Phone: saved with `formatPhone` from `src/domain/rules.ts`, as for clients.
- The IBAN is visible only to the member and to management. The phone is visible to the whole team.
- Salesmen's `GET /api/users` returns only `id`, `name`, `role`, `phone` and `active`.
- A failed action logs nothing.
- Not logged: sign-in and sign-out, the automatic SMS cancellation, and the imports.
- Timeline pages hold 50 entries, newest first (id descending), with the cursor `before=<id>`.
- Areas: `sales | merkliste | customers | cars | team`. An area is the part of `kind` before the dot, mapped as follows:
  - `sale`, `payout` → `sales`;
  - `wish` → `merkliste`;
  - `customer` → `customers`;
  - `car`, `week`, `settings`, `unit` → `cars`;
  - `user`, `profile` → `team`.
- Management can't change their own role or lock themselves out (lock rule as today). The Ehemalige stand-in (`@benefactor.invalid`) can't be edited.
- `npm test` must pass. After web changes, run `npm run build`.

## Review Focus

- An action that fails (400, 404 or 409) writes no activity row.
- A salesman calling `GET /api/users/:id/profile` for another member gets 403. For themselves the call works.
- An IBAN with spaces, like `12 345`, is saved as `12345`. `1234`, `1234567` and `12a45` are refused.
- Opening the timeline for a member who never did anything returns `[]`, and the page shows an empty state.
- Deleting a customer or a car leaves its old log lines in place. Their links may then point to a page that no longer exists, which shows NotFound and must not crash.

---

### Task 1: Schema, migration, rules, ActivityService

**Files:**
- Modify: `src/db/schema.ts`, `src/domain/rules.ts`, `src/app.module.ts`
- Create: `src/activity/activity.service.ts`, and `drizzle/0015_*.sql` (generated)
- Test: `test/rules.test.ts`, `test/api.test.ts` (one small test through a route is enough here; Task 3 covers the rest)

**Interfaces:**
- Produces, in `rules.ts` (it stays import-free):
  - `normalizeIban(raw: string): string | null`. It removes all whitespace, then returns `''` for empty, the digits for 5–6 digits, and `null` for anything else.
  - `ACTIVITY_AREAS = ['sales', 'merkliste', 'customers', 'cars', 'team'] as const` and `type ActivityArea`.
  - `activityArea(kind: string): ActivityArea`, using the mapping above. An unknown prefix gives `'team'`.
- Produces, in `schema.ts`:
  - `users.phone` (text, not null, default `''`);
  - `users.iban` (text, not null, default `''`);
  - the `activities` table:
    - `id` (pk, autoincrement);
    - `userId` (references users, not null);
    - `at` (text, not null);
    - `kind` (text, not null);
    - `area` (text, not null; stored, so it can be filtered);
    - `text` (text, not null);
    - `link` (text, nullable);
    - an index on `(userId, id)`.
- Produces `ActivityService` (`@Injectable`, registered in `AppModule`) with:
  - `log(db: Database | Tx, userId: number, kind: string, text: string, link?: string | null): Promise<void>`. It inserts with `at = new Date().toISOString()` and `area = activityArea(kind)`.
  - The `Tx` type is the one `wishes.service.ts` uses. Move it to `src/db/database.ts` as an export and import it from there in both places.

- [ ] **Step 1: Write the failing rules tests.**
  - `normalizeIban`:
    - `'12345'` → `'12345'`;
    - `' 12 3456 '` → `'123456'`;
    - `''` → `''`;
    - `'   '` → `''`;
    - `'1234'`, `'1234567'` and `'12a45'` → `null`.
  - `activityArea`:
    - `'sale.status'` → `'sales'`;
    - `'payout'` → `'sales'`;
    - `'wish.contact'` → `'merkliste'`;
    - `'customer.merge'` → `'customers'`;
    - `'unit.add'` → `'cars'`;
    - `'week.set'` → `'cars'`;
    - `'settings'` → `'cars'`;
    - `'profile.update'` → `'team'`.
- [ ] **Step 2: Run the rules tests and see them fail:** `node --experimental-strip-types --test test/rules.test.ts`.
- [ ] **Step 3: Implement the rules and the schema, then run `npm run db:generate`.** The migration only adds columns and a table, so it is safe on the live DB. Then implement `ActivityService` and register it.
- [ ] **Step 4: Run `npm test`.** Everything should pass.

### Task 2: Users and profile API

**Files:**
- Create: `src/users/users.controller.ts`, `src/users/users.service.ts`
- Modify:
  - `src/admin.controller.ts`: remove `listUsers`, `invite`, `setActive` and their DTOs, which move;
  - `src/app.module.ts`;
  - `src/sales.service.ts`: `provision()` for management adds `iban` to each seller.
- Test: `test/api.test.ts` (new `describe('team profiles')`; existing user and lock tests must still pass unchanged)

**Interfaces:**
- Consumes: `normalizeIban`, `formatPhone`, `ActivityService.log`, `activities`, `users.phone` and `users.iban` from Task 1.
- Routes:
  - `GET /api/users`:
    - everyone may call it, ordered by name;
    - management gets the full rows (`id, email, name, role, active, phone, iban`);
    - others get `{ id, name, role, phone, active }`.
  - `POST /api/users` (management): the invite, unchanged.
  - `PATCH /api/users/:id` (management) takes `{ active?, name?, role?, phone?, iban? }` and answers 204.
    - The lock rules are unchanged: no self-lock, the Ehemalige can't be unlocked.
    - Changing one's own role → 400 "Du kannst deine eigene Rolle nicht ändern.".
    - Any change to an Ehemalige account other than `active: false` → 400 "Dieses Konto kann nicht bearbeitet werden.".
    - A name must be 1–100 characters after trimming.
    - An unknown id → 404 "Mitarbeiter nicht gefunden.".
    - A bad IBAN → 400 "IBAN: 5 oder 6 Ziffern.".
  - `GET /api/profile` returns the user's own `{ id, name, email, role, phone, iban }`.
  - `PATCH /api/profile` takes `{ phone?, iban? }` and answers 204. Any other field in the body is ignored, because the DTO whitelist strips it.
  - `GET /api/users/:id/profile` is for management, or for the member themselves; anyone else gets 403 "Kein Zugriff.". It answers 404 for an unknown id and returns:

```ts
{
  user: { id, name, email, role, active, phone, iban },
  figures: { week: Figures; total: Figures },
  activities: ActivityEntry[]   // first page, 50
}
interface Figures {
  sales: number;      // the member's sales that are not reserved and not rejected
  revenue: number;    // their salePrice sum
  contacts: number;   // wish_contacts by the member
  wishes: number;     // wishes with sellerId = member
  pickups: number;    // sales with pickedUpBy = member
  paidOut: number;    // payout_shares.amount sum for the member (week: payouts made this week)
}
interface ActivityEntry { id: number; at: string; kind: string; area: ActivityArea; text: string; link: string | null }
```

  - "This week" uses `weekStart()` (Monday, Berlin) up to now, on `sales.createdAt`, `wish_contacts.at`, `wishes.createdAt`, the pickup time (`pickedUpAt`) and the payout date.
    - Check the real column names in `schema.ts`.
    - If sales have no creation timestamp, use the column that the Dashboard week view already filters on.
  - `GET /api/users/:id/activities?before=&area=` uses the same access rule. It returns `ActivityEntry[]`, at most 50, with `id < before` when `before` is given, filtered by `area` when given. An invalid `area` → 400.
- `PATCH /api/users/:id` and `PATCH /api/profile` log the change in this task:
  - kind `user.update`, text such as "Brian: Rolle Management, IBAN geändert", link `/team/:id`;
  - kind `profile.update`, text "Profil geändert: Telefon, IBAN", link `/team/:id`.
  - The invite logs `user.invite`, "Eingeladen: <Name>".
  - Never write the IBAN value into the log text.

- [ ] **Step 1: Write the failing tests in `describe('team profiles')`.**
  - `everyone lists the team; only management sees email and iban`: a salesman's rows have no `email` key and no `iban` key.
  - `own profile: phone and iban, nothing else`:
    - send `PATCH /api/profile` with `{ phone: '0154336060', iban: ' 12 345 ', role: 'management', name: 'X' }` → 204;
    - then `GET /api/profile` → phone `'015-433-6060'`, iban `'12345'`, role and name unchanged.
  - `iban must be 5 or 6 digits`: `'1234'`, `'1234567'` and `'12a45'` → 400 "IBAN: 5 oder 6 Ziffern.", and `''` → 204, which clears it.
  - `management edits a member; not their own role`:
    - name, role, phone and iban on another member → 204, and the values are stored;
    - their own role → 400 with the message above;
    - an unknown id → 404.
  - `the Ehemalige account cannot be edited`: create it with the existing helper or a direct insert of a `@benefactor.invalid` user; `{ name: 'X' }` → 400.
  - `profile access`:
    - a salesman reading another member's profile → 403;
    - reading their own → 200, with `figures` and `activities` keys present;
    - management reading anyone → 200.
  - `figures count the member's sales, contacts, wishes and pickups`:
    - one paid sale by Anna, one reserved sale, one Merkliste entry with one contact;
    - `total` → `sales` 1, `revenue` = that sale's price, `contacts` 1, `wishes` 1.
  - `timeline pages and filters`:
    - insert 55 activities for one user straight into the DB;
    - page 1 has 50 entries, ids descending;
    - `before=<last id>` returns 5;
    - `area=merkliste` returns only that area;
    - `area=nope` → 400.
  - `a failed profile change logs nothing`: a bad IBAN leaves the activity count unchanged.
  - `provision shows each seller's iban to management`.
- [ ] **Step 2: Run `npm test`.** The new tests should fail.
- [ ] **Step 3: Implement the users controller and service.** Move the user routes out of `AdminController`, keeping their behaviour and messages. Then add `iban` to `provision()`.
- [ ] **Step 4: Run `npm test`.** Everything should pass, including the existing team and lock tests.

### Task 3: Log every write action

**Files:**
- Modify:
  - `src/sales.service.ts` and/or `src/sales.controller.ts`;
  - `src/wishes/wishes.service.ts` and `src/wishes/wishes.controller.ts`;
  - `src/customers/customers.service.ts` and `src/customers/customers.controller.ts`;
  - `src/admin.controller.ts`;
  - `src/images/images.controller.ts`.
- Test: `test/api.test.ts` (new `describe('activity log')`)

**Interfaces:**
- Consumes: `ActivityService.log(db | tx, userId, kind, text, link)` from Task 1.
- The services that need the acting user and don't have it get a `user: SessionUser` (or `userId`) parameter; the controllers pass `@CurrentUser()`.
- Kinds, texts and links. Write the texts in German, in the style shown; the exact wording is up to you.
  - **Sales:**
    - `sale.create`: "Verkauf #<id>: <Auto> an <Kunde>" (with "(Reservierung)" when reserved). Link `/kunden/<customerId>`.
    - `sale.status`: "Verkauf #<id> <Auto>: <Status label>". A pickup at the port adds "– am Hafen abgeholt". Same link.
    - `sale.price`: "Verkauf #<id>: neuer Preis <money>".
    - `sale.approval`: "Verkauf #<id>: freigegeben" or "abgelehnt".
    - `sale.extend`: "Reservierung #<id> verlängert".
    - `sale.delete`: "Verkauf #<id> gelöscht". No link.
  - **Payouts:** `payout`: "Auszahlung <money> an <n> Verkäufer". Link `/buchhaltung`.
  - **Merkliste** (link `/kunden/<customerId>`):
    - `wish.create`: "Merkliste <Kunde>: <n> Auto(s) hinzugefügt". When the POST added 0 cars, nothing is logged.
    - `wish.update`: "Merkliste <Kunde> bearbeitet".
    - `wish.car`: "Merkliste <Kunde>: <Auto> <Status label>" (per-car PATCH).
    - `wish.contact`: "<Kunde>, <Auto>: <Telefon|SMS> – <Outcome label>".
    - `wish.remove`: "Merkliste <Kunde>: <Auto> entfernt" for the per-car DELETE, or "Merkliste-Eintrag <Kunde> gelöscht" for the entry DELETE.
  - **Customers:**
    - `customer.update`: "Kunde <Name> bearbeitet". Link `/kunden/<id>`.
    - `customer.merge`: "<Name> mit <Name> zusammengeführt". Link to the kept client.
    - `customer.delete`: "Kunde <Name> gelöscht". No link.
  - **Cars** (management):
    - `car.create`, `car.update`, `car.delete`, `car.image`: "Fahrzeug <Name> angelegt / bearbeitet / gelöscht / Bild geändert". Link `/fahrzeuge/<id>`, except for delete.
    - `week.set`: "Wochensortiment: <Name>, Kontingent <n>". Link `/wochensortiment`.
    - `week.remove`: "Wochensortiment: <Name> entfernt". Link `/wochensortiment`.
    - `settings`: "Einstellungen geändert".
    - `unit.add`: "Aussteller <Name> <Kennzeichen>", with an "(Ankauf)" or "(Ersteigert)" tag when it applies. Link `/fahrzeuge`.
    - `unit.remove`: "Aussteller <Kennzeichen> entfernt". Link `/fahrzeuge`.
- Status and outcome labels: use the labels the web already uses for sale statuses and contact outcomes. If no such labels exist in `src/`, add one small German label map next to the domain rules (still import-free) and reuse it. Don't import from `web/`.
- A route that fails before it writes must not log. Log after the write, or inside its transaction.

- [ ] **Step 1: Write the failing tests in `describe('activity log')`.** Each one does the action through the API, then reads `GET /api/users/<actor>/profile` and checks the newest entries.
  - `a sale logs create and status with a link to the client`: kinds `sale.create` and `sale.status`, and `link` = `/kunden/<customerId>`.
  - `merkliste logs create, contact and removal`: an added POST logs `wish.create`, a POST that adds nothing logs nothing, a contact logs `wish.contact`, and the car DELETE logs `wish.remove`.
  - `customers log edit and merge`.
  - `management car actions log under cars`: add a car, set the week, add a unit; each has `area` `'cars'`.
  - `a refused action logs nothing`: a sale with a bad payload (400) and a non-management DELETE (403) leave the activity count unchanged.
  - `the SMS sweep logs nothing`: an expired SMS swept by `GET /api/merkliste` adds no row.
- [ ] **Step 2: Run `npm test`.** The new tests should fail.
- [ ] **Step 3: Add the `log` calls across the write paths listed above.**
- [ ] **Step 4: Run `npm test`.** Everything should pass.

### Task 4: Web — profile page, Team, sidebar, payout IBAN

**Files:**
- Create: `web/src/pages/Profile.tsx`, `web/src/lib/profile.ts` (pure helpers)
- Modify:
  - `web/src/main.tsx`: routes `profil`, `team` and `team/:id` for everyone, out of the management-only block;
  - `web/src/pages/Team.tsx`;
  - `web/src/layout/Sidebar.tsx`;
  - `web/src/lib/api.ts`: the types;
  - `web/src/pages/Accounting.tsx`.
- Test: `test/profile-web.test.ts`

**Interfaces:**
- Consumes: the Task 2 routes and shapes.
- Produces, in `web/src/lib/profile.ts`:
  - `AREA_LABEL: Record<ActivityArea, string>` = `{ sales: 'Verkäufe', merkliste: 'Merkliste', customers: 'Kunden', cars: 'Fahrzeuge', team: 'Team' }`.
  - `activityTime(at: string): string` gives `"24.12. 14:05"` in Berlin time.
- **`Profile` page:**
  - `/profil` shows the user's own profile. `/team/:id` shows a member; for management it is editable, and for the member's own id it shows the same page as `/profil`.
  - Header: the name, a role badge, and "Gesperrt" when the member is locked.
  - The fields:
    - for the member themselves, phone and IBAN are editable (save via `PATCH profile`);
    - for management, name, role, phone and IBAN are editable, plus Sperren/Entsperren (via `PATCH users/:id`), with the role select disabled on one's own profile;
    - for everyone else, read-only.
  - The IBAN field is a text field with an `inputMode="numeric"` hint, showing the server's message on error.
  - Figures: two columns, "Diese Woche" and "Gesamt", with the rows:
    - Verkäufe;
    - Umsatz (`money`);
    - Ausgezahlt (`money`);
    - Merkliste-Kontakte;
    - Merkliste-Einträge;
    - Abholungen am Hafen, shown only when the viewer is management.
  - "Aktivitäten":
    - a Segmented filter: Alle plus the five areas;
    - each line shows `activityTime`, the text, and a link when `link` is set;
    - "Mehr laden" fetches `before=<last id>` and is hidden when a page came back with fewer than 50 entries;
    - the empty state is "Noch keine Aktivitäten.".
- **Team page:**
  - Everyone can open it.
  - The invite form, the lock buttons and the email are shown for management only.
  - Each member shows their name (a link to `/team/:id`; for non-management only one's own name is a link), role and phone.
  - The subtitle for salesmen is "Telefonliste".
- **Sidebar:**
  - "Team" shows for everyone.
  - At the bottom, the user's name links to `/profil`; check how the name is shown there today and make that element the link.
- **Accounting:** each seller row shows "IBAN <iban>", or "IBAN fehlt" muted when it is empty.

- [ ] **Step 1: Write the failing tests** in `test/profile-web.test.ts`: `activityTime('2026-12-24T13:05:00.000Z') === '24.12. 14:05'`, and `AREA_LABEL.merkliste === 'Merkliste'`.
- [ ] **Step 2: Run `npm test`.** It should fail.
- [ ] **Step 3: Implement the page, the routes, Team, Sidebar and Accounting.**
- [ ] **Step 4: Run `npm test` and `npm run build`.** Both should pass. `npm run typecheck` should be clean.
