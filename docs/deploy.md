# Deploying with Dokploy

One container: the API also serves the web app. Data (SQLite database and car pictures) lives in the
volume `crm-data` (`/app/data`). Migrations run at startup.

## 1. Mail (login links): Resend

Sign-in works by mail only, so this has to work before anyone can log in. The app sends through
Resend's SMTP (free up to 3,000 mails a month, 100 a day).

1. Sign up at resend.com, **Domains → Add Domain**, e.g. `example.de` (region EU).
2. Add the DNS records Resend shows (an MX and an SPF TXT record on a `send.` subdomain, and a DKIM TXT
   record `resend._domainkey`). Wait until the domain shows **Verified**.
3. Add a DMARC record if the domain has none: TXT on `_dmarc.example.de`, `v=DMARC1; p=none`.
4. **API Keys → Create**, permission "Sending access", limited to the domain. Copy the key (`re_…`).

In Dokploy only two mail variables are needed (the compose file presets the rest:
`SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_USER=resend`):

| Variable | Value |
|---|---|
| `SMTP_PASS` | the API key `re_…` |
| `MAIL_FROM` | `Benefactor CRM <noreply@example.de>` (any address on the verified domain) |

At startup the log says `SMTP ready (smtp.resend.com)` or `SMTP check failed (…)` with the reason.
The app sends at most 80 mails a day (`MAIL_DAILY_LIMIT`, preset in the compose file), so abuse of the login form
cannot use up Resend's daily quota; past it, the log says `Daily mail limit … reached`. Login links are also
limited per address (5 an hour, 10 a day) and per IP address.
Resend's dashboard (**Emails**) shows every sent mail and whether it was delivered.

## 2. DNS

An `A` record for the CRM, e.g. `crm.example.de` → the server's IP.

## 3. Dokploy

1. Create a project, then a **Compose** service: provider Git (this repository), branch `master`,
   compose path `./docker-compose.yml`.
2. **Environment**: set
   - `APP_URL=https://crm.example.de` (the address people open; links in mails point here)
   - `SMTP_PASS` (Resend API key) and `MAIL_FROM` from step 1
   - `APP_URL` must be `https://…`: in production the app refuses to start otherwise (the session cookie is
     only Secure on https)
   - `TRUST_PROXY=1` is preset in the compose file (Traefik is one proxy hop, so the rate limits see the
     client's IP). Never set it when the app is reachable without the proxy.
3. **Domains**: add `crm.example.de`, service `app`, port `3000`, HTTPS on (Let's Encrypt).
4. **Deploy**. The container is healthy once `GET /api/health` answers (Dokploy shows it).
5. Open the domain: on the first start `/einrichtung` (the install wizard) opens. It asks for a one-time code,
   which the app writes to its log at startup (Dokploy: the service's Logs, line `Einrichtungscode: …`).
   A restart makes a new code. Once the wizard has finished, it is gone for good.
6. **Upgrading an instance started before the wizard**: a database that already has users (for example the old
   `ADMIN_EMAIL` account) counts as set up, even without real data, and the wizard does not open. To run the
   wizard on such an instance, stop the app and delete `data/benefactor.db*` (the database with its `-wal` and
   `-shm` files). If a live database exists, test new migrations on a backup of it first (copy `/app/data` as
   described under Backups and start the new image against the copy).

## Backups

Everything is in the volume `crm-data`. Back it up with Dokploy's volume backups. For a hand-made copy,
stop the service briefly (so the database is not written meanwhile) and copy `/app/data`.
The database runs in WAL mode, so recent writes may still be in `benefactor.db-wal`: copy the whole `/app/data`
(with the `-wal` and `-shm` files) with the API stopped, or use `sqlite3 data/benefactor.db ".backup <file>"`.

## Moving the trial data (later)

The sheet import (`npm run import:all`) fills a trial database only. The cut-over into the live
database is still open (AGENTS.md, task 5).
