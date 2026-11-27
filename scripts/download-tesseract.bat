@echo off
rem Double-click launcher for download-tesseract.ps1 (no PowerShell policy changes needed).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-tesseract.ps1" %*
set "code=%errorlevel%"
echo.
pause
exit /b %code%
