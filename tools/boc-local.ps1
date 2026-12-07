# BOC VR local development launcher: PostgreSQL, backend (:3000) and dashboard (:3100).
#   Start-BOC.cmd        -> .\tools\boc-local.ps1 start
#   Start-BOC-LAN.cmd    -> .\tools\boc-local.ps1 start -Lan   (backend reachable by a Quest on the same Wi-Fi)
#   Stop-BOC.cmd         -> .\tools\boc-local.ps1 stop
#   .\tools\boc-local.ps1 status
# Logs go to BOC\logs. Nothing here prints passwords or keys.
param(
    [Parameter(Position = 0)][ValidateSet("start", "stop", "status", "restart")][string]$Action = "start",
    [switch]$Lan,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "BOC_Backend"
$Dashboard = Join-Path $Root "BOC_Dashboard"
$Pg = Join-Path $env:USERPROFILE "PostgreSQL"
$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $Logs | Out-Null

function Get-ListenerPid([int]$Port) {
    $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return [int]$c.OwningProcess } else { return $null }
}

function Wait-Port([int]$Port, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Get-ListenerPid $Port) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Show-Status {
    foreach ($s in @(@{ n = "PostgreSQL"; p = 5432 }, @{ n = "Backend   "; p = 3000 }, @{ n = "Dashboard "; p = 3100 })) {
        $procId = Get-ListenerPid $s.p
        if ($procId) { Write-Host ("  {0} running  (port {1}, pid {2})" -f $s.n, $s.p, $procId) -ForegroundColor Green }
        else { Write-Host ("  {0} stopped" -f $s.n) -ForegroundColor DarkGray }
    }
}

function Start-Postgres {
    if (Get-ListenerPid 5432) { Write-Host "PostgreSQL already running"; return }
    $cmd = Join-Path $Pg "start-postgres.cmd"
    if (-not (Test-Path $cmd)) { throw "PostgreSQL not found at $Pg" }
    Write-Host "Starting PostgreSQL..."
    # Start-Process keeps the server alive after this window closes. Wait only for the script itself:
    # -Wait would also wait for the postgres server it leaves running, i.e. forever.
    $p = Start-Process -FilePath $cmd -WindowStyle Hidden -PassThru
    [void]$p.WaitForExit(60000)
    if (-not (Wait-Port 5432 30)) { throw "PostgreSQL did not start. See $Pg\postgres.log" }
}

function Start-Backend {
    if (Get-ListenerPid 3000) { Write-Host "Backend already running on :3000 (restart it to pick up code or .env changes)"; return }
    if (-not (Test-Path (Join-Path $Backend ".env"))) { throw "BOC_Backend\.env is missing (copy .env.example and add OPENAI_API_KEY)" }
    if (-not (Test-Path (Join-Path $Backend "node_modules"))) { Write-Host "Installing backend packages..."; Push-Location $Backend; npm install; Pop-Location }
    Write-Host ("Starting backend" + $(if ($Lan) { " (LAN mode: HOST=0.0.0.0)" } else { "" }) + "...")
    $envPrefix = if ($Lan) { "set HOST=0.0.0.0&& " } else { "" }
    $log = Join-Path $Logs "backend.log"
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "${envPrefix}node server.js >> `"$log`" 2>&1" -WorkingDirectory $Backend -WindowStyle Hidden
    if (-not (Wait-Port 3000 40)) { throw "Backend did not start. See $log" }
}

function Start-Dashboard {
    if (Get-ListenerPid 3100) { Write-Host "Dashboard already running on :3100"; return }
    Push-Location $Dashboard
    try {
        if (-not (Test-Path "node_modules")) { Write-Host "Installing dashboard packages..."; npm install }
        if (-not (Test-Path ".next\BUILD_ID")) { Write-Host "Building dashboard (first run, about a minute)..."; npm run build | Out-File -Append (Join-Path $Logs "dashboard-build.log") }
    }
    finally { Pop-Location }
    Write-Host "Starting dashboard..."
    $log = Join-Path $Logs "dashboard.log"
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm start >> `"$log`" 2>&1" -WorkingDirectory $Dashboard -WindowStyle Hidden
    if (-not (Wait-Port 3100 60)) { throw "Dashboard did not start. See $log" }
}

function Stop-Port([int]$Port, [string]$Name) {
    $procId = Get-ListenerPid $Port
    if (-not $procId) { Write-Host "$Name not running"; return }
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -ne "node") { Write-Warning "$Name port $Port is used by $($p.ProcessName) (pid $procId); not stopping it."; return }
    Write-Host "Stopping $Name (pid $procId)..."
    # /T also ends the cmd.exe wrapper and npm children.
    & taskkill.exe /PID $procId /T /F | Out-Null
}

switch ($Action) {
    "status" { Show-Status }
    "stop" {
        Stop-Port 3100 "Dashboard"
        Stop-Port 3000 "Backend"
        if (Get-ListenerPid 5432) { Write-Host "Stopping PostgreSQL..."; & (Join-Path $Pg "stop-postgres.cmd") | Out-Null }
        Show-Status
    }
    { $_ -in "start", "restart" } {
        if ($Action -eq "restart") { Stop-Port 3100 "Dashboard"; Stop-Port 3000 "Backend" }
        Start-Postgres
        Start-Backend
        Start-Dashboard
        Show-Status
        if ($Lan) {
            $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169)\.' -and $_.PrefixOrigin -ne "WellKnown" } | Select-Object -First 1).IPAddress
            Write-Host "Quest on this Wi-Fi: backend http://${ip}:3000 (allow node.exe through Windows Firewall when asked)" -ForegroundColor Yellow
        }
        if (-not $NoBrowser) { Start-Process "http://localhost:3100" }
    }
}
