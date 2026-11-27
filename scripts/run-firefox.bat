@echo off
rem Starts Firefox with this extension loaded (needs Node.js: https://nodejs.org).
cd /d "%~dp0.."
where npx >nul 2>nul || (echo Node.js / npx not found. Install Node.js or load manifest.json via about:debugging. & pause & exit /b 1)
call npx --yes web-ext run --source-dir . --start-url https://www.youtube.com
pause
