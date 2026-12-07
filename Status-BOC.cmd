@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\boc-local.ps1" status
pause
