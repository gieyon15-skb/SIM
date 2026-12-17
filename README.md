# Autos ETC · Parts Inventory

A stock manager for the car parts shop. It runs on one main PC that stays on, and every other PC and phone in the shop opens it in a web browser. Nothing to install on those.

What it does in this first version:

- **Parts list** with name, manufacturer's code, category, supplier, reorder level, and which vehicles it fits (make, optional model, optional years). No prices: this is a stock tracker only.
- **Preset lists** so spelling stays consistent: about 40 common makes in a drop-down (a new make can still be added on purpose) and about 70 common part names to pick from while typing.
- **Automatic part codes**: our shop code is built from the part name and first make, such as `AF-T-1` for the first Toyota air filter and `AF-T-2` for the next. It can be typed by hand instead. A new make or part name gets its own short code the first time it is used.
- **Search** by code or name, and by make with model and year as optional filters.
- **Stock in** (with optional supplier and delivery slip), **stock out** (with optional note), and **move between shelves**.
- **Stock by shelf** for shelves A1 to D3.
- **Count sessions**: walk the shelves entering what you find, then post. Use this for the opening stock and for recounts.
- **Parts to reorder** on the home screen when a part is at or below its reorder level.
- **History** of every stock movement.
- **Daily email** with parts to reorder and the day's stock movements (optional).

Stock can never go below zero, even when two PCs take the last one at the same moment. Stock is never edited directly: every change is a movement that stays in the history, and a count posts the difference.

Built with Node.js, Express and PostgreSQL. No build step: what is in the repository is what runs.

---

## Set up a PC (Windows 10 or 11)

The same steps work for a test laptop and for the main PC. It takes about 10 minutes, mostly downloads.

1. Click **Start**, type `PowerShell`, right-click **Windows PowerShell** and choose **Run as administrator**.
2. Paste this line and press Enter:

   ```powershell
   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/gieyon15-skb/SIM/main/scripts/install.ps1)))
   ```

3. Wait for **All done**. Some steps run quietly for several minutes. If it ever looks frozen, press **Enter** once (a click inside a PowerShell window can pause it). The app opens in the browser, and the window shows the address the other PCs and phones should use, such as `http://192.168.1.20:3000`.

What the setup does, so nothing is a surprise:

- Installs **Git**, **Node.js** and the Microsoft Visual C++ runtime with `winget` if they are missing.
- Downloads the app to `C:\SIM` and its own **PostgreSQL 18** into `C:\SIM\pgsql` (about 40 MB, from the npm registry). The data lives in `C:\SIM\pgdata`. It runs as the Windows service **SIM-PostgreSQL** on port 5433, only reachable from the PC itself, so it never clashes with another PostgreSQL.
- Creates the `sim` database with random passwords: the app's in `C:\SIM\.env`, the PostgreSQL admin's in `C:\SIM\.postgres-admin-password`. Both are readable by Administrators only.
- Opens port 3000 in Windows Firewall for Private networks.
- Adds two scheduled tasks: **Parts Inventory** starts the app when Windows starts, even before anyone signs in, and it keeps retrying until the database is ready; **Parts Inventory Backup** saves the database every night at 11 PM into `C:\SIM\backups`, keeping the last 30.
- Turns off sleep while the PC is plugged in.

Running it again is safe: it skips what is done and repairs what is missing.

If something fails, the window says which step stopped. The app's own log is `C:\SIM\logs\server.log`.

Tips for the main PC:

- Set the shop Wi-Fi or network to **Private** in Windows settings, or other PCs can't connect. The setup warns you if it's Public.
- Give the main PC a fixed IP address in your router (often called a DHCP reservation), so the bookmark on other PCs never changes.
- Copy `C:\SIM\backups` somewhere off the PC now and then (USB stick or cloud drive).

To restore a backup into a fresh install (before anything has been entered), open Command Prompt as administrator in `C:\SIM` and run `node src\restore.js backups\sim_DATE.json.gz`.

---

## Updating

Double-click **`C:\SIM\Update.bat`** and say yes to the Administrator prompt. It stops the app, takes a backup, downloads the new version, and starts the app again. Database changes are applied automatically when the app starts, and your data stays. If the update fails, the app is started again on the version it had.

---

## Daily email

The app can email a short stock report every day: parts to reorder and everything that moved in the last 24 hours. It is sent by the PC running the app.

1. On the Gmail account that will send it, turn on 2-Step Verification, then create an App Password at https://myaccount.google.com/apppasswords (name it "Autos ETC"). Copy the 16 letters.
2. In the app open **Daily email**. Enter who it goes to, the time, the Gmail address and the App Password. Tick **Send the daily email** and **Save**.
3. Press **Send a test now** and check the inbox (and spam).

The password is stored only in this PC's database, never in the code or in backups.

---

## First day: the opening count

1. Add your parts under **New part**: pick the part name and make, and the part code is filled in for you.
2. Go to **Counts**, name it "Opening count", and press **Start a count**.
3. Pick a shelf, find each part, type how many are there, and **Save line**. Several people can count different shelves at once from their own PCs or phones.
4. When everything is counted, press **Post count** (tap twice). Stock is now set.

From then on use **Stock in** when parts arrive and **Stock out** when they leave. Recount a shelf any time with a new count; only the parts and shelves you count are changed.

---

## Working on it (development PC)

Same software as above. Create a database the same way, copy `.env.example` to `.env`, then:

```bash
npm install
npm start          # http://localhost:3000
npm test           # needs a second, throwaway database
```

Tests use `TEST_DATABASE_URL` (default `postgres://sim:sim@localhost:5432/sim_test`) and **wipe it**. Never point it at the real database.

Layout:

- `db/migrations/` SQL files applied in order on start (and by `npm run migrate`). Never edit one that has shipped; add a new numbered file.
- `src/api.js` the JSON API under `/api`.
- `public/` the web pages (plain HTML, CSS and JavaScript).
- `scripts/install.ps1`, `scripts/update.ps1` the Windows setup and update. `src/backup.js` and `src/restore.js` save and load the whole database as one file. `Setup.bat` and `Update.bat` run them as Administrator by double-click.
