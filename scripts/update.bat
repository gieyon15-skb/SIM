@echo off
REM Pulls the latest version from GitHub and installs its packages.
REM Stop the server first, run this, then start it again. Database changes apply on start.
cd /d "%~dp0.."
git pull --ff-only || goto :fail
call npm ci --omit=dev || goto :fail
echo.
echo Update done. Start the server again (scripts\start.bat or restart the scheduled task).
exit /b 0
:fail
echo.
echo Update FAILED. Nothing was restarted. Read the message above.
exit /b 1
