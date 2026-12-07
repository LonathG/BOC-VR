@echo off
rem BOC VR local development: starts PostgreSQL, the backend (:3000) and the dashboard (:3100), then opens the dashboard.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\boc-local.ps1" start
pause
