# Team profiles and activity log (project 4) — design

Draft 2026-12-25, from feedback point 10.

## Why

- Each team member needs a profile with their phone number and IBAN (the in-game bank account), which management
  needs for payouts.
- Management wants to see what a member does in the app.
- Members can edit their own phone and IBAN. Everything else about a member is changed only by management.

## Approaches

The user picked both (a) and (b).

- **(a) Derived activity:** figures worked out from data that already exists: sales, provision, Merkliste contacts and
  entries, port pickups. It works right away, also for past data.
- **(b) Activity log:** a new table that records every change from now on, as a timeline. It is more complete, but it
  only fills up from the day it ships.

The profile shows the figures from (a) and the timeline from (b).

## Data

**`users` gets two columns:**
- `phone`: text, default `''`. It is saved with `formatPhone` (`015-433-6060`), the same format as for clients.
- `iban`: text, default `''`.
  - It is the in-game account number: 5 or 6 digits (user, 2026-12-25).
  - Spaces are removed before it is checked.
  - Anything else is refused with 400 "IBAN: 5 oder 6 Ziffern.".
  - An empty value clears it.

**New table `activities`:**
- `id`;
- `userId` (who did it);
- `at` (ISO);
- `kind` (text, see the list below);
- `text` (a German one-liner, for example "Verkauf #12 Bijou an Brian Casco: Am Hafen");
- `link` (text, nullable). It is an app path such as `/kunden/5` (sales and Merkliste link to the client) or `/fahrzeuge/3`, and the
  timeline makes the line a link.

A failed action logs nothing. The log entry is written in the same transaction as the change wherever the service
already uses one, and right after it otherwise.

## What is logged (b)

Every write route that a person triggers. Kinds:

| kind | When |
|---|---|
| `sale.create` | sale entered (also as a reservation) |
| `sale.status` | status moved (paid, ordered, Hafen, Autohaus, delivered); pickup at the port included |
| `sale.price` | new price asked |
| `sale.approval` | approved or rejected (management) |
| `sale.extend` | reservation extended (management) |
| `sale.delete` | sale deleted (management) |
| `payout` | payout made (management) |
| `wish.create`, `wish.update`, `wish.car`, `wish.contact`, `wish.remove` | Merkliste: new or added cars, edit, per-car change or cancellation, contact, removal |
| `customer.update`, `customer.merge`, `customer.delete` | Kunden |
| `car.create`, `car.update`, `car.delete`, `car.image` | Fahrzeuge and pictures (management) |
| `week.set`, `week.remove`, `settings` | Wochensortiment and settings (management) |
| `unit.add`, `unit.remove` | showroom units, including Ankauf and Ersteigert (management) |
| `user.invite`, `user.update`, `profile.update` | Team, and own profile changes |

Not logged:
- sign-in and sign-out;
- the automatic SMS cancellation, since nobody did it;
- the imports.

## Profile

### Own profile: "Mein Profil"

- Everyone reaches it from a sidebar link at the bottom, next to the user's name.
- The route is `/profil`. It is the same page as `/team/:id` for one's own id.
- Read-only: name, email, role.
- Editable: phone and IBAN.

### A member's profile: `/team/:id` (management)

- Clicking a member on the Team page opens it.
- Management can edit name, role, phone and IBAN, and can lock or unlock the member.
  - Changing the role is new. It closes the open AGENTS.md item "changing a user's role".
  - Management can't change their own role, so nobody locks themselves out of management.
- The Ehemalige stand-in can't be edited.

### Activity on the profile

- **Figures (a):**
  - This week (Monday to Sunday, Berlin) and all time.
  - Sales: count and revenue. Only paid sales count; reserved and rejected ones don't.
  - Provision paid out (payout shares; the pool is shared equally, so there is no per-sale provision).
  - Merkliste: contacts (calls and SMS), and entries created.
  - Port pickups (management only, as today).
- **Timeline (b):** newest first, 50 at a time with "Mehr laden", and a filter by area (Verkäufe, Merkliste, Kunden,
  Fahrzeuge, Team).

### Who sees what

- Members see their own figures and timeline. Management sees everyone's.
- The phone number is shown to the whole team: on the Team page, which salesmen can now open read-only as a phone list.
- The IBAN is seen only by the member and by management. Management also sees it next to each seller in the payout view.

## API

- `GET /api/profile`, `PATCH /api/profile` with `{ phone?, iban? }`: the user's own profile.
- `GET /api/users`: everyone may call it now.
  - Salesmen get `id`, `name`, `role`, `phone` and `active` only.
  - Management also gets `email` and `iban`.
- `GET /api/users/:id/profile`: management, or the member themselves. It returns the user, the figures and the
  first page of the timeline.
- `GET /api/users/:id/activities?before=<id>&area=<area>`: older timeline pages, 50 each, ordered by id descending.
- `PATCH /api/users/:id` (management): takes `{ active?, name?, role?, phone?, iban? }`. The existing lock rules stay.

## Non-goals

- Showing the log of all members in one place. Each profile shows only that member's log.
- Undoing an action from the log.
- Keeping the old values of edited fields.
- Logging page views.

## Left to the builder

- The layout of the profile page, within the existing UI parts.
- The exact German wording of each log line.
