@echo off
rem BOC VR local development: stops the dashboard, the backend and PostgreSQL.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\boc-local.ps1" stop
pause
