# Parts Inventory

A stock manager for the car parts shop. It runs on one main PC that stays on, and every other PC and phone in the shop opens it in a web browser. Nothing to install on those.

What it does in this first version:

- **Parts list** with code, name, category, supplier, cost, sell price (EC$, tax included), reorder level, and which vehicles it fits (make, optional model, optional years).
- **Search** by code or name, and by make with model and year as optional filters.
- **Stock in** (with optional supplier, unit cost, delivery slip), **stock out** (with optional note), and **move between shelves**.
- **Stock by shelf** for shelves A1 to D3.
- **Count sessions**: walk the shelves entering what you find, then post. Use this for the opening stock and for recounts.
- **Parts to reorder** on the home screen when a part is at or below its reorder level.
- **History** of every stock movement.

Stock can never go below zero, even when two PCs take the last one at the same moment. Stock is never edited directly: every change is a movement that stays in the history, and a count posts the difference.

Built with Node.js, Express and PostgreSQL. No build step: what is in the repository is what runs.

---

## Set up the main PC (Windows)

Do this once on the PC that will host the app.

### 1. Install the software

1. **Node.js 22 LTS** from https://nodejs.org (the Windows installer, default options).
2. **PostgreSQL 16 or newer** from https://www.postgresql.org/download/windows/ (the EDB installer). Remember the password you set for the `postgres` user. Untick Stack Builder at the end; it is not needed.
3. **Git** from https://git-scm.com/download/win (default options).

### 2. Create the database

Open **SQL Shell (psql)** from the Start menu, press Enter through the prompts, type the `postgres` password, then run (pick your own password instead of `CHANGE_ME`):

```sql
CREATE ROLE sim LOGIN PASSWORD 'CHANGE_ME';
CREATE DATABASE sim OWNER sim;
\q
```

### 3. Get the app

Open **Command Prompt** and run:

```bat
cd C:\
git clone https://github.com/gieyon15-skb/SIM.git
cd SIM
npm ci --omit=dev
copy .env.example .env
notepad .env
```

In Notepad, put the password from step 2 into `DATABASE_URL`, then save.

### 4. Start it

```bat
scripts\start.bat
```

The window prints the addresses to use, for example:

```
On this PC:  http://localhost:3000
On the shop network:  http://192.168.1.20:3000
```

The first start creates the tables and the shelves A1 to D3.

### 5. Let the other PCs in

Windows Firewall blocks the port at first. In an **administrator** Command Prompt:

```bat
netsh advfirewall firewall add rule name="Parts Inventory" dir=in action=allow protocol=TCP localport=3000 profile=private
```

Make sure the shop network is set to **Private** in Windows network settings. Then open the "shop network" address on another PC or a phone on the same Wi-Fi. Bookmark it.

Tip: give the main PC a fixed IP address in your router (often called a DHCP reservation), so the address never changes.

### 6. Start it automatically when the PC boots

1. Open **Task Scheduler** and choose **Create Task** (not Basic Task).
2. General: name it `Parts Inventory`, choose **Run whether user is logged on or not**.
3. Triggers: **New**, Begin the task **At startup**.
4. Actions: **New**, Program `C:\SIM\scripts\start.bat`, Start in `C:\SIM`.
5. Settings: untick **Stop the task if it runs longer than**. Tick **If the task fails, restart every 1 minute**.
6. Save, enter your Windows password, then right-click the task and **Run**.

Also set the PC's power plan so it never sleeps.

### 7. Back up every night

`scripts\backup.bat` saves the whole database into the `backups` folder. It needs PostgreSQL's tools on PATH: add `C:\Program Files\PostgreSQL\16\bin` (or your version) to the system PATH. Then add a second scheduled task that runs `C:\SIM\scripts\backup.bat` daily. Copy the `backups` folder somewhere off the PC now and then (USB stick or cloud drive).

To restore a backup into an empty `sim` database: `pg_restore --clean --if-exists -d "postgres://sim:PASSWORD@localhost/sim" backups\sim_DATE.dump`

---

## Updating the main PC

When a new version is on GitHub:

1. Stop the app: in Task Scheduler right-click **Parts Inventory** and **End** (or close the window if you started it by hand).
2. Run `scripts\update.bat`. It downloads the new version and its packages.
3. Start the app again: right-click the task and **Run**.

Any database changes in the new version are applied automatically when it starts. Your data stays.

---

## First day: the opening count

1. Add your parts under **+ New part**. The make, model, category and supplier boxes suggest what you typed before; new names are added as you go.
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
- `scripts/` Windows start, update and backup scripts.
