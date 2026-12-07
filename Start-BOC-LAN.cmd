@echo off
rem BOC VR local development, reachable by a Quest on the same Wi-Fi (backend listens on all addresses; headset token required).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\boc-local.ps1" start -Lan
pause
