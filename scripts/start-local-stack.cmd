@echo off
REM Double-click / cmd.exe entry for Windows local stack.
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local-stack.ps1" %*
exit /b %ERRORLEVEL%
