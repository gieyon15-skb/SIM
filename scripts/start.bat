@echo off
REM Starts the parts inventory server. Leave this window open, or run it from Task Scheduler.
cd /d "%~dp0.."
node src\server.js
