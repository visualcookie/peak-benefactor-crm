# Support board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Support" page where everyone reports Fehler, Änderungswünsche and Ideen as tickets on a board, Leitung
works the board, and "IT-Firma" members reply in the voice of the external IT firm.

**Architecture:** New `SupportModule` (`src/support/`, routes `/api/support`) on three new tables plus a `users.it_firm`
flag, following the Spesen module's shape (controller DTOs with class-validator, service with German error texts,
`ActivityService.log`). Web page `/support` (`web/src/pages/Support.tsx`) with pure helpers in `web/src/lib/support.ts`.

**Tech Stack:** NestJS 12, Drizzle 0.45 on libSQL, React + TanStack Router/Query, Tailwind 4, Base UI, node:test.

**Spec:** `docs/superpowers/specs/2026-12-30-support-board-design.md`

## Global Constraints

- German UI, English code. ESM: relative imports in `src/` end in `.js`.
- Every person-triggered write logs one line in `activities` (inside the transaction where there is one); failed actions don't log.
- New migration only (`npm run db:generate` → `drizzle/0008_*.sql`); never edit older migrations.
- Biome formatting (`npm run format`); no new dependencies.
- No commits: the user reviews the uncommitted changes on branch `support` first (memory "no commit before review").
- Verification is scoped: run the tests a task touches, full `npm test` once at the end.
- Firm name: constant `IT_FIRM_NAME = 'Benefactor IT-Consulting'` in `src/domain/rules.ts` (settings hold integers only;
  deviation from the spec, told to the user).

## Review Focus

