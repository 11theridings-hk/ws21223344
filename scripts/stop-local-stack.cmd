@echo off
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-local-stack.ps1" %*
exit /b %ERRORLEVEL%
