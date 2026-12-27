# Testing the install wizard locally

The install wizard (`/einrichtung`) runs once, on an empty database. To try it without touching
`data/benefactor.db` and `data/images`, give it its own database, upload folder and picture folder.
The commands are for PowerShell.

## 1. Export the sheet

Export the CSVs from the xlsx once:

```powershell
python -I scripts/export-sheet.py "C:\path\to\sheet.xlsx" data\sheet-csv
```

The folder gets the file names the wizard expects. Eight files are required; `komplett.csv` and `bestellungen.csv`
are optional.

## 2. Start the app on a trial database

```powershell
$env:DATABASE_URL = 'file:./data/install-try.db'
$env:INSTALL_DIR = 'data/install-try'
$env:IMAGES_DIR = 'data/install-try-images'
npm run dev
```

These variables only hold for this PowerShell window, and they take priority over `.env`. `ADMIN_EMAIL` /
`ADMIN_NAME` in `.env` are no longer read and can be deleted.

Without `SMTP_HOST`, mails (the test mail and the login link) are printed in the API console. To send through
Resend instead, also set these before `npm run dev`:

```powershell
$env:SMTP_HOST = 'smtp.resend.com'
$env:SMTP_PORT = '465'
$env:SMTP_USER = 'resend'
$env:SMTP_PASS = 're_…'                                    # Resend API key
$env:MAIL_FROM = 'Benefactor CRM <noreply@your-domain>'    # an address on the verified domain
```

At startup the console then says `SMTP ready (smtp.resend.com)` or `SMTP check failed (…)`.

## 3. Go through the wizard

Open http://localhost:5173. Every page goes to `/einrichtung`.

`npm run dev` starts the web before the API has finished building. If the page shows the sign-in page, it changes to
the wizard on its own once the API is up (it checks every 2 s). If not, reload the page.

1. **Einrichtungscode**: copy it from the API console line `Einrichtungscode: XXXX-XXXX-XXXX-XXXX`.
2. **Testmail**: type an address and send. Without SMTP the mail shows up in the console.
3. **Dateien**: upload the files from `data\sheet-csv`. "Weiter" unlocks once every required file is there.
4. **Probelauf**: runs the import on a temporary database and shows the comparison report. Nothing is saved.
5. **Importieren**: the graphics app URL (e.g. `https://benefactor-gfx.sloth.sh`) is optional. Pictures go to
   `data/install-try-images`.
6. **Erste Anmeldung**: choose a Leitung member and type a real address (your own). The imported addresses are
   placeholders (`<name>@benefactor.test`).
7. **Fertig**: open the login link in the same browser. Without SMTP it is in the console. Approve the NDA and
   check the imported data (cars, sales, Kunden, Merkliste, Team).

## 4. Things worth trying

- A wrong code: the wizard refuses it.
- Reload the page in the middle of the wizard: it resumes, and the code is kept for the tab.
- Stop and restart `npm run dev` in the middle: a new code is logged, the uploaded files stay, and the trial has to run again.
- Upload a file again after the trial: "Importieren" is refused until the trial runs again.
- A Stammdaten file without an active CEO/Leitung: the trial refuses it.
- After finishing: `/einrichtung` goes to sign-in, and the old code no longer works.
- Team → a member → change the e-mail address → save.

## 5. Start over

Stop `npm run dev` (Ctrl+C), then:

```powershell
Remove-Item -Recurse -Force data\install-try*
```

Close the window, or clear the variables, before running the app normally again:

```powershell
Remove-Item Env:DATABASE_URL, Env:INSTALL_DIR, Env:IMAGES_DIR
```