1. A salesman calling management routes (status, priority, delete, editing someone else's ticket or comment) → 403.
2. Status `rejected` without a Grund, or with only spaces → 400; the Grund is trimmed and shown in the status line.
3. An IT-Firma member's name must never reach the client on tickets and comments (author name is the firm name) — test checks the JSON.
4. Voting twice or on one's own ticket → 409 / 400, unvoting without a vote → 204 no-op without a log line.
5. Deleting a ticket removes its comments and votes (no FK error); a deleted ticket answers 404.

---

### Task 1: Schema, migration and domain constants

**Files:**
- Modify: `src/db/schema.ts`, `src/domain/rules.ts`
- Create: `drizzle/0008_support.sql` (generated; rename the generated file to this name and fix `meta/_journal.json` tag)
- Test: `test/rules.test.ts`

**Interfaces:**
- Produces (rules.ts): `TICKET_TYPES = ['bug','change','idea']`, `TICKET_STATUSES = ['new','accepted','in_progress','done','rejected']`,
  `TICKET_PRIORITIES = ['low','normal','high','urgent']` with types `TicketType`, `TicketStatus`, `TicketPriority`;
  labels `TICKET_TYPE_LABEL` (Fehler, Änderungswunsch, Idee), `TICKET_STATUS_LABEL` (Neu, Angenommen, In Arbeit,
  Erledigt, Abgelehnt), `TICKET_PRIORITY_LABEL` (Niedrig, Normal, Hoch, Dringend); `IT_FIRM_NAME`;
  `AREA_OF_PREFIX.ticket = 'team'`.
- Produces (schema.ts): `tickets` (id, type, title, body, page text null, status default 'new', priority default
  'normal', rejectReason text default '', createdBy → users, createdAt, updatedAt, statusChangedAt),
  `ticketComments` (id, ticketId → tickets, userId → users, kind enum `comment|status`, body, createdAt, editedAt null;
  index on ticketId), `ticketVotes` (ticketId, userId; primary key both), `users.itFirm` (`it_firm`, boolean, default false).

- [ ] **Step 1:** Test in `test/rules.test.ts`: `activityArea('ticket.create') === 'team'`; every `TICKET_STATUSES` entry has a label.
- [ ] **Step 2:** Run `node --experimental-strip-types --test test/rules.test.ts` → FAIL (missing exports).
- [ ] **Step 3:** Add the constants and tables; `npm run db:generate`; check the SQL only adds the three tables, the index and the column.
- [ ] **Step 4:** Run the rules test → PASS; `npm run typecheck` → clean.

### Task 2: IT-Firma flag on members ("external, not staff")

An IT-Firma account is a separate Leitung account for the firm. It keeps every Leitung right; the flag only makes it
external: left out of the Team list (for salesmen; management sees it, marked "IT-Firma", so it can be edited),
the weekly payout (no Grundgehalt line offered or accepted, not in the member list) and the Auswertung's Grundgehalt
(estimate). It still approves required documents.

**Files:**
- Modify: `src/users/users.controller.ts` (`UserChangesDto.itFirm?: boolean`), `src/users/users.service.ts` (update, list/profile output, list filter),
  `src/payouts/payouts.service.ts` (members query and Grundgehalt check skip `itFirm`), `src/report/report.service.ts` (members for Grundgehalt skip `itFirm`),
  `web/src/lib/api.ts` (user type)
- Test: `test/api.test.ts` (in `describe('team profiles')`, plus one case each in the payout and auswertung describes)

**Interfaces:**
- Produces: `PATCH /api/users/:id { itFirm: boolean }` management only (also on their own account — it is no role);
  activity text part `IT-Firma an` / `IT-Firma aus`; `itFirm` in the user objects management gets.

- [ ] **Step 1:** Tests: management sets `itFirm: true` on a new Leitung member → 204 and the management user list shows `itFirm: true`;
  the salesman's `GET /api/users` does not contain it; a salesman's own `/profil` PATCH with `itFirm` leaves it false (whitelist strips it);
  the payout view for the KW does not list the firm member and a payout with a Grundgehalt line for it → 400;
  the report's Grundgehalt estimate is unchanged after inviting the firm member.
- [ ] **Step 2:** `npm test -- --test-name-pattern="team profiles"` (or run `npm run build:api && node --experimental-strip-types --test --test-name-pattern="team profiles" test/api.test.ts`) → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.

### Task 3: Support API

**Files:**
- Create: `src/support/support.module.ts`, `support.controller.ts`, `support.service.ts`
- Modify: `src/app.module.ts` (import `SupportModule` after `DocumentsModule`)
- Test: `test/api.test.ts` (new `describe('support')`)

**Interfaces:**
- `GET /api/support` → `{ firmName: string, tickets: TicketSummary[] }`, `TicketSummary = { id, type, title, page, status,
  priority, author: { id: number | null, name: string, firm: boolean }, createdAt, statusChangedAt, votes: number,
  voted: boolean, comments: number (kind comment only), mine: boolean }`.
- `GET /api/support/:id` → `TicketSummary & { body, rejectReason, thread: { id, kind, body, createdAt, editedAt,
  author: { id: number | null, name, firm }, mine }[] }` (oldest first).
  Author of an IT-Firma member: `{ id: null, name: IT_FIRM_NAME, firm: true }` everywhere; `mine` tells the client
  it is the viewer's own.
- `POST /api/support { type, title, body, page? }` → 201 `{ id }`. Limits: title 1–120, body 1–5000, page ≤ 80 (trimmed).
- `PATCH /api/support/:id` (any of type, title, body, page) → 204: author while `new`, management always; else 403.
- `POST /api/support/:id/status { status, reason? }` management → 204; `rejected` needs a reason (1–200); same status → 409;
  writes a `status` comment with body `Status: <label>` (rejected: `Status: Abgelehnt – <Grund>`); sets
  `statusChangedAt`; leaving `rejected` clears `rejectReason`.
- `POST /api/support/:id/priority { priority }` management → 204 (same priority → 204 without log).
- `DELETE /api/support/:id` management → 204, one transaction: votes, comments, ticket.
- `POST /api/support/:id/vote` → 204 (own ticket 400, already voted 409); `DELETE /api/support/:id/vote` → 204.
- `POST /api/support/:id/comments { body }` (1–2000) → 201 `{ id }`.
- `PATCH /api/support/comments/:commentId { body }`, `DELETE /api/support/comments/:commentId` → 204: own or management;
  `status` lines → 409.
- Activity kinds: `ticket.create`, `ticket.update`, `ticket.status`, `ticket.priority`, `ticket.delete`, `ticket.vote`,
  `ticket.unvote`, `ticket.comment`, `ticket.comment_edit`, `ticket.comment_delete`; text names `#<id> <title>`; link `/support?ticket=<id>`.
- Routes `comments/:commentId` declared before `:id` routes.

- [ ] **Step 1:** Tests (`describe('support')`), each one assertion group:
  - anna creates a bug → 201; `GET /api/support` lists it with `status: 'new'`, `priority: 'normal'`, `votes: 0`, `mine: true` for anna, `mine: false` for ben.
  - empty title / title of 121 chars / unknown type → 400.
  - ben edits anna's ticket → 403; anna edits it → 204; after admin sets `accepted`, anna's edit → 403, admin's → 204.
  - ben `POST status` / `priority` / `DELETE` → 403 (Review Focus 1).
  - admin `rejected` without reason and with `'   '` → 400; with `' doppelt '` → 204, detail shows `rejectReason: 'doppelt'` and last thread line `Status: Abgelehnt – doppelt`; same status again → 409 (Review Focus 2).
  - admin sets `itFirm` on itself, comments; detail as anna: that line's author is `{ id: null, name: 'Benefactor IT-Consulting', firm: true }` and the response text does not contain `'Leitung'` (Review Focus 3).
  - ben votes → 204, again → 409; anna votes on her own → 400; ben unvotes twice → 204 both, `votes` back to 0, one `ticket.unvote` line in ben's activity (Review Focus 4).
  - ben edits anna's comment → 403; ben edits a status line → 409; admin deletes anna's comment → 204.
  - admin deletes a ticket with comments and votes → 204; `GET /api/support/:id` → 404 (Review Focus 5).
  - one activity line per write: count anna's `ticket.*` lines after create + comment = 2.
- [ ] **Step 2:** `npm run build:api && node --experimental-strip-types --test --test-name-pattern="support" test/api.test.ts` → FAIL (404s).
- [ ] **Step 3:** Implement module, controller (DTOs like `ExpensesController`), service (`@InjectDrizzle() db`, `ActivityService`; transactions for status + its comment line and for delete).
- [ ] **Step 4:** Same command → PASS.

### Task 4: Web helpers

**Files:**
- Create: `web/src/lib/support.ts`, `test/support-web.test.ts`
- Modify: `web/src/lib/api.ts` (types `TicketSummary`, `TicketDetail`, `TicketComment`, `SupportBoard`)

**Interfaces:**
- `BOARD_COLUMNS: TicketStatus[] = ['new','accepted','in_progress','done']`.
- `sortTickets(list: TicketSummary[]): TicketSummary[]` — priority (urgent first), then votes desc, then createdAt asc.
- `boardColumns(list, now: Date, showOld: boolean): { columns: Record<TicketStatus, TicketSummary[]>, hiddenDone: number }`
  — done tickets with `statusChangedAt` more than 30 days before `now` are left out unless `showOld`; rejected go in `columns.rejected`.
- `mayEditTicket(t: TicketSummary, management: boolean): boolean` — management, or `mine && status === 'new'`.
- `SUPPORT_PAGES: string[]` — the sidebar labels (Dashboard … Wochensortiment, plus Profil, Anmeldung, Sonstiges) for the optional page select.

- [ ] **Step 1:** Tests: sort order with ties; a done ticket 31 days old hidden and counted, 29 days old shown, shown with `showOld`; `mayEditTicket` for the four cases.
- [ ] **Step 2:** `node --experimental-strip-types --test test/support-web.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS.

### Task 5: Support page, profile flag, navigation, docs

**Files:**
- Create: `web/src/pages/Support.tsx` (board + filter by type + "Ticket melden"), `web/src/pages/TicketDialog.tsx`
  (create/edit form), `web/src/pages/TicketView.tsx` (detail dialog: body, thread, comment box, +1, management controls)
- Modify: `web/src/router.tsx` (route `/support`, search `ticket` as plain string, opens the detail), `web/src/layout/Sidebar.tsx`
  (INTERN: `{ to: '/support', label: 'Support', … }` with an existing or new icon in `web/src/ui/icons.ts`),
  `web/src/pages/Profile.tsx` (management: checkbox "IT-Firma" in the member form), `web/src/lib/navigation.ts` if a helper is needed,
  `AGENTS.md` (one paragraph under State, rules under "Rules that must hold")

**Interfaces:** consumes Task 3 routes via `apiQuery`/`useAct`, Task 4 helpers.

UI decisions: columns side by side on wide screens, stacked on narrow; card shows `#id`, type tag, title, priority tag
(Hoch/Dringend coloured), `+1` count, comment count, author (firm badge when `author.firm`). Status change is a menu
on the card and in the detail (management only); "Abgelehnt" asks for the Grund in a small dialog. Abgelehnt column
collapsed under the board ("Abgelehnt (n)"), "Ältere anzeigen (n)" under Erledigt when `hiddenDone > 0`.
Firm lines in the thread: firm name with a badge "IT-Firma" and a distinct background.

- [ ] **Step 1:** Implement; `npm run typecheck` → clean; `npm run lint` → clean.
- [ ] **Step 2:** Run the app (`npm run dev`), check as management and as a salesman: report, comment, +1, move, reject with Grund, firm voice.
- [ ] **Step 3:** Full `npm test` → all pass. Leave everything uncommitted for the user's review.
