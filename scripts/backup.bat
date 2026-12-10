@echo off
REM Saves a full copy of the database to the backups folder, named by date.
REM Uses the same DATABASE_URL as the app (set in .env). Needs PostgreSQL's bin folder on PATH.
cd /d "%~dp0.."
if not exist backups mkdir backups
for /f "usebackq tokens=1,* delims==" %%A in (".env") do if "%%A"=="DATABASE_URL" set "DATABASE_URL=%%B"
for /f %%D in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set STAMP=%%D
pg_dump --format=custom --file "backups\sim_%STAMP%.dump" "%DATABASE_URL%" || (echo Backup FAILED & exit /b 1)
echo Saved backups\sim_%STAMP%.dump
