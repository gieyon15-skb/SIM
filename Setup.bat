@echo off
REM Double-click to install or repair Parts Inventory on this PC. Asks for Administrator.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" -InstallDir "%~dp0."
pause
