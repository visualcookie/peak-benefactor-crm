# Support board ("Support") — design

## Why
The system is new: bugs turn up and sellers want changes. Reports should land in one place in the app, sorted on a
board, so development can work through them. In character on the server the app was written by an external IT
consulting firm; the board is that firm's support desk, and its replies speak as the firm.

## Goals
- Everyone reports a ticket: type (Fehler, Änderungswunsch, Idee), title, description (no "Seite" field, dropped 2026-12-30: the Art is enough).
- Everyone sees all tickets (no duplicate reports), comments on any. ("+1" dropped 2026-12-30.)
- A board with the columns Neu · Angenommen · In Arbeit · Erledigt; Abgelehnt collapsed below.
- Leitung works the board: moves tickets between columns, sets the priority, rejects with a Grund (required).
- Members flagged "IT-Firma" (`users.it_firm`, set by management in the member profile) speak as the firm: their
  comments and status changes show the firm name (constant `IT_FIRM_NAME` = "Benefactor IT-Consulting" in `src/domain/rules.ts`; settings hold integers only)
  with a badge instead of their own name (also as ticket author).
- The firm works through its own Leitung account with the flag (decided 2026-12-30, instead of a new role). The flag
  makes the account external, not staff: not in the Team list for salesmen, not in the weekly payout, no Grundgehalt
  in the Auswertung. It keeps every Leitung right and still approves required documents.

## Non-goals
- No mail or other notifications, no attachments or screenshots, no drag and drop (a status menu on the card is enough),
  no link to git or GitHub, no due dates or assignees.

## Anti-goals
- Breaking the role-play: no developer names, commit hashes or GitHub on the board.
- Staff being able to rewrite or delete others' reports.

## Rules
- Author edits title, description and type of their own ticket while it is Neu; management edits every ticket.
  Only management deletes a ticket (with its comments).
- Status changes (any to any) and priority (Niedrig, Normal, Hoch, Dringend; default Normal) are management only.
  Abgelehnt needs a Grund; a status change writes a system line into the comment thread ("Status: In Arbeit"),
  shown in the firm's voice when the changer is IT-Firma.
- Comments: everyone; a member edits or deletes only their own, management any.
- Sorting within a column: priority, then oldest first.
- Erledigt tickets older than 30 days are hidden from the board behind "Ältere anzeigen".
- Every person-triggered write logs one activity line (area `support`).
- Ticket numbers are shown as `#<id>`.

## Approaches
1. **In-app module (picked).** New `SupportModule` (`src/support/`, `/api/support`), tables `tickets`,
   `ticket_comments`, migration `0008_support.sql`; web page `/support`. Fits the role-play and
   the existing patterns (Spesen, Dokumente).
2. GitHub Issues/Projects: no work, but the staff don't use GitHub and it breaks the role-play.
3. An external tool (Trello etc.): another login, same problem.

## Data
- `tickets`: id, type, title, body, status (`new|accepted|in_progress|done|rejected`),
  priority (`low|normal|high|urgent`), rejectReason, createdBy, createdAt, updatedAt, statusChangedAt.
- `ticket_comments`: id, ticketId, userId, body, kind (`comment|status`), createdAt, editedAt.
- `users.it_firm` boolean default false.

## Web
Sidebar entry "Support" in the group with Dokumente/Team. Page: button "Ticket melden", filter by type, the board
(cards: #, type tag, title, priority, comment count, author). Clicking a card opens the ticket: description,
thread with comments and status lines, comment box, and for management the status/priority controls.

## Left to the builder
Layout and wording details, card look, whether to add a "Ticket melden" shortcut in the user bar.
